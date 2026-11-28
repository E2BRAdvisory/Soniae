package keyring

import (
	"errors"
	"fmt"
	"sync"
	"testing"

	zk "github.com/zalando/go-keyring"
)

const secret = "sk-super-secret-123"

func TestOSRoundTrip(t *testing.T) {
	zk.MockInit()
	s := NewOS()
	if _, err := s.Get("p1"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("Get missing: %v", err)
	}
	if err := s.Set("p1", "  "+secret+"\n"); err != nil {
		t.Fatal(err)
	}
	got, err := s.Get("p1")
	if err != nil || got != secret {
		t.Fatalf("Get = %q, %v", got, err)
	}
	// Stored under the documented service/account.
	if v, err := zk.Get("soniae", "provider:p1"); err != nil || v != secret {
		t.Fatalf("raw entry = %q, %v", v, err)
	}
	if err := s.Delete("p1"); err != nil {
		t.Fatal(err)
	}
	if err := s.Delete("p1"); err != nil {
		t.Fatalf("Delete must be idempotent: %v", err)
	}
	if _, err := s.Get("p1"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("Get after delete: %v", err)
	}
}

func TestOSValidation(t *testing.T) {
	zk.MockInit()
	s := NewOS()
	for _, tc := range []struct{ id, key string }{{"", "k"}, {"  ", "k"}, {"p", ""}, {"p", "   "}} {
		if err := s.Set(tc.id, tc.key); !errors.Is(err, ErrInvalid) {
			t.Errorf("Set(%q,%q) = %v, want ErrInvalid", tc.id, tc.key, err)
		}
	}
	if _, err := s.Get(""); !errors.Is(err, ErrInvalid) {
		t.Errorf("Get empty id: %v", err)
	}
	if err := s.Delete(""); !errors.Is(err, ErrInvalid) {
		t.Errorf("Delete empty id: %v", err)
	}
}

func TestOSUnavailableMapping(t *testing.T) {
	// The backend error even echoes the secret: it must be scrubbed.
	zk.MockInitWithError(fmt.Errorf("dbus: no session bus (value %s)", secret))
	s := NewOS()
	for name, err := range map[string]error{
		"set":    s.Set("p1", secret),
		"delete": s.Delete("p1"),
		"get":    func() error { _, e := s.Get("p1"); return e }(),
	} {
		if !errors.Is(err, ErrUnavailable) {
			t.Errorf("%s: %v, want ErrUnavailable", name, err)
		}
		// Only Set knows the key; the backend echo is scrubbed there.
		if name == "set" && contains(err.Error(), secret) {
			t.Errorf("%s: error leaks the key: %v", name, err)
		}
	}
	if got := ErrUnavailable.Error(); !contains(got, "gnome-keyring") || !contains(got, "KWallet") {
		t.Errorf("unavailable message not actionable: %s", got)
	}
}

func TestStringNeverLeaks(t *testing.T) {
	zk.MockInit()
	o, m := NewOS(), NewMemory()
	_ = o.Set("p", secret)
	_ = m.Set("p", secret)
	for _, v := range []any{o, m} {
		if s := fmt.Sprintf("%v %+v %s", v, v, v); contains(s, secret) {
			t.Errorf("formatting leaks key: %s", s)
		}
	}
}

func TestMemoryConcurrent(t *testing.T) {
	m := NewMemory()
	var wg sync.WaitGroup
	for i := range 20 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			id := fmt.Sprintf("p%d", i%4)
			_ = m.Set(id, "k")
			_, _ = m.Get(id)
			_ = m.Delete(id)
		}()
	}
	wg.Wait()
	if _, err := m.Get("zz"); !errors.Is(err, ErrNotFound) {
		t.Fatal(err)
	}
	if err := m.Set("", "k"); !errors.Is(err, ErrInvalid) {
		t.Fatal(err)
	}
	if err := m.Delete("missing"); err != nil {
		t.Fatal(err)
	}
}

func contains(s, sub string) bool {
	for i := 0; i+len(sub) <= len(s); i++ {
		if s[i:i+len(sub)] == sub {
			return true
		}
	}
	return false
}
