package engine

import (
	"fmt"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/efremropelato/soniae/internal/domain"
)

// Token estimation (ADR 0009): characters (runes) per token depend on the
// model family, plus a 10% safety margin. No tokenizer is linked: the
// estimate is deliberately pessimistic so the provider never rejects the
// prompt for being too long. Italian prose measured on Ollama (4998
// characters, prompt_tokens including the chat template): qwen3:0.6b 1505,
// phi4-mini 1360, gemma3:1b 1284; a denser text reached 1625 on qwen3 (3.08
// characters per token), which the 3.0 default plus margin still covers.
const (
	defaultCharsPerTokenX10 = 30 // 3.0 characters per token, scaled by 10
	marginPercent           = 10
	// messageOverheadTokens is the framing cost of one chat message.
	messageOverheadTokens = 8
	// DefaultContextWindow is assumed when the profile does not set one.
	DefaultContextWindow = 8192
)

// familyRatios maps a substring of the lowercase model name to its characters
// per token (scaled by 10). The first match wins, so more specific names go
// first; a model that matches nothing uses defaultCharsPerTokenX10.
var familyRatios = []struct {
	match string
	x10   int
}{
	{"gemma", 33},
	{"qwen", 30},
	{"llama", 30},
	{"mistral", 30},
	{"mixtral", 30},
	{"deepseek", 30},
	{"phi", 30},
	{"gemini", 35},
	{"claude", 35},
	{"gpt", 35},
}

// charsPerTokenX10 returns the characters per token (times 10) assumed for
// the model, deduced from its name.
func charsPerTokenX10(model string) int {
	m := strings.ToLower(model)
	for _, f := range familyRatios {
		if strings.Contains(m, f.match) {
			return f.x10
		}
	}
	return defaultCharsPerTokenX10
}

// EstimateTokens returns the estimated token count of s for an unknown
// model: ceil(runes / 3.0 * 1.1). The empty string costs 0.
func EstimateTokens(s string) int { return EstimateTokensFor("", s) }

// EstimateTokensFor is EstimateTokens with the characters-per-token ratio of
// the family of model (see familyRatios).
func EstimateTokensFor(model, s string) int {
	n := utf8.RuneCountInString(s)
	if n == 0 {
		return 0
	}
	num := n * 10 * (100 + marginPercent)
	den := charsPerTokenX10(model) * 100
	return (num + den - 1) / den
}

// Prompt is the packed context of a scene: the Writer system message (the
// profile's custom system prompt is added later by llm.ApplyProfile) and the
// user message.
type Prompt struct {
	System string
	User   string
}

// Kinds of excluded context in PackReport.
const (
	ExcludedParagraph = "previous_paragraph"
	ExcludedSummary   = "chapter_summary"
	ExcludedBible     = "bible_entry"
)

// Exclusion is a piece of context left out to fit the budget.
type Exclusion struct {
	// Kind is one of the Excluded* constants.
	Kind string
	// Ref identifies the item: the 1-based position of a paragraph in the
	// previous scene, a chapter ID or a Bible entry ID.
	Ref string
	// Label is a human-readable name (chapter title, entry name; empty for
	// paragraphs).
	Label string
}

// PackReport describes what Pack did. All token figures are estimates.
type PackReport struct {
	ContextWindow   int
	MaxOutputTokens int
	// CustomSystemTokens is the cost of the profile's own system prompt,
	// which llm.ApplyProfile prepends.
	CustomSystemTokens int
	// BudgetTokens is the room left for the packed prompt: window - output
	// - custom system prompt.
	BudgetTokens int
	SystemTokens int
	UserTokens   int
	// PromptTokens is the estimate of the whole request prompt: custom
	// system prompt, system, user and the message framing.
	PromptTokens int

	ParagraphsIncluded int
	SummariesIncluded  int
	BibleIncluded      int
	// Excluded lists, in cutting order, what did not fit.
	Excluded []Exclusion
}

// Trimmed reports whether anything was left out to fit the budget.
func (r PackReport) Trimmed() bool { return len(r.Excluded) > 0 }

