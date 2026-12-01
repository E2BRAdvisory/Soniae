package appconfig

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"sync"
	"time"

	"github.com/efremropelato/soniae/internal/domain"
)

const (
	configFile = "config.json"
	// ConfigVersion is the current config.json schema version.
	ConfigVersion = 1
)

// ErrConfigReset is returned by Load together with a default Config when the
// file was corrupt, semantically invalid or of an unknown version. The old
// file is kept next to it as config.json.bad-<timestamp>.
var ErrConfigReset = errors.New("config file was unreadable and has been reset to defaults")

// ProviderEntry is a provider as persisted. The API key lives in the OS
// keyring only; HasAPIKey is derived from it at runtime and never stored.
type ProviderEntry struct {
	ID      string              `json:"id"`
	Name    string              `json:"name"`
	Kind    domain.ProviderKind `json:"kind"`
	BaseURL string              `json:"baseUrl"`
}

// Config is the application configuration (config.json).
type Config struct {
	Version    int               `json:"version"`
	Providers  []ProviderEntry   `json:"providers"`
	RoleMatrix domain.RoleMatrix `json:"roleMatrix"`
	// UI holds the interface preferences; absent in files written before M8
	// (the defaults apply).
	UI UIPrefs `json:"ui"`
}

// DefaultConfig returns an empty configuration.
func DefaultConfig() Config {
	return Config{Version: ConfigVersion, Providers: []ProviderEntry{}, RoleMatrix: domain.DefaultRoleMatrix(), UI: DefaultUIPrefs()}
}

func (c Config) clone() Config {
	c.Providers = slices.Clone(c.Providers)
	if c.Providers == nil {
		c.Providers = []ProviderEntry{}
	}
	if p := c.RoleMatrix.Writer.TopP; p != nil {
		v := *p
		c.RoleMatrix.Writer.TopP = &v
	}
	if p := c.RoleMatrix.Reviewer.TopP; p != nil {
		v := *p
		c.RoleMatrix.Reviewer.TopP = &v
	}
	if p := c.RoleMatrix.Summarizer.TopP; p != nil {
		v := *p
		c.RoleMatrix.Summarizer.TopP = &v
	}
	return c
}

// Validate checks unique IDs, kinds, absolute http(s) base URLs and that
// every role points to an existing provider or to "".
func (c Config) Validate() error {
	ids := make(map[string]struct{}, len(c.Providers))
	for i, p := range c.Providers {
		if p.ID == "" {
			return fmt.Errorf("provider %d: empty id", i)
		}
		if _, dup := ids[p.ID]; dup {
			return fmt.Errorf("provider %q: duplicate id", p.ID)
		}
		ids[p.ID] = struct{}{}
		if !p.Kind.Valid() {
			return fmt.Errorf("provider %q: invalid kind %q", p.ID, p.Kind)
		}
		u, err := url.Parse(p.BaseURL)
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
			return fmt.Errorf("provider %q: base URL must be an absolute http or https URL", p.ID)
		}
	}
	for _, r := range []domain.RoleProfile{c.RoleMatrix.Writer, c.RoleMatrix.Reviewer, c.RoleMatrix.Summarizer} {
		if r.ProviderID == "" {
			continue
		}
		if _, ok := ids[r.ProviderID]; !ok {
			return fmt.Errorf("role %q: unknown provider %q", r.Role, r.ProviderID)
		}
	}
	return nil
}

