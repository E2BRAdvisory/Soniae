// Package llm talks to language-model providers. The engine only knows roles;
// this package resolves a role into a provider driver and hides every
// provider difference (wire format, streaming, structured output) behind the
// Provider interface.
package llm

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"iter"
	"time"

	"github.com/efremropelato/soniae/internal/domain"
)

// Message roles.
const (
	RoleSystem    = "system"
	RoleUser      = "user"
	RoleAssistant = "assistant"
)

// Message is one chat message.
type Message struct {
	Role    string `json:"role"`
	Content string `json:"content"`
	// CacheBreakpoint marks the end of a stable prefix (system prompt, Bible):
	// drivers with prompt caching (Anthropic, Gemini) cache everything up to
	// and including this message. Other drivers ignore it, and it is never
	// serialized.
	CacheBreakpoint bool `json:"-"`
}

// Request is a provider-neutral generation request.
type Request struct {
	Model       string
	Messages    []Message
	Temperature float64
	// OmitTemperature leaves temperature out of the request (connection pings).
	OmitTemperature bool
	TopP            *float64
	MaxTokens       int
	// ReasoningEffort is "" (provider default, not sent), "none", "minimal",
	// "low", "medium" or "high".
	ReasoningEffort string
	// ReasoningBudget is the thinking-token budget (0: none). Anthropic and
	// Gemini use it as is; ApplyProfile leaves it 0 when the profile sets an
	// explicit ReasoningEffort, so the effort wins (see RoleProfile).
	ReasoningBudget int
	Stop            []string
}

// Usage reports token consumption and latency.
type Usage struct {
	// InputTokens is the whole prompt, cached and cache-written tokens included.
	InputTokens  int
	OutputTokens int
	// CachedTokens is the part of InputTokens served from a prompt cache.
	CachedTokens int
	// CacheWriteTokens is the part of InputTokens written to a prompt cache
	// (Anthropic cache_creation_input_tokens).
	CacheWriteTokens int
	// TTFT is the time from sending the request to the first delta. It is only
	// set on streamed usage.
	TTFT time.Duration
}

// Chunk is one streamed fragment. Usage and FinishReason are set only on the
// last chunk, and only when the provider reports them. FinishReason "length"
// with a non-empty text means the output was truncated by the token limit.
type Chunk struct {
	Delta          string
	ReasoningDelta string
	Usage          *Usage
	FinishReason   string
}

// JSONSchema constrains the output of GenerateJSON.
type JSONSchema struct {
	Name   string
	Schema json.RawMessage
}

// Provider is a connected LLM endpoint.
type Provider interface {
	// Models lists the models of the endpoint, with the context window when
	// it can be discovered (ADR 0009).
	Models(ctx context.Context) ([]domain.ModelInfo, error)
	// Stream streams a completion. Cancelling ctx stops the iteration at once.
	Stream(ctx context.Context, req Request) iter.Seq2[Chunk, error]
	// GenerateJSON returns a JSON document; validating it against schema is up
	// to the caller. It returns ErrInvalidJSON when no valid JSON came back.
	GenerateJSON(ctx context.Context, req Request, schema JSONSchema) (json.RawMessage, Usage, error)
	// Ping runs a minimal stream (max 8 tokens), closes it at the first delta
	// and reports the TTFT. Provider failures are reported in the result, not
	// as an error; only ctx cancellation is returned as an error.
	Ping(ctx context.Context, model string) (domain.ConnectionTest, error)
}

// TokenCounter is implemented by drivers that can count the prompt tokens of a
// request with a provider endpoint (Anthropic count_tokens, Gemini countTokens).
type TokenCounter interface {
	CountTokens(ctx context.Context, req Request) (int, error)
}

// Sentinel error kinds. Errors returned by drivers are *APIError values that
// satisfy errors.Is against one of these.
var (
	ErrAuth          = errors.New("authentication failed")
	ErrRateLimited   = errors.New("rate limited")
	ErrContextLength = errors.New("context length exceeded")
	ErrBadRequest    = errors.New("bad request")
	ErrUnavailable   = errors.New("provider unavailable")
	ErrInvalidJSON   = errors.New("provider returned invalid JSON")
	ErrEmptyResponse = errors.New("provider returned an empty response")
	// ErrReasoningExhausted: the model spent every output token on reasoning
	// and produced no text.
	ErrReasoningExhausted = errors.New("the reasoning used up all the output tokens: raise MaxOutputTokens or set reasoningEffort to \"none\"")
	ErrRoleNotConfigured  = errors.New("role not configured")
	ErrProviderNotFound   = errors.New("provider not found")
	ErrUnsupportedKind    = errors.New("provider kind not supported")
	// ErrKeyNotFound may be returned by a KeySource for an absent key; the
	// registry treats it as an empty key.
	ErrKeyNotFound = errors.New("api key not found")
)

// APIError is a typed provider error. Message is sanitized: no secrets, no
// control characters, at most 512 bytes.
type APIError struct {
	Kind    error
	Status  int
	Message string
	// Code is the sanitized provider error code or type, when there is one.
	Code string
	// RetryAfter is set for ErrRateLimited when the server said so.
	RetryAfter time.Duration
}

func (e *APIError) Error() string {
	s := e.Kind.Error()
	if e.Status > 0 {
		s += fmt.Sprintf(" (HTTP %d)", e.Status)
	}
	if e.Message != "" {
		s += ": " + e.Message
	}
	return s
}

// Unwrap lets errors.Is match the sentinel kind.
func (e *APIError) Unwrap() error { return e.Kind }
