package llm

import (
	"errors"
	"testing"

	"github.com/efremropelato/soniae/internal/domain"
)

type fakeConfig struct {
	providers map[string]domain.ProviderConfig
	matrix    domain.RoleMatrix
}

func (f fakeConfig) Provider(id string) (domain.ProviderConfig, bool) {
	p, ok := f.providers[id]
	return p, ok
}
func (f fakeConfig) RoleMatrix() domain.RoleMatrix { return f.matrix }

type fakeKeys struct {
	keys map[string]string
	err  error
}

func (f fakeKeys) Get(id string) (string, error) {
	if f.err != nil {
		return "", f.err
	}
	return f.keys[id], nil
}

func testConfig() fakeConfig {
	m := domain.DefaultRoleMatrix()
	m.Writer.ProviderID, m.Writer.Model = "local", "llama3"
	m.Reviewer.ProviderID, m.Reviewer.Model = "claude", "sonnet"
	m.Summarizer.ProviderID, m.Summarizer.Model = "missing", "x"
	return fakeConfig{
		providers: map[string]domain.ProviderConfig{
			"local":  {ID: "local", Kind: domain.ProviderOpenAICompatible, BaseURL: "http://localhost:11434/v1"},
			"claude": {ID: "claude", Kind: domain.ProviderAnthropic},
			"gem":    {ID: "gem", Kind: domain.ProviderGemini},
		},
		matrix: m,
	}
}

func TestRegistryResolve(t *testing.T) {
	var gotKey string
	var gotCfg domain.ProviderConfig
	r := NewRegistry(testConfig(), fakeKeys{keys: map[string]string{"local": "k1"}},
		WithFactory(domain.ProviderOpenAICompatible, func(c domain.ProviderConfig, key string) (Provider, error) {
			gotKey, gotCfg = key, c
			return NewOpenAI(c.BaseURL, key), nil
		}))
	p, prof, err := r.Resolve(domain.RoleWriter)
	if err != nil || p == nil {
		t.Fatalf("p=%v err=%v", p, err)
	}
	if prof.Model != "llama3" || prof.Temperature != domain.DefaultWriterTemperature {
		t.Errorf("profile = %+v", prof)
	}
	if gotKey != "k1" || gotCfg.BaseURL != "http://localhost:11434/v1" {
		t.Errorf("factory got key=%q cfg=%+v", gotKey, gotCfg)
	}
}

func TestRegistryDefaultFactory(t *testing.T) {
	r := NewRegistry(testConfig(), fakeKeys{})
	p, _, err := r.Resolve(domain.RoleWriter)
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := p.(*OpenAI); !ok {
		t.Fatalf("got %T", p)
	}
}

func TestRegistryCloudDrivers(t *testing.T) {
	cfg := testConfig()
	cfg.matrix.Writer.ProviderID, cfg.matrix.Writer.Model = "gem", "g"
	r := NewRegistry(cfg, fakeKeys{})
	if p, _, err := r.Resolve(domain.RoleWriter); err != nil {
		t.Errorf("gemini: %v", err)
	} else if _, ok := p.(*Gemini); !ok {
		t.Errorf("gemini driver = %T", p)
	}
	if p, _, err := r.Resolve(domain.RoleReviewer); err != nil {
		t.Errorf("anthropic: %v", err)
	} else if _, ok := p.(*Anthropic); !ok {
		t.Errorf("anthropic driver = %T", p)
	}
}

func TestRegistryErrors(t *testing.T) {
	cfg := testConfig()
	cfg.providers["odd"] = domain.ProviderConfig{ID: "odd", Kind: domain.ProviderKind("odd")}
	cfg.matrix.Writer.ProviderID, cfg.matrix.Writer.Model = "odd", "g"
	r := NewRegistry(cfg, fakeKeys{})
	if _, _, err := r.Resolve(domain.RoleWriter); !errors.Is(err, ErrUnsupportedKind) {
		t.Errorf("unknown kind: %v", err)
	}
	if _, _, err := r.Resolve(domain.RoleSummarizer); !errors.Is(err, ErrProviderNotFound) {
		t.Errorf("missing provider: %v", err)
	}
	if _, _, err := r.Resolve(domain.Role("nope")); !errors.Is(err, ErrRoleNotConfigured) {
		t.Errorf("unknown role: %v", err)
	}

	empty := fakeConfig{matrix: domain.DefaultRoleMatrix()}
	if _, _, err := NewRegistry(empty, fakeKeys{}).Resolve(domain.RoleWriter); !errors.Is(err, ErrRoleNotConfigured) {
		t.Errorf("no provider: %v", err)
	}
	empty.matrix.Writer.ProviderID = "local"
	if _, _, err := NewRegistry(empty, fakeKeys{}).Resolve(domain.RoleWriter); !errors.Is(err, ErrRoleNotConfigured) {
		t.Errorf("no model: %v", err)
	}
}

