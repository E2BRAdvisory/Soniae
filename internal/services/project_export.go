package services

import (
	"context"
	"fmt"
	"path/filepath"
	"strings"

	"github.com/efremropelato/soniae/internal/domain"
	"github.com/efremropelato/soniae/internal/export"
	"github.com/efremropelato/soniae/internal/store"
)

// ExportInput is the payload of ProjectService.ExportManuscript.
type ExportInput struct {
	// Format is "md", "docx" or "epub".
	Format string `json:"format"`
	// Path is the destination file; the extension of the format is added
	// when missing.
	Path string `json:"path"`
	// Statuses keeps the scenes in these states (draft, in_review,
	// needs_revision, approved); empty means all.
	Statuses           []string `json:"statuses"`
	IncludeSceneTitles bool     `json:"includeSceneTitles"`
	IncludeActTitles   bool     `json:"includeActTitles"`
	// Subtitle and Author are optional title page fields.
	Subtitle string `json:"subtitle"`
	Author   string `json:"author"`
	// Overwrite allows replacing an existing destination file; without it an
	// existing file yields file_exists and is left untouched.
	Overwrite bool `json:"overwrite"`
}

// ExportResult describes a written export file.
type ExportResult struct {
	Path     string `json:"path"`
	Bytes    int64  `json:"bytes"`
	Scenes   int    `json:"scenes"`
	Chapters int    `json:"chapters"`
	Words    int    `json:"words"`
}

// ChooseExportPath shows the native save dialog for an export in the given
// format ("md", "docx" or "epub"), pre-filled with suggestedName and filtered
// on the format extension. It returns "" when the user cancels.
func (s *ProjectService) ChooseExportPath(format, suggestedName string) (string, error) {
	f, err := export.ParseFormat(format)
	if err != nil {
		return "", toAppError(err)
	}
	name := filepath.Base(strings.TrimSpace(suggestedName))
	if name == "." || name == string(filepath.Separator) {
		name = ""
	}
	if name == "" {
		name = "Manoscritto"
	}
	name = withExt(name, f)
	p, err := s.dialogs.ChooseExportPath(name, f.Ext(), f.Label())
	if err != nil {
		return "", toAppError(err)
	}
	if p == "" {
		return "", nil
	}
	return withExt(p, f), nil
}

// withExt appends the extension of f unless path already ends with it.
func withExt(path string, f export.Format) string {
	if strings.EqualFold(filepath.Ext(path), f.Ext()) {
		return path
	}
	return path + f.Ext()
}

// ExportManuscript compiles the open project and writes it to in.Path as
// Markdown, DOCX or EPUB 3 (FR-04.3). The text of each scene is its current
// working draft, i.e. what the editor shows: the frontend flushes the
// autosave first. The file is written atomically. Errors: invalid_input
// (format, status, path), no_project_open, nothing_to_export, file_exists (destination exists and Overwrite is false), io_error.
func (s *ProjectService) ExportManuscript(ctx context.Context, in ExportInput) (ExportResult, error) {
	f, err := export.ParseFormat(in.Format)
	if err != nil {
		return ExportResult{}, toAppError(err)
	}
	if strings.TrimSpace(in.Path) == "" {
		return ExportResult{}, toAppError(fmt.Errorf("%w: export path is empty", domain.ErrInvalidInput))
	}
	opts := export.Options{
		IncludeSceneTitles: in.IncludeSceneTitles,
		IncludeActTitles:   in.IncludeActTitles,
		Subtitle:           in.Subtitle,
		Author:             in.Author,
	}
	for _, st := range in.Statuses {
		opts.Statuses = append(opts.Statuses, domain.SceneStatus(st))
	}
	path := withExt(in.Path, f)

	// The extension of the format is always appended, so the destination can
	// never be the open .soniae file. Compile under the read lock; the write
	// happens outside it, so a slow disk never blocks closing the project.
	m, err := withStore(s, func(st *store.Store) (export.Manuscript, error) {
		return export.Compile(ctx, st, opts)
	})
	if err != nil {
		return ExportResult{}, err
	}
	n, err := export.WriteFile(path, f, m, in.Overwrite)
	if err != nil {
		return ExportResult{}, toAppError(err)
	}
	return ExportResult{
		Path: path, Bytes: n, Scenes: m.Stats.Scenes, Chapters: m.Stats.Chapters, Words: m.Stats.Words,
	}, nil
}
