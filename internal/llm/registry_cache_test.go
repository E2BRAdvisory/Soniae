package llm

import (
	"strings"
	"sync"
	"testing"

	"github.com/efremropelato/soniae/internal/domain"
)

// mutableKeys lets a test change the stored key between calls.
type mutableKeys struct {
	mu   sync.Mutex
	keys map[string]string
}

func (m *mutableKeys) Get(id string) (string, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.keys[id], nil
}

func (m *mutableKeys) set(id, k string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.keys[id] = k
}

func TestRegistryCachesDriverUntilConfigOrKeyChanges(t *testing.T) {
	cfg := testConfig()
	keys := &mutableKeys{keys: map[string]string{"local": "k1"}}
	built := 0
	r := NewRegistry(cfg, keys, WithFactory(domain.ProviderOpenAICompatible,
		func(c domain.ProviderConfig, key string) (Provider, error) {
			built++
			return NewOpenAI(c.BaseURL, key), nil
		}))

	p1, err := r.ForProvider("local")
	if err != nil {
		t.Fatal(err)
	}
	p2, _ := r.ForProvider("local")
	if p1 != p2 || built != 1 {
		t.Fatalf("same config must reuse the driver: same=%v built=%d", p1 == p2, built)
	}

	keys.set("local", "k2")
	p3, _ := r.ForProvider("local")
	if p3 == p2 || built != 2 {
		t.Fatalf("a key change must rebuild the driver: same=%v built=%d", p3 == p2, built)
	}

	c := cfg.providers["local"]
	c.BaseURL = "http://127.0.0.1:1234/v1"
	cfg.providers["local"] = c
	p4, _ := r.ForProvider("local")
	if p4 == p3 || built != 3 {
		t.Fatalf("a base URL change must rebuild the driver: same=%v built=%d", p4 == p3, built)
	}
}

func TestFingerprintNeverContainsKey(t *testing.T) {
	const key = "sk-very-secret-123"
	fp := fingerprint(domain.ProviderConfig{Kind: domain.ProviderOpenAICompatible, BaseURL: "http://x/v1"}, key)
	if strings.Contains(fp, key) {
		t.Fatalf("fingerprint leaks the key: %q", fp)
	}
}

func TestRegistryConcurrentForProvider(t *testing.T) {
	r := NewRegistry(testConfig(), fakeKeys{keys: map[string]string{"local": "k"}})
	var wg sync.WaitGroup
	for range 16 {
		wg.Go(func() {
			if _, err := r.ForProvider("local"); err != nil {
				t.Error(err)
			}
		})
	}
	wg.Wait()
}
