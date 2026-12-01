package appconfig

import (
	"errors"
	"os"
	"path/filepath"
	"testing"

	"github.com/efremropelato/soniae/internal/domain"
)

func writeRaw(t *testing.T, dir, content string) {
	t.Helper()
	if err := os.WriteFile(filepath.Join(dir, "config.json"), []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
}

func TestUIPrefsDefaultsWhenAbsent(t *testing.T) {
	dir := t.TempDir()
	writeRaw(t, dir, `{"version":1,"providers":[]}`) // written before M8
	cfg, err := Load(dir)
	if err != nil {
		t.Fatal(err)
	}
	if cfg.UI != DefaultUIPrefs() {
		t.Fatalf("UI = %+v, want defaults", cfg.UI)
	}
	// A partial ui object keeps the defaults of the missing fields.
	writeRaw(t, dir, `{"version":1,"providers":[],"ui":{"theme":"dark"}}`)
	cfg, err = Load(dir)
	want := DefaultUIPrefs()
	want.Theme = ThemeDark
	if err != nil || cfg.UI != want {
		t.Fatalf("UI = %+v, %v; want %+v", cfg.UI, err, want)
	}
}

func TestUIPrefsInvalidOnDiskFallsBackWithoutLosingProviders(t *testing.T) {
	dir := t.TempDir()
	writeRaw(t, dir, `{"version":1,"providers":[{"id":"a","name":"A","kind":"openai_compatible","baseUrl":"http://x/v1"}],
		"ui":{"theme":"neon","editorFontSize":99,"editorWidth":10,"typewriter":true}}`)
	cfg, err := Load(dir)
	if err != nil {
		t.Fatal(err)
	}
	want := DefaultUIPrefs()
	want.Typewriter = true
	if cfg.UI != want || len(cfg.Providers) != 1 {
		t.Fatalf("cfg = %+v", cfg)
	}
}

func TestUIPrefsValidate(t *testing.T) {
	bad := []UIPrefs{
		{Theme: "neon", EditorFontSize: 17, EditorWidth: 760},
		{Theme: ThemeLight, EditorFontSize: 13, EditorWidth: 760},
		{Theme: ThemeLight, EditorFontSize: 25, EditorWidth: 760},
		{Theme: ThemeLight, EditorFontSize: 17, EditorWidth: 599},
		{Theme: ThemeLight, EditorFontSize: 17, EditorWidth: 1001},
		{},
	}
	for _, p := range bad {
		if err := p.Validate(); !errors.Is(err, domain.ErrInvalidInput) {
			t.Errorf("%+v: err = %v, want ErrInvalidInput", p, err)
		}
	}
	for _, p := range []UIPrefs{
		DefaultUIPrefs(),
		{Theme: ThemeDark, EditorFontSize: 14, EditorWidth: 1000, Typewriter: true},
		{Theme: ThemeLight, EditorFontSize: 24, EditorWidth: 600},
	} {
		if err := p.Validate(); err != nil {
			t.Errorf("%+v: %v", p, err)
		}
	}
}

func TestConfigStoreSetUIPrefs(t *testing.T) {
	dir := t.TempDir()
	s, err := NewConfigStore(dir)
	if err != nil {
		t.Fatal(err)
	}
	if s.UIPrefs() != DefaultUIPrefs() {
		t.Fatalf("defaults expected: %+v", s.UIPrefs())
	}
	p := UIPrefs{Theme: ThemeDark, EditorFontSize: 20, EditorWidth: 900, Typewriter: true}
	if err := s.SetUIPrefs(p); err != nil {
		t.Fatal(err)
	}
	if err := s.SetUIPrefs(UIPrefs{Theme: "x", EditorFontSize: 20, EditorWidth: 900}); !errors.Is(err, domain.ErrInvalidInput) {
		t.Fatalf("err = %v", err)
	}
	if s.UIPrefs() != p {
		t.Errorf("a rejected change altered the prefs: %+v", s.UIPrefs())
	}
	again, err := NewConfigStore(dir)
	if err != nil || again.UIPrefs() != p {
		t.Fatalf("not persisted: %+v, %v", again.UIPrefs(), err)
	}
}
