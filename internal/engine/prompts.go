package engine

import (
	"bytes"
	"embed"
	"encoding/json"
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"text/template"

	"github.com/efremropelato/soniae/internal/domain"
)

//go:embed prompts/*.tmpl
var promptFS embed.FS

var promptTemplates = template.Must(template.New("prompts").Funcs(template.FuncMap{
	"esc":  escapeData,
	"attr": escapeAttr,
}).ParseFS(promptFS, "prompts/*.tmpl"))

// tagLike matches what could close any tag ("</") or open one of the data
// tags of the user prompt.
var tagLike = regexp.MustCompile(`<(/|(?:riassunto|scheda|scena_precedente|testo_attuale|beat|direttive|testo_da_revisionare|scena)\b)`)

// escapeData neutralizes, in manuscript text placed inside a data tag, every
// sequence that could close or forge a tag: "</" becomes "<\/" and "<scheda"
// becomes "<\scheda" (same for the other data tags). The system prompt tells
// the model that the backslash is only an escape.
func escapeData(s string) string { return tagLike.ReplaceAllString(s, "<\\$1") }

// attrEscaper makes a value safe inside a double-quoted tag attribute.
var attrEscaper = strings.NewReplacer(
	"\"", "'", "\r\n", " ", "\n", " ", "\r", " ", "<", "(", ">", ")",
)

// escapeAttr flattens a value (a title, a name) so it cannot leave its
// double-quoted attribute: quotes become apostrophes, line breaks spaces and
// angle brackets parentheses.
func escapeAttr(s string) string { return attrEscaper.Replace(strings.TrimSpace(s)) }

// blankRuns matches three or more consecutive newlines.
var blankRuns = regexp.MustCompile("\n{3,}")

// systemData feeds writer_system.tmpl.
type systemData struct {
	Title      string
	Genre      string
	Logline    string
	Tone       string
	POV        string
	Tense      string
	StyleGuide string
}

// bibleCard is a Story Bible entry as the user prompt shows it.
type bibleCard struct {
	Name     string
	Category string // Italian label of the category
	Summary  string
	Details  string // compact JSON, "" when there are none
}

// userData feeds writer_user.tmpl. Empty sections are omitted by the
// template.
type userData struct {
	Summaries      []domain.ChapterSummary
	SceneSummaries []domain.SceneSummary
	Bible          []bibleCard
	PrevTitle      string
	PrevParagraphs []string
	Current        string
	SceneTitle     string
	Beat           string
	// Directives are the Reviewer's rewrite directives of a refine pass.
	Directives []string
}

// categoryLabel is the Italian label shown to the model.
func categoryLabel(c domain.BibleCategory) string {
	switch c {
	case domain.BibleCharacter:
		return "personaggio"
	case domain.BibleLocation:
		return "luogo"
	case domain.BibleLore:
		return "lore"
	case domain.BibleTimeline:
		return "cronologia"
	}
	return string(c)
}

// compactDetails returns the entry details as compact JSON, or "" when there
// is nothing to show ("", null, {} and []).
func compactDetails(raw json.RawMessage) string {
	s := strings.TrimSpace(string(raw))
	switch s {
	case "", "null", "{}", "[]":
		return ""
	}
	var buf bytes.Buffer
	if err := json.Compact(&buf, []byte(s)); err != nil {
		return s
	}
	return buf.String()
}

func render(name string, data any) (string, error) {
	var buf bytes.Buffer
	if err := promptTemplates.ExecuteTemplate(&buf, name, data); err != nil {
		return "", fmt.Errorf("render prompt %s: %w", name, err)
	}
	return strings.TrimSpace(blankRuns.ReplaceAllString(buf.String(), "\n\n")), nil
}

func renderSystem(m domain.ProjectMeta) (string, error) {
	return render("writer_system.tmpl", systemData{
		Title:      strings.TrimSpace(m.Title),
		Genre:      strings.TrimSpace(m.Genre),
		Logline:    strings.TrimSpace(m.Logline),
		Tone:       strings.TrimSpace(m.Tone),
		POV:        strings.TrimSpace(m.POV),
		Tense:      strings.TrimSpace(m.Tense),
		StyleGuide: strings.TrimSpace(m.StyleGuide),
	})
}

func renderUser(d userData) (string, error) {
	return render("writer_user.tmpl", d)
}

// renderStable renders the stable part of the Writer prompt (the Bible cards
// tagged on the scene); "" when there are none.
func renderStable(d userData) (string, error) {
	return render("writer_stable.tmpl", d)
}

// reviewerSystemData feeds reviewer_system.tmpl.
type reviewerSystemData struct {
	Threshold string
	Criteria  []criterionData
	Meta      systemData
}

type criterionData struct {
	Name   string
	Weight string
}

// reviewerUserData feeds reviewer_user.tmpl.
type reviewerUserData struct {
	Cards      []reviewCard
	Beat       string
	SceneTitle string
	Text       string
}

// reviewCard is a Story Bible entry with its ID, which the Reviewer cites in
// bible_entry_id.
type reviewCard struct {
	ID       string
	Name     string
	Category string
	Summary  string
	Details  string
}

func renderReviewerSystem(m domain.ProjectMeta, s domain.ProjectSettings) (string, error) {
	d := reviewerSystemData{
		Threshold: strconv.FormatFloat(s.RefineThreshold, 'f', -1, 64),
		Meta: systemData{
			Title: strings.TrimSpace(m.Title), Genre: strings.TrimSpace(m.Genre), POV: strings.TrimSpace(m.POV),
			Tense: strings.TrimSpace(m.Tense), Tone: strings.TrimSpace(m.Tone), StyleGuide: strings.TrimSpace(m.StyleGuide),
		},
	}
	for _, c := range s.ReviewCriteria {
		d.Criteria = append(d.Criteria, criterionData{
			Name: escapeAttr(c.Name), Weight: strconv.FormatFloat(c.Weight, 'f', -1, 64),
		})
	}
	return render("reviewer_system.tmpl", d)
}

func renderReviewerUser(d reviewerUserData) (string, error) {
	return render("reviewer_user.tmpl", d)
}

// renderReviewerStable renders the Bible cards (or the note that there are
// none), the part of the Reviewer prompt that does not change between the
// reviews of Auto-Refine.
func renderReviewerStable(d reviewerUserData) (string, error) {
	return render("reviewer_stable.tmpl", d)
}

// summarizerData feeds the summarizer templates.
type summarizerData struct {
	Chapter      bool
	ChapterTitle string
	SceneTitle   string
	Text         string
	Scenes       []domain.SceneSummary
}

func renderSummarizerSystem(chapter bool) (string, error) {
	return render("summarizer_system.tmpl", summarizerData{Chapter: chapter})
}

func renderSummarizerScene(d summarizerData) (string, error) {
	return render("summarizer_scene_user.tmpl", d)
}

func renderSummarizerChapter(d summarizerData) (string, error) {
	return render("summarizer_chapter_user.tmpl", d)
}

// flatten collapses the whitespace of a one-line item (a directive).
func flatten(s string) string { return strings.Join(strings.Fields(s), " ") }
