package llm

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"iter"
	"mime"
	"net"
	"net/http"
	"net/url"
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

// maxRedirects bounds the redirects followed for one request.
const maxRedirects = 3

var errRedirectRefused = errors.New("redirect refused")

// checkRedirect follows only redirects that stay on the origin (scheme, host,
// port) of the original request, so a hostile or misconfigured server cannot
// bounce the API key or the manuscript to another endpoint.
func checkRedirect(req *http.Request, via []*http.Request) error {
	if len(via) > maxRedirects || req.URL.User != nil || !sameOrigin(via[0].URL, req.URL) {
		return errRedirectRefused
	}
	return nil
}

func sameOrigin(a, b *url.URL) bool {
	port := func(u *url.URL) string {
		if p := u.Port(); p != "" {
			return p
		}
		if strings.EqualFold(u.Scheme, "https") {
			return "443"
		}
		return "80"
	}
	return strings.EqualFold(a.Scheme, b.Scheme) && strings.EqualFold(a.Hostname(), b.Hostname()) && port(a) == port(b)
}

func newDefaultHTTPClient(headerTimeout time.Duration) *http.Client {
	t := http.DefaultTransport.(*http.Transport).Clone()
	t.DialContext = (&net.Dialer{Timeout: defaultDialTimeout, KeepAlive: 30 * time.Second}).DialContext
	t.TLSHandshakeTimeout = defaultTLSHandshakeTimeout
	t.ResponseHeaderTimeout = headerTimeout
	return &http.Client{Transport: t, CheckRedirect: checkRedirect}
}

var defaultHTTPClient = sync.OnceValue(func() *http.Client {
	return newDefaultHTTPClient(defaultResponseHeaderTimeout)
})

