package llm

import (
	"context"
	"encoding/json"
	"errors"
	"iter"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/efremropelato/soniae/internal/domain"
)

const (
	defaultAnthropicBase = "https://api.anthropic.com"
	anthropicVersion     = "2023-06-01"
	// anthropicDefaultMaxTokens: max_tokens is mandatory in the Messages API.
	anthropicDefaultMaxTokens = 4096
	// anthropicMinThinking is the smallest budget_tokens the API accepts.
	anthropicMinThinking = 1024
	// anthropicMaxBreakpoints is the number of cache_control breakpoints per request.
	anthropicMaxBreakpoints = 4
	// anthropicClaudeWindow is the context window assumed for the claude
	// family when /v1/models does not report one.
	anthropicClaudeWindow = 200000
	maxModelPages         = 20
)

// Anthropic is the driver for the Anthropic Messages API: Extended Thinking,
// Prompt Caching on the stable prefix, forced tool use for JSON output.
type Anthropic struct {
	base string
	c    *apiClient

	adaptMu sync.Mutex
	noTopP  map[string]bool // models that reject temperature together with top_p
}

// DriverOption customizes an Anthropic or Gemini driver.
type DriverOption func(*driverOpts)

type driverOpts struct {
	hc  *http.Client
	now func() time.Time
}

// WithDriverHTTPClient injects the HTTP client (tests, proxies).
func WithDriverHTTPClient(hc *http.Client) DriverOption {
	return func(o *driverOpts) { o.hc = hc }
}

func newDriverOpts(opts []DriverOption) driverOpts {
	o := driverOpts{now: time.Now}
	for _, f := range opts {
		f(&o)
	}
	return o
}

// NewAnthropic builds a driver for baseURL ("" for https://api.anthropic.com).
// A trailing /v1 is accepted and dropped.
func NewAnthropic(baseURL, apiKey string, opts ...DriverOption) *Anthropic {
	a := &Anthropic{base: normalizeAnthropicBase(baseURL)}
	a.c = newAPIClient(newDriverOpts(opts).hc, apiKey, func(h http.Header, key string) {
		h.Set("x-api-key", key)
		h.Set("anthropic-version", anthropicVersion)
	})
	return a
}

func normalizeAnthropicBase(b string) string {
	b = strings.TrimRight(strings.TrimSpace(b), "/")
	if b == "" {
		return defaultAnthropicBase
	}
	return strings.TrimSuffix(b, "/v1")
}

var (
	_ Provider     = (*Anthropic)(nil)
	_ TokenCounter = (*Anthropic)(nil)
)

// ---- wire types ----

type anCache struct {
	Type string `json:"type"`
}

type anBlock struct {
	Type         string   `json:"type"`
	Text         string   `json:"text"`
	CacheControl *anCache `json:"cache_control,omitempty"`
}

type anMessage struct {
	Role    string    `json:"role"`
	Content []anBlock `json:"content"`
}

type anUsage struct {
	InputTokens              int `json:"input_tokens"`
	OutputTokens             int `json:"output_tokens"`
	CacheCreationInputTokens int `json:"cache_creation_input_tokens"`
	CacheReadInputTokens     int `json:"cache_read_input_tokens"`
}

type anEvent struct {
	Type    string `json:"type"`
	Message *struct {
		Usage anUsage `json:"usage"`
	} `json:"message"`
	ContentBlock struct {
		Type     string `json:"type"`
		Text     string `json:"text"`
		Thinking string `json:"thinking"`
	} `json:"content_block"`
	Delta struct {
		Type        string `json:"type"`
		Text        string `json:"text"`
		Thinking    string `json:"thinking"`
		PartialJSON string `json:"partial_json"`
		StopReason  string `json:"stop_reason"`
	} `json:"delta"`
	Usage *anUsage        `json:"usage"`
	Error json.RawMessage `json:"error"`
}

// merge folds a (possibly partial) usage report into u: later non-zero values
// win, so the cumulative counters of message_delta replace those of message_start.
func (u *anUsage) merge(o anUsage) {
	if o.InputTokens > 0 {
		u.InputTokens = o.InputTokens
	}
	if o.OutputTokens > 0 {
		u.OutputTokens = o.OutputTokens
	}
	if o.CacheCreationInputTokens > 0 {
		u.CacheCreationInputTokens = o.CacheCreationInputTokens
	}
	if o.CacheReadInputTokens > 0 {
		u.CacheReadInputTokens = o.CacheReadInputTokens
	}
}

