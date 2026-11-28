package llm

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"iter"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/efremropelato/soniae/internal/domain"
)

// Timeouts of the default HTTP client. There is deliberately no global
// http.Client.Timeout: streams are long. Cancellation goes through the context.
const (
	defaultDialTimeout           = 10 * time.Second
	defaultTLSHandshakeTimeout   = 10 * time.Second
	defaultResponseHeaderTimeout = 120 * time.Second // a local model may need to load first
	defaultEnrichTimeout         = 3 * time.Second
	pingTimeout                  = 30 * time.Second
	maxErrBody                   = 64 << 10
	maxJSONBody                  = 8 << 20
	enrichConcurrency            = 4
)

var defaultHTTPClient = sync.OnceValue(func() *http.Client {
	t := http.DefaultTransport.(*http.Transport).Clone()
	t.DialContext = (&net.Dialer{Timeout: defaultDialTimeout, KeepAlive: 30 * time.Second}).DialContext
	t.TLSHandshakeTimeout = defaultTLSHandshakeTimeout
	t.ResponseHeaderTimeout = defaultResponseHeaderTimeout
	return &http.Client{Transport: t}
})

// OpenAI is the driver for OpenAI-compatible endpoints (OpenAI, Ollama,
// LM Studio, llama.cpp, vLLM, OpenRouter...).
type OpenAI struct {
	base          string
	key           string
	hc            *http.Client
	enrichTimeout time.Duration
}

// OpenAIOption customizes an OpenAI driver.
type OpenAIOption func(*OpenAI)

// WithHTTPClient injects the HTTP client (tests, proxies).
func WithHTTPClient(hc *http.Client) OpenAIOption {
	return func(c *OpenAI) { c.hc = hc }
}

// WithEnrichTimeout sets the overall budget of the best-effort context-window
// discovery done by Models.
func WithEnrichTimeout(d time.Duration) OpenAIOption {
	return func(c *OpenAI) { c.enrichTimeout = d }
}

// NewOpenAI builds a driver for baseURL (for example
// "http://localhost:11434/v1"). An empty apiKey sends no Authorization header.
func NewOpenAI(baseURL, apiKey string, opts ...OpenAIOption) *OpenAI {
	c := &OpenAI{
		base:          strings.TrimRight(strings.TrimSpace(baseURL), "/"),
		key:           apiKey,
		enrichTimeout: defaultEnrichTimeout,
	}
	for _, o := range opts {
		o(c)
	}
	if c.hc == nil {
		c.hc = defaultHTTPClient()
	}
	return c
}

var _ Provider = (*OpenAI)(nil)

// ---- wire types ----

type oaUsage struct {
	PromptTokens        int `json:"prompt_tokens"`
	CompletionTokens    int `json:"completion_tokens"`
	PromptTokensDetails *struct {
		CachedTokens int `json:"cached_tokens"`
	} `json:"prompt_tokens_details"`
}

func (u *oaUsage) toUsage() Usage {
	out := Usage{InputTokens: u.PromptTokens, OutputTokens: u.CompletionTokens}
	if u.PromptTokensDetails != nil {
		out.CachedTokens = u.PromptTokensDetails.CachedTokens
	}
	return out
}

type oaStreamChunk struct {
	Choices []struct {
		Delta struct {
			Content          string `json:"content"`
			ReasoningContent string `json:"reasoning_content"`
			Reasoning        string `json:"reasoning"`
		} `json:"delta"`
	} `json:"choices"`
	Usage *oaUsage        `json:"usage"`
	Error json.RawMessage `json:"error"`
}

type oaCompletion struct {
	Choices []struct {
		Message struct {
			Content string `json:"content"`
		} `json:"message"`
	} `json:"choices"`
	Usage *oaUsage        `json:"usage"`
	Error json.RawMessage `json:"error"`
}

// ---- HTTP plumbing ----

