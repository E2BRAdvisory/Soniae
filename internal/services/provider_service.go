package services

import (
	"context"
	"fmt"
	"strings"
	"sync"

	"github.com/efremropelato/soniae/internal/domain"
)

// ProviderService manages LLM providers, their API keys and the role matrix.
//
// M1.1: in-memory stub with fake data. The real implementation (M2) keeps
// the configuration in the app config file and the keys in the OS keyring
// (ADR 0006). API keys never enter this struct: SetAPIKey only records
// that one exists.
type ProviderService struct {
	mu        sync.Mutex
	providers []domain.ProviderConfig
	matrix    domain.RoleMatrix
}

// NewProviderService returns a stub seeded with a local Ollama provider.
func NewProviderService() *ProviderService {
	seed := domain.ProviderConfig{
		ID:      domain.NewID(),
		Name:    "Ollama locale",
		Kind:    domain.ProviderOpenAICompatible,
		BaseURL: "http://localhost:11434/v1",
	}
	m := domain.DefaultRoleMatrix()
	for _, p := range []*domain.RoleProfile{&m.Writer, &m.Reviewer, &m.Summarizer} {
		p.ProviderID = seed.ID
		p.Model = "llama3.1:8b"
	}
	return &ProviderService{providers: []domain.ProviderConfig{seed}, matrix: m}
}

// ListProviders returns the configured providers.
func (s *ProviderService) ListProviders(_ context.Context) ([]domain.ProviderConfig, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]domain.ProviderConfig, len(s.providers))
	copy(out, s.providers)
	return out, nil
}

// SaveProvider creates (empty ID) or updates a provider. HasAPIKey in the
// input is ignored: it only changes through SetAPIKey.
func (s *ProviderService) SaveProvider(_ context.Context, in domain.ProviderConfig) (domain.ProviderConfig, error) {
	in.Name = strings.TrimSpace(in.Name)
	in.BaseURL = strings.TrimSpace(in.BaseURL)
	if in.Name == "" || in.BaseURL == "" || !in.Kind.Valid() {
		return domain.ProviderConfig{}, toAppError(fmt.Errorf("%w: provider needs a name, a base URL and a valid kind", domain.ErrInvalidInput))
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if in.ID == "" {
		in.ID = domain.NewID()
		in.HasAPIKey = false
		s.providers = append(s.providers, in)
		return in, nil
	}
	i := s.indexLocked(in.ID)
	if i < 0 {
		return domain.ProviderConfig{}, toAppError(fmt.Errorf("%w: provider %s", domain.ErrNotFound, in.ID))
	}
	in.HasAPIKey = s.providers[i].HasAPIKey
	s.providers[i] = in
	return in, nil
}

// DeleteProvider removes a provider; roles that used it are left unassigned.
func (s *ProviderService) DeleteProvider(_ context.Context, id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	i := s.indexLocked(id)
	if i < 0 {
		return toAppError(fmt.Errorf("%w: provider %s", domain.ErrNotFound, id))
	}
	s.providers = append(s.providers[:i], s.providers[i+1:]...)
	for _, p := range []*domain.RoleProfile{&s.matrix.Writer, &s.matrix.Reviewer, &s.matrix.Summarizer} {
		if p.ProviderID == id {
			p.ProviderID, p.Model = "", ""
		}
	}
	return nil
}

// SetAPIKey stores the API key of a provider in the OS keyring (stub: stores
// nothing). An empty key removes it. The key is never logged, returned or
// echoed in errors.
func (s *ProviderService) SetAPIKey(_ context.Context, providerID, key string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	i := s.indexLocked(providerID)
	if i < 0 {
		return toAppError(fmt.Errorf("%w: provider %s", domain.ErrNotFound, providerID))
	}
	s.providers[i].HasAPIKey = strings.TrimSpace(key) != ""
	return nil
}

// DiscoverModels lists the models a provider offers (stub: fixed list).
func (s *ProviderService) DiscoverModels(_ context.Context, providerID string) ([]domain.ModelInfo, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.indexLocked(providerID) < 0 {
		return nil, toAppError(fmt.Errorf("%w: provider %s", domain.ErrNotFound, providerID))
	}
	return []domain.ModelInfo{
		{ID: "llama3.1:8b", ContextWindow: 131072},
		{ID: "qwen2.5:14b", ContextWindow: 32768},
		{ID: "mistral-nemo:12b", ContextWindow: 128000},
	}, nil
}

// TestConnection checks that a provider answers (stub: always succeeds).
func (s *ProviderService) TestConnection(_ context.Context, providerID string) (domain.ConnectionTest, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.indexLocked(providerID) < 0 {
		return domain.ConnectionTest{}, toAppError(fmt.Errorf("%w: provider %s", domain.ErrNotFound, providerID))
	}
	return domain.ConnectionTest{OK: true, TTFTMs: 312}, nil
}

// GetRoleMatrix returns the profile of every role.
func (s *ProviderService) GetRoleMatrix(_ context.Context) (domain.RoleMatrix, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return cloneMatrix(s.matrix), nil
}

// SetRoleMatrix validates and stores the role matrix. Roles are forced to
// their slot (Writer slot is always RoleWriter, and so on).
func (s *ProviderService) SetRoleMatrix(_ context.Context, m domain.RoleMatrix) (domain.RoleMatrix, error) {
	m.Writer.Role, m.Reviewer.Role, m.Summarizer.Role = domain.RoleWriter, domain.RoleReviewer, domain.RoleSummarizer
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, p := range []domain.RoleProfile{m.Writer, m.Reviewer, m.Summarizer} {
		if p.Temperature < 0 || p.Temperature > 2 || p.MaxOutputTokens < 0 || p.ReasoningBudget < 0 || p.ContextWindow < 0 {
			return domain.RoleMatrix{}, toAppError(fmt.Errorf("%w: %s profile has out-of-range parameters", domain.ErrInvalidInput, p.Role))
		}
		if p.ProviderID != "" && s.indexLocked(p.ProviderID) < 0 {
			return domain.RoleMatrix{}, toAppError(fmt.Errorf("%w: provider %s", domain.ErrNotFound, p.ProviderID))
		}
	}
	s.matrix = cloneMatrix(m)
	return cloneMatrix(s.matrix), nil
}

func (s *ProviderService) indexLocked(id string) int {
	for i, p := range s.providers {
		if p.ID == id {
			return i
		}
	}
	return -1
}

func cloneMatrix(m domain.RoleMatrix) domain.RoleMatrix {
	for _, p := range []*domain.RoleProfile{&m.Writer, &m.Reviewer, &m.Summarizer} {
		if p.TopP != nil {
			v := *p.TopP
			p.TopP = &v
		}
	}
	return m
}
