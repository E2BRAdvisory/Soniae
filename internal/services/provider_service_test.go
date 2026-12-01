package services

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/efremropelato/soniae/internal/appconfig"
	"github.com/efremropelato/soniae/internal/domain"
	"github.com/efremropelato/soniae/internal/keyring"
	"github.com/efremropelato/soniae/internal/llm"
)

const testSecret = "sk-SECRET-1234567890"

// fakeLLM is an OpenAI-compatible server: /models and a delayed SSE
// /chat/completions. With wantKey set, any other bearer gets a 401.
type fakeLLM struct {
	*httptest.Server
	wantKey string
	status  int // forced status for every request when non-zero
}

func newFakeLLM(t *testing.T) *fakeLLM {
	t.Helper()
	f := &fakeLLM{}
	f.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if f.wantKey != "" && r.Header.Get("Authorization") != "Bearer "+f.wantKey {
			w.WriteHeader(http.StatusUnauthorized)
			_, _ = w.Write([]byte(`{"error":{"message":"bad key","type":"invalid_request_error","code":"invalid_api_key"}}`))
			return
		}
		if f.status != 0 {
			w.Header().Set("Retry-After", "7")
			w.WriteHeader(f.status)
			_, _ = w.Write([]byte(`{"error":{"message":"slow down"}}`))
			return
		}
		switch r.URL.Path {
		case "/v1/models":
			_, _ = w.Write([]byte(`{"data":[{"id":"model-a","context_length":4096},{"id":"model-b"}]}`))
		case "/v1/chat/completions":
			w.Header().Set("Content-Type", "text/event-stream")
			time.Sleep(15 * time.Millisecond)
			_, _ = w.Write([]byte("data: {\"choices\":[{\"delta\":{\"content\":\"ok\"}}]}\n\ndata: [DONE]\n\n"))
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(f.Close)
	return f
}

func (f *fakeLLM) baseURL() string { return f.URL + "/v1" }

type fixture struct {
	svc     *ProviderService
	cfg     *appconfig.ConfigStore
	secrets *keyring.Memory
	dir     string
}

func newFixture(t *testing.T) *fixture {
	t.Helper()
	dir := t.TempDir()
	cfg, err := appconfig.NewConfigStore(dir)
	if err != nil {
		t.Fatal(err)
	}
	secrets := keyring.NewMemory()
	return &fixture{svc: NewProviderService(cfg, secrets, NewRegistry(cfg, secrets)), cfg: cfg, secrets: secrets, dir: dir}
}

func (f *fixture) addProvider(t *testing.T, baseURL string) domain.ProviderConfig {
	t.Helper()
	p, err := f.svc.SaveProvider(context.Background(), domain.ProviderConfig{Name: "Fake", Kind: domain.ProviderOpenAICompatible, BaseURL: baseURL})
	if err != nil {
		t.Fatal(err)
	}
	return p
}

func TestProviderCRUDPersistsAndReopens(t *testing.T) {
	ctx := context.Background()
	f := newFixture(t)
	if list, _ := f.svc.ListProviders(ctx); len(list) != 0 {
		t.Fatalf("fresh config must be empty, got %+v", list)
	}
	p, err := f.svc.SaveProvider(ctx, domain.ProviderConfig{Name: " Ollama ", Kind: domain.ProviderOpenAICompatible, BaseURL: "http://localhost:11434/v1/", HasAPIKey: true})
	if err != nil || p.ID == "" || p.HasAPIKey || p.Name != "Ollama" || p.BaseURL != "http://localhost:11434/v1" {
		t.Fatalf("create = %+v, %v", p, err)
	}
	p.Name = "Ollama locale"
	if _, err := f.svc.SaveProvider(ctx, p); err != nil {
		t.Fatal(err)
	}
	// Anthropic and Gemini can be saved.
	if _, err := f.svc.SaveProvider(ctx, domain.ProviderConfig{Name: "Claude", Kind: domain.ProviderAnthropic, BaseURL: "https://api.anthropic.com"}); err != nil {
		t.Fatal(err)
	}

	// Reopen from disk.
	cfg2, err := appconfig.NewConfigStore(f.dir)
	if err != nil {
		t.Fatal(err)
	}
	svc2 := NewProviderService(cfg2, f.secrets, NewRegistry(cfg2, f.secrets))
	list, _ := svc2.ListProviders(ctx)
	if len(list) != 2 || list[0].Name != "Ollama locale" || list[0].ID != p.ID {
		t.Fatalf("after reopen = %+v", list)
	}

	_, err = f.svc.SaveProvider(ctx, domain.ProviderConfig{ID: "missing", Name: "x", Kind: domain.ProviderGemini, BaseURL: "https://x.example"})
	wantCode(t, err, CodeNotFound)
}

func TestSaveProviderValidation(t *testing.T) {
	ctx := context.Background()
	f := newFixture(t)
	bad := []domain.ProviderConfig{
		{Name: "", Kind: domain.ProviderOpenAICompatible, BaseURL: "http://a.example"},
		{Name: "x", Kind: "bogus", BaseURL: "http://a.example"},
		{Name: "x", Kind: domain.ProviderOpenAICompatible, BaseURL: ""},
		{Name: "x", Kind: domain.ProviderOpenAICompatible, BaseURL: "localhost:11434"},
		{Name: "x", Kind: domain.ProviderOpenAICompatible, BaseURL: "ftp://a.example"},
		{Name: "x", Kind: domain.ProviderOpenAICompatible, BaseURL: "http://u:p@a.example"},
		{Name: "x", Kind: domain.ProviderOpenAICompatible, BaseURL: "http://a.example/v1?key=abc"},
	}
	for _, in := range bad {
		_, err := f.svc.SaveProvider(ctx, in)
		wantCode(t, err, CodeInvalidInput)
	}
	if list, _ := f.svc.ListProviders(ctx); len(list) != 0 {
		t.Errorf("invalid providers were saved: %+v", list)
	}
}

func TestHasAPIKeyFromKeyring(t *testing.T) {
	ctx := context.Background()
	f := newFixture(t)
	p := f.addProvider(t, "http://localhost:1/v1")
	if err := f.svc.SetAPIKey(ctx, p.ID, testSecret); err != nil {
		t.Fatal(err)
	}
	list, _ := f.svc.ListProviders(ctx)
	if !list[0].HasAPIKey {
		t.Fatal("HasAPIKey must be true after SetAPIKey")
	}
	if got, err := f.secrets.Get(p.ID); err != nil || got != testSecret {
		t.Fatalf("keyring = %q, %v", got, err)
	}
	if err := f.svc.SetAPIKey(ctx, p.ID, "  "); err != nil {
		t.Fatal(err)
	}
	if list, _ = f.svc.ListProviders(ctx); list[0].HasAPIKey {
		t.Error("empty key must remove the key")
	}
	if err := f.svc.SetAPIKey(ctx, p.ID, ""); err != nil {
		t.Errorf("removing a missing key must succeed: %v", err)
	}
	wantCode(t, f.svc.SetAPIKey(ctx, "nope", testSecret), CodeNotFound)
}

type unavailableSecrets struct{}

func (unavailableSecrets) Get(string) (string, error) { return "", keyring.ErrUnavailable }
func (unavailableSecrets) Set(string, string) error   { return keyring.ErrUnavailable }
func (unavailableSecrets) Delete(string) error        { return keyring.ErrUnavailable }

func TestKeyringUnavailable(t *testing.T) {
	ctx := context.Background()
	cfg, _ := appconfig.NewConfigStore(t.TempDir())
	svc := NewProviderService(cfg, unavailableSecrets{}, NewRegistry(cfg, unavailableSecrets{}))
	p, err := svc.SaveProvider(ctx, domain.ProviderConfig{Name: "x", Kind: domain.ProviderOpenAICompatible, BaseURL: "http://localhost:1/v1"})
	if err != nil {
		t.Fatal(err)
	}
	// The list must not fail and reports no key.
	list, err := svc.ListProviders(ctx)
	if err != nil || len(list) != 1 || list[0].HasAPIKey {
		t.Fatalf("ListProviders = %+v, %v", list, err)
	}
	wantCode(t, svc.SetAPIKey(ctx, p.ID, testSecret), CodeKeyringUnavailable)
	// Unreachable endpoint: the keyring state alone must not block the call.
	ct, err := svc.TestConnection(ctx, p.ID, "m")
	if err != nil || ct.OK || ct.Error == "" {
		t.Fatalf("TestConnection = %+v, %v", ct, err)
	}
	// Deleting the provider still works.
	if err := svc.DeleteProvider(ctx, p.ID); err != nil {
		t.Errorf("DeleteProvider: %v", err)
	}
}

func newUnavailableService(t *testing.T, baseURL string) (*ProviderService, domain.ProviderConfig) {
	t.Helper()
	cfg, _ := appconfig.NewConfigStore(t.TempDir())
	svc := NewProviderService(cfg, unavailableSecrets{}, NewRegistry(cfg, unavailableSecrets{}))
	p, err := svc.SaveProvider(context.Background(), domain.ProviderConfig{Name: "x", Kind: domain.ProviderOpenAICompatible, BaseURL: baseURL})
	if err != nil {
		t.Fatal(err)
	}
	return svc, p
}

// A keyless local provider keeps working while the keyring is down.
func TestKeyringUnavailableKeylessProviderWorks(t *testing.T) {
	ctx := context.Background()
	srv := newFakeLLM(t)
	svc, p := newUnavailableService(t, srv.baseURL())
	models, err := svc.DiscoverModels(ctx, p.ID)
	if err != nil || len(models) != 2 {
		t.Fatalf("DiscoverModels = %+v, %v", models, err)
	}
	ct, err := svc.TestConnection(ctx, p.ID, "")
	if err != nil || !ct.OK {
		t.Fatalf("TestConnection = %+v, %v", ct, err)
	}
	if _, err := svc.registry.ForProvider(p.ID); err != nil {
		t.Errorf("registry.ForProvider: %v", err)
	}
}

// A server that wants a key, with the keyring down, reports the keyring.
func TestKeyringUnavailableAuthFailure(t *testing.T) {
	ctx := context.Background()
	srv := newFakeLLM(t)
	srv.wantKey = testSecret
	svc, p := newUnavailableService(t, srv.baseURL())
	_, err := svc.DiscoverModels(ctx, p.ID)
	wantCode(t, err, CodeKeyringUnavailable)
	ct, err := svc.TestConnection(ctx, p.ID, "model-a")
	if err != nil || ct.OK || !strings.Contains(ct.Error, "portachiavi") {
		t.Fatalf("TestConnection = %+v, %v", ct, err)
	}
	ct, err = svc.TestConnection(ctx, p.ID, "")
	if err != nil || ct.OK || !strings.Contains(ct.Error, "portachiavi") {
		t.Fatalf("TestConnection (no model) = %+v, %v", ct, err)
	}
}

// SetRoleMatrix racing DeleteProvider must end in ok or a typed error,
// never internal.
func TestSetRoleMatrixDeleteProviderRace(t *testing.T) {
	ctx := context.Background()
	f := newFixture(t)
	for i := 0; i < 40; i++ {
		p := f.addProvider(t, "http://localhost:1/v1")
		m := domain.DefaultRoleMatrix()
		m.Writer.ProviderID, m.Writer.Model = p.ID, "m"
		var wg sync.WaitGroup
		var setErr error
		wg.Add(2)
		go func() { defer wg.Done(); _, setErr = f.svc.SetRoleMatrix(ctx, m) }()
		go func() { defer wg.Done(); _ = f.svc.DeleteProvider(ctx, p.ID) }()
		wg.Wait()
		if setErr != nil {
			var ae *AppError
			if !errors.As(setErr, &ae) || (ae.Code != CodeNotFound && ae.Code != CodeInvalidInput) {
				t.Fatalf("SetRoleMatrix raced with DeleteProvider: %v", setErr)
			}
		}
		// Final state is consistent: no role points at a missing provider.
		got, _ := f.svc.GetRoleMatrix(ctx)
		for _, rp := range []domain.RoleProfile{got.Writer, got.Reviewer, got.Summarizer} {
			if rp.ProviderID != "" {
				if _, ok := f.cfg.Provider(rp.ProviderID); !ok {
					t.Fatalf("role points at a deleted provider %s", rp.ProviderID)
				}
			}
		}
	}
}

func TestDeleteProviderRemovesKeyAndRoles(t *testing.T) {
	ctx := context.Background()
	f := newFixture(t)
	p := f.addProvider(t, "http://localhost:1/v1")
	other := f.addProvider(t, "http://localhost:2/v1")
	if err := f.svc.SetAPIKey(ctx, p.ID, testSecret); err != nil {
		t.Fatal(err)
	}
	m := domain.DefaultRoleMatrix()
	m.Writer.ProviderID, m.Writer.Model = p.ID, "m1"
	m.Reviewer.ProviderID, m.Reviewer.Model = other.ID, "m2"
	m.Summarizer.ProviderID, m.Summarizer.Model = p.ID, "m3"
	if _, err := f.svc.SetRoleMatrix(ctx, m); err != nil {
		t.Fatal(err)
	}
	if err := f.svc.DeleteProvider(ctx, p.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := f.secrets.Get(p.ID); !errors.Is(err, keyring.ErrNotFound) {
		t.Errorf("key still in the keyring: %v", err)
	}
	got, _ := f.svc.GetRoleMatrix(ctx)
	if got.Writer.ProviderID != "" || got.Writer.Model != "" || got.Summarizer.ProviderID != "" || got.Reviewer.ProviderID != other.ID {
		t.Errorf("roles after delete = %+v", got)
	}
	// Persisted.
	cfg2, err := appconfig.NewConfigStore(f.dir)
	if err != nil || len(cfg2.Get().Providers) != 1 || cfg2.Get().RoleMatrix.Writer.ProviderID != "" {
		t.Fatalf("reopened config = %+v, %v", cfg2.Get(), err)
	}
	wantCode(t, f.svc.DeleteProvider(ctx, p.ID), CodeNotFound)
}

func TestAPIKeyNeverLeaks(t *testing.T) {
	ctx := context.Background()
	f := newFixture(t)
	srv := newFakeLLM(t)
	srv.wantKey = "another-key"
	p := f.addProvider(t, srv.baseURL())
	if err := f.svc.SetAPIKey(ctx, p.ID, testSecret); err != nil {
		t.Fatal(err)
	}
	list, _ := f.svc.ListProviders(ctx)
	matrix, _ := f.svc.GetRoleMatrix(ctx)
	models, merr := f.svc.DiscoverModels(ctx, p.ID)
	ct, terr := f.svc.TestConnection(ctx, p.ID, "m")
	_, nferr := f.svc.DiscoverModels(ctx, "nope")
	for name, v := range map[string]any{"list": list, "matrix": matrix, "models": models, "merr": fmt.Sprint(merr), "test": ct, "terr": fmt.Sprint(terr), "nf": fmt.Sprint(nferr), "svc": fmt.Sprintf("%+v", f.svc)} {
		b, _ := json.Marshal(v)
		if strings.Contains(string(b), testSecret) || strings.Contains(fmt.Sprintf("%+v", v), testSecret) {
			t.Errorf("%s contains the API key", name)
		}
	}
	entries, _ := os.ReadDir(f.dir)
	for _, e := range entries {
		data, _ := os.ReadFile(filepath.Join(f.dir, e.Name()))
		if strings.Contains(string(data), testSecret) {
			t.Errorf("%s contains the API key", e.Name())
		}
	}
	if len(entries) == 0 {
		t.Error("expected config files on disk")
	}
}

func TestDiscoverModels(t *testing.T) {
	ctx := context.Background()
	f := newFixture(t)
	srv := newFakeLLM(t)
	p := f.addProvider(t, srv.baseURL())
	models, err := f.svc.DiscoverModels(ctx, p.ID)
	if err != nil || len(models) != 2 || models[0].ID != "model-a" || models[0].ContextWindow != 4096 {
		t.Fatalf("DiscoverModels = %+v, %v", models, err)
	}
	_, err = f.svc.DiscoverModels(ctx, "nope")
	wantCode(t, err, CodeNotFound)
	// Anthropic is a supported kind: it talks to its own base URL (here the fake
	// server, which answers /v1/models like an OpenAI endpoint with a "data" list).
	a, _ := f.svc.SaveProvider(ctx, domain.ProviderConfig{Name: "Claude", Kind: domain.ProviderAnthropic, BaseURL: srv.URL})
	models, err = f.svc.DiscoverModels(ctx, a.ID)
	if err != nil || len(models) != 2 || models[0].ID != "model-a" {
		t.Fatalf("anthropic DiscoverModels = %+v, %v", models, err)
	}
}

func TestTestConnection(t *testing.T) {
	ctx := context.Background()
	f := newFixture(t)
	srv := newFakeLLM(t)
	srv.wantKey = testSecret
	p := f.addProvider(t, srv.baseURL())
	if err := f.svc.SetAPIKey(ctx, p.ID, testSecret); err != nil {
		t.Fatal(err)
	}
	ct, err := f.svc.TestConnection(ctx, p.ID, "model-a")
	if err != nil || !ct.OK || ct.TTFTMs <= 0 {
		t.Fatalf("explicit model = %+v, %v", ct, err)
	}
	// Empty model: first discovered one.
	ct, err = f.svc.TestConnection(ctx, p.ID, "")
	if err != nil || !ct.OK || ct.TTFTMs <= 0 {
		t.Fatalf("empty model = %+v, %v", ct, err)
	}
	// Empty model with a role assigned: its model is used.
	m := domain.DefaultRoleMatrix()
	m.Reviewer.ProviderID, m.Reviewer.Model = p.ID, "role-model"
	if _, err := f.svc.SetRoleMatrix(ctx, m); err != nil {
		t.Fatal(err)
	}
	if got := f.svc.roleModel(p.ID); got != "role-model" {
		t.Errorf("roleModel = %q", got)
	}
	if ct, err = f.svc.TestConnection(ctx, p.ID, ""); err != nil || !ct.OK {
		t.Fatalf("role model = %+v, %v", ct, err)
	}

	// Wrong key: the failure is inside ConnectionTest, already sanitized.
	if err := f.svc.SetAPIKey(ctx, p.ID, "wrong-key"); err != nil {
		t.Fatal(err)
	}
	ct, err = f.svc.TestConnection(ctx, p.ID, "model-a")
	if err != nil || ct.OK || ct.Error == "" || strings.Contains(ct.Error, "wrong-key") {
		t.Fatalf("401 = %+v, %v", ct, err)
	}

	_, err = f.svc.TestConnection(ctx, "nope", "")
	wantCode(t, err, CodeNotFound)
	// Gemini is a supported kind: a failing endpoint (the fake server has no
	// /v1beta route) is reported inside ConnectionTest, not as an unsupported kind.
	a, _ := f.svc.SaveProvider(ctx, domain.ProviderConfig{Name: "Gem", Kind: domain.ProviderGemini, BaseURL: srv.URL})
	ct, err = f.svc.TestConnection(ctx, a.ID, "gemini-x")
	if err != nil || ct.OK || ct.Error == "" {
		t.Fatalf("gemini = %+v, %v", ct, err)
	}
}

func TestProviderErrorCodeMapping(t *testing.T) {
	ctx := context.Background()
	f := newFixture(t)
	srv := newFakeLLM(t)
	srv.wantKey = "right"
	p := f.addProvider(t, srv.baseURL())

	_, err := f.svc.DiscoverModels(ctx, p.ID) // no key: 401
	wantCode(t, err, CodeAuth)
	if strings.Contains(err.Error(), srv.URL) {
		t.Errorf("message carries the URL: %v", err)
	}

	srv.wantKey, srv.status = "", http.StatusTooManyRequests
	_, err = f.svc.DiscoverModels(ctx, p.ID)
	wantCode(t, err, CodeRateLimited)
	var ae *AppError
	if !errors.As(err, &ae) || ae.RetryAfterSeconds != 7 {
		t.Errorf("RetryAfterSeconds = %+v", ae)
	}
	b, _ := json.Marshal(ae)
	if !strings.Contains(string(b), `"retryAfterSeconds":7`) {
		t.Errorf("json = %s", b)
	}

	srv.status = http.StatusBadGateway
	_, err = f.svc.DiscoverModels(ctx, p.ID)
	wantCode(t, err, CodeProviderUnavailable)
	srv.status = http.StatusBadRequest
	_, err = f.svc.DiscoverModels(ctx, p.ID)
	wantCode(t, err, CodeProviderBadRequest)

	// Other codes come straight from the sentinels.
	for sentinel, code := range map[error]ErrorCode{
		keyring.ErrUnavailable: CodeKeyringUnavailable,
	} {
		wantCode(t, toAppError(fmt.Errorf("wrap: %w", sentinel)), code)
	}
	if b, _ := json.Marshal(&AppError{Code: CodeAuth, Message: "m"}); strings.Contains(string(b), "retryAfter") {
		t.Errorf("retryAfterSeconds must be omitted when zero: %s", b)
	}
}

func TestRoleMatrix(t *testing.T) {
	ctx := context.Background()
	f := newFixture(t)
	p := f.addProvider(t, "http://localhost:1/v1")
	m, _ := f.svc.GetRoleMatrix(ctx)
	if m.Writer.Temperature != 0.75 || m.Reviewer.Temperature != 0.15 {
		t.Fatalf("defaults = %+v", m)
	}
	top := 0.9
	m.Writer.TopP = &top
	m.Writer.ProviderID, m.Writer.Model = p.ID, "m1"
	m.Writer.Role = domain.RoleReviewer // forced back to its slot
	got, err := f.svc.SetRoleMatrix(ctx, m)
	if err != nil || got.Writer.Role != domain.RoleWriter || *got.Writer.TopP != 0.9 {
		t.Fatalf("SetRoleMatrix = %+v, %v", got, err)
	}
	top = 0.1
	if again, _ := f.svc.GetRoleMatrix(ctx); *again.Writer.TopP != 0.9 {
		t.Error("TopP aliased with the caller")
	}
	cfg2, _ := appconfig.NewConfigStore(f.dir)
	if cfg2.Get().RoleMatrix.Writer.Model != "m1" {
		t.Error("matrix not persisted")
	}

	valid := got
	mutations := map[string]func(*domain.RoleMatrix){
		"temperature high":  func(m *domain.RoleMatrix) { m.Reviewer.Temperature = 2.5 },
		"temperature low":   func(m *domain.RoleMatrix) { m.Reviewer.Temperature = -0.1 },
		"topP high":         func(m *domain.RoleMatrix) { v := 1.5; m.Reviewer.TopP = &v },
		"topP low":          func(m *domain.RoleMatrix) { v := -1.0; m.Reviewer.TopP = &v },
		"max tokens zero":   func(m *domain.RoleMatrix) { m.Reviewer.MaxOutputTokens = 0 },
		"context negative":  func(m *domain.RoleMatrix) { m.Reviewer.ContextWindow = -1 },
		"effort invalid":    func(m *domain.RoleMatrix) { m.Reviewer.ReasoningEffort = "extreme" },
		"budget negative":   func(m *domain.RoleMatrix) { m.Reviewer.ReasoningBudget = -1 },
		"provider no model": func(m *domain.RoleMatrix) { m.Reviewer.ProviderID, m.Reviewer.Model = p.ID, "" },
	}
	for name, mut := range mutations {
		in := valid
		mut(&in)
		if _, err := f.svc.SetRoleMatrix(ctx, in); err == nil {
			t.Errorf("%s: expected an error", name)
		} else {
			wantCode(t, err, CodeInvalidInput)
		}
	}
	in := valid
	in.Summarizer.ProviderID, in.Summarizer.Model = "missing", "m"
	_, err = f.svc.SetRoleMatrix(ctx, in)
	wantCode(t, err, CodeNotFound)
	if after, _ := f.svc.GetRoleMatrix(ctx); after.Writer.Model != "m1" || after.Reviewer.Temperature != 0.15 {
		t.Errorf("a rejected matrix changed the stored one: %+v", after)
	}
}

func TestReasoningExhaustedMapsToStableCode(t *testing.T) {
	err := toAppError(&llm.APIError{Kind: llm.ErrReasoningExhausted})
	wantCode(t, err, CodeReasoningExhausted)
	if codeOf(t, err) != "reasoning_exhausted" || !strings.Contains(err.Error(), "reasoning") {
		t.Errorf("err = %v", err)
	}
}

func TestConfigWarnings(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "config.json"), []byte("{not json"), 0o600); err != nil {
		t.Fatal(err)
	}
	cfg, cfgErr := appconfig.NewConfigStore(dir)
	if !errors.Is(cfgErr, appconfig.ErrConfigReset) {
		t.Fatalf("expected ErrConfigReset, got %v", cfgErr)
	}
	secrets := keyring.NewMemory()
	svc := NewProviderService(cfg, secrets, NewRegistry(cfg, secrets), WithConfigError(cfgErr))
	w, err := svc.GetConfigWarnings()
	if err != nil || len(w) != 1 || !strings.Contains(w[0], "reimpostata") || !strings.Contains(w[0], "config.json.bad-") {
		t.Fatalf("warnings = %q, %v", w, err)
	}
	clean := newFixture(t)
	if w, _ := clean.svc.GetConfigWarnings(); w == nil || len(w) != 0 {
		t.Errorf("clean config must give an empty, non-nil list: %#v", w)
	}
}