func (c *OpenAI) chatBody(req Request, stream bool) map[string]any {
	m := map[string]any{
		"model":       req.Model,
		"messages":    req.Messages,
		"temperature": req.Temperature,
		"stream":      stream,
	}
	if stream {
		m["stream_options"] = map[string]any{"include_usage": true}
	}
	if req.TopP != nil {
		m["top_p"] = *req.TopP
	}
	if req.MaxTokens > 0 {
		m["max_tokens"] = req.MaxTokens
	}
	if req.ReasoningEffort != "" {
		m["reasoning_effort"] = req.ReasoningEffort
	}
	if len(req.Stop) > 0 {
		m["stop"] = req.Stop
	}
	return m
}

func (c *OpenAI) newRequest(ctx context.Context, method, url string, body any) (*http.Request, error) {
	var r io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			return nil, fmt.Errorf("encode request: %w", err)
		}
		r = bytes.NewReader(b)
	}
	req, err := http.NewRequestWithContext(ctx, method, url, r)
	if err != nil {
		return nil, &APIError{Kind: ErrBadRequest, Message: sanitize(err.Error(), c.key)}
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if c.key != "" {
		req.Header.Set("Authorization", "Bearer "+c.key)
	}
	return req, nil
}

// do sends req and returns the response only for 2xx; other statuses become
// typed errors with the body sanitized.
func (c *OpenAI) do(req *http.Request) (*http.Response, error) {
	resp, err := c.hc.Do(req)
	if err != nil {
		return nil, c.transportErr(req.Context(), err)
	}
	if resp.StatusCode/100 == 2 {
		return resp, nil
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, maxErrBody))
	msg, code := errorMessage(body)
	return nil, classify(resp.StatusCode, msg, code, c.key, parseRetryAfter(resp.Header.Get("Retry-After")))
}

func (c *OpenAI) transportErr(ctx context.Context, err error) error {
	if cerr := ctx.Err(); cerr != nil {
		return cerr
	}
	return &APIError{Kind: ErrUnavailable, Message: sanitize(err.Error(), c.key)}
}

// ---- Stream ----

// Stream implements Provider. Reasoning comes from delta.reasoning_content,
// delta.reasoning and inline <think> tags; usage (when sent) arrives in a final
// chunk carrying the TTFT.
func (c *OpenAI) Stream(ctx context.Context, req Request) iter.Seq2[Chunk, error] {
	return func(yield func(Chunk, error) bool) {
		start := time.Now()
		hreq, err := c.newRequest(ctx, http.MethodPost, c.base+"/chat/completions", c.chatBody(req, true))
		if err != nil {
			yield(Chunk{}, err)
			return
		}
		hreq.Header.Set("Accept", "text/event-stream")
		resp, err := c.do(hreq)
		if err != nil {
			yield(Chunk{}, err)
			return
		}
		defer resp.Body.Close()

		sr := newSSEReader(resp.Body)
		var (
			tp    thinkParser
			usage *Usage
			ttft  time.Duration
			first = true
		)
		emit := func(text, reasoning string) bool {
			if text == "" && reasoning == "" {
				return true
			}
			if first {
				ttft = time.Since(start)
				first = false
			}
			return yield(Chunk{Delta: text, ReasoningDelta: reasoning}, nil)
		}
	loop:
		for {
			ev, err := sr.Next(ctx)
			if err != nil {
				if errors.Is(err, io.EOF) {
					break loop
				}
				yield(Chunk{}, c.transportErr(ctx, err))
				return
			}
			data := strings.TrimSpace(ev.Data)
			if data == "" {
				continue
			}
			if data == "[DONE]" {
				break loop
			}
			if ev.Event == "error" {
				msg, code := errorMessage([]byte(data))
				yield(Chunk{}, classify(0, msg, code, c.key, 0))
				return
			}
			var pc oaStreamChunk
			if err := json.Unmarshal([]byte(data), &pc); err != nil {
				yield(Chunk{}, &APIError{Kind: ErrUnavailable, Message: "malformed stream event"})
				return
			}
			if msg, code, ok := parseErrorField(pc.Error); ok {
				yield(Chunk{}, classify(0, msg, code, c.key, 0))
				return
			}
			if pc.Usage != nil {
				u := pc.Usage.toUsage()
				usage = &u
			}
			for _, ch := range pc.Choices {
				text, think := tp.feed(ch.Delta.Content)
				reasoning := ch.Delta.ReasoningContent + ch.Delta.Reasoning + think
				if !emit(text, reasoning) {
					return
				}
			}
		}
		if text, think := tp.flush(); !emit(text, think) {
			return
		}
		if usage != nil {
			usage.TTFT = ttft
			yield(Chunk{Usage: usage}, nil)
		}
	}
}

