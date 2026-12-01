package appconfig

import (
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"sync"
	"testing"
	"time"
)

func TestRecentsOrderDedupAndLimit(t *testing.T) {
	r := NewRecents(filepath.Join(t.TempDir(), "Soniae"))
	base := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	for i := 0; i < 12; i++ {
		if err := r.Add(fmt.Sprintf("/p/%d.soniae", i), fmt.Sprintf("T%d", i), base.Add(time.Duration(i)*time.Hour)); err != nil {
			t.Fatal(err)
		}
	}
	// Re-adding an old entry moves it to the front without duplicating it.
	if err := r.Add("/p/5.soniae", "Renamed", base.Add(99*time.Hour)); err != nil {
		t.Fatal(err)
	}
	list := r.List()
	if len(list) != MaxRecents {
		t.Fatalf("len = %d, want %d", len(list), MaxRecents)
	}
	// Paths are stored canonical (absolute): "D:\p\5.soniae" on Windows.
	if list[0].Path != canonical("/p/5.soniae") || list[0].Title != "Renamed" {
		t.Errorf("head = %+v", list[0])
	}
	if want := canonical("/p/11.soniae"); list[1].Path != want {
		t.Errorf("second = %q, want %q", list[1].Path, want)
	}
	seen := map[string]bool{}
	for _, e := range list {
		if seen[e.Path] {
			t.Errorf("duplicate %q", e.Path)
		}
		seen[e.Path] = true
	}
	// The oldest entries fell off.
	if seen[canonical("/p/0.soniae")] || seen[canonical("/p/1.soniae")] {
		t.Errorf("entries beyond the limit survived: %v", seen)
	}
}

func TestRecentsRemoveAndUpdateTitle(t *testing.T) {
	r := NewRecents(t.TempDir())
	now := time.Now()
	_ = r.Add("/a.soniae", "A", now)
	_ = r.Add("/b.soniae", "B", now)
	if err := r.UpdateTitle("/a.soniae", "A2"); err != nil {
		t.Fatal(err)
	}
	if err := r.Remove("/b.soniae"); err != nil {
		t.Fatal(err)
	}
	if err := r.Remove("/never.soniae"); err != nil {
		t.Fatal(err)
	}
	list := r.List()
	if len(list) != 1 || list[0].Title != "A2" {
		t.Errorf("list = %+v", list)
	}
}

func TestRecentsCorruptFileIsEmptyAndRecovers(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "recent.json"), []byte("{not json"), 0o600); err != nil {
		t.Fatal(err)
	}
	r := NewRecents(dir)
	if got := r.List(); len(got) != 0 {
		t.Fatalf("corrupt file listed %v", got)
	}
	if err := r.Add("/a.soniae", "A", time.Now()); err != nil {
		t.Fatal(err)
	}
	if got := r.List(); len(got) != 1 {
		t.Errorf("after recovery: %v", got)
	}
}

func TestRecentsMissingFileAndNoDir(t *testing.T) {
	if got := NewRecents(t.TempDir()).List(); got == nil || len(got) != 0 {
		t.Errorf("missing file: %#v", got)
	}
	r := NewRecents("")
	if got := r.List(); len(got) != 0 {
		t.Errorf("no dir: %v", got)
	}
	if err := r.Add("/a", "A", time.Now()); err == nil {
		t.Error("Add without a config dir must fail softly with an error")
	}
}

func TestRecentsFilePermissionsAndNoLeftovers(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "Soniae")
	r := NewRecents(dir)
	for i := 0; i < 3; i++ {
		if err := r.Add(fmt.Sprintf("/p/%d", i), "T", time.Now()); err != nil {
			t.Fatal(err)
		}
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 1 || entries[0].Name() != "recent.json" {
		t.Errorf("config dir content = %v, want only recent.json", entries)
	}
	if runtime.GOOS == "windows" {
		return
	}
	di, _ := os.Stat(dir)
	fi, _ := os.Stat(filepath.Join(dir, "recent.json"))
	if di.Mode().Perm() != 0o700 {
		t.Errorf("dir perm = %o, want 700", di.Mode().Perm())
	}
	if fi.Mode().Perm() != 0o600 {
		t.Errorf("file perm = %o, want 600", fi.Mode().Perm())
	}
}

func TestRecentsConcurrent(t *testing.T) {
	r := NewRecents(t.TempDir())
	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for j := 0; j < 10; j++ {
				_ = r.Add(fmt.Sprintf("/p/%d-%d", i, j), "T", time.Now())
				_ = r.List()
			}
		}()
	}
	wg.Wait()
	if got := len(r.List()); got != MaxRecents {
		t.Errorf("len = %d, want %d", got, MaxRecents)
	}
}
