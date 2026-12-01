package llm

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"iter"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/efremropelato/soniae/internal/domain"
)

const (
	defaultGeminiBase = "https://generativelanguage.googleapis.com/v1beta"
	// geminiCacheMinTokens is the estimated size of the stable prefix above
	// which an explicit cache is created (the API minimum depends on the model).
	geminiCacheMinTokens = 4096
	geminiCacheTTL       = 600 * time.Second
	// geminiCacheMargin: an entry is not reused this close to its expiry.
	geminiCacheMargin = 30 * time.Second
	// geminiCacheRetryAfter: after a failed creation the prefix is not retried
	// for this long, so a model without caching does not pay an extra round-trip per call.
	geminiCacheRetryAfter = 5 * time.Minute
	geminiMaxCacheEntries = 32
)

// Gemini is the driver for the Gemini API (generativelanguage): thinking
// budget, JSON output with a response schema, implicit and explicit context
// caching. The key travels in the x-goog-api-key header, never in the URL.
type Gemini struct {
	base string
	c    *apiClient
	now  func() time.Time

	mu         sync.Mutex
	caches     map[string]geminiCacheEntry // by model + prefix hash
	noThinking map[string]bool             // models that reject thinkingConfig
}

type geminiCacheEntry struct {
	name    string    // "cachedContents/..."; empty for a failed creation
	expires time.Time // expiry, or when a failed creation may be retried
}

// NewGemini builds a driver for baseURL ("" for the public endpoint). A bare
// host gets the /v1beta path.
func NewGemini(baseURL, apiKey string, opts ...DriverOption) *Gemini {
	o := newDriverOpts(opts)
	g := &Gemini{base: normalizeGeminiBase(baseURL), now: o.now}
	g.c = newAPIClient(o.hc, apiKey, func(h http.Header, key string) { h.Set("x-goog-api-key", key) })
	return g
}

func normalizeGeminiBase(b string) string {
	b = strings.TrimRight(strings.TrimSpace(b), "/")
	if b == "" {
		return defaultGeminiBase
	}
	if u, err := url.Parse(b); err == nil && u.Path == "" {
		return b + "/v1beta"
	}
	return b
}

var (
	_ Provider     = (*Gemini)(nil)
	_ TokenCounter = (*Gemini)(nil)
)

// ---- wire types ----

type gemPart struct {
	Text    string `json:"text"`
	Thought bool   `json:"thought,omitempty"`
}

type gemContent struct {
	Role  string    `json:"role,omitempty"`
	Parts []gemPart `json:"parts"`
}

type gemUsage struct {
	PromptTokenCount        int `json:"promptTokenCount"`
	CandidatesTokenCount    int `json:"candidatesTokenCount"`
	ThoughtsTokenCount      int `json:"thoughtsTokenCount"`
	CachedContentTokenCount int `json:"cachedContentTokenCount"`
}

// toUsage: thinking tokens are billed as output, so they are added to
// OutputTokens (documented choice; the split is not exposed).
func (u gemUsage) toUsage() Usage {
	return Usage{
		InputTokens:  u.PromptTokenCount,
		OutputTokens: u.CandidatesTokenCount + u.ThoughtsTokenCount,
		CachedTokens: u.CachedContentTokenCount,
	}
}

type gemResponse struct {
	Candidates []struct {
		Content struct {
			Parts []gemPart `json:"parts"`
		} `json:"content"`
		FinishReason string `json:"finishReason"`
	} `json:"candidates"`
	PromptFeedback struct {
		BlockReason string `json:"blockReason"`
	} `json:"promptFeedback"`
	UsageMetadata *gemUsage       `json:"usageMetadata"`
	Error         json.RawMessage `json:"error"`
}

// ---- request building ----

type gemPlan struct {
	system     *gemContent
	contents   []gemContent
	breakpoint int // index in contents of the last CacheBreakpoint message, -1 if none
}