// toUsage: Anthropic input_tokens counts only the tokens after the last cache
// breakpoint, so the cache reads and writes are added back to make
// InputTokens the whole prompt, as for the other drivers.
func (u anUsage) toUsage() Usage {
	return Usage{
		InputTokens:      u.InputTokens + u.CacheReadInputTokens + u.CacheCreationInputTokens,
		OutputTokens:     u.OutputTokens,
		CachedTokens:     u.CacheReadInputTokens,
		CacheWriteTokens: u.CacheCreationInputTokens,
	}
}

// ---- request building ----

// anthropicPrompt converts the messages: system messages become the system
// blocks, empty messages are dropped (the API rejects empty text blocks), and
// cache_control goes on the last system block and on every CacheBreakpoint
// message, at most anthropicMaxBreakpoints (the earliest ones win).
func anthropicPrompt(msgs []Message) (system []anBlock, out []anMessage) {
	eph := func() *anCache { return &anCache{Type: "ephemeral"} }
	bp := 0
	for _, m := range msgs {
		if strings.TrimSpace(m.Content) == "" {
			continue
		}
		if m.Role == RoleSystem {
			b := anBlock{Type: "text", Text: m.Content}
			if m.CacheBreakpoint && bp < anthropicMaxBreakpoints {
				b.CacheControl = eph()
				bp++
			}
			system = append(system, b)
			continue
		}
		role := "user"
		if m.Role == RoleAssistant {
			role = "assistant"
		}
		b := anBlock{Type: "text", Text: m.Content}
		if m.CacheBreakpoint && bp < anthropicMaxBreakpoints {
			b.CacheControl = eph()
			bp++
		}
		if n := len(out); n > 0 && out[n-1].Role == role {
			// Same role in a row: one message with several blocks, each keeping
			// its own cache_control.
			out[n-1].Content = append(out[n-1].Content, b)
			continue
		}
		out = append(out, anMessage{Role: role, Content: []anBlock{b}})
	}
	if n := len(system); n > 0 && system[n-1].CacheControl == nil && bp < anthropicMaxBreakpoints {
		system[n-1].CacheControl = eph()
	}
	return system, out
}

func (a *Anthropic) noTopPFor(model string) bool {
	a.adaptMu.Lock()
	defer a.adaptMu.Unlock()
	return a.noTopP[model]
}

func (a *Anthropic) setNoTopP(model string) {
	a.adaptMu.Lock()
	defer a.adaptMu.Unlock()
	if a.noTopP == nil {
		a.noTopP = map[string]bool{}
	}
	a.noTopP[model] = true
}

// messagesBody builds the /v1/messages body. With thinking enabled the
// temperature and top_p are left out (the API rejects them) and the budget is
// capped below max_tokens, which is never raised.
func (a *Anthropic) messagesBody(req Request, noTopP bool) (map[string]any, error) {
	system, msgs := anthropicPrompt(req.Messages)
	if len(msgs) == 0 {
		return nil, &APIError{Kind: ErrBadRequest, Message: "the request has no user message"}
	}
	maxTokens := req.MaxTokens
	if maxTokens <= 0 {
		maxTokens = anthropicDefaultMaxTokens
	}
	body := map[string]any{
		"model":    req.Model,
		"messages": msgs,
		"stream":   true,
	}
	if len(system) > 0 {
		body["system"] = system
	}
	// max_tokens is never raised: the packer reserved exactly MaxTokens for
	// the output. The thinking budget has to fit below it (budget_tokens <
	// max_tokens, at least anthropicMinThinking); when max_tokens leaves no
	// room for the minimum, thinking is off.
	budget, set := thinkingBudgetFor(req)
	if set && budget > 0 && maxTokens > anthropicMinThinking {
		budget = max(anthropicMinThinking, min(budget, maxTokens-1))
		body["thinking"] = map[string]any{"type": "enabled", "budget_tokens": budget}
	} else {
		if !req.OmitTemperature {
			body["temperature"] = min(max(req.Temperature, 0), 1)
		}
		if req.TopP != nil && !noTopP {
			body["top_p"] = *req.TopP
		}
	}
	body["max_tokens"] = maxTokens
	if len(req.Stop) > 0 {
		body["stop_sequences"] = req.Stop
	}
	return body, nil
}

