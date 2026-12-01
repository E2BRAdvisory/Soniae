package engine

import (
	"fmt"
	"sort"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/efremropelato/soniae/internal/domain"
	"github.com/efremropelato/soniae/internal/llm"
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

	// OutputReservePercent is the share of the window reserved for the
	// output when the profile sets no MaxOutputTokens.
	OutputReservePercent = 25
	// TailMaxTokens is the cap of the tail of the previous scene (N-1).
	TailMaxTokens = 800
	// TailMinTokens is the cap the tail is reduced to before it is dropped.
	TailMinTokens = 300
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

// Prompt is the packed context of a scene: the system message (the
// profile's custom system prompt is added later by llm.ApplyProfile), the
// stable part and the variable part of the user message.
//
// Stable holds what does not change between the calls of a job (the Bible
// cards tagged on the scene) and is sent as its own user message, marked as
// the end of the cacheable prefix; User holds everything that varies
// (summaries, tail, current text, beat, directives). Two consecutive user
// messages are accepted by every driver (the Anthropic one merges them into
// one turn), so the prefix [system, Stable] is byte-identical across the
// refine passes and the providers with prompt caching reuse it. Stable may be
// empty: the message is then omitted.
type Prompt struct {
	System string
	Stable string
	User   string
}

// Messages returns the chat messages of the prompt, in order: system, the
// stable user message with the cache breakpoint (when there is one) and the
// variable user message.
func (p Prompt) Messages() []llm.Message {
	msgs := []llm.Message{{Role: llm.RoleSystem, Content: p.System}}
	if p.Stable != "" {
		msgs = append(msgs, llm.Message{Role: llm.RoleUser, Content: p.Stable, CacheBreakpoint: true})
	}
	return append(msgs, llm.Message{Role: llm.RoleUser, Content: p.User})
}

// Kinds of excluded context in PackReport.
const (
	// ExcludedParagraph is a paragraph of the previous scene dropped with
	// the whole tail; Ref is its 1-based position.
	ExcludedParagraph = "previous_paragraph"
	ExcludedSummary   = "chapter_summary"
	// ExcludedSceneSummary is the summary of an earlier scene of the current
	// chapter; Ref is the scene ID.
	ExcludedSceneSummary = "scene_summary"
	// ExcludedTailReduced marks the tail of the previous scene reduced from
	// TailMaxTokens to TailMinTokens; Ref is the new cap.
	ExcludedTailReduced = "previous_tail_reduced"
)

// Names of the sections of PackReport.Sections.
const (
	SectionSystem    = "system"
	SectionBible     = "bible"
	SectionSummaries = "summaries"
	SectionTail      = "tail"
	SectionBeat      = "beat"
	SectionOutput    = "output"
)

// sectionQuotas are the nominal shares of the window of the Token-Budget
// diagram. They are elastic ceilings used only as diagnostics: nothing is cut
// because a section exceeds its quota.
var sectionQuotas = []struct {
	name    string
	percent int
}{
	{SectionSystem, 10},
	{SectionBible, 20},
	{SectionSummaries, 25},
	{SectionTail, 15},
	{SectionBeat, 5},
	{SectionOutput, 25},
}

// Exclusion is a piece of context left out to fit the budget.
type Exclusion struct {
	// Kind is one of the Excluded* constants.
	Kind string
	// Ref identifies the item: the 1-based position of a paragraph in the
	// previous scene, a chapter ID or the new cap of a reduced tail.
	Ref string
	// Label is a human-readable name (chapter title; empty otherwise).
	Label string
}

// SectionUsage is the estimated cost of one section of the prompt against its
// nominal quota.
type SectionUsage struct {
	Name string
	// Tokens is the estimated cost of the section as packed.
	Tokens int
	// QuotaPercent is the nominal share of the window (diagnostic only).
	QuotaPercent int
}

// PackReport describes what Pack did. All token figures are estimates.
type PackReport struct {
	ContextWindow   int
	MaxOutputTokens int
	// OutputReserveTokens is the room kept for the output: MaxOutputTokens,
	// or OutputReservePercent of the window when that is 0. It only affects
	// the budget, not the request.
	OutputReserveTokens int
	// CustomSystemTokens is the cost of the profile's own system prompt,
	// which llm.ApplyProfile prepends.
	CustomSystemTokens int
	// BudgetTokens is the room left for the packed prompt: window - output
	// reserve - custom system prompt.
	BudgetTokens int
	SystemTokens int
	UserTokens   int
	// PromptTokens is the estimate of the whole request prompt: custom
	// system prompt, system, stable and variable user messages and the
	// message framing.
	PromptTokens int
	// CountedTokens is the prompt size reported by the provider's token
	// counter (llm.TokenCounter) for the final payload; 0 when the provider
	// has no counter or the count failed.
	CountedTokens int
	// Repacked is true when the counted size exceeded the budget and the
	// prompt was packed again with a smaller budget.
	Repacked bool
	// TailTokens is the estimated cost of the tail of the previous scene.
	TailTokens int
	// Sections breaks the prompt and the reserve down by section.
	Sections []SectionUsage

	ParagraphsIncluded int
	SummariesIncluded  int
	BibleIncluded      int
	// Excluded lists, in cutting order, what did not fit.
	Excluded []Exclusion
}

// Trimmed reports whether anything was left out to fit the budget.
func (r PackReport) Trimmed() bool { return len(r.Excluded) > 0 }

// Pack builds the Writer prompt of a scene within the token budget of the
// profile (FR-03.1, Token-Budget diagram, ADR 0009 as amended). The rolling
// summary (ADR 0008) is made of the summaries of the previous chapters
// followed by those of the earlier scenes of the current chapter.
//
// Budget = ContextWindow (8192 when 0) - output reserve - estimate of the
// profile's custom system prompt. The output reserve is MaxOutputTokens, or
// OutputReservePercent of the window when that is 0.
//
// Never cut: the system prompts, the beat with the current text of the
// scene, every Bible entry tagged on the scene and the output reserve. The
// tail of the previous scene is made of the last ContextParagraphs
// paragraphs, built from the end within TailMaxTokens (a single paragraph
// longer than that keeps its final part, cut at a word boundary). When the
// prompt does not fit, it is cut in this fixed order:
//
//  1. chapter summaries, oldest first, then the summaries of the earlier
//     scenes of the current chapter, oldest first;
//  2. the tail is reduced from TailMaxTokens to TailMinTokens;
//  3. the tail is dropped.
//
// If it still does not fit, Pack returns an error wrapping
// domain.ErrContextOverflow that reports the tokens taken by the Bible
// cards. A missing beat is domain.ErrInvalidInput. The result depends only
// on the arguments.
func Pack(sc domain.SceneContext, p domain.RoleProfile) (Prompt, PackReport, error) {
	return pack(sc, p, nil, 0)
}

// PackRefine is Pack for a refine pass: sc.Draft.ContentMD must hold the
// text to rewrite and directives the Reviewer's rewrite directives. The
// directives are never cut; when they do not fit, the error is
// domain.ErrContextOverflow like for any other uncuttable part.
func PackRefine(sc domain.SceneContext, p domain.RoleProfile, directives []string) (Prompt, PackReport, error) {
	return pack(sc, p, directives, 0)
}

// pack is Pack with a budget smaller by reduce tokens (the engine passes it
// when the provider's token counter says the estimate was too low).
// PackReport.BudgetTokens keeps reporting the budget of the profile.
func pack(sc domain.SceneContext, p domain.RoleProfile, directives []string, reduce int) (Prompt, PackReport, error) {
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
	rep.OutputReserveTokens = p.MaxOutputTokens
	if rep.OutputReserveTokens <= 0 {
		rep.OutputReserveTokens = rep.ContextWindow * OutputReservePercent / 100
	}
	if p.SystemPrompt != "" {
		rep.CustomSystemTokens = EstimateTokensFor(p.Model, p.SystemPrompt) + messageOverheadTokens
	}
	rep.BudgetTokens = rep.ContextWindow - rep.OutputReserveTokens - rep.CustomSystemTokens
	rep.SystemTokens = EstimateTokensFor(p.Model, system) + messageOverheadTokens

	st := newPackState(p.Model, sc, beat)
	st.directives = directives
	// The Bible cards are never cut, so the stable message is rendered once.
	stable, err := renderStable(st.data())
	if err != nil {
		return Prompt{}, PackReport{}, err
	}
	stableTokens := 0
	if stable != "" {
		stableTokens = EstimateTokensFor(p.Model, stable) + messageOverheadTokens
	}
	budget := rep.BudgetTokens - max(reduce, 0)
	for {
		user, err := renderUser(st.data())
		if err != nil {
			return Prompt{}, PackReport{}, err
		}
		rep.UserTokens = EstimateTokensFor(p.Model, user) + messageOverheadTokens + stableTokens
		if rep.SystemTokens+rep.UserTokens <= budget {
			rep.PromptTokens = rep.CustomSystemTokens + rep.SystemTokens + rep.UserTokens
			rep.ParagraphsIncluded = len(st.tail)
			rep.SummariesIncluded = len(st.summaries) + len(st.sceneSummaries)
			rep.BibleIncluded = len(st.bible)
			rep.TailTokens = st.tailTokens()
			rep.Excluded = st.excluded
			rep.Sections, err = st.sections(&rep)
			if err != nil {
				return Prompt{}, PackReport{}, err
			}
			return Prompt{System: system, Stable: stable, User: user}, rep, nil
		}
		if !st.cut() {
			secs, _ := st.sections(&rep)
			bible := 0
			for _, s := range secs {
				if s.Name == SectionBible {
					bible = s.Tokens
				}
			}
			return Prompt{}, PackReport{}, fmt.Errorf(
				"%w: the system prompt, the beat, the current text and the %d tagged Bible entries need about %d tokens (Bible cards alone %d) but the budget is %d (window %d, output reserve %d, custom system prompt %d)",
				domain.ErrContextOverflow, len(st.bible), rep.SystemTokens+rep.UserTokens, bible, budget,
				rep.ContextWindow, rep.OutputReserveTokens, rep.CustomSystemTokens)
		}
	}
}

// packState holds the optional parts still in the prompt.
type packState struct {
	model      string
	prevTitle  string
	sceneTitle string
	current    string
	beat       string

	// tailSrc are the last ContextParagraphs paragraphs of the previous
	// scene, oldest first; srcStart is the 1-based position of tailSrc[0].
	tailSrc  []string
	srcStart int
	// tail is the part of tailSrc kept under tailCap, tailStart the 1-based
	// position of tail[0].
	tail      []string
	tailStart int
	tailCap   int

	summaries      []domain.ChapterSummary
	sceneSummaries []domain.SceneSummary
	bible          []domain.BibleEntry // never cut
	directives     []string            // never cut

	excluded []Exclusion
}

func newPackState(model string, sc domain.SceneContext, beat string) *packState {
	st := &packState{
		model:      model,
		sceneTitle: strings.TrimSpace(sc.Scene.Title),
		current:    strings.TrimSpace(sc.Draft.ContentMD),
		beat:       beat,
		bible:      sc.Bible,
		tailCap:    TailMaxTokens,
	}
	for _, s := range sc.ChapterSummaries {
		if strings.TrimSpace(s.Summary) != "" {
			st.summaries = append(st.summaries, s)
		}
	}
	for _, s := range sc.SceneSummaries {
		if strings.TrimSpace(s.Summary) != "" {
			st.sceneSummaries = append(st.sceneSummaries, s)
		}
	}
	if sc.PreviousScene != nil && sc.Settings.ContextParagraphs > 0 {
		all := domain.Paragraphs(sc.PreviousScene.ContentMD)
		n := min(sc.Settings.ContextParagraphs, len(all))
		st.tailSrc = all[len(all)-n:]
		st.srcStart = len(all) - n + 1
		st.prevTitle = strings.TrimSpace(sc.PreviousScene.Title)
	}
	st.tail, st.tailStart = fitTail(model, st.tailSrc, st.srcStart, st.tailCap)
	return st
}

func (st *packState) data() userData {
	d := userData{
		Summaries:      st.summaries,
		SceneSummaries: st.sceneSummaries,
		PrevTitle:      st.prevTitle,
		PrevParagraphs: st.tail,
		Current:        st.current,
		SceneTitle:     st.sceneTitle,
		Beat:           st.beat,
	}
	for _, dir := range st.directives {
		if dir = flatten(dir); dir != "" {
			d.Directives = append(d.Directives, dir)
		}
	}
	if len(st.tail) == 0 {
		d.PrevTitle = ""
	}
	for _, e := range st.bible {
		d.Bible = append(d.Bible, bibleCard{
			Name:     e.Name,
			Category: categoryLabel(e.Category),
			Summary:  strings.TrimSpace(e.Summary),
			Details:  compactDetails(e.Details),
		})
	}
	return d
}

func (st *packState) tailTokens() int {
	if len(st.tail) == 0 {
		return 0
	}
	return EstimateTokensFor(st.model, strings.Join(st.tail, "\n\n"))
}

// cut removes the next least important item; false when nothing is left to
// cut.
func (st *packState) cut() bool {
	if len(st.summaries) > 0 {
		s := st.summaries[0]
		st.summaries = st.summaries[1:]
		st.excluded = append(st.excluded, Exclusion{Kind: ExcludedSummary, Ref: s.ID, Label: s.Title})
		return true
	}
	if len(st.sceneSummaries) > 0 {
		s := st.sceneSummaries[0]
		st.sceneSummaries = st.sceneSummaries[1:]
		st.excluded = append(st.excluded, Exclusion{Kind: ExcludedSceneSummary, Ref: s.ID, Label: s.Title})
		return true
	}
	if st.tailCap > TailMinTokens && len(st.tail) > 0 {
		st.tailCap = TailMinTokens
		tail, start := fitTail(st.model, st.tailSrc, st.srcStart, st.tailCap)
		changed := len(tail) != len(st.tail) || (len(tail) > 0 && tail[len(tail)-1] != st.tail[len(st.tail)-1]) ||
			(len(tail) > 0 && tail[0] != st.tail[0])
		st.tail, st.tailStart = tail, start
		if changed {
			st.excluded = append(st.excluded, Exclusion{Kind: ExcludedTailReduced, Ref: strconv.Itoa(TailMinTokens)})
			return true
		}
	}
	if len(st.tail) > 0 {
		for i := range st.tail {
			st.excluded = append(st.excluded, Exclusion{Kind: ExcludedParagraph, Ref: strconv.Itoa(st.tailStart + i)})
		}
		st.tail = nil
		return true
	}
	return false
}

// sections breaks the packed prompt down by section. The cost of each part
// is measured by rendering the user message without the other parts (the
// Bible cards by rendering the stable message), so the figures include the
// section headings and may not add up exactly.
func (st *packState) sections(rep *PackReport) ([]SectionUsage, error) {
	full := st.data()
	cost := func(d userData) (int, error) {
		u, err := renderUser(d)
		if err != nil {
			return 0, err
		}
		return EstimateTokensFor(st.model, u), nil
	}
	bare := full
	bare.Summaries, bare.SceneSummaries, bare.PrevParagraphs, bare.PrevTitle = nil, nil, nil, ""
	base, err := cost(bare)
	if err != nil {
		return nil, err
	}
	part := func(mod func(d *userData)) (int, error) {
		d := bare
		mod(&d)
		n, err := cost(d)
		return max(n-base, 0), err
	}
	stable, err := renderStable(full)
	if err != nil {
		return nil, err
	}
	bible := EstimateTokensFor(st.model, stable)
	sums, err := part(func(d *userData) { d.Summaries, d.SceneSummaries = full.Summaries, full.SceneSummaries })
	if err != nil {
		return nil, err
	}
	tail, err := part(func(d *userData) { d.PrevParagraphs, d.PrevTitle = full.PrevParagraphs, full.PrevTitle })
	if err != nil {
		return nil, err
	}
	tokens := map[string]int{
		SectionSystem:    rep.SystemTokens + rep.CustomSystemTokens,
		SectionBible:     bible,
		SectionSummaries: sums,
		SectionTail:      tail,
		SectionBeat:      base + messageOverheadTokens,
		SectionOutput:    rep.OutputReserveTokens,
	}
	out := make([]SectionUsage, 0, len(sectionQuotas))
	for _, q := range sectionQuotas {
		out = append(out, SectionUsage{Name: q.name, Tokens: tokens[q.name], QuotaPercent: q.percent})
	}
	return out, nil
}

// fitTail builds the tail from the end of paras (oldest first, the first one
// at 1-based position start) within cap tokens and returns it with the
// position of its first paragraph. Paragraphs are added from the last one
// backwards while the whole still fits; when even the last paragraph is too
// long, its final part is kept, cut at a word boundary.
func fitTail(model string, paras []string, start, cap int) ([]string, int) {
	if len(paras) == 0 {
		return nil, 0
	}
	first := len(paras)
	for i := len(paras) - 1; i >= 0; i-- {
		if EstimateTokensFor(model, strings.Join(paras[i:], "\n\n")) > cap {
			break
		}
		first = i
	}
	if first < len(paras) {
		return paras[first:], start + first
	}
	last := truncateStart(model, paras[len(paras)-1], cap)
	if last == "" {
		return nil, 0
	}
	return []string{last}, start + len(paras) - 1
}

// truncateStart keeps the final part of s that fits cap tokens, starting at a
// word boundary (a single word longer than the cap is cut mid-word).
func truncateStart(model, s string, cap int) string {
	rs := []rune(s)
	k := sort.Search(len(rs)+1, func(k int) bool {
		return EstimateTokensFor(model, string(rs[len(rs)-k:])) > cap
	}) - 1
	if k <= 0 {
		return ""
	}
	piece := rs[len(rs)-k:]
	if k < len(rs) && !unicode.IsSpace(rs[len(rs)-k-1]) && !unicode.IsSpace(piece[0]) {
		for j, r := range piece {
			if unicode.IsSpace(r) {
				piece = piece[j:]
				break
			}
		}
	}
	return strings.TrimSpace(string(piece))
}