// SetAPIKey drops the cached driver (which holds the old key), even when the
// keyring write fails.
func TestSetAPIKeyEvictsCachedDriver(t *testing.T) {
	ctx := context.Background()
	cfg, _ := appconfig.NewConfigStore(t.TempDir())
	builds := 0
	reg := NewRegistry(cfg, unavailableSecrets{},
		llm.WithFactory(domain.ProviderOpenAICompatible, func(c domain.ProviderConfig, key string) (llm.Provider, error) {
			builds++
			return llm.NewOpenAI(c.BaseURL, key), nil
		}))
	svc := NewProviderService(cfg, unavailableSecrets{}, reg)
	p, err := svc.SaveProvider(ctx, domain.ProviderConfig{Name: "x", Kind: domain.ProviderOpenAICompatible, BaseURL: "http://localhost:1/v1"})
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 2; i++ {
		if _, err := reg.ForProvider(p.ID); err != nil {
			t.Fatal(err)
		}
	}
	if builds != 1 {
		t.Fatalf("builds = %d, want 1", builds)
	}
	wantCode(t, svc.SetAPIKey(ctx, p.ID, testSecret), CodeKeyringUnavailable)
	if _, err := reg.ForProvider(p.ID); err != nil || builds != 2 {
		t.Errorf("after SetAPIKey: builds = %d, err %v (driver not evicted)", builds, err)
	}
}
