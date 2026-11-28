package services

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/url"
	"strings"
	"time"

	"github.com/efremropelato/soniae/internal/appconfig"
	"github.com/efremropelato/soniae/internal/domain"
	"github.com/efremropelato/soniae/internal/keyring"
	"github.com/efremropelato/soniae/internal/llm"
)

const (
	discoverTimeout = 20 * time.Second
	testTimeout     = 60 * time.Second
)

// ProviderService manages LLM providers, their API keys and the role matrix.
// The configuration lives in config.json (ADR 0006) and the API keys in the
// OS keyring: a key never enters this struct's state, logs, errors or the
// values returned to the frontend.
type ProviderService struct {
	cfg      *appconfig.ConfigStore
	secrets  keyring.Secrets
	registry *llm.Registry
	// configErr is the error Load reported at startup (ErrConfigReset).
	configErr error
	events    Emitter
}

// WithProviderEmitter sets the emitter of soniae:config:changed, sent after
// every successful change of providers, API keys or role matrix.
func WithProviderEmitter(e Emitter) ProviderOption {
	return func(s *ProviderService) { s.events = e }
}

// configChanged tells every window that the configuration changed.
func (s *ProviderService) configChanged() {
	if s.events != nil {
		s.events.Emit(EventConfigChanged, ConfigChangedEvent{})
	}
}

// ProviderOption customizes a ProviderService at construction. Dependencies
// are passed through options so that no exported method has a non-serializable
// type (every exported method becomes a binding).
type ProviderOption func(*ProviderService)

// WithConfigError records the error returned when the config store was
// opened, so GetConfigWarnings can tell the user that it was reset.
func WithConfigError(err error) ProviderOption {
	return func(s *ProviderService) { s.configErr = err }
}

// NewProviderService builds the service on the shared config store, keyring
// and LLM registry. NewRegistry builds a registry consistent with them.
func NewProviderService(cfg *appconfig.ConfigStore, secrets keyring.Secrets, registry *llm.Registry, opts ...ProviderOption) *ProviderService {
	s := &ProviderService{cfg: cfg, secrets: secrets, registry: registry}
	for _, o := range opts {
		o(s)
	}
	return s
}

// registryKeys adapts keyring.Secrets to llm.KeySource: an absent (or
// unreadable) key is reported with the llm sentinel, which the registry treats
// as an empty key.
type registryKeys struct{ secrets keyring.Secrets }

func (k registryKeys) Get(providerID string) (string, error) {
	v, err := k.secrets.Get(providerID)
	// An unavailable keyring means "no key": local providers do not need one.
	// There is no plaintext fallback. If the endpoint then rejects the
	// request, the service reports keyring_unavailable (see mapProviderError).
	if errors.Is(err, keyring.ErrNotFound) || errors.Is(err, keyring.ErrUnavailable) {
		return "", llm.ErrKeyNotFound
	}
	return v, err
}

// NewRegistry builds the llm.Registry on the config store and the keyring.
// StudioService reuses the same instance (M3).
func NewRegistry(cfg *appconfig.ConfigStore, secrets keyring.Secrets, opts ...llm.RegistryOption) *llm.Registry {
	return llm.NewRegistry(cfg, registryKeys{secrets}, opts...)
}

func invalid(format string, args ...any) error {
	return toAppError(fmt.Errorf("%w: %s", domain.ErrInvalidInput, fmt.Sprintf(format, args...)))
}

func providerNotFound(id string) error {
	return toAppError(fmt.Errorf("%w: provider %s", domain.ErrNotFound, id))
}

// hasKey reports whether the keyring holds a key. A keyring failure counts
// as "no key": it must not make the provider list fail.
func (s *ProviderService) hasKey(id string) bool {
	_, err := s.secrets.Get(id)
	return err == nil
}

// keyringDown reports whether the keyring is currently unavailable.
func (s *ProviderService) keyringDown(providerID string) bool {
	_, err := s.secrets.Get(providerID)
	return errors.Is(err, keyring.ErrUnavailable)
}

