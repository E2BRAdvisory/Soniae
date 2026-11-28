// Package domain holds the pure domain model of Soniae, free of any
// persistence or transport concern.
package domain

// ReviewReport is the structured output of the Reviewer role (FR-03.3).
// Its JSON tags are the JSON schema the Reviewer is constrained to.
type ReviewReport struct {
	// Score ranges from 1 to 10.
	Score               float64           `json:"score"`
	Summary             string            `json:"summary"`
	ContinuityAlerts    []ContinuityAlert `json:"continuity_alerts"`
	StyleCritiques      []StyleCritique   `json:"style_critiques"`
	RewriteInstructions []string          `json:"rewrite_instructions"`
}

// ContinuityAlert reports a contradiction with the Story Bible.
type ContinuityAlert struct {
	Message string `json:"message"`
	// BibleEntryID links the alert to the contradicted Story Bible entry,
	// when the Reviewer can identify it.
	BibleEntryID string `json:"bible_entry_id,omitempty"`
	Excerpt      string `json:"excerpt,omitempty"`
}

// StyleCritique reports a style issue (pacing, show-don't-tell, lexical
// repetitions, dialogue).
type StyleCritique struct {
	Category string `json:"category"`
	Message  string `json:"message"`
	Excerpt  string `json:"excerpt,omitempty"`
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