func planGemini(msgs []Message) gemPlan {
	p := gemPlan{breakpoint: -1}
	for _, m := range msgs {
		if strings.TrimSpace(m.Content) == "" {
			continue
		}
		if m.Role == RoleSystem {
			if p.system == nil {
				p.system = &gemContent{}
			}
			p.system.Parts = append(p.system.Parts, gemPart{Text: m.Content})
			continue
		}
		role := "user"
		if m.Role == RoleAssistant {
			role = "model"
		}
		p.contents = append(p.contents, gemContent{Role: role, Parts: []gemPart{{Text: m.Content}}})
		if m.CacheBreakpoint {
			p.breakpoint = len(p.contents) - 1
		}
	}
	return p
}

// estimateTokens is a cheap size estimate (4 bytes per token) used only to
// decide whether an explicit cache is worth creating.
func (p gemPlan) prefixTokens() int {
	n := 0
	if p.system != nil {
		for _, pt := range p.system.Parts {
			n += len(pt.Text)
		}
	}
	for _, c := range p.contents[:p.breakpoint+1] {
		for _, pt := range c.Parts {
			n += len(pt.Text)
		}
	}
	return n / 4
}

// mergeGeminiContents joins consecutive contents with the same role into one
// content with all their parts. The input is not modified.
func mergeGeminiContents(cs []gemContent) []gemContent {
	out := make([]gemContent, 0, len(cs))
	for _, c := range cs {
		if n := len(out); n > 0 && out[n-1].Role == c.Role {
			out[n-1].Parts = append(slices.Clone(out[n-1].Parts), c.Parts...)
			continue
		}
		out = append(out, c)
	}
	return out
}

func geminiModelName(model string) string { return strings.TrimPrefix(model, "models/") }

func (g *Gemini) modelURL(model, method string) string {
	return g.base + "/models/" + url.PathEscape(geminiModelName(model)) + ":" + method
}

func (g *Gemini) thinkingRejected(model string) bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.noThinking[model]
}

func (g *Gemini) setThinkingRejected(model string) {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.noThinking == nil {
		g.noThinking = map[string]bool{}
	}
	g.noThinking[model] = true
}

func (g *Gemini) generationConfig(req Request, withThinking bool) map[string]any {
	cfg := map[string]any{}
	if !req.OmitTemperature {
		cfg["temperature"] = req.Temperature
	}
	if req.TopP != nil {
		cfg["topP"] = *req.TopP
	}
	if req.MaxTokens > 0 {
		cfg["maxOutputTokens"] = req.MaxTokens
	}
	if len(req.Stop) > 0 {
		cfg["stopSequences"] = req.Stop
	}
	if withThinking {
		if budget, set := thinkingBudgetFor(req); set {
			// Thinking tokens count against maxOutputTokens: at most half of it
			// is left to the thinking, the rest is for the answer.
			if req.MaxTokens > 0 {
				budget = min(budget, req.MaxTokens/2)
			}
			cfg["thinkingConfig"] = map[string]any{"thinkingBudget": budget, "includeThoughts": budget > 0}
		}
	}
	return cfg
}

