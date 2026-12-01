// Package export compiles the manuscript of a project and writes it as
// Markdown, DOCX or EPUB 3 (FR-04.3, ADR 0010). It is pure Go: goldmark
// parses the scene Markdown and the DOCX and EPUB writers are built on
// archive/zip.
//
// The text of a scene is its current working draft (scene_drafts), which is
// what the author sees in the editor, not the active revision.
package export

import (
	"context"
	"errors"
	"fmt"
	"io"
	"strings"
	"time"

	"github.com/google/uuid"

	"github.com/efremropelato/soniae/internal/domain"
)

// ErrIO reports a failure writing the destination file.
var ErrIO = errors.New("cannot write the export file")

// Format is an export file format.
type Format string

// Export formats.
const (
	FormatMarkdown Format = "md"
	FormatDOCX     Format = "docx"
	FormatEPUB     Format = "epub"
)

// ParseFormat validates a format name.
func ParseFormat(s string) (Format, error) {
	switch f := Format(s); f {
	case FormatMarkdown, FormatDOCX, FormatEPUB:
		return f, nil
	}
	return "", fmt.Errorf("%w: unknown export format %q (want md, docx or epub)", domain.ErrInvalidInput, s)
}

// Ext returns the file extension of f, with the dot.
func (f Format) Ext() string { return "." + string(f) }

// Label returns the human-readable name of f, used by the save dialog.
func (f Format) Label() string {
	switch f {
	case FormatMarkdown:
		return "Markdown"
	case FormatDOCX:
		return "Documento Word"
	case FormatEPUB:
		return "EPUB 3"
	}
	return string(f)
}

// Source is the read side of a project the export needs; *store.Store
// implements it.
type Source interface {
	GetMeta(ctx context.Context) (domain.ProjectMeta, error)
	GetTree(ctx context.Context) ([]domain.TreeNode, error)
	// ListDraftTexts returns the working text of every scene by scene ID.
	ListDraftTexts(ctx context.Context) (map[string]string, error)
}

// Options selects what Compile puts in the manuscript.
type Options struct {
	// Statuses keeps only the scenes in one of these states; empty = all.
	Statuses []domain.SceneStatus
	// IncludeSceneTitles prints the scene titles as headings.
	IncludeSceneTitles bool
	// IncludeActTitles prints the acts as parts, with their titles.
	IncludeActTitles bool
	// Subtitle and Author are optional: the project has no such fields.
	Subtitle string
	Author   string
	// Language is a BCP 47 tag; empty = "it".
	Language string
	// Now overrides the clock (tests); nil = time.Now.
	Now func() time.Time
}

// Manuscript is the compiled, format-independent book.
type Manuscript struct {
	// ID is a stable urn:uuid identifier derived from the project ID.
	ID       string
	Title    string
	Subtitle string
	Author   string
	Language string
	// Date is the compilation time (title page, EPUB dcterms:modified).
	Date  time.Time
	Parts []Part
	Stats Stats
}

// Part is an act. Its Title is empty when act titles are not included: the
// chapters are then grouped in one untitled part.
type Part struct {
	Title    string
	Chapters []Chapter
}

// Chapter is a chapter with the scenes that passed the filter.
type Chapter struct {
	Title  string
	Scenes []Scene
}

// Scene is the text of a scene. Title is empty unless scene titles are
// included.
type Scene struct {
	Title    string
	Markdown string
}

// Stats counts what the manuscript contains.
type Stats struct {
	Scenes   int
	Chapters int
	Words    int
}

// chapterLevel returns the heading level of the chapters: parts are always
// level 1, chapters level 2 when any part has a title, else level 1. Scene
// titles sit one level below the chapters.
func (m Manuscript) chapterLevel() int {
	for _, p := range m.Parts {
		if p.Title != "" {
			return 2
		}
	}
	return 1
}

// partLevel is the heading level of the part titles.
const partLevel = 1