// Load reads <dir>/config.json. A missing file yields the defaults. A
// corrupt, invalid or unknown-version file is renamed to
// config.json.bad-<timestamp> and the defaults are returned together with an
// error wrapping ErrConfigReset.
func Load(dir string) (Config, error) {
	path := filepath.Join(dir, configFile)
	data, err := os.ReadFile(path) //nolint:gosec // path is the app config dir, not user input
	if errors.Is(err, os.ErrNotExist) {
		return DefaultConfig(), nil
	}
	if err != nil {
		return DefaultConfig(), fmt.Errorf("read config: %w", err)
	}
	cfg := DefaultConfig()
	var problem error
	switch uerr := json.Unmarshal(data, &cfg); {
	case uerr != nil:
		problem = fmt.Errorf("decode: %w", uerr)
	case cfg.Version != ConfigVersion:
		problem = fmt.Errorf("unsupported version %d", cfg.Version)
	default:
		cfg = cfg.clone()
		cfg.UI = cfg.UI.normalized()
		problem = cfg.Validate()
	}
	if problem == nil {
		return cfg, nil
	}
	bad := path + ".bad-" + time.Now().UTC().Format("20060102T150405.000000000Z")
	if rerr := os.Rename(path, bad); rerr != nil {
		return DefaultConfig(), fmt.Errorf("%w (%w); backup failed: %w", ErrConfigReset, problem, rerr)
	}
	return DefaultConfig(), fmt.Errorf("%w (%w); previous file kept as %s", ErrConfigReset, problem, filepath.Base(bad))
}

// Save validates and writes cfg atomically (tmp + rename) to <dir>/config.json.
func Save(dir string, cfg Config) (err error) {
	if dir == "" {
		return errors.New("no config directory available")
	}
	cfg.Version = ConfigVersion
	cfg = cfg.clone()
	if err := cfg.Validate(); err != nil {
		return fmt.Errorf("invalid config: %w", err)
	}
	if err := cfg.UI.Validate(); err != nil {
		return fmt.Errorf("invalid config: %w", err)
	}
	if err := os.MkdirAll(dir, dirPerm); err != nil {
		return fmt.Errorf("create config dir: %w", err)
	}
	data, err := json.MarshalIndent(cfg, "", "  ")
	if err != nil {
		return fmt.Errorf("encode config: %w", err)
	}
	tmp, err := os.CreateTemp(dir, configFile+".tmp-*") // created 0600
	if err != nil {
		return fmt.Errorf("write config: %w", err)
	}
	defer func() {
		if err != nil {
			_ = os.Remove(tmp.Name())
		}
	}()
	if _, err = tmp.Write(data); err == nil {
		err = tmp.Sync()
	}
	if cerr := tmp.Close(); err == nil {
		err = cerr
	}
	if err == nil {
		err = os.Chmod(tmp.Name(), filePerm)
	}
	if err == nil {
		err = os.Rename(tmp.Name(), filepath.Join(dir, configFile))
	}
	if err != nil {
		return fmt.Errorf("write config: %w", err)
	}
	return nil
}

// ConfigStore is a concurrency-safe in-process holder of the Config.
type ConfigStore struct {
	dir string
	mu  sync.Mutex
	cfg Config
}

// NewConfigStore loads the config from dir. When Load reports ErrConfigReset
// the store is still usable (with defaults) and the error is returned so the
// caller can warn the user.
func NewConfigStore(dir string) (*ConfigStore, error) {
	cfg, err := Load(dir)
	if err != nil && !errors.Is(err, ErrConfigReset) {
		return nil, err
	}
	return &ConfigStore{dir: dir, cfg: cfg}, err
}

// Get returns a copy of the current configuration.
func (s *ConfigStore) Get() Config {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.cfg.clone()
}

// Provider returns the provider with the given ID as a domain value. The
// API key lives in the keyring, so HasAPIKey is always false here. Together
// with RoleMatrix it makes ConfigStore an llm.ConfigSource.
func (s *ConfigStore) Provider(id string) (domain.ProviderConfig, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, p := range s.cfg.Providers {
		if p.ID == id {
			return domain.ProviderConfig{ID: p.ID, Name: p.Name, Kind: p.Kind, BaseURL: p.BaseURL}, true
		}
	}
	return domain.ProviderConfig{}, false
}

// RoleMatrix returns a copy of the current role matrix.
func (s *ConfigStore) RoleMatrix() domain.RoleMatrix {
	return s.Get().RoleMatrix
}

// Update applies fn to a copy of the configuration, validates and saves it.
// On any error the stored configuration is left unchanged.
func (s *ConfigStore) Update(fn func(*Config) error) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	next := s.cfg.clone()
	if err := fn(&next); err != nil {
		return err
	}
	next.Version = ConfigVersion
	if err := Save(s.dir, next); err != nil {
		return err
	}
	s.cfg = next.clone()
	return nil
}
