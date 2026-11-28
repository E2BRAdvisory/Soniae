package services

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"testing"

	"github.com/efremropelato/soniae/internal/domain"
)

func TestProviderSeedAndCRUD(t *testing.T) {
	s := NewProviderService()
	ctx := context.Background()

	list, _ := s.ListProviders(ctx)
	if len(list) != 1 || list[0].Name != "Ollama locale" || list[0].Kind != domain.ProviderOpenAICompatible ||
		list[0].BaseURL != "http://localhost:11434/v1" || list[0].HasAPIKey {
		t.Fatalf("seed = %+v", list)
	}

	p, err := s.SaveProvider(ctx, domain.ProviderConfig{Name: "Claude", Kind: domain.ProviderAnthropic, BaseURL: "https://api.anthropic.com", HasAPIKey: true})
	if err != nil || p.ID == "" || p.HasAPIKey {
		t.Fatalf("SaveProvider = %+v, %v", p, err)
	}
	if _, err := s.SaveProvider(ctx, domain.ProviderConfig{Name: "x", Kind: "bogus", BaseURL: "u"}); !errors.Is(err, domain.ErrInvalidInput) {
		t.Errorf("bad kind: %v", err)
	}
	if _, err := s.SaveProvider(ctx, domain.ProviderConfig{ID: "missing", Name: "x", Kind: domain.ProviderGemini, BaseURL: "u"}); !errors.Is(err, domain.ErrNotFound) {
		t.Errorf("update missing: %v", err)
	}

	if err := s.SetAPIKey(ctx, p.ID, "sk-test"); err != nil {
		t.Fatal(err)
	}
	p.Name = "Claude (lavoro)"
	p.HasAPIKey = false // ignored: only SetAPIKey changes it
	got, err := s.SaveProvider(ctx, p)
	if err != nil || !got.HasAPIKey || got.Name != "Claude (lavoro)" {
		t.Fatalf("update = %+v, %v", got, err)
	}

	models, err := s.DiscoverModels(ctx, p.ID)
	if err != nil || len(models) == 0 {
		t.Fatalf("DiscoverModels = %v, %v", models, err)
	}
	if ct, err := s.TestConnection(ctx, p.ID); err != nil || !ct.OK {
		t.Fatalf("TestConnection = %+v, %v", ct, err)
	}
	if _, err := s.TestConnection(ctx, "missing"); !errors.Is(err, domain.ErrNotFound) {
		t.Errorf("TestConnection missing: %v", err)
	}
}

func TestDeleteProviderUnassignsRoles(t *testing.T) {
	s := NewProviderService()
	ctx := context.Background()
	list, _ := s.ListProviders(ctx)
	if err := s.DeleteProvider(ctx, list[0].ID); err != nil {
		t.Fatal(err)
	}
	m, _ := s.GetRoleMatrix(ctx)
	if m.Writer.ProviderID != "" || m.Reviewer.ProviderID != "" || m.Summarizer.ProviderID != "" {
		t.Errorf("roles still point to a deleted provider: %+v", m)
	}
	if err := s.DeleteProvider(ctx, list[0].ID); !errors.Is(err, domain.ErrNotFound) {
		t.Errorf("second delete: %v", err)
	}
}

func TestRoleMatrix(t *testing.T) {
	s := NewProviderService()
	ctx := context.Background()
	m, _ := s.GetRoleMatrix(ctx)
	if m.Writer.Temperature != 0.75 || m.Reviewer.Temperature != 0.15 {
		t.Fatalf("matrix = %+v", m)
	}
	top := 0.9
	m.Writer.TopP = &top
	m.Writer.Role = domain.RoleReviewer // must be forced back to its slot
	got, err := s.SetRoleMatrix(ctx, m)
	if err != nil || got.Writer.Role != domain.RoleWriter || got.Writer.TopP == nil || *got.Writer.TopP != 0.9 {
		t.Fatalf("SetRoleMatrix = %+v, %v", got, err)
	}
	top = 0.1 // caller mutation must not leak into the service
	if again, _ := s.GetRoleMatrix(ctx); *again.Writer.TopP != 0.9 {
		t.Error("TopP aliased with the caller")
	}
	m.Reviewer.Temperature = 5
	if _, err := s.SetRoleMatrix(ctx, m); !errors.Is(err, domain.ErrInvalidInput) {
		t.Errorf("bad temperature: %v", err)
	}
	m.Reviewer.Temperature = 0.2
	m.Summarizer.ProviderID = "missing"
	if _, err := s.SetRoleMatrix(ctx, m); !errors.Is(err, domain.ErrNotFound) {
		t.Errorf("unknown provider: %v", err)
	}
}

func TestAPIKeyNeverAppearsInOutput(t *testing.T) {
	const secret = "sk-SECRET-1234567890"
	s := NewProviderService()
	ctx := context.Background()
	list, _ := s.ListProviders(ctx)
	id := list[0].ID

	if err := s.SetAPIKey(ctx, id, secret); err != nil {
		t.Fatal(err)
	}
	if err := s.SetAPIKey(ctx, "missing", secret); !errors.Is(err, domain.ErrNotFound) || strings.Contains(err.Error(), secret) {
		t.Errorf("error leaks key: %v", err)
	}

	list, _ = s.ListProviders(ctx)
	models, _ := s.DiscoverModels(ctx, id)
	ct, _ := s.TestConnection(ctx, id)
	matrix, _ := s.GetRoleMatrix(ctx)
	for name, v := range map[string]any{"providers": list, "models": models, "test": ct, "matrix": matrix, "service": s.providers} {
		b, _ := json.Marshal(v)
		if strings.Contains(string(b), secret) || strings.Contains(fmt.Sprintf("%+v", v), secret) {
			t.Errorf("%s output contains the API key", name)
		}
	}
	if !list[0].HasAPIKey {
		t.Error("HasAPIKey not set")
	}
	if err := s.SetAPIKey(ctx, id, ""); err != nil {
		t.Fatal(err)
	}
	if list, _ = s.ListProviders(ctx); list[0].HasAPIKey {
		t.Error("empty key must clear HasAPIKey")
	}
}

func TestProviderErrorsCarryCodes(t *testing.T) {
	s := NewProviderService()
	ctx := context.Background()
	_, err := s.SaveProvider(ctx, domain.ProviderConfig{Name: "x", Kind: "bogus", BaseURL: "u"})
	wantCode(t, err, CodeInvalidInput)
	_, err = s.SaveProvider(ctx, domain.ProviderConfig{ID: "nope", Name: "x", Kind: domain.ProviderAnthropic, BaseURL: "u"})
	wantCode(t, err, CodeNotFound)
	wantCode(t, s.DeleteProvider(ctx, "nope"), CodeNotFound)
	wantCode(t, s.SetAPIKey(ctx, "nope", "k"), CodeNotFound)
	_, err = s.DiscoverModels(ctx, "nope")
	wantCode(t, err, CodeNotFound)
	_, err = s.TestConnection(ctx, "nope")
	wantCode(t, err, CodeNotFound)
	m := domain.DefaultRoleMatrix()
	m.Writer.Temperature = 9
	_, err = s.SetRoleMatrix(ctx, m)
	wantCode(t, err, CodeInvalidInput)
	m = domain.DefaultRoleMatrix()
	m.Writer.ProviderID = "nope"
	_, err = s.SetRoleMatrix(ctx, m)
	wantCode(t, err, CodeNotFound)
}