// ---- Ping ----

// Ping implements Provider.
func (c *OpenAI) Ping(ctx context.Context, model string) (domain.ConnectionTest, error) {
	ctx, cancel := context.WithTimeout(ctx, pingTimeout)
	defer cancel()
	start := time.Now()
	req := Request{
		Model:     model,
		Messages:  []Message{{Role: RoleUser, Content: "Reply with one word."}},
		MaxTokens: 8,
	}
	for ch, err := range c.Stream(ctx, req) {
		if err != nil {
			if parent := ctx.Err(); parent != nil && !errors.Is(parent, context.DeadlineExceeded) {
				return domain.ConnectionTest{}, parent
			}
			return domain.ConnectionTest{Error: pingMessage(err)}, nil
		}
		if ch.Delta != "" || ch.ReasoningDelta != "" {
			return domain.ConnectionTest{OK: true, TTFTMs: time.Since(start).Milliseconds()}, nil
		}
	}
	return domain.ConnectionTest{Error: "the model returned no tokens"}, nil
}

func pingMessage(err error) string {
	if errors.Is(err, context.DeadlineExceeded) {
		return "timed out waiting for the first token"
	}
	var ae *APIError
	if errors.As(err, &ae) {
		return ae.Error()
	}
	return sanitize(err.Error(), "")
}

// ---- Models ----

type oaModelsList struct {
	Data   []oaModel `json:"data"`
	Models []oaModel `json:"models"`
}

// oaModel tolerates the context fields several servers add to /models:
// OpenRouter (context_length), vLLM (max_model_len), LM Studio (max_context_length).
type oaModel struct {
	ID               string `json:"id"`
	Name             string `json:"name"`
	ContextLength    int    `json:"context_length"`
	MaxModelLen      int    `json:"max_model_len"`
	MaxContextLength int    `json:"max_context_length"`
}

func (m oaModel) window() int {
	return max(m.ContextLength, m.MaxModelLen, m.MaxContextLength)
}

// Models implements Provider. The context window is best-effort (ADR 0009):
// it comes from /models when the server exposes it, otherwise from the LM
// Studio or Ollama native endpoints. Enrichment never fails the call.
func (c *OpenAI) Models(ctx context.Context) ([]domain.ModelInfo, error) {
	req, err := c.newRequest(ctx, http.MethodGet, c.base+"/models", nil)
	if err != nil {
		return nil, err
	}
	resp, err := c.do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	var list oaModelsList
	if err := json.NewDecoder(io.LimitReader(resp.Body, maxJSONBody)).Decode(&list); err != nil {
		return nil, &APIError{Kind: ErrUnavailable, Message: "malformed model list"}
	}
	raw := list.Data
	if len(raw) == 0 {
		raw = list.Models
	}
	out := make([]domain.ModelInfo, 0, len(raw))
	for _, m := range raw {
		id := m.ID
		if id == "" {
			id = m.Name
		}
		if id == "" {
			continue
		}
		out = append(out, domain.ModelInfo{ID: id, ContextWindow: m.window()})
	}
	c.enrich(ctx, out)
	return out, nil
}