// keyringUnavailableMessage is the user-facing text (Italian) used in
// ConnectionTest.Error when a failed request was sent without a key only
// because the keyring could not be read.
const keyringUnavailableMessage = "Il portachiavi di sistema non è disponibile: non si può leggere la chiave API del provider."

// mapProviderError converts a driver error. An authentication failure that
// happened while the keyring was unavailable is reported as
// keyring_unavailable, because the request went out without the key.
func (s *ProviderService) mapProviderError(providerID string, err error) error {
	if errors.Is(err, llm.ErrAuth) && s.keyringDown(providerID) {
		return toAppError(keyring.ErrUnavailable)
	}
	return toAppError(err)
}

func (s *ProviderService) toConfig(e appconfig.ProviderEntry) domain.ProviderConfig {
	return domain.ProviderConfig{ID: e.ID, Name: e.Name, Kind: e.Kind, BaseURL: e.BaseURL, HasAPIKey: s.hasKey(e.ID)}
}

// ListProviders returns the configured providers.
func (s *ProviderService) ListProviders(_ context.Context) ([]domain.ProviderConfig, error) {
	entries := s.cfg.Get().Providers
	out := make([]domain.ProviderConfig, 0, len(entries))
	for _, e := range entries {
		out = append(out, s.toConfig(e))
	}
	return out, nil
}

// normalizeBaseURL checks that u is an absolute http(s) URL without
// credentials, query or fragment, and removes the trailing slash.
func normalizeBaseURL(raw string) (string, error) {
	raw = strings.TrimSpace(raw)
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return "", errors.New("base URL must be an absolute http or https URL")
	}
	if u.User != nil || u.RawQuery != "" || u.Fragment != "" || strings.Contains(raw, "?") || strings.Contains(raw, "#") {
		return "", errors.New("base URL must not contain credentials, a query or a fragment")
	}
	return strings.TrimRight(raw, "/"), nil
}

// SaveProvider creates (empty ID) or updates a provider. HasAPIKey in the
// input is ignored: it only changes through SetAPIKey. Anthropic and Gemini
// providers can be saved, but connection tests and discovery answer
// unsupported_kind until their drivers exist (M7).
func (s *ProviderService) SaveProvider(_ context.Context, in domain.ProviderConfig) (domain.ProviderConfig, error) {
	name := strings.TrimSpace(in.Name)
	if name == "" {
		return domain.ProviderConfig{}, invalid("provider name is required")
	}
	if !in.Kind.Valid() {
		return domain.ProviderConfig{}, invalid("unknown provider kind")
	}
	base, err := normalizeBaseURL(in.BaseURL)
	if err != nil {
		return domain.ProviderConfig{}, invalid("%v", err)
	}
	entry := appconfig.ProviderEntry{ID: in.ID, Name: name, Kind: in.Kind, BaseURL: base}
	create := entry.ID == ""
	if create {
		entry.ID = domain.NewID()
	}
	err = s.cfg.Update(func(c *appconfig.Config) error {
		for i := range c.Providers {
			if c.Providers[i].ID == entry.ID {
				if create {
					return fmt.Errorf("provider ID collision")
				}
				c.Providers[i] = entry
				return nil
			}
		}
		if !create {
			return fmt.Errorf("%w: provider %s", domain.ErrNotFound, entry.ID)
		}
		c.Providers = append(c.Providers, entry)
		return nil
	})
	if err != nil {
		return domain.ProviderConfig{}, toAppError(err)
	}
	s.configChanged()
	return s.toConfig(entry), nil
}