// Compile reads the project and builds the manuscript: acts, chapters and
// scenes in sort order, keeping the scenes whose status passes the filter and
// whose text is not blank. Chapters left without scenes are dropped. It
// returns domain.ErrNothingToExport when no scene is left and
// domain.ErrInvalidInput for an unknown status.
func Compile(ctx context.Context, src Source, opts Options) (Manuscript, error) {
	keep := map[domain.SceneStatus]bool{}
	for _, s := range opts.Statuses {
		if !s.Valid() {
			return Manuscript{}, fmt.Errorf("%w: unknown scene status %q", domain.ErrInvalidInput, s)
		}
		keep[s] = true
	}
	meta, err := src.GetMeta(ctx)
	if err != nil {
		return Manuscript{}, err
	}
	tree, err := src.GetTree(ctx)
	if err != nil {
		return Manuscript{}, err
	}
	texts, err := src.ListDraftTexts(ctx)
	if err != nil {
		return Manuscript{}, err
	}
	now := time.Now
	if opts.Now != nil {
		now = opts.Now
	}
	lang := strings.TrimSpace(opts.Language)
	if lang == "" {
		lang = "it"
	}
	m := Manuscript{
		ID:       uuid.NewSHA1(uuid.NameSpaceOID, []byte("soniae:"+meta.ID)).URN(),
		Title:    oneLine(meta.Title),
		Subtitle: oneLine(opts.Subtitle),
		Author:   oneLine(opts.Author),
		Language: lang,
		Date:     now().UTC(),
	}
	if m.Title == "" {
		m.Title = "Senza titolo"
	}

	var flat Part // used when act titles are not included
	chapterNo, partNo := 0, 0
	for _, act := range tree {
		if act.Type != domain.NodeAct {
			continue
		}
		var part Part
		for _, ch := range act.Children {
			if ch.Type != domain.NodeChapter {
				continue
			}
			var chapter Chapter
			for _, sc := range ch.Children {
				if sc.Type != domain.NodeScene || (len(keep) > 0 && !keep[sc.Status]) {
					continue
				}
				text := normalizeText(texts[sc.ID])
				if text == "" {
					continue
				}
				s := Scene{Markdown: text}
				if opts.IncludeSceneTitles {
					s.Title = oneLine(sc.Title)
				}
				chapter.Scenes = append(chapter.Scenes, s)
				m.Stats.Scenes++
				m.Stats.Words += domain.CountWords(text)
			}
			if len(chapter.Scenes) == 0 {
				continue
			}
			chapterNo++
			chapter.Title = oneLine(ch.Title)
			if chapter.Title == "" {
				chapter.Title = fmt.Sprintf("Capitolo %d", chapterNo)
			}
			part.Chapters = append(part.Chapters, chapter)
			m.Stats.Chapters++
		}
		if len(part.Chapters) == 0 {
			continue
		}
		if !opts.IncludeActTitles {
			flat.Chapters = append(flat.Chapters, part.Chapters...)
			continue
		}
		partNo++
		if part.Title = oneLine(act.Title); part.Title == "" {
			part.Title = fmt.Sprintf("Parte %d", partNo)
		}
		m.Parts = append(m.Parts, part)
	}
	if !opts.IncludeActTitles && len(flat.Chapters) > 0 {
		m.Parts = []Part{flat}
	}
	if m.Stats.Scenes == 0 {
		return Manuscript{}, fmt.Errorf("%w: no scene with text matches the filter", domain.ErrNothingToExport)
	}
	return m, nil
}

// normalizeText unifies the line endings, removes characters XML cannot hold
// and trims the text.
func normalizeText(s string) string {
	s = strings.ReplaceAll(s, "\r\n", "\n")
	s = strings.ReplaceAll(s, "\r", "\n")
	return strings.TrimSpace(cleanXML(s))
}

// oneLine collapses all whitespace runs (newlines included) into one space.
func oneLine(s string) string {
	return strings.Join(strings.Fields(cleanXML(s)), " ")
}

// Write renders m in the given format.
func Write(w io.Writer, f Format, m Manuscript) error {
	switch f {
	case FormatMarkdown:
		return WriteMarkdown(w, m)
	case FormatDOCX:
		return WriteDOCX(w, m)
	case FormatEPUB:
		return WriteEPUB(w, m)
	}
	return fmt.Errorf("%w: unknown export format %q", domain.ErrInvalidInput, f)
}
