package llm

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"iter"
	"net/http"
	"strings"
	"time"

	"github.com/efremropelato/soniae/internal/domain"
)

// Helpers shared by the Anthropic and Gemini drivers. The OpenAI driver keeps
// its own plumbing because of its parameter adaptations (ADR 0012).

// apiClient is the HTTP plumbing of a driver: same-origin redirects only,
// typed errors with the key redacted, authentication through a header.
type apiClient struct {
	key  string
	hc   *http.Client
	auth func(h http.Header, key string)
}

func newAPIClient(hc *http.Client, key string, auth func(http.Header, string)) *apiClient {
	switch {
	case hc == nil:
		hc = defaultHTTPClient()
	case hc.CheckRedirect == nil:
		cp := *hc // leave the caller's client untouched
		cp.CheckRedirect = checkRedirect
		hc = &cp
	}
	return &apiClient{key: key, hc: hc, auth: auth}
}

func (c *apiClient) newRequest(ctx context.Context, method, url string, body any) (*http.Request, error) {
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
	if c.key != "" && c.auth != nil {
		c.auth(req.Header, c.key)
	}
	return req, nil
}

// do returns the response only for 2xx; other statuses become typed errors.
func (c *apiClient) do(req *http.Request) (*http.Response, error) {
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

func (c *apiClient) transportErr(ctx context.Context, err error) error {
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

// jsonCall sends body (nil for GET) and decodes the 2xx answer into out.
func (c *apiClient) jsonCall(ctx context.Context, method, url string, body, out any) error {
	req, err := c.newRequest(ctx, method, url, body)
	if err != nil {
		return err
	}
	resp, err := c.do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if err := json.NewDecoder(io.LimitReader(resp.Body, maxJSONBody)).Decode(out); err != nil {
		if cerr := ctx.Err(); cerr != nil {
			return cerr
		}
		return &APIError{Kind: ErrUnavailable, Message: "malformed response"}
	}
	return nil
}

// errConsumerStopped ends an event loop when the iterator consumer broke out.
var errConsumerStopped = errors.New("consumer stopped")

// eachEvent feeds every non-empty SSE event to fn until the stream ends, fn
// returns done=true, or an error occurs. It reports whether any event arrived.
// Read errors are classified; errors from fn pass through unchanged.
func (c *apiClient) eachEvent(ctx context.Context, body io.Reader, fn func(ev SSEEvent, data string) (done bool, err error)) (sawEvent bool, err error) {
	sr := newSSEReader(body)
	for {
		ev, err := sr.Next(ctx)
		if err != nil {
			if errors.Is(err, io.EOF) {
				return sawEvent, nil
			}
			return sawEvent, c.transportErr(ctx, err)
		}
		data := strings.TrimSpace(ev.Data)
		if data == "" {
			continue
		}
		sawEvent = true
		done, err := fn(ev, data)
		if err != nil || done {
			return sawEvent, err
		}
	}
}

// streamEmitter turns provider events into chunks: TTFT on the first delta,
// the final usage/finish chunk, and the reasoning-exhausted / empty checks.
type streamEmitter struct {
	start      time.Time
	yield      func(Chunk, error) bool
	first      bool
	ttft       time.Duration
	sawText    bool
	sawThought bool
	usage      *Usage
	finishWhy  string
}

func newStreamEmitter(start time.Time, yield func(Chunk, error) bool) *streamEmitter {
	return &streamEmitter{start: start, yield: yield, first: true}
}

func (e *streamEmitter) emit(text, reasoning string) bool {
	if text == "" && reasoning == "" {
		return true
	}
	if e.first {
		e.ttft = time.Since(e.start)
		e.first = false
	}
	e.sawText = e.sawText || strings.TrimSpace(text) != ""
	e.sawThought = e.sawThought || reasoning != ""
	return e.yield(Chunk{Delta: text, ReasoningDelta: reasoning}, nil)
}

func (e *streamEmitter) finish() {
	if e.finishWhy == "length" && !e.sawText && e.sawThought {
		e.yield(Chunk{}, &APIError{Kind: ErrReasoningExhausted})
		return
	}
	if e.first {
		e.yield(Chunk{}, errEmptyStream)
		return
	}
	if e.usage != nil {
		e.usage.TTFT = e.ttft
	}
	if e.usage != nil || e.finishWhy != "" {
		e.yield(Chunk{Usage: e.usage, FinishReason: e.finishWhy}, nil)
	}
}

func (u *Usage) add(o Usage) {
	u.InputTokens += o.InputTokens
	u.OutputTokens += o.OutputTokens
	u.CachedTokens += o.CachedTokens
	u.CacheWriteTokens += o.CacheWriteTokens
}

// pingStream is the connection test shared by the drivers: a minimal stream
// (max 8 tokens) closed at the first delta, reporting the TTFT.
func pingStream(ctx context.Context, stream func(context.Context, Request) iter.Seq2[Chunk, error], model string) (domain.ConnectionTest, error) {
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
	for ch, err := range stream(ctx, req) {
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

// Token budgets an effort level stands for, for providers that want a budget.
const (
	effortBudgetMinimal = 1024
	effortBudgetLow     = 2048
	effortBudgetMedium  = 8192
	effortBudgetHigh    = 16384
)

// thinkingBudgetFor resolves the request into a thinking budget: 0 means no
// thinking (or provider default when sent is false). Effort "none" disables;
// an explicit ReasoningBudget wins over an effort level.
func thinkingBudgetFor(req Request) (budget int, set bool) {
	if req.ReasoningEffort == domain.ReasoningNone {
		return 0, true
	}
	if req.ReasoningBudget > 0 {
		return req.ReasoningBudget, true
	}
	switch req.ReasoningEffort {
	case "":
		return 0, false
	case domain.ReasoningMinimal:
		return effortBudgetMinimal, true
	case domain.ReasoningLow:
		return effortBudgetLow, true
	case domain.ReasoningMedium:
		return effortBudgetMedium, true
	case domain.ReasoningHigh:
		return effortBudgetHigh, true
	}
	return 0, false
}

// isParamRejection reports a 400 whose message mentions all the hints.
func isParamRejection(err error, hints ...string) bool {
	var ae *APIError
	if !errors.As(err, &ae) || ae.Status != http.StatusBadRequest {
		return false
	}
	text := strings.ToLower(ae.Message + " " + ae.Code)
	for _, h := range hints {
		if !strings.Contains(text, h) {
			return false
		}
	}
	return true
}

// mergeAdjacentMessages joins consecutive messages with the same role into
// one, separated by a blank line. Prompt.Messages emits the stable block and
// the variable part as two user messages (so a cache breakpoint can sit
// between them), but strict chat templates (Mistral on llama.cpp or vLLM)
// reject roles that do not alternate. The input is not modified.
func mergeAdjacentMessages(msgs []Message) []Message {
	out := make([]Message, 0, len(msgs))
	for _, m := range msgs {
		if n := len(out); n > 0 && out[n-1].Role == m.Role {
			out[n-1].Content += "\n\n" + m.Content
			out[n-1].CacheBreakpoint = out[n-1].CacheBreakpoint || m.CacheBreakpoint
			continue
		}
		out = append(out, m)
	}
	return out
}

// errTruncated is the error of a stream that ended before the provider
// signalled its end: the text received so far is partial.
func errTruncated() error {
	return &APIError{Kind: ErrUnavailable, Message: "stream interrupted: the connection ended before the end of the response"}
}