// cachedContent returns the name of an explicit cache for the stable prefix
// (system + messages up to the last CacheBreakpoint), creating it when the
// prefix is big enough. Best effort: any failure returns "" and the request
// goes out without cache.
func (g *Gemini) cachedContent(ctx context.Context, model string, p gemPlan) (name, key string) {
	if p.breakpoint < 0 || p.breakpoint+1 >= len(p.contents) || p.prefixTokens() < geminiCacheMinTokens {
		return "", ""
	}
	prefix := p.contents[:p.breakpoint+1]
	raw, err := json.Marshal(struct {
		S *gemContent
		C []gemContent
	}{p.system, prefix})
	if err != nil {
		return "", ""
	}
	sum := sha256.Sum256(append([]byte(geminiModelName(model)+"\x00"), raw...))
	key = hex.EncodeToString(sum[:])
	now := g.now()
	g.mu.Lock()
	if e, ok := g.caches[key]; ok && now.Before(e.expires) {
		g.mu.Unlock()
		return e.name, key
	}
	g.mu.Unlock()

	body := map[string]any{
		"model":    "models/" + geminiModelName(model),
		"contents": prefix,
		"ttl":      fmt.Sprintf("%ds", int(geminiCacheTTL/time.Second)),
	}
	if p.system != nil {
		body["systemInstruction"] = p.system
	}
	var out struct {
		Name string `json:"name"`
	}
	err = g.c.jsonCall(ctx, http.MethodPost, g.base+"/cachedContents", body, &out)
	if ctx.Err() != nil {
		return "", key // cancelled: not a verdict on the cache
	}
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.caches == nil || len(g.caches) >= geminiMaxCacheEntries {
		g.caches = map[string]geminiCacheEntry{}
	}
	if err != nil || out.Name == "" {
		g.caches[key] = geminiCacheEntry{expires: now.Add(geminiCacheRetryAfter)}
		return "", key
	}
	g.caches[key] = geminiCacheEntry{name: out.Name, expires: now.Add(geminiCacheTTL - geminiCacheMargin)}
	return out.Name, key
}

func (g *Gemini) dropCache(key string) {
	g.mu.Lock()
	defer g.mu.Unlock()
	delete(g.caches, key)
}

// open sends the streaming request. Failures of the optional parts never fail
// the call: a rejected cache is dropped and the request repeated without it,
// and a model that rejects thinkingConfig gets it omitted (remembered).
func (g *Gemini) open(ctx context.Context, req Request, mutate func(cfg map[string]any)) (*http.Response, error) {
	plan := planGemini(req.Messages)
	if len(plan.contents) == 0 {
		return nil, &APIError{Kind: ErrBadRequest, Message: "the request has no user message"}
	}
	useCache := true
	var lastErr error
	for range 4 {
		withThinking := !g.thinkingRejected(req.Model)
		cfg := g.generationConfig(req, withThinking)
		if mutate != nil {
			mutate(cfg)
		}
		// Adjacent same-role contents become one content with several parts:
		// the text is the same, so the implicit-cache prefix stays identical.
		body := map[string]any{"contents": mergeGeminiContents(plan.contents), "generationConfig": cfg}
		if plan.system != nil {
			body["systemInstruction"] = plan.system
		}
		cacheKey := ""
		if useCache {
			if name, key := g.cachedContent(ctx, req.Model, plan); name != "" {
				// The API forbids systemInstruction next to cachedContent: both
				// the system prompt and the prefix live in the cache.
				body["cachedContent"] = name
				body["contents"] = plan.contents[plan.breakpoint+1:]
				delete(body, "systemInstruction")
				cacheKey = key
			}
		}
		hreq, err := g.c.newRequest(ctx, http.MethodPost, g.modelURL(req.Model, "streamGenerateContent")+"?alt=sse", body)
		if err != nil {
			return nil, err
		}
		hreq.Header.Set("Accept", "text/event-stream")
		resp, err := g.c.do(hreq)
		if err == nil {
			return resp, nil
		}
		lastErr = err
		var ae *APIError
		switch {
		case cacheKey != "" && errors.As(err, &ae) && ae.Status >= 400 && ae.Status < 500 && ae.Status != http.StatusTooManyRequests && ae.Status != http.StatusUnauthorized:
			g.dropCache(cacheKey)
			useCache = false
		case withThinking && cfg["thinkingConfig"] != nil && isParamRejection(err, "thinking"):
			g.setThinkingRejected(req.Model)
		default:
			return nil, err
		}
	}
	return nil, lastErr
}

// ---- Stream ----

