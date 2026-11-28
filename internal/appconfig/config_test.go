package appconfig

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"sync"
	"testing"

	"github.com/efremropelato/soniae/internal/domain"
)

func provider(id string) ProviderEntry {
	return ProviderEntry{ID: id, Name: "P " + id, Kind: domain.ProviderOpenAICompatible, BaseURL: "http://localhost:11434/v1"}
}

func TestLoadMissingIsDefault(t *testing.T) {
	cfg, err := Load(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	if len(cfg.Providers) != 0 || cfg.RoleMatrix != domain.DefaultRoleMatrix() || cfg.Version != 1 {
		t.Fatalf("unexpected default: %+v", cfg)
	}
}

func TestSaveLoadRoundTripAndPerms(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "Soniae")
	cfg := DefaultConfig()
	cfg.Providers = []ProviderEntry{provider("a")}
	cfg.RoleMatrix.Writer.ProviderID = "a"
	cfg.RoleMatrix.Writer.Model = "m"
	if err := Save(dir, cfg); err != nil {
		t.Fatal(err)
	}
	got, err := Load(dir)
	if err != nil || got.Providers[0] != cfg.Providers[0] || got.RoleMatrix.Writer.Model != "m" {
		t.Fatalf("round trip: %+v, %v", got, err)
	}
	if runtime.GOOS != "windows" {
		di, _ := os.Stat(dir)
		fi, _ := os.Stat(filepath.Join(dir, "config.json"))
		if di.Mode().Perm() != 0o700 || fi.Mode().Perm() != 0o600 {
			t.Fatalf("perms dir=%v file=%v", di.Mode().Perm(), fi.Mode().Perm())
		}
	}
	if m, _ := filepath.Glob(filepath.Join(dir, "*.tmp-*")); len(m) != 0 {
		t.Fatalf("leftover tmp files: %v", m)
	}
}

func TestLoadCorruptAndUnknownVersion(t *testing.T) {
	for name, content := range map[string]string{
		"corrupt":  "{not json",
		"version":  `{"version": 99, "providers": []}`,
		"dangling": `{"version":1,"providers":[],"roleMatrix":{"writer":{"role":"writer","providerId":"ghost"}}}`,
		"badkind":  `{"version":1,"providers":[{"id":"a","name":"x","kind":"nope","baseUrl":"http://h"}]}`,
	} {
		t.Run(name, func(t *testing.T) {
			dir := t.TempDir()
			path := filepath.Join(dir, "config.json")
			if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
				t.Fatal(err)
			}
			cfg, err := Load(dir)
			if !errors.Is(err, ErrConfigReset) {
				t.Fatalf("err = %v, want ErrConfigReset", err)
			}
			if len(cfg.Providers) != 0 || cfg.RoleMatrix != domain.DefaultRoleMatrix() {
				t.Fatalf("not default: %+v", cfg)
			}
			if _, err := os.Stat(path); !errors.Is(err, os.ErrNotExist) {
				t.Fatal("original file should have been renamed")
			}
			bad, _ := filepath.Glob(path + ".bad-*")
			if len(bad) != 1 {
				t.Fatalf("backup files: %v", bad)
			}
			if b, _ := os.ReadFile(bad[0]); string(b) != content {
				t.Fatal("backup content differs")
			}
			// After the reset a fresh Load is clean.
			if _, err := Load(dir); err != nil {
				t.Fatalf("second load: %v", err)
			}
		})
	}
}