// DeleteProvider removes a provider and its API key; roles that used it are
// left unassigned.
func (s *ProviderService) DeleteProvider(_ context.Context, id string) error {
	err := s.cfg.Update(func(c *appconfig.Config) error {
		idx := -1
		for i, p := range c.Providers {
			if p.ID == id {
				idx = i
			}
		}
		if idx < 0 {
			return fmt.Errorf("%w: provider %s", domain.ErrNotFound, id)
		}
		c.Providers = append(c.Providers[:idx], c.Providers[idx+1:]...)
		for _, p := range []*domain.RoleProfile{&c.RoleMatrix.Writer, &c.RoleMatrix.Reviewer, &c.RoleMatrix.Summarizer} {
			if p.ProviderID == id {
				p.ProviderID, p.Model = "", ""
			}
		}
		return nil
	})
	if err != nil {
		return toAppError(err)
	}
	s.registry.Evict(id)
	// The provider is already gone: an unavailable keyring must not turn
	// the deletion into a failure, but the leftover is worth a log line.
	if err := s.secrets.Delete(id); err != nil && !errors.Is(err, keyring.ErrNotFound) {
		slog.Warn("could not remove the API key of a deleted provider", "provider", id, "err", err)
	}
	s.configChanged()
	return nil
}

// SetAPIKey stores the API key of a provider in the OS keyring. An empty
// key removes it. The key is never logged, returned or echoed in errors.
func (s *ProviderService) SetAPIKey(_ context.Context, providerID, key string) error {
	if _, ok := s.cfg.Provider(providerID); !ok {
		return providerNotFound(providerID)
	}
	var err error
	if strings.TrimSpace(key) == "" {
		err = s.secrets.Delete(providerID)
		if errors.Is(err, keyring.ErrNotFound) {
			err = nil
		}
	} else {
		err = s.secrets.Set(providerID, key)
	}
	// Drop the cached driver even when the keyring failed: it may hold the old key.
	s.registry.Evict(providerID)
	if err == nil {
		s.configChanged()
	}
	return toAppError(err)
}

// DiscoverModels lists the models a provider offers.
func (s *ProviderService) DiscoverModels(ctx context.Context, providerID string) ([]domain.ModelInfo, error) {
	drv, err := s.registry.ForProvider(providerID)
	if err != nil {
		return nil, toAppError(err)
	}
	ctx, cancel := context.WithTimeout(ctx, discoverTimeout)
	defer cancel()
	models, err := drv.Models(ctx)
	if err != nil {
		return nil, s.mapProviderError(providerID, err)
	}
	return models, nil
}

// TestConnection checks that a provider answers with a minimal completion.
// An empty model falls back to the model of the first role assigned to the
// provider, then to the first discovered model. Provider failures come back
// inside ConnectionTest.Error; the error return is for invalid input, an
// unknown provider, an unsupported kind or an unusable keyring.
func (s *ProviderService) TestConnection(ctx context.Context, providerID, model string) (domain.ConnectionTest, error) {
	drv, err := s.registry.ForProvider(providerID)
	if err != nil {
		return domain.ConnectionTest{}, toAppError(err)
	}
	ctx, cancel := context.WithTimeout(ctx, testTimeout)
	defer cancel()
	model = strings.TrimSpace(model)
	if model == "" {
		model = s.roleModel(providerID)
	}
	if model == "" {
		models, err := drv.Models(ctx)
		if err != nil {
			msg := s.mapProviderError(providerID, err).Error()
			if errors.Is(err, llm.ErrAuth) && s.keyringDown(providerID) {
				msg = keyringUnavailableMessage
			}
			return domain.ConnectionTest{Error: msg}, nil
		}
		if len(models) == 0 {
			return domain.ConnectionTest{}, invalid("no model available: specify one")
		}
		model = models[0].ID
	}
	ct, err := drv.Ping(ctx, model)
	if err != nil {
		return domain.ConnectionTest{}, toAppError(err)
	}
	// Ping reports provider failures as text, prefixed with the error kind.
	if !ct.OK && strings.HasPrefix(ct.Error, llm.ErrAuth.Error()) && s.keyringDown(providerID) {
		ct.Error = keyringUnavailableMessage
	}
	return ct, nil
}

// roleModel returns the model of the first role bound to the provider.
func (s *ProviderService) roleModel(providerID string) string {
	m := s.cfg.RoleMatrix()
	for _, p := range []domain.RoleProfile{m.Writer, m.Reviewer, m.Summarizer} {
		if p.ProviderID == providerID && p.Model != "" {
			return p.Model
		}
	}
	return ""
}