// open sends the streaming request. Some newer models reject temperature and
// top_p together: on that 400 the request is repeated once without top_p, and
// the choice is remembered per model.
func (a *Anthropic) open(ctx context.Context, req Request, mutate func(map[string]any)) (*http.Response, error) {
	for attempt := 0; ; attempt++ {
		noTopP := a.noTopPFor(req.Model)
		body, err := a.messagesBody(req, noTopP)
		if err != nil {
			return nil, err
		}
		if mutate != nil {
			mutate(body)
		}
		hreq, err := a.c.newRequest(ctx, http.MethodPost, a.base+"/v1/messages", body)
		if err != nil {
			return nil, err
		}
		hreq.Header.Set("Accept", "text/event-stream")
		resp, err := a.c.do(hreq)
		if err == nil {
			return resp, nil
		}
		if attempt == 0 && req.TopP != nil && !noTopP && isParamRejection(err, "top_p") {
			a.setNoTopP(req.Model)
			continue
		}
		return nil, err
	}
}

// ---- Stream ----

// Stream implements Provider. thinking_delta becomes ReasoningDelta,
// text_delta becomes Delta; usage and the normalized finish reason arrive in a
// final chunk carrying the TTFT.
func (a *Anthropic) Stream(ctx context.Context, req Request) iter.Seq2[Chunk, error] {
	return a.stream(ctx, req, nil, false)
}

func anthropicFinish(stop string) string {
	switch stop {
	case "max_tokens", "model_context_window_exceeded":
		return "length"
	case "refusal":
		return "content_filter"
	case "":
		return ""
	}
	return "stop" // end_turn, stop_sequence, tool_use, pause_turn
}

// stream runs a request; with toolJSON the partial_json of the forced tool
// call is delivered as Delta.
func (a *Anthropic) stream(ctx context.Context, req Request, mutate func(map[string]any), toolJSON bool) iter.Seq2[Chunk, error] {
	return func(yield func(Chunk, error) bool) {
		start := time.Now()
		resp, err := a.open(ctx, req, mutate)
		if err != nil {
			yield(Chunk{}, err)
			return
		}
		defer resp.Body.Close()

		em := newStreamEmitter(start, yield)
		var usage anUsage
		sawUsage, sawStop := false, false
		sawEvent, err := a.c.eachEvent(ctx, resp.Body, func(ev SSEEvent, data string) (bool, error) {
			var e anEvent
			if err := json.Unmarshal([]byte(data), &e); err != nil {
				return false, &APIError{Kind: ErrUnavailable, Message: "malformed stream event"}
			}
			if e.Type == "error" || ev.Event == "error" {
				msg, code := errorMessage([]byte(data))
				return false, classify(0, msg, code, a.c.key, 0)
			}
			switch e.Type {
			case "message_start":
				if e.Message != nil {
					usage.merge(e.Message.Usage)
					sawUsage = true
				}
			case "content_block_start":
				if !em.emit(e.ContentBlock.Text, e.ContentBlock.Thinking) {
					return false, errConsumerStopped
				}
			case "content_block_delta":
				text, think := "", ""
				switch e.Delta.Type {
				case "text_delta":
					text = e.Delta.Text
				case "thinking_delta":
					think = e.Delta.Thinking
				case "input_json_delta":
					if toolJSON {
						text = e.Delta.PartialJSON
					}
				} // signature_delta and unknown deltas are ignored
				if !em.emit(text, think) {
					return false, errConsumerStopped
				}
			case "message_delta":
				if e.Usage != nil {
					usage.merge(*e.Usage)
					sawUsage = true
				}
				if w := anthropicFinish(e.Delta.StopReason); w != "" {
					em.finishWhy = w
				}
			case "message_stop":
				sawStop = true
				return true, nil
			} // ping and unknown events are ignored
			return false, nil
		})
		if err != nil {
			if !errors.Is(err, errConsumerStopped) {
				yield(Chunk{}, err)
			}
			return
		}
		if !sawEvent {
			yield(Chunk{}, &APIError{Kind: ErrEmptyResponse, Message: "the stream ended without any data"})
			return
		}
		if !sawStop && !em.first {
			yield(Chunk{}, errTruncated())
			return
		}
		if sawUsage {
			u := usage.toUsage()
			em.usage = &u
		}
		em.finish()
	}
}

