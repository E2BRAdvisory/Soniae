// Package appconfig persists the application-level configuration that lives
// outside any project file (ADR 0006): today the list of recent projects,
// later the providers and the role matrix.
package appconfig

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"time"
)

// DirName is the application folder inside os.UserConfigDir().
const DirName = "Soniae"

const (
	recentFile = "recent.json"
	// MaxRecents is the number of recent projects kept.
	MaxRecents = 10

	dirPerm  = 0o700
	filePerm = 0o600
)

// Recent is one entry of the recent projects list.
type Recent struct {
	Path     string    `json:"path"`
	Title    string    `json:"title"`
	OpenedAt time.Time `json:"openedAt"`
}

type recentDoc struct {
	Version int      `json:"version"`
	Recent  []Recent `json:"recent"`
}

// DefaultDir returns os.UserConfigDir()/Soniae.
func DefaultDir() (string, error) {
	base, err := os.UserConfigDir()
	if err != nil {
		return "", fmt.Errorf("locate user config dir: %w", err)
	}
	return filepath.Join(base, DirName), nil
}

// Recents is the recent projects list, stored in <dir>/recent.json. It is
// safe for concurrent use inside one process.
type Recents struct {
	dir string
	mu  sync.Mutex
}

// NewRecents returns a Recents persisted under dir.
func NewRecents(dir string) *Recents { return &Recents{dir: dir} }

// List returns the recent projects, most recent first. A missing or
// corrupt file yields an empty list: the list is a convenience, never a
// reason to fail.
func (r *Recents) List() []Recent {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.load()
}

// Add records path as the most recently opened project, removing any
// previous entry for the same path and keeping at most MaxRecents entries.
func (r *Recents) Add(path, title string, openedAt time.Time) error {
	key := canonical(path)
	r.mu.Lock()
	defer r.mu.Unlock()
	list := r.load()
	out := make([]Recent, 0, len(list)+1)
	out = append(out, Recent{Path: key, Title: title, OpenedAt: openedAt.UTC()})
	for _, e := range list {
		if e.Path != key {
			out = append(out, e)
		}
	}
	if len(out) > MaxRecents {
		out = out[:MaxRecents]
	}
	return r.save(out)
}

// UpdateTitle refreshes the stored title of path, if listed.
func (r *Recents) UpdateTitle(path, title string) error {
	key := canonical(path)
	r.mu.Lock()
	defer r.mu.Unlock()
	list := r.load()
	for i := range list {
		if list[i].Path == key {
			if list[i].Title == title {
				return nil
			}
			list[i].Title = title
			return r.save(list)
		}
	}
	return nil
}

// Remove drops path from the list. Removing an unlisted path is not an error.
func (r *Recents) Remove(path string) error {
	key := canonical(path)
	r.mu.Lock()
	defer r.mu.Unlock()
	list := r.load()
	out := list[:0:0]
	for _, e := range list {
		if e.Path != key {
			out = append(out, e)
		}
	}
	if len(out) == len(list) {
		return nil
	}
	return r.save(out)
}

func canonical(path string) string {
	if abs, err := filepath.Abs(path); err == nil {
		return abs
	}
	return filepath.Clean(path)
}

// load reads the file; the caller holds r.mu.
func (r *Recents) load() []Recent {
	if r.dir == "" {
		return []Recent{}
	}
	data, err := os.ReadFile(filepath.Join(r.dir, recentFile))
	if err != nil {
		return []Recent{}
	}
	var doc recentDoc
	if err := json.Unmarshal(data, &doc); err != nil {
		return []Recent{}
	}
	out := make([]Recent, 0, len(doc.Recent))
	for _, e := range doc.Recent {
		if e.Path == "" {
			continue
		}
		out = append(out, e)
		if len(out) == MaxRecents {
			break
		}
	}
	return out
}

// save writes the file atomically (tmp + rename); the caller holds r.mu.
func (r *Recents) save(list []Recent) (err error) {
	if r.dir == "" {
		return errors.New("no config directory available")
	}
	if err := os.MkdirAll(r.dir, dirPerm); err != nil {
		return fmt.Errorf("create config dir: %w", err)
	}
	data, err := json.MarshalIndent(recentDoc{Version: 1, Recent: list}, "", "  ")
	if err != nil {
		return fmt.Errorf("encode recent projects: %w", err)
	}
	tmp, err := os.CreateTemp(r.dir, recentFile+".tmp-*") // created 0600
	if err != nil {
		return fmt.Errorf("write recent projects: %w", err)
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
		err = os.Rename(tmp.Name(), filepath.Join(r.dir, recentFile))
	}
	if err != nil {
		return fmt.Errorf("write recent projects: %w", err)
	}
	return nil
}