// OpenAI is the driver for OpenAI-compatible endpoints (OpenAI, Ollama,
// LM Studio, llama.cpp, vLLM, OpenRouter...).
type OpenAI struct {
	base          string
	key           string
	hc            *http.Client
	enrichTimeout time.Duration
	headerTimeout time.Duration

	adaptMu sync.Mutex
	adapt   map[string]adaptation // per model, see open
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

// WithResponseHeaderTimeout sets how long the default HTTP client waits for
// the response headers. With streaming the headers arrive with the first
// byte, so this bounds the time to first byte (for example a model loading).
// It does not apply to an injected HTTP client.
func WithResponseHeaderTimeout(d time.Duration) OpenAIOption {
	return func(c *OpenAI) { c.headerTimeout = d }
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
	switch {
	case c.hc == nil && c.headerTimeout > 0 && c.headerTimeout != defaultResponseHeaderTimeout:
		c.hc = newDefaultHTTPClient(c.headerTimeout)
	case c.hc == nil:
		c.hc = defaultHTTPClient()
	case c.hc.CheckRedirect == nil:
		// Copy so the caller's client is left untouched.
		cp := *c.hc
		cp.CheckRedirect = checkRedirect
		c.hc = &cp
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
		FinishReason string `json:"finish_reason"`
	} `json:"choices"`
	Usage *oaUsage        `json:"usage"`
	Error json.RawMessage `json:"error"`
}

type oaCompletion struct {
	Choices []struct {
		Message struct {
			Content          string `json:"content"`
			ReasoningContent string `json:"reasoning_content"`
			Reasoning        string `json:"reasoning"`
		} `json:"message"`
		FinishReason string `json:"finish_reason"`
	} `json:"choices"`
	Usage *oaUsage        `json:"usage"`
	Error json.RawMessage `json:"error"`
}

// ---- HTTP plumbing ----

// adaptation records the parameter substitutions a model asked for.
type adaptation struct {
	maxCompletionTokens bool // send max_completion_tokens instead of max_tokens
	noTemperature       bool // leave temperature out
	noReasoningEffort   bool // leave reasoning_effort out
}

func (c *OpenAI) adaptationFor(model string) adaptation {
	c.adaptMu.Lock()
	defer c.adaptMu.Unlock()
	return c.adapt[model]
}

func (c *OpenAI) adaptModel(model string, f func(*adaptation)) {
	c.adaptMu.Lock()
	defer c.adaptMu.Unlock()
	if c.adapt == nil {
		c.adapt = map[string]adaptation{}
	}
	a := c.adapt[model]
	f(&a)
	c.adapt[model] = a
}

// rejectsParam reports whether err is a 400/422 saying that param (or one of
// the extra hints) is not supported by the model.
func rejectsParam(err error, param string, hints ...string) bool {
	var ae *APIError
	if !errors.As(err, &ae) || (ae.Status != http.StatusBadRequest && ae.Status != http.StatusUnprocessableEntity) {
		return false
	}
	text := strings.ToLower(ae.Message + " " + ae.Code)
	for _, h := range hints {
		if strings.Contains(text, h) {
			return true
		}
	}
	if !strings.Contains(text, param) {
		return false
	}
	for _, k := range []string{"unsupported", "not supported", "does not support", "deprecated"} {
		if strings.Contains(text, k) {
			return true
		}
	}
	return false
}

// rejectsReasoningEffort reports whether err is a 400/422 complaining about
// the reasoning_effort parameter or its value.
func rejectsReasoningEffort(err error) bool {
	var ae *APIError
	if !errors.As(err, &ae) || (ae.Status != http.StatusBadRequest && ae.Status != http.StatusUnprocessableEntity) {
		return false
	}
	text := strings.ToLower(ae.Message + " " + ae.Code)
	if !strings.Contains(text, "reasoning_effort") && !strings.Contains(text, "reasoning effort") {
		return false
	}
	for _, k := range []string{"unsupported", "not supported", "does not support", "unknown", "unrecognized", "invalid", "supported values", "not allowed", "must be one of"} {
		if strings.Contains(text, k) {
			return true
		}
	}
	return false
}

// chatBody builds a streaming chat request.
func (c *OpenAI) chatBody(req Request, ad adaptation) map[string]any {
	m := map[string]any{
		"model":          req.Model,
		"messages":       req.Messages,
		"stream":         true,
		"stream_options": map[string]any{"include_usage": true},
	}
	if !req.OmitTemperature && !ad.noTemperature {
		m["temperature"] = req.Temperature
	}
	if req.TopP != nil {
		m["top_p"] = *req.TopP
	}
	if req.MaxTokens > 0 {
		if ad.maxCompletionTokens {
			m["max_completion_tokens"] = req.MaxTokens
		} else {
			m["max_tokens"] = req.MaxTokens
		}
	}
	if req.ReasoningEffort != "" && !ad.noReasoningEffort {
		m["reasoning_effort"] = req.ReasoningEffort
	}
	if len(req.Stop) > 0 {
		m["stop"] = req.Stop
	}
	return m
}

// open sends the streaming chat request. Newer OpenAI models reject max_tokens
// (they want max_completion_tokens) or any temperature other than the default:
// on such a 400 the request is repeated once per parameter with the
// substitution (or, for reasoning_effort, the omission), which is remembered per model so later calls skip the
// round-trip.
func (c *OpenAI) open(ctx context.Context, req Request, mutate func(map[string]any)) (*http.Response, error) {
	var lastErr error
	for range 4 {
		ad := c.adaptationFor(req.Model)
		body := c.chatBody(req, ad)
		if mutate != nil {
			mutate(body)
		}
		hreq, err := c.newRequest(ctx, http.MethodPost, c.base+"/chat/completions", body)
		if err != nil {
			return nil, err
		}
		hreq.Header.Set("Accept", "text/event-stream")
		resp, err := c.do(hreq)
		if err == nil {
			return resp, nil
		}
		lastErr = err
		switch {
		case req.MaxTokens > 0 && !ad.maxCompletionTokens && rejectsParam(err, "max_tokens", "max_completion_tokens"):
			c.adaptModel(req.Model, func(a *adaptation) { a.maxCompletionTokens = true })
		case !req.OmitTemperature && !ad.noTemperature && rejectsParam(err, "temperature"):
			c.adaptModel(req.Model, func(a *adaptation) { a.noTemperature = true })
		case req.ReasoningEffort != "" && !ad.noReasoningEffort && rejectsReasoningEffort(err):
			c.adaptModel(req.Model, func(a *adaptation) { a.noReasoningEffort = true })
		default:
			return nil, err
		}
	}
	return nil, lastErr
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
	if errors.Is(err, errRedirectRefused) {
		return &APIError{Kind: ErrUnavailable, Message: "the server redirected the request to another address (or too many times); the redirect was not followed"}
	}
	var ae *APIError
	if errors.As(err, &ae) {
		return ae
	}
	return &APIError{Kind: ErrUnavailable, Message: sanitize(err.Error(), c.key)}
}

// ---- Stream ----

// Stream implements Provider. Reasoning comes from delta.reasoning_content,
// delta.reasoning and inline <think> tags; usage (when sent) arrives in a final
// chunk carrying the TTFT. A 200 answer that is not an event stream is read as
// a plain completion; an answer without any content is ErrEmptyResponse.
func (c *OpenAI) Stream(ctx context.Context, req Request) iter.Seq2[Chunk, error] {
	return c.stream(ctx, req, nil)
}

func isEventStream(contentType string) bool {
	mt, _, err := mime.ParseMediaType(contentType)
	return err == nil && mt == "text/event-stream"
}

// looksLikeJSONObject peeks at the first non-space byte without consuming it.
func looksLikeJSONObject(br *bufio.Reader) bool {
	for i := 0; ; i++ {
		b, err := br.Peek(i + 1)
		if err != nil {
			return false
		}
		switch b[i] {
		case ' ', '\t', '\r', '\n':
			continue
		case '{':
			return true
		default:
			return false
		}
	}
}

var errEmptyStream = &APIError{Kind: ErrEmptyResponse, Message: "the model returned no content"}

func (c *OpenAI) stream(ctx context.Context, req Request, mutate func(map[string]any)) iter.Seq2[Chunk, error] {
	return func(yield func(Chunk, error) bool) {
		start := time.Now()
		resp, err := c.open(ctx, req, mutate)
		if err != nil {
			yield(Chunk{}, err)
			return
		}
		defer resp.Body.Close()

		br := bufio.NewReaderSize(resp.Body, 32<<10)
		var (
			tp         thinkParser
			usage      *Usage
			ttft       time.Duration
			first      = true
			finishWhy  string
			sawText    bool
			sawThought bool
		)
		emit := func(text, reasoning string) bool {
			if text == "" && reasoning == "" {
				return true
			}
			if first {
				ttft = time.Since(start)
				first = false
			}
			sawText = sawText || strings.TrimSpace(text) != ""
			sawThought = sawThought || reasoning != ""
			return yield(Chunk{Delta: text, ReasoningDelta: reasoning}, nil)
		}
		finish := func() {
			if text, think := tp.flush(); !emit(text, think) {
				return
			}
			if finishWhy == "length" && !sawText && sawThought {
				yield(Chunk{}, &APIError{Kind: ErrReasoningExhausted})
				return
			}
			if usage != nil {
				usage.TTFT = ttft
			}
			if usage != nil || finishWhy != "" {
				yield(Chunk{Usage: usage, FinishReason: finishWhy}, nil)
			}
		}

		if !isEventStream(resp.Header.Get("Content-Type")) && looksLikeJSONObject(br) {
			var comp oaCompletion
			if err := json.NewDecoder(io.LimitReader(br, maxJSONBody)).Decode(&comp); err != nil {
				if cerr := ctx.Err(); cerr != nil {
					yield(Chunk{}, cerr)
					return
				}
				yield(Chunk{}, &APIError{Kind: ErrUnavailable, Message: "malformed completion"})
				return
			}
			if msg, code, ok := parseErrorField(comp.Error); ok {
				yield(Chunk{}, classify(0, msg, code, c.key, 0))
				return
			}
			if comp.Usage != nil {
				u := comp.Usage.toUsage()
				usage = &u
			}
			got := false
			for _, ch := range comp.Choices {
				text, think := tp.feed(ch.Message.Content)
				reasoning := ch.Message.ReasoningContent + ch.Message.Reasoning + think
				got = got || ch.Message.Content != "" || reasoning != ""
				if ch.FinishReason != "" {
					finishWhy = ch.FinishReason
				}
				if !emit(text, reasoning) {
					return
				}
			}
			if !got {
				yield(Chunk{}, errEmptyStream)
				return
			}
			finish()
			return
		}

		sr := newSSEReader(br)
		sawEvent := false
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
			sawEvent = true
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
				if ch.FinishReason != "" {
					finishWhy = ch.FinishReason
				}
				if !emit(text, reasoning) {
					return
				}
			}
		}
		if !sawEvent {
			yield(Chunk{}, &APIError{Kind: ErrEmptyResponse, Message: "the stream ended without any data"})
			return
		}
		finish()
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
		// Some models only accept the default temperature: a ping has no use for it.
		OmitTemperature: true,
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

// completeJSON streams the answer and accumulates the content; reasoning is
// dropped. Streaming keeps cancellation immediate and limits the response
// header timeout to the time to first byte.
func (c *OpenAI) completeJSON(ctx context.Context, req Request, schema JSONSchema, mode jsonMode) (string, Usage, error) {
	mutate := func(body map[string]any) {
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
	}
	var (
		sb    strings.Builder
		usage Usage
	)
	for ch, err := range c.stream(ctx, req, mutate) {
		if err != nil {
			if errors.Is(err, ErrEmptyResponse) {
				return "", usage, nil // counts as invalid JSON: the caller retries
			}
			return "", Usage{}, err
		}
		sb.WriteString(ch.Delta)
		if sb.Len() > maxJSONBody {
			return "", Usage{}, &APIError{Kind: ErrInvalidJSON, Message: "the model output is too large"}
		}
		if ch.Usage != nil {
			usage = *ch.Usage
		}
	}
	return sb.String(), usage, nil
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
