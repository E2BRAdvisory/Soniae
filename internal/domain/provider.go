package domain

import "time"

// ProviderKind selects the LLM driver (TR-01).
type ProviderKind string

// Provider kinds. OpenAI-compatible also covers Ollama, LM Studio,
// llama.cpp, vLLM and OpenRouter.
const (
	ProviderOpenAICompatible ProviderKind = "openai_compatible"
	ProviderAnthropic        ProviderKind = "anthropic"
	ProviderGemini           ProviderKind = "gemini"
)

// Valid reports whether k is a known provider kind.
func (k ProviderKind) Valid() bool {
	switch k {
	case ProviderOpenAICompatible, ProviderAnthropic, ProviderGemini:
		return true
	}
	return false
}

// ProviderConfig is a configured LLM endpoint. The API key lives in the OS
// keyring only (ADR 0006): this type only tells whether one is stored.
type ProviderConfig struct {
	ID      string       `json:"id"`
	Name    string       `json:"name"`
	Kind    ProviderKind `json:"kind"`
	BaseURL string       `json:"baseUrl"`
	// HasAPIKey is true when the keyring holds a key. Never the key itself.
	HasAPIKey bool `json:"hasApiKey"`
}

// Role is a pipeline role bound to a model profile (FR-02).
type Role string

// Roles.
const (
	RoleWriter     Role = "writer"
	RoleReviewer   Role = "reviewer"
	RoleSummarizer Role = "summarizer"
)

// RoleProfile is provider, model and parameters of a role.
type RoleProfile struct {
	Role            Role     `json:"role"`
	ProviderID      string   `json:"providerId"`
	Model           string   `json:"model"`
	Temperature     float64  `json:"temperature"`
	TopP            *float64 `json:"topP"`
	MaxOutputTokens int      `json:"maxOutputTokens"`
	SystemPrompt    string   `json:"systemPrompt"`
	// ReasoningBudget is the thinking-token budget; 0 disables thinking.
	ReasoningBudget int `json:"reasoningBudget"`
	// ReasoningEffort, when set, takes precedence over ReasoningBudget:
	// "" leaves the provider default (nothing is sent), otherwise one of
	// "none", "minimal", "low", "medium", "high".
	ReasoningEffort string `json:"reasoningEffort"`
	ContextWindow   int    `json:"contextWindow"`
}

// RoleMatrix holds the profile of every role.
type RoleMatrix struct {
	Writer     RoleProfile `json:"writer"`
	Reviewer   RoleProfile `json:"reviewer"`
	Summarizer RoleProfile `json:"summarizer"`
}

// Default sampling temperatures per role (FR-02.3).
const (
	DefaultWriterTemperature     = 0.75
	DefaultReviewerTemperature   = 0.15
	DefaultSummarizerTemperature = 0.3
)

// DefaultRoleMatrix returns profiles with no provider assigned yet.
// ReasoningEffort stays "" so no behavior is imposed on cloud providers; for
// local thinking models (Ollama, LM Studio) "none" is usually the better
// choice, because the reasoning can otherwise consume the whole output budget.
func DefaultRoleMatrix() RoleMatrix {
	return RoleMatrix{
		Writer:     RoleProfile{Role: RoleWriter, Temperature: DefaultWriterTemperature, MaxOutputTokens: 4096, ContextWindow: 8192},
		Reviewer:   RoleProfile{Role: RoleReviewer, Temperature: DefaultReviewerTemperature, MaxOutputTokens: 2048, ContextWindow: 8192},
		Summarizer: RoleProfile{Role: RoleSummarizer, Temperature: DefaultSummarizerTemperature, MaxOutputTokens: 1024, ContextWindow: 8192},
	}
}

// Reasoning effort values of RoleProfile.ReasoningEffort.
const (
	ReasoningDefault = ""
	ReasoningNone    = "none"
	ReasoningMinimal = "minimal"
	ReasoningLow     = "low"
	ReasoningMedium  = "medium"
	ReasoningHigh    = "high"
)

// ValidReasoningEffort reports whether e is "" (provider default, not sent) or
// one of the known effort values.
func ValidReasoningEffort(e string) bool {
	switch e {
	case ReasoningDefault, ReasoningNone, ReasoningMinimal, ReasoningLow, ReasoningMedium, ReasoningHigh:
		return true
	}
	return false
}

// ModelInfo describes a model discovered on a provider.
type ModelInfo struct {
	ID            string `json:"id"`
	ContextWindow int    `json:"contextWindow"`
}

// ProviderStatus is the result of a reachability check of one provider (Model
// Matrix). Error holds a stable code and a message without secrets.
type ProviderStatus struct {
	ProviderID string `json:"providerId"`
	OK         bool   `json:"ok"`
	LatencyMs  int64  `json:"latencyMs"`
	ModelCount int    `json:"modelCount"`
	// ErrorCode is the stable services error code ("" when OK).
	ErrorCode string `json:"errorCode"`
	// Error is a user-facing message, never containing secrets.
	Error     string    `json:"error"`
	CheckedAt time.Time `json:"checkedAt"`
}

// ConnectionTest is the result of a provider connection test.
type ConnectionTest struct {
	OK bool `json:"ok"`
	// TTFTMs is the time to first token in milliseconds.
	TTFTMs int64 `json:"ttftMs"`
	// Error is a user-facing message, never containing secrets.
	Error string `json:"error"`
}