// Pack builds the Writer prompt of a scene within the token budget of the
// profile (FR-03.1).
//
// Budget = ContextWindow (8192 when 0) - MaxOutputTokens - estimate of the
// profile's custom system prompt. When the prompt does not fit, the optional
// parts are cut in this fixed order, each from the least important item:
//
//  1. paragraphs of the previous scene, oldest first, down to one;
//  2. chapter summaries, oldest first;
//  3. Bible entries by reverse priority: timeline, lore, location, character
//     (within a category the last one, in the order the store returns them);
//  4. the last remaining paragraph of the previous scene.
//
// The current text of the scene, the beat and the system prompt are never
// cut: if they do not fit, Pack returns an error wrapping
// domain.ErrContextOverflow. A missing beat is domain.ErrInvalidInput. The
// result depends only on the arguments.
func Pack(sc domain.SceneContext, p domain.RoleProfile) (Prompt, PackReport, error) {
	beat := strings.TrimSpace(sc.Scene.BeatPrompt)
	if beat == "" {
		return Prompt{}, PackReport{}, fmt.Errorf("%w: the scene has no beat: write what happens in the scene before generating", domain.ErrInvalidInput)
	}
	system, err := renderSystem(sc.Meta)
	if err != nil {
		return Prompt{}, PackReport{}, err
	}

	rep := PackReport{ContextWindow: p.ContextWindow, MaxOutputTokens: p.MaxOutputTokens}
	if rep.ContextWindow <= 0 {
		rep.ContextWindow = DefaultContextWindow
	}
	if p.SystemPrompt != "" {
		rep.CustomSystemTokens = EstimateTokensFor(p.Model, p.SystemPrompt) + messageOverheadTokens
	}
	rep.BudgetTokens = rep.ContextWindow - rep.MaxOutputTokens - rep.CustomSystemTokens
	rep.SystemTokens = EstimateTokensFor(p.Model, system) + messageOverheadTokens

	st := newPackState(sc, beat)
	for {
		user, err := renderUser(st.data())
		if err != nil {
			return Prompt{}, PackReport{}, err
		}
		rep.UserTokens = EstimateTokensFor(p.Model, user) + messageOverheadTokens
		if rep.SystemTokens+rep.UserTokens <= rep.BudgetTokens {
			rep.PromptTokens = rep.CustomSystemTokens + rep.SystemTokens + rep.UserTokens
			rep.ParagraphsIncluded = len(st.paras)
			rep.SummariesIncluded = len(st.summaries)
			rep.BibleIncluded = st.bibleKept()
			rep.Excluded = st.excluded
			return Prompt{System: system, User: user}, rep, nil
		}
		if !st.cut() {
			return Prompt{}, PackReport{}, fmt.Errorf(
				"%w: the system prompt, the beat and the current text need about %d tokens but the budget is %d (window %d, output %d, custom system prompt %d)",
				domain.ErrContextOverflow, rep.SystemTokens+rep.UserTokens, rep.BudgetTokens,
				rep.ContextWindow, rep.MaxOutputTokens, rep.CustomSystemTokens)
		}
	}
}

// bibleCutOrder is the order in which Bible categories are cut.
var bibleCutOrder = []domain.BibleCategory{
	domain.BibleTimeline, domain.BibleLore, domain.BibleLocation, domain.BibleCharacter,
}

// packState holds the optional parts still in the prompt.
type packState struct {
	prevTitle  string
	sceneTitle string
	current    string
	beat       string

	paras     []string // kept paragraphs of the previous scene, oldest first
	firstPara int      // 1-based position of paras[0] in the previous scene
	summaries []domain.ChapterSummary
	bible     []domain.BibleEntry
	keep      []bool // parallel to bible

	excluded []Exclusion
}

func newPackState(sc domain.SceneContext, beat string) *packState {
	st := &packState{
		sceneTitle: strings.TrimSpace(sc.Scene.Title),
		current:    strings.TrimSpace(sc.Draft.ContentMD),
		beat:       beat,
		bible:      sc.Bible,
		keep:       make([]bool, len(sc.Bible)),
	}
	for i := range st.keep {
		st.keep[i] = true
	}
	for _, s := range sc.ChapterSummaries {
		if strings.TrimSpace(s.Summary) != "" {
			st.summaries = append(st.summaries, s)
		}
	}
	if sc.PreviousScene != nil && sc.Settings.ContextParagraphs > 0 {
		all := domain.Paragraphs(sc.PreviousScene.ContentMD)
		n := min(sc.Settings.ContextParagraphs, len(all))
		st.paras = all[len(all)-n:]
		st.firstPara = len(all) - n + 1
		st.prevTitle = strings.TrimSpace(sc.PreviousScene.Title)
	}
	return st
}

func (st *packState) data() userData {
	d := userData{
		Summaries:      st.summaries,
		PrevTitle:      st.prevTitle,
		PrevParagraphs: st.paras,
		Current:        st.current,
		SceneTitle:     st.sceneTitle,
		Beat:           st.beat,
	}
	for i, e := range st.bible {
		if st.keep[i] {
			d.Bible = append(d.Bible, bibleCard{
				Name:     e.Name,
				Category: categoryLabel(e.Category),
				Summary:  strings.TrimSpace(e.Summary),
				Details:  compactDetails(e.Details),
			})
		}
	}
	return d
}

func (st *packState) bibleKept() int {
	n := 0
	for _, k := range st.keep {
		if k {
			n++
		}
	}
	return n
}

// cut removes the next least important item; false when nothing is left to
// cut.
func (st *packState) cut() bool {
	switch {
	case len(st.paras) > 1:
		st.dropOldestParagraph()
	case len(st.summaries) > 0:
		s := st.summaries[0]
		st.summaries = st.summaries[1:]
		st.excluded = append(st.excluded, Exclusion{Kind: ExcludedSummary, Ref: s.ID, Label: s.Title})
	case st.cutBible():
	case len(st.paras) == 1:
		st.dropOldestParagraph()
	default:
		return false
	}
	return true
}

func (st *packState) dropOldestParagraph() {
	st.excluded = append(st.excluded, Exclusion{Kind: ExcludedParagraph, Ref: strconv.Itoa(st.firstPara)})
	st.paras = st.paras[1:]
	st.firstPara++
}

func (st *packState) cutBible() bool {
	for _, cat := range bibleCutOrder {
		for i := len(st.bible) - 1; i >= 0; i-- {
			if st.keep[i] && st.bible[i].Category == cat {
				st.keep[i] = false
				st.excluded = append(st.excluded, Exclusion{Kind: ExcludedBible, Ref: st.bible[i].ID, Label: st.bible[i].Name})
				return true
			}
		}
	}
	// Entries of an unknown category go last, before the final paragraph.
	for i := len(st.bible) - 1; i >= 0; i-- {
		if st.keep[i] {
			st.keep[i] = false
			st.excluded = append(st.excluded, Exclusion{Kind: ExcludedBible, Ref: st.bible[i].ID, Label: st.bible[i].Name})
			return true
		}
	}
	return false
}
