// Package domain holds the pure domain model of Soniae, free of any
// persistence or transport concern.
package domain

import (
	"fmt"
	"time"
)

// Verdict is the Reviewer's overall judgement of a draft. The engine
// recomputes it from the score (score >= refine threshold), so the model's
// own value is only advisory.
type Verdict string

// Verdicts.
const (
	VerdictPass        Verdict = "pass"
	VerdictNeedsRefine Verdict = "needs_refine"
)

// Valid reports whether v is a known verdict.
func (v Verdict) Valid() bool {
	switch v {
	case VerdictPass, VerdictNeedsRefine:
		return true
	}
	return false
}

// AlertSeverity is the severity of a continuity alert.
type AlertSeverity string

// Alert severities.
const (
	SeverityHigh   AlertSeverity = "high"
	SeverityMedium AlertSeverity = "medium"
)

// Valid reports whether s is a known severity.
func (s AlertSeverity) Valid() bool {
	switch s {
	case SeverityHigh, SeverityMedium:
		return true
	}
	return false
}

// CritiqueCategory is the kind of a style critique (FR-03.3).
type CritiqueCategory string

// Critique categories.
const (
	CritiqueRepetition   CritiqueCategory = "repetition"
	CritiquePassive      CritiqueCategory = "passive"
	CritiquePacing       CritiqueCategory = "pacing"
	CritiqueShowDontTell CritiqueCategory = "show_dont_tell"
	CritiqueDialogue     CritiqueCategory = "dialogue"
)

// Valid reports whether c is a known critique category.
func (c CritiqueCategory) Valid() bool {
	switch c {
	case CritiqueRepetition, CritiquePassive, CritiquePacing, CritiqueShowDontTell, CritiqueDialogue:
		return true
	}
	return false
}

// Score bounds of the Reviewer rubric.
const (
	MinReviewScore = 1
	MaxReviewScore = 10
)

// ReviewReport is the structured output of the Reviewer role (FR-03.3,
// ADR 0014). Its JSON tags are the JSON schema the Reviewer is constrained
// to; every field is required.
type ReviewReport struct {
	// Score ranges from 1 to 10 (the diagram's overall_score).
	Score            float64           `json:"score"`
	Verdict          Verdict           `json:"verdict"`
	ExecutiveSummary string            `json:"executive_summary"`
	SubScores        SubScores         `json:"sub_scores"`
	ContinuityAlerts []ContinuityAlert `json:"continuity_alerts"`
	StyleCritiques   []StyleCritique   `json:"style_critiques"`

	RewriteInstructions []string `json:"rewrite_instructions"`
}

// SubScores are the fixed rubric dimensions, each from 1 to 10.
type SubScores struct {
	Pacing       float64 `json:"pacing"`
	Dialogue     float64 `json:"dialogue"`
	Consistency  float64 `json:"consistency"`
	ShowDontTell float64 `json:"show_dont_tell"`
}

// ContinuityAlert reports a contradiction with the Story Bible.
type ContinuityAlert struct {
	Severity AlertSeverity `json:"severity"`
	// BibleEntryID links the alert to the contradicted Story Bible entry;
	// empty when the Reviewer cannot identify it.
	BibleEntryID   string `json:"bible_entry_id"`
	QuoteExcerpt   string `json:"quote_excerpt"`
	ConflictReason string `json:"conflict_reason"`
}

// StyleCritique reports a style issue (pacing, show-don't-tell, lexical
// repetitions, dialogue).
type StyleCritique struct {
	Category     CritiqueCategory `json:"category"`
	QuoteExcerpt string           `json:"quote_excerpt"`
	Suggestion   string           `json:"suggestion"`
}

// Validate checks ranges and enums and returns an error wrapping
// ErrInvalidInput on the first violation. Call Normalize first when the
// report comes from an LLM.
func (r ReviewReport) Validate() error {
	bad := func(format string, a ...any) error {
		return fmt.Errorf("%w: review report: %s", ErrInvalidInput, fmt.Sprintf(format, a...))
	}
	inRange := func(v float64) bool { return v >= MinReviewScore && v <= MaxReviewScore }
	if !inRange(r.Score) {
		return bad("score %v out of range %d-%d", r.Score, MinReviewScore, MaxReviewScore)
	}
	if !r.Verdict.Valid() {
		return bad("unknown verdict %q", r.Verdict)
	}
	for name, v := range map[string]float64{
		"pacing": r.SubScores.Pacing, "dialogue": r.SubScores.Dialogue,
		"consistency": r.SubScores.Consistency, "show_dont_tell": r.SubScores.ShowDontTell,
	} {
		if !inRange(v) {
			return bad("sub_scores.%s %v out of range %d-%d", name, v, MinReviewScore, MaxReviewScore)
		}
	}
	for i, a := range r.ContinuityAlerts {
		if !a.Severity.Valid() {
			return bad("continuity_alerts[%d]: unknown severity %q", i, a.Severity)
		}
	}
	for i, c := range r.StyleCritiques {
		if !c.Category.Valid() {
			return bad("style_critiques[%d]: unknown category %q", i, c.Category)
		}
	}
	return nil
}

// RevisionReview is a stored Reviewer report: one row of revision_reviews. A
// revision can be reviewed more than once (one row per job).
type RevisionReview struct {
	ID         string       `json:"id"`
	RevisionID string       `json:"revisionId"`
	JobID      string       `json:"jobId"`
	Score      float64      `json:"score"`
	Report     ReviewReport `json:"report"`
	CreatedAt  time.Time    `json:"createdAt"`
}

// Normalize replaces nil slices with empty ones, so that the report always
// serializes arrays ([]) and never null, whatever the LLM returned.
func (r *ReviewReport) Normalize() {
	if r.ContinuityAlerts == nil {
		r.ContinuityAlerts = []ContinuityAlert{}
	}
	if r.StyleCritiques == nil {
		r.StyleCritiques = []StyleCritique{}
	}
	if r.RewriteInstructions == nil {
		r.RewriteInstructions = []string{}
	}
}