// rootURL is the base URL without the /v1 suffix.
func (c *OpenAI) rootURL() string {
	return strings.TrimSuffix(c.base, "/v1")
}

// enrich fills the missing context windows. It tries LM Studio first (one
// call for all models), then Ollama (one call per model, bounded concurrency).
// Every failure is ignored.
func (c *OpenAI) enrich(ctx context.Context, models []domain.ModelInfo) {
	missing := false
	for _, m := range models {
		if m.ContextWindow == 0 {
			missing = true
			break
		}
	}
	if !missing || len(models) == 0 {
		return
	}
	ctx, cancel := context.WithTimeout(ctx, c.enrichTimeout)
	defer cancel()

	if windows := c.lmStudioWindows(ctx); len(windows) > 0 {
		for i := range models {
			if models[i].ContextWindow == 0 {
				models[i].ContextWindow = windows[models[i].ID]
			}
		}
		return
	}
	// Probe Ollama with the first model: if it answers nothing, this is not Ollama.
	var todo []int
	for i := range models {
		if models[i].ContextWindow == 0 {
			todo = append(todo, i)
		}
	}
	w := c.ollamaWindow(ctx, models[todo[0]].ID)
	if w == 0 {
		return
	}
	models[todo[0]].ContextWindow = w
	var wg sync.WaitGroup
	sem := make(chan struct{}, enrichConcurrency)
	for _, i := range todo[1:] {
		wg.Add(1)
		sem <- struct{}{}
		go func() {
			defer wg.Done()
			defer func() { <-sem }()
			models[i].ContextWindow = c.ollamaWindow(ctx, models[i].ID)
		}()
	}
	wg.Wait()
}

// lmStudioWindows reads GET {root}/api/v0/models. Format (LM Studio REST API):
// {"data":[{"id":"...","max_context_length":4096,"loaded_context_length":...}]}.
func (c *OpenAI) lmStudioWindows(ctx context.Context) map[string]int {
	req, err := c.newRequest(ctx, http.MethodGet, c.rootURL()+"/api/v0/models", nil)
	if err != nil {
		return nil
	}
	resp, err := c.do(req)
	if err != nil {
		return nil
	}
	defer resp.Body.Close()
	var list oaModelsList
	if json.NewDecoder(io.LimitReader(resp.Body, maxJSONBody)).Decode(&list) != nil {
		return nil
	}
	out := map[string]int{}
	for _, m := range list.Data {
		if w := m.window(); m.ID != "" && w > 0 {
			out[m.ID] = w
		}
	}
	return out
}

// ollamaWindow reads POST {root}/api/show. Format (Ollama API):
// {"model_info":{"general.architecture":"llama","llama.context_length":8192,...}}.
func (c *OpenAI) ollamaWindow(ctx context.Context, id string) int {
	req, err := c.newRequest(ctx, http.MethodPost, c.rootURL()+"/api/show", map[string]string{"model": id})
	if err != nil {
		return 0
	}
	resp, err := c.do(req)
	if err != nil {
		return 0
	}
	defer resp.Body.Close()
	var show struct {
		ModelInfo map[string]any `json:"model_info"`
	}
	if json.NewDecoder(io.LimitReader(resp.Body, maxJSONBody)).Decode(&show) != nil {
		return 0
	}
	num := func(k string) int {
		if f, ok := show.ModelInfo[k].(float64); ok && f > 0 {
			return int(f)
		}
		return 0
	}
	if arch, ok := show.ModelInfo["general.architecture"].(string); ok {
		if w := num(arch + ".context_length"); w > 0 {
			return w
		}
	}
	for k := range show.ModelInfo {
		if strings.HasSuffix(k, ".context_length") {
			if w := num(k); w > 0 {
				return w
			}
		}
	}
	return 0
}

// ---- GenerateJSON ----

type jsonMode int

const (
	jsonModeSchema jsonMode = iota
	jsonModeObject
)

