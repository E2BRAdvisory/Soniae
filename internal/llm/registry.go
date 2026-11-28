package llm

import (
	"errors"
	"fmt"

	"github.com/efremropelato/soniae/internal/domain"
)

// ConfigSource gives the registry the configured providers and role profiles.
type ConfigSource interface {
	Provider(id string) (domain.ProviderConfig, bool)
	RoleMatrix() domain.RoleMatrix
}

// KeySource reads API keys from the OS keyring. An absent key is not an error:
// return an empty string (or ErrKeyNotFound).
type KeySource interface {
	Get(providerID string) (string, error)
}

// DriverFactory builds a driver for a provider config and its key.
type DriverFactory func(cfg domain.ProviderConfig, apiKey string) (Provider, error)

// Registry resolves roles into providers and profiles. Drivers are built on
// every call so key changes apply at once; the default HTTP client is shared.
type Registry struct {
	cfg       ConfigSource
	keys      KeySource
	factories map[domain.ProviderKind]DriverFactory
}

// RegistryOption customizes a Registry.
type RegistryOption func(*Registry)

// WithFactory registers or replaces the driver factory of a kind.
func WithFactory(kind domain.ProviderKind, f DriverFactory) RegistryOption {
	return func(r *Registry) { r.factories[kind] = f }
}

// NewRegistry builds a registry with the OpenAI-compatible driver. Anthropic
// and Gemini report ErrUnsupportedKind until their drivers exist (M7).
func NewRegistry(cfg ConfigSource, keys KeySource, opts ...RegistryOption) *Registry {
	r := &Registry{
		cfg:  cfg,
		keys: keys,
		factories: map[domain.ProviderKind]DriverFactory{
			domain.ProviderOpenAICompatible: func(c domain.ProviderConfig, key string) (Provider, error) {
				return NewOpenAI(c.BaseURL, key), nil
			},
		},
	}
	for _, o := range opts {
		o(r)
	}
	return r
}

// ForProvider builds the driver of a configured provider.
func (r *Registry) ForProvider(id string) (Provider, error) {
	cfg, ok := r.cfg.Provider(id)
	if !ok {
		return nil, fmt.Errorf("%w: %q", ErrProviderNotFound, id)
	}
	f, ok := r.factories[cfg.Kind]
	if !ok {
		return nil, fmt.Errorf("%w: %q (provider %q)", ErrUnsupportedKind, cfg.Kind, id)
	}
	key := ""
	if r.keys != nil {
		k, err := r.keys.Get(id)
		if err != nil && !errors.Is(err, ErrKeyNotFound) {
			return nil, fmt.Errorf("read api key of provider %q: %w", id, err)
		}
		key = k
	}
	return f(cfg, key)
}

// Resolve returns the driver and profile of a role.
func (r *Registry) Resolve(role domain.Role) (Provider, domain.RoleProfile, error) {
	m := r.cfg.RoleMatrix()
	var p domain.RoleProfile
	switch role {
	case domain.RoleWriter:
		p = m.Writer
	case domain.RoleReviewer:
		p = m.Reviewer
	case domain.RoleSummarizer:
		p = m.Summarizer
	default:
		return nil, domain.RoleProfile{}, fmt.Errorf("%w: unknown role %q", ErrRoleNotConfigured, role)
	}
	if p.ProviderID == "" {
		return nil, p, fmt.Errorf("%w: role %q has no provider", ErrRoleNotConfigured, role)
	}
	if p.Model == "" {
		return nil, p, fmt.Errorf("%w: role %q has no model", ErrRoleNotConfigured, role)
	}
	prov, err := r.ForProvider(p.ProviderID)
	if err != nil {
		return nil, p, err
	}
	return prov, p, nil
}

// ApplyProfile copies the profile into req: model, sampling parameters, the
// system prompt as first message (when set) and the reasoning effort. An
// explicit profile ReasoningEffort wins (even "none"); otherwise it is derived
// from the thinking budget (0 sends nothing; up to 2048 low, up to 8192
// medium, above high).
func ApplyProfile(req *Request, p domain.RoleProfile) {
	req.Model = p.Model
	req.Temperature = p.Temperature
	req.TopP = p.TopP
	req.MaxTokens = p.MaxOutputTokens
	req.ReasoningEffort = p.ReasoningEffort
	if req.ReasoningEffort == "" {
		req.ReasoningEffort = effortFromBudget(p.ReasoningBudget)
	}
	if p.SystemPrompt != "" {
		req.Messages = append([]Message{{Role: RoleSystem, Content: p.SystemPrompt}}, req.Messages...)
	}
}

func effortFromBudget(b int) string {
	switch {
	case b <= 0:
		return ""
	case b <= 2048:
		return "low"
	case b <= 8192:
		return "medium"
	default:
		return "high"
	}
}