// Stream implements Provider. Parts flagged thought become ReasoningDelta.
// Usage metadata is cumulative: the last one is reported in the final chunk.
func (g *Gemini) Stream(ctx context.Context, req Request) iter.Seq2[Chunk, error] {
	return g.stream(ctx, req, nil)
}

// geminiFinish normalizes finishReason. blocked is true for the reasons that
// mean the content was withheld.
func geminiFinish(r string) (finish string, blocked bool) {
	switch r {
	case "", "FINISH_REASON_UNSPECIFIED":
		return "", false
	case "STOP":
		return "stop", false
	case "MAX_TOKENS":
		return "length", false
	case "SAFETY", "RECITATION", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII", "IMAGE_SAFETY":
		return "content_filter", true
	}
	return "stop", false
}

func (g *Gemini) stream(ctx context.Context, req Request, mutate func(cfg map[string]any)) iter.Seq2[Chunk, error] {
	return func(yield func(Chunk, error) bool) {
		start := time.Now()
		resp, err := g.open(ctx, req, mutate)
		if err != nil {
			yield(Chunk{}, err)
			return
		}
		defer resp.Body.Close()

		em := newStreamEmitter(start, yield)
		var usage *Usage
		sawEvent, err := g.c.eachEvent(ctx, resp.Body, func(_ SSEEvent, data string) (bool, error) {
			var r gemResponse
			if err := json.Unmarshal([]byte(data), &r); err != nil {
				return false, &APIError{Kind: ErrUnavailable, Message: "malformed stream event"}
			}
			if msg, code, ok := parseErrorField(r.Error); ok {
				return false, classify(0, msg, code, g.c.key, 0)
			}
			if b := r.PromptFeedback.BlockReason; b != "" && len(r.Candidates) == 0 {
				return false, &APIError{Kind: ErrBadRequest, Code: sanitize(b, ""), Message: "the prompt was blocked by the provider (" + sanitize(b, "") + ")"}
			}
			if r.UsageMetadata != nil {
				u := r.UsageMetadata.toUsage()
				usage = &u
				em.sawThought = em.sawThought || r.UsageMetadata.ThoughtsTokenCount > 0
			}
			for _, c := range r.Candidates {
				for _, p := range c.Content.Parts {
					text, think := p.Text, ""
					if p.Thought {
						text, think = "", p.Text
					}
					if !em.emit(text, think) {
						return false, errConsumerStopped
					}
				}
				finish, blocked := geminiFinish(c.FinishReason)
				if finish != "" {
					em.finishWhy = finish
				}
				if blocked {
					return false, &APIError{Kind: ErrBadRequest, Code: sanitize(c.FinishReason, ""), Message: "the response was blocked by the provider (" + sanitize(c.FinishReason, "") + ")"}
				}
			}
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
		if em.finishWhy == "" && !em.first {
			yield(Chunk{}, errTruncated())
			return
		}
		em.usage = usage
		em.finish()
	}
}

// ---- Ping ----

// Ping implements Provider.
func (g *Gemini) Ping(ctx context.Context, model string) (domain.ConnectionTest, error) {
	return pingStream(ctx, g.Stream, model)
}

// ---- Models ----

type gemModelsPage struct {
	Models []struct {
		Name                       string   `json:"name"`
		InputTokenLimit            int      `json:"inputTokenLimit"`
		SupportedGenerationMethods []string `json:"supportedGenerationMethods"`
	} `json:"models"`
	NextPageToken string `json:"nextPageToken"`
}

// Models implements Provider: GET models following nextPageToken, keeping the
// models that support generateContent.
func (g *Gemini) Models(ctx context.Context) ([]domain.ModelInfo, error) {
	var out []domain.ModelInfo
	token := ""
	for range maxModelPages {
		u := g.base + "/models?pageSize=100"
		if token != "" {
			u += "&pageToken=" + url.QueryEscape(token)
		}
		var page gemModelsPage
		if err := g.c.jsonCall(ctx, http.MethodGet, u, nil, &page); err != nil {
			return nil, err
		}
		for _, m := range page.Models {
			can := false
			for _, method := range m.SupportedGenerationMethods {
				can = can || method == "generateContent"
			}
			if id := geminiModelName(m.Name); can && id != "" {
				out = append(out, domain.ModelInfo{ID: id, ContextWindow: m.InputTokenLimit})
			}
		}
		if page.NextPageToken == "" {
			break
		}
		token = page.NextPageToken
	}
	return out, nil
}

// ---- CountTokens ----

// CountTokens implements TokenCounter with models/{m}:countTokens.
func (g *Gemini) CountTokens(ctx context.Context, req Request) (int, error) {
	plan := planGemini(req.Messages)
	if len(plan.contents) == 0 {
		return 0, &APIError{Kind: ErrBadRequest, Message: "the request has no user message"}
	}
	inner := map[string]any{
		"model":    "models/" + geminiModelName(req.Model),
		"contents": plan.contents,
	}
	if plan.system != nil {
		inner["systemInstruction"] = plan.system
	}
	var out struct {
		TotalTokens int `json:"totalTokens"`
	}
	err := g.c.jsonCall(ctx, http.MethodPost, g.modelURL(req.Model, "countTokens"), map[string]any{"generateContentRequest": inner}, &out)
	return out.TotalTokens, err
}

// ---- GenerateJSON ----

// stripAdditionalProperties removes additionalProperties (and $schema) at
// every level, for the older responseSchema dialect.
func stripAdditionalProperties(v any) any {
	switch t := v.(type) {
	case map[string]any:
		delete(t, "additionalProperties")
		delete(t, "$schema")
		for k, c := range t {
			t[k] = stripAdditionalProperties(c)
		}
	case []any:
		for i, c := range t {
			t[i] = stripAdditionalProperties(c)
		}
	}
	return v
}

// GenerateJSON implements Provider: responseMimeType application/json with
// responseJsonSchema (the schema as is); when the server rejects that field it
// falls back to responseSchema without additionalProperties. One retry when
// the output is not valid JSON, so at most two calls (plus the fallback call).
func (g *Gemini) GenerateJSON(ctx context.Context, req Request, schema JSONSchema) (json.RawMessage, Usage, error) {
	var total Usage
	legacy := false
	for range 2 {
		content, usage, err := g.completeJSON(ctx, req, schema, legacy)
		if err != nil && !legacy && isSchemaRejection(err) {
			legacy = true
			content, usage, err = g.completeJSON(ctx, req, schema, legacy)
		}
		if err != nil {
			return nil, total, err
		}
		total.add(usage)
		if doc, ok := extractJSON(content); ok {
			return doc, total, nil
		}
	}
	return nil, total, &APIError{Kind: ErrInvalidJSON, Message: "the model output is not valid JSON"}
}

func isSchemaRejection(err error) bool {
	var ae *APIError
	if !errors.As(err, &ae) || ae.Status != http.StatusBadRequest {
		return false
	}
	m := strings.ToLower(ae.Message)
	return strings.Contains(m, "responsejsonschema") || strings.Contains(m, "response_json_schema") ||
		strings.Contains(m, "additionalproperties") || strings.Contains(m, "unknown name")
}

func (g *Gemini) completeJSON(ctx context.Context, req Request, schema JSONSchema, legacy bool) (string, Usage, error) {
	mutate := func(cfg map[string]any) {
		cfg["responseMimeType"] = "application/json"
		if !legacy {
			cfg["responseJsonSchema"] = schema.Schema
			return
		}
		var v any
		if json.Unmarshal(schema.Schema, &v) == nil {
			cfg["responseSchema"] = stripAdditionalProperties(v)
		}
	}
	var (
		sb    strings.Builder
		usage Usage
	)
	for ch, err := range g.stream(ctx, req, mutate) {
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