func TestValidate(t *testing.T) {
	bad := map[string]func(*Config){
		"dup id":       func(c *Config) { c.Providers = []ProviderEntry{provider("a"), provider("a")} },
		"empty id":     func(c *Config) { c.Providers = []ProviderEntry{provider("")} },
		"kind":         func(c *Config) { p := provider("a"); p.Kind = "x"; c.Providers = []ProviderEntry{p} },
		"relative":     func(c *Config) { p := provider("a"); p.BaseURL = "/v1"; c.Providers = []ProviderEntry{p} },
		"scheme":       func(c *Config) { p := provider("a"); p.BaseURL = "ftp://h/v1"; c.Providers = []ProviderEntry{p} },
		"no host":      func(c *Config) { p := provider("a"); p.BaseURL = "http://"; c.Providers = []ProviderEntry{p} },
		"unknown role": func(c *Config) { c.RoleMatrix.Reviewer.ProviderID = "ghost" },
	}
	for name, mut := range bad {
		cfg := DefaultConfig()
		mut(&cfg)
		if err := cfg.Validate(); err == nil {
			t.Errorf("%s: expected error", name)
		}
		if err := Save(t.TempDir(), cfg); err == nil {
			t.Errorf("%s: Save accepted invalid config", name)
		}
	}
	ok := DefaultConfig()
	ok.Providers = []ProviderEntry{provider("a")}
	ok.RoleMatrix.Summarizer.ProviderID = "a"
	if err := ok.Validate(); err != nil {
		t.Fatal(err)
	}
}

func TestNoSecretFieldsInJSON(t *testing.T) {
	dir := t.TempDir()
	cfg := DefaultConfig()
	cfg.Providers = []ProviderEntry{provider("a")}
	if err := Save(dir, cfg); err != nil {
		t.Fatal(err)
	}
	data, _ := os.ReadFile(filepath.Join(dir, "config.json"))
	re := regexp.MustCompile(`(?i)"(key|api_?key|token|access_?token|secret|password)"\s*:`)
	if m := re.FindString(string(data)); m != "" {
		t.Fatalf("config.json has a secret-looking field %s:\n%s", m, data)
	}
	if strings.Contains(string(data), "hasApiKey") {
		t.Fatal("hasApiKey must not be persisted")
	}
}

func TestConfigStoreUpdate(t *testing.T) {
	dir := t.TempDir()
	s, err := NewConfigStore(dir)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.Update(func(c *Config) error { c.Providers = append(c.Providers, provider("a")); return nil }); err != nil {
		t.Fatal(err)
	}
	// Failing callback and invalid result leave the state untouched.
	boom := errors.New("boom")
	if err := s.Update(func(c *Config) error { c.Providers = nil; return boom }); !errors.Is(err, boom) {
		t.Fatal(err)
	}
	if err := s.Update(func(c *Config) error { c.RoleMatrix.Writer.ProviderID = "ghost"; return nil }); err == nil {
		t.Fatal("expected validation error")
	}
	got := s.Get()
	if len(got.Providers) != 1 || got.RoleMatrix.Writer.ProviderID != "" {
		t.Fatalf("state changed: %+v", got)
	}
	// Get returns a copy.
	got.Providers[0].Name = "mutated"
	if s.Get().Providers[0].Name == "mutated" {
		t.Fatal("Get leaks internal slice")
	}
	// Persisted and reloadable.
	s2, err := NewConfigStore(dir)
	if err != nil || len(s2.Get().Providers) != 1 {
		t.Fatalf("reload: %v", err)
	}
}

func TestConfigStoreReportsReset(t *testing.T) {
	dir := t.TempDir()
	_ = os.WriteFile(filepath.Join(dir, "config.json"), []byte("garbage"), 0o600)
	s, err := NewConfigStore(dir)
	if !errors.Is(err, ErrConfigReset) || s == nil {
		t.Fatalf("got %v, %v", s, err)
	}
}

func TestConfigStoreConcurrent(t *testing.T) {
	s, _ := NewConfigStore(t.TempDir())
	var wg sync.WaitGroup
	for i := range 16 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_ = s.Update(func(c *Config) error {
				c.Providers = append(c.Providers, provider(fmt.Sprintf("p%d", i)))
				return nil
			})
			_ = s.Get()
		}()
	}
	wg.Wait()
	if n := len(s.Get().Providers); n != 16 {
		t.Fatalf("providers = %d, want 16", n)
	}
}