// ---- Ping ----

// Ping implements Provider.
func (a *Anthropic) Ping(ctx context.Context, model string) (domain.ConnectionTest, error) {
	return pingStream(ctx, a.Stream, model)
}

// ---- Models ----

type anModelsPage struct {
	Data []struct {
		ID             string `json:"id"`
		MaxInputTokens int    `json:"max_input_tokens"`
	} `json:"data"`
	HasMore bool   `json:"has_more"`
	LastID  string `json:"last_id"`
}

// Models implements Provider: GET /v1/models, following has_more/after_id.
// The context window comes from max_input_tokens when the API gives it,
// otherwise it is 200000 for the claude family and 0 (unknown) for the rest.
func (a *Anthropic) Models(ctx context.Context) ([]domain.ModelInfo, error) {
	var out []domain.ModelInfo
	after := ""
	for range maxModelPages {
		u := a.base + "/v1/models?limit=100"
		if after != "" {
			u += "&after_id=" + url.QueryEscape(after)
		}
		var page anModelsPage
		if err := a.c.jsonCall(ctx, http.MethodGet, u, nil, &page); err != nil {
			return nil, err
		}
		for _, m := range page.Data {
			if m.ID == "" {
				continue
			}
			w := m.MaxInputTokens
			if w == 0 && strings.HasPrefix(m.ID, "claude") {
				w = anthropicClaudeWindow
			}
			out = append(out, domain.ModelInfo{ID: m.ID, ContextWindow: w})
		}
		if !page.HasMore || page.LastID == "" {
			break
		}
		after = page.LastID
	}
	return out, nil
}

// ---- CountTokens ----

// CountTokens implements TokenCounter with POST /v1/messages/count_tokens.
func (a *Anthropic) CountTokens(ctx context.Context, req Request) (int, error) {
	body, err := a.messagesBody(req, true)
	if err != nil {
		return 0, err
	}
	for _, k := range []string{"stream", "max_tokens", "temperature", "top_p", "stop_sequences"} {
		delete(body, k)
	}
	var out struct {
		InputTokens int `json:"input_tokens"`
	}
	if err := a.c.jsonCall(ctx, http.MethodPost, a.base+"/v1/messages/count_tokens", body, &out); err != nil {
		return 0, err
	}
	return out.InputTokens, nil
}

// ---- GenerateJSON ----

// GenerateJSON implements Provider with a forced tool call whose input_schema
// is the schema (no thinking: forced tool use does not allow it). One retry
// when the output is not valid JSON, so at most two calls.
func (a *Anthropic) GenerateJSON(ctx context.Context, req Request, schema JSONSchema) (json.RawMessage, Usage, error) {
	name := schema.Name
	if name == "" {
		name = "respond"
	}
	req.ReasoningEffort, req.ReasoningBudget = domain.ReasoningNone, 0
	mutate := func(body map[string]any) {
		body["tools"] = []map[string]any{{
			"name":         name,
			"description":  "Return the answer as the input of this tool.",
			"input_schema": schema.Schema,
		}}
		body["tool_choice"] = map[string]any{"type": "tool", "name": name}
	}
	var total Usage
	for range 2 {
		var (
			sb    strings.Builder
			usage Usage
		)
		for ch, err := range a.stream(ctx, req, mutate, true) {
			if err != nil {
				if errors.Is(err, ErrEmptyResponse) {
					break // counts as invalid JSON: retry
				}
				return nil, total, err
			}
			sb.WriteString(ch.Delta)
			if sb.Len() > maxJSONBody {
				return nil, total, &APIError{Kind: ErrInvalidJSON, Message: "the model output is too large"}
			}
			if ch.Usage != nil {
				usage = *ch.Usage
			}
		}
		total.add(usage)
		if doc, ok := extractJSON(sb.String()); ok {
			return doc, total, nil
		}
	}
	return nil, total, &APIError{Kind: ErrInvalidJSON, Message: "the model output is not valid JSON"}
}
