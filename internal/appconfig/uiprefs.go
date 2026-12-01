package appconfig

import (
	"fmt"

	"github.com/efremropelato/soniae/internal/domain"
)

// Theme values of UIPrefs.Theme.
const (
	ThemeSystem = "system"
	ThemeLight  = "light"
	ThemeDark   = "dark"
)

// Bounds and defaults of the editor preferences (ADR 0006).
const (
	MinEditorFontSize     = 14
	MaxEditorFontSize     = 24
	DefaultEditorFontSize = 17
	MinEditorWidth        = 600
	MaxEditorWidth        = 1000
	DefaultEditorWidth    = 760
)

// UIPrefs are the user interface preferences, shared by every window. They
// live in config.json under "ui"; a missing field means its default.
type UIPrefs struct {
	// Theme is "system" (follow the OS), "light" or "dark".
	Theme string `json:"theme"`
	// EditorFontSize is the editor font size in px (14-24).
	EditorFontSize int `json:"editorFontSize"`
	// EditorWidth is the editor column width in px (600-1000).
	EditorWidth int `json:"editorWidth"`
	// Typewriter keeps the caret line vertically centered.
	Typewriter bool `json:"typewriter"`
}

// DefaultUIPrefs returns the default preferences.
func DefaultUIPrefs() UIPrefs {
	return UIPrefs{Theme: ThemeSystem, EditorFontSize: DefaultEditorFontSize, EditorWidth: DefaultEditorWidth}
}

// Validate checks the theme and the numeric ranges. The error wraps
// domain.ErrInvalidInput.
func (p UIPrefs) Validate() error {
	switch p.Theme {
	case ThemeSystem, ThemeLight, ThemeDark:
	default:
		return fmt.Errorf("%w: unknown theme %q", domain.ErrInvalidInput, p.Theme)
	}
	if p.EditorFontSize < MinEditorFontSize || p.EditorFontSize > MaxEditorFontSize {
		return fmt.Errorf("%w: editor font size %d outside %d-%d", domain.ErrInvalidInput,
			p.EditorFontSize, MinEditorFontSize, MaxEditorFontSize)
	}
	if p.EditorWidth < MinEditorWidth || p.EditorWidth > MaxEditorWidth {
		return fmt.Errorf("%w: editor width %d outside %d-%d", domain.ErrInvalidInput,
			p.EditorWidth, MinEditorWidth, MaxEditorWidth)
	}
	return nil
}

// normalized replaces every invalid field with its default, so a hand-edited
// config.json never costs the user the providers stored next to it.
func (p UIPrefs) normalized() UIPrefs {
	def := DefaultUIPrefs()
	switch p.Theme {
	case ThemeSystem, ThemeLight, ThemeDark:
	default:
		p.Theme = def.Theme
	}
	if p.EditorFontSize < MinEditorFontSize || p.EditorFontSize > MaxEditorFontSize {
		p.EditorFontSize = def.EditorFontSize
	}
	if p.EditorWidth < MinEditorWidth || p.EditorWidth > MaxEditorWidth {
		p.EditorWidth = def.EditorWidth
	}
	return p
}

// UIPrefs returns the current UI preferences.
func (s *ConfigStore) UIPrefs() UIPrefs {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.cfg.UI
}

// SetUIPrefs validates and persists the UI preferences.
func (s *ConfigStore) SetUIPrefs(p UIPrefs) error {
	if err := p.Validate(); err != nil {
		return err
	}
	return s.Update(func(c *Config) error {
		c.UI = p
		return nil
	})
}