// GenerateJSON implements Provider: json_schema first, json_object with the
// schema in the system prompt when the server rejects response_format, and at
// most one retry when the output is not valid JSON.
func (c *OpenAI) GenerateJSON(ctx context.Context, req Request, schema JSONSchema) (json.RawMessage, Usage, error) {
	var total Usage
	mode := jsonModeSchema
	for attempt := 0; attempt < 2; attempt++ {
		content, usage, err := c.completeJSON(ctx, req, schema, mode)
		if err != nil && mode == jsonModeSchema && isFormatRejection(err) {
			mode = jsonModeObject
			content, usage, err = c.completeJSON(ctx, req, schema, mode)
		}
		if err != nil {
			return nil, total, err
		}
		total.InputTokens += usage.InputTokens
		total.OutputTokens += usage.OutputTokens
		total.CachedTokens += usage.CachedTokens
		if doc, ok := extractJSON(content); ok {
			return doc, total, nil
		}
	}
	return nil, total, &APIError{Kind: ErrInvalidJSON, Message: "the model output is not valid JSON"}
}

func isFormatRejection(err error) bool {
	var ae *APIError
	if !errors.As(err, &ae) || ae.Status != http.StatusBadRequest {
		return false
	}
	m := strings.ToLower(ae.Message)
	return strings.Contains(m, "response_format") || strings.Contains(m, "json_schema") || strings.Contains(m, "json schema")
}

func (c *OpenAI) completeJSON(ctx context.Context, req Request, schema JSONSchema, mode jsonMode) (string, Usage, error) {
	body := c.chatBody(req, false)
	switch mode {
	case jsonModeSchema:
		body["response_format"] = map[string]any{
			"type": "json_schema",
			"json_schema": map[string]any{
				"name":   schema.Name,
				"schema": schema.Schema,
				"strict": true,
			},
		}
	default:
		body["response_format"] = map[string]any{"type": "json_object"}
		instr := Message{Role: RoleSystem, Content: "Reply with a single JSON object that conforms to this JSON Schema, with no text outside the JSON:\n" + string(schema.Schema)}
		body["messages"] = append([]Message{instr}, req.Messages...)
	}
	hreq, err := c.newRequest(ctx, http.MethodPost, c.base+"/chat/completions", body)
	if err != nil {
		return "", Usage{}, err
	}
	resp, err := c.do(hreq)
	if err != nil {
		return "", Usage{}, err
	}
	defer resp.Body.Close()
	var comp oaCompletion
	if err := json.NewDecoder(io.LimitReader(resp.Body, maxJSONBody)).Decode(&comp); err != nil {
		return "", Usage{}, &APIError{Kind: ErrUnavailable, Message: "malformed completion"}
	}
	if msg, code, ok := parseErrorField(comp.Error); ok {
		return "", Usage{}, classify(0, msg, code, c.key, 0)
	}
	var usage Usage
	if comp.Usage != nil {
		usage = comp.Usage.toUsage()
	}
	if len(comp.Choices) == 0 {
		return "", usage, nil
	}
	return comp.Choices[0].Message.Content, usage, nil
}

// extractJSON cleans model output (think sections, code fences, surrounding
// prose) and reports whether it is valid JSON.
func extractJSON(s string) (json.RawMessage, bool) {
	s = strings.TrimSpace(stripThink(s))
	if strings.HasPrefix(s, "```") {
		if nl := strings.IndexByte(s, '\n'); nl >= 0 {
			s = s[nl+1:]
		}
		s = strings.TrimSpace(strings.TrimSuffix(strings.TrimSpace(s), "```"))
	}
	if json.Valid([]byte(s)) {
		return json.RawMessage(s), true
	}
	i, j := strings.IndexAny(s, "{["), strings.LastIndexAny(s, "}]")
	if i >= 0 && j > i && json.Valid([]byte(s[i:j+1])) {
		return json.RawMessage(s[i : j+1]), true
	}
	return nil, false
}