// GetRoleMatrix returns the profile of every role.
func (s *ProviderService) GetRoleMatrix(_ context.Context) (domain.RoleMatrix, error) {
	return s.cfg.RoleMatrix(), nil
}

// SetRoleMatrix validates and stores the role matrix. Roles are forced to
// their slot (Writer slot is always RoleWriter, and so on).
func (s *ProviderService) SetRoleMatrix(_ context.Context, m domain.RoleMatrix) (domain.RoleMatrix, error) {
	m.Writer.Role, m.Reviewer.Role, m.Summarizer.Role = domain.RoleWriter, domain.RoleReviewer, domain.RoleSummarizer
	if err := s.cfg.Update(func(c *appconfig.Config) error {
		// Validated under the store lock: a concurrent DeleteProvider
		// cannot invalidate the check before the matrix is stored.
		if err := validateRoleMatrix(m, c.Providers); err != nil {
			return err
		}
		c.RoleMatrix = m
		return nil
	}); err != nil {
		return domain.RoleMatrix{}, toAppError(err)
	}
	s.configChanged()
	return s.cfg.RoleMatrix(), nil
}

// validateRoleMatrix checks the matrix against the given providers. Errors
// wrap domain sentinels so toAppError maps them.
func validateRoleMatrix(m domain.RoleMatrix, providers []appconfig.ProviderEntry) error {
	known := make(map[string]struct{}, len(providers))
	for _, p := range providers {
		known[p.ID] = struct{}{}
	}
	for _, p := range []domain.RoleProfile{m.Writer, m.Reviewer, m.Summarizer} {
		if p.ProviderID != "" {
			if _, ok := known[p.ProviderID]; !ok {
				return fmt.Errorf("%w: provider %s", domain.ErrNotFound, p.ProviderID)
			}
			if strings.TrimSpace(p.Model) == "" {
				return fmt.Errorf("%w: %s profile: a model is required when a provider is set", domain.ErrInvalidInput, p.Role)
			}
		}
		switch {
		case p.Temperature < 0 || p.Temperature > 2:
			return fmt.Errorf("%w: %s profile: temperature must be between 0 and 2", domain.ErrInvalidInput, p.Role)
		case p.TopP != nil && (*p.TopP < 0 || *p.TopP > 1):
			return fmt.Errorf("%w: %s profile: topP must be between 0 and 1", domain.ErrInvalidInput, p.Role)
		case p.MaxOutputTokens <= 0:
			return fmt.Errorf("%w: %s profile: maxOutputTokens must be positive", domain.ErrInvalidInput, p.Role)
		case p.ContextWindow < 0:
			return fmt.Errorf("%w: %s profile: contextWindow must not be negative", domain.ErrInvalidInput, p.Role)
		case !domain.ValidReasoningEffort(p.ReasoningEffort):
			return fmt.Errorf("%w: %s profile: reasoningEffort must be empty, none, minimal, low, medium or high", domain.ErrInvalidInput, p.Role)
		case p.ReasoningBudget < 0:
			return fmt.Errorf("%w: %s profile: reasoningBudget must not be negative", domain.ErrInvalidInput, p.Role)
		}
	}
	return nil
}

// GetConfigWarnings returns user-facing warnings about the configuration
// loaded at startup (Italian): currently only the reset of a damaged file.
func (s *ProviderService) GetConfigWarnings() ([]string, error) {
	warnings := []string{}
	if s.configErr != nil && errors.Is(s.configErr, appconfig.ErrConfigReset) {
		msg := "La configurazione dei provider era danneggiata ed è stata reimpostata"
		if _, backup, ok := strings.Cut(s.configErr.Error(), "previous file kept as "); ok && strings.TrimSpace(backup) != "" {
			msg += "; il file precedente è stato salvato come " + strings.TrimSpace(backup)
		}
		warnings = append(warnings, msg+".")
	}
	return warnings, nil
}