func TestRegistryKeyHandling(t *testing.T) {
	// An absent key is fine, any other keyring failure is surfaced.
	if _, err := NewRegistry(testConfig(), fakeKeys{err: ErrKeyNotFound}).ForProvider("local"); err != nil {
		t.Errorf("absent key: %v", err)
	}
	boom := errors.New("keyring locked")
	if _, err := NewRegistry(testConfig(), fakeKeys{err: boom}).ForProvider("local"); !errors.Is(err, boom) {
		t.Errorf("keyring error: %v", err)
	}
}

func TestApplyProfile(t *testing.T) {
	topP := 0.8
	prof := domain.RoleProfile{Model: "m", Temperature: 0.15, TopP: &topP, MaxOutputTokens: 777, SystemPrompt: "Be terse.", ReasoningBudget: 4000}
	req := Request{Messages: []Message{{Role: RoleUser, Content: "beat"}}}
	ApplyProfile(&req, prof)
	if req.Model != "m" || req.Temperature != 0.15 || *req.TopP != 0.8 || req.MaxTokens != 777 || req.ReasoningEffort != "medium" {
		t.Errorf("req = %+v", req)
	}
	if len(req.Messages) != 2 || req.Messages[0].Role != RoleSystem || req.Messages[0].Content != "Be terse." {
		t.Errorf("messages = %+v", req.Messages)
	}
	req = Request{Messages: []Message{{Role: RoleUser, Content: "beat"}}}
	ApplyProfile(&req, domain.RoleProfile{Model: "m"})
	if len(req.Messages) != 1 || req.ReasoningEffort != "" {
		t.Errorf("no prompt/no budget: %+v", req)
	}
	// An explicit effort wins over the budget, "none" included.
	for _, eff := range []string{"none", "high"} {
		req = Request{}
		ApplyProfile(&req, domain.RoleProfile{Model: "m", ReasoningBudget: 100, ReasoningEffort: eff})
		if req.ReasoningEffort != eff {
			t.Errorf("effort %q -> %q", eff, req.ReasoningEffort)
		}
	}
	// The budget reaches the driver, unless an explicit effort replaces it.
	req = Request{}
	ApplyProfile(&req, domain.RoleProfile{Model: "m", ReasoningBudget: 5000})
	if req.ReasoningBudget != 5000 || req.ReasoningEffort != "medium" {
		t.Errorf("budget = %d effort %q", req.ReasoningBudget, req.ReasoningEffort)
	}
	req = Request{ReasoningBudget: 9}
	ApplyProfile(&req, domain.RoleProfile{Model: "m", ReasoningBudget: 5000, ReasoningEffort: "low"})
	if req.ReasoningBudget != 0 || req.ReasoningEffort != "low" {
		t.Errorf("explicit effort: budget = %d effort %q", req.ReasoningBudget, req.ReasoningEffort)
	}
	for b, want := range map[int]string{0: "", 1: "low", 2048: "low", 2049: "medium", 8192: "medium", 8193: "high"} {
		if got := effortFromBudget(b); got != want {
			t.Errorf("budget %d = %q, want %q", b, got, want)
		}
	}
}

func TestRegistryEvict(t *testing.T) {
	builds := 0
	cfg := testConfig()
	r := NewRegistry(cfg, fakeKeys{keys: map[string]string{"local": "k1"}},
		WithFactory(domain.ProviderOpenAICompatible, func(c domain.ProviderConfig, key string) (Provider, error) {
			builds++
			return NewOpenAI(c.BaseURL, key), nil
		}))
	for i := 0; i < 2; i++ {
		if _, err := r.ForProvider("local"); err != nil {
			t.Fatal(err)
		}
	}
	if builds != 1 {
		t.Fatalf("builds = %d, want 1 (cached)", builds)
	}
	r.Evict("local")
	r.Evict("unknown") // no-op
	if _, err := r.ForProvider("local"); err != nil || builds != 2 {
		t.Fatalf("after Evict: builds = %d, err %v", builds, err)
	}
	// A provider that disappeared from the config loses its cached driver.
	delete(cfg.providers, "local")
	if _, err := r.ForProvider("local"); !errors.Is(err, ErrProviderNotFound) {
		t.Fatalf("err = %v", err)
	}
	r.mu.Lock()
	_, cached := r.drivers["local"]
	r.mu.Unlock()
	if cached {
		t.Error("driver of a removed provider still cached")
	}
}
