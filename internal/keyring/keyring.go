// Package keyring stores provider API keys in the operating system keyring
// (ADR 0006). Keys never reach SQLite, logs, errors or events, and there is
// no plaintext fallback: when the system keyring is unavailable the caller
// gets ErrUnavailable.
package keyring

import (
	"errors"
	"fmt"
	"strings"
	"sync"

	zk "github.com/zalando/go-keyring"
)

// Service is the keyring service name under which keys are stored.
const Service = "soniae"

var (
	// ErrNotFound means no key is stored for the provider.
	ErrNotFound = errors.New("keyring: no API key stored for this provider")
	// ErrUnavailable means the system keyring cannot be used. There is no
	// plaintext fallback by design.
	ErrUnavailable = errors.New("keyring: system keyring unavailable; on Linux install and start a Secret Service provider such as gnome-keyring or KWallet")
	// ErrInvalid means the provider ID or the key is empty.
	ErrInvalid = errors.New("keyring: invalid provider ID or key")
)

// Secrets is the API key store.
type Secrets interface {
	// Get returns the key of providerID, or ErrNotFound.
	Get(providerID string) (string, error)
	// Set stores the key (surrounding spaces trimmed), replacing any previous one.
	Set(providerID, key string) error
	// Delete removes the key. Deleting a missing key is not an error.
	Delete(providerID string) error
}

func account(providerID string) string { return "provider:" + providerID }

func checkID(providerID string) error {
	if strings.TrimSpace(providerID) == "" {
		return fmt.Errorf("%w: empty provider ID", ErrInvalid)
	}
	return nil
}

// OS is the Secrets implementation backed by the system keyring.
type OS struct{}

// NewOS returns the system keyring store.
func NewOS() *OS { return &OS{} }

// String never reveals anything about stored keys.
func (*OS) String() string { return "keyring.OS" }

// Get implements Secrets.
func (*OS) Get(providerID string) (string, error) {
	if err := checkID(providerID); err != nil {
		return "", err
	}
	v, err := zk.Get(Service, account(providerID))
	if err != nil {
		return "", mapErr(err, "")
	}
	return v, nil
}

// Set implements Secrets.
func (*OS) Set(providerID, key string) error {
	if err := checkID(providerID); err != nil {
		return err
	}
	key = strings.TrimSpace(key)
	if key == "" {
		return fmt.Errorf("%w: empty key", ErrInvalid)
	}
	if err := zk.Set(Service, account(providerID), key); err != nil {
		return mapErr(err, key)
	}
	return nil
}

// Delete implements Secrets.
func (*OS) Delete(providerID string) error {
	if err := checkID(providerID); err != nil {
		return err
	}
	if err := zk.Delete(Service, account(providerID)); err != nil {
		if errors.Is(err, zk.ErrNotFound) {
			return nil
		}
		return mapErr(err, "")
	}
	return nil
}

// mapErr converts a go-keyring error into a sentinel. The original text is
// kept for diagnostics with secret scrubbed out of it.
func mapErr(err error, secret string) error {
	if errors.Is(err, zk.ErrNotFound) {
		return ErrNotFound
	}
	msg := err.Error()
	if secret != "" {
		msg = strings.ReplaceAll(msg, secret, "[redacted]")
	}
	return fmt.Errorf("%w (%s)", ErrUnavailable, msg)
}

// Memory is a concurrent in-memory Secrets for tests of other packages.
type Memory struct {
	mu   sync.Mutex
	keys map[string]string
}

// NewMemory returns an empty in-memory store.
func NewMemory() *Memory { return &Memory{keys: map[string]string{}} }

// String never reveals stored keys.
func (*Memory) String() string { return "keyring.Memory" }

// Get implements Secrets.
func (m *Memory) Get(providerID string) (string, error) {
	if err := checkID(providerID); err != nil {
		return "", err
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	v, ok := m.keys[providerID]
	if !ok {
		return "", ErrNotFound
	}
	return v, nil
}

// Set implements Secrets.
func (m *Memory) Set(providerID, key string) error {
	if err := checkID(providerID); err != nil {
		return err
	}
	key = strings.TrimSpace(key)
	if key == "" {
		return fmt.Errorf("%w: empty key", ErrInvalid)
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	m.keys[providerID] = key
	return nil
}

// Delete implements Secrets.
func (m *Memory) Delete(providerID string) error {
	if err := checkID(providerID); err != nil {
		return err
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	delete(m.keys, providerID)
	return nil
}

var (
	_ Secrets = (*OS)(nil)
	_ Secrets = (*Memory)(nil)
)
