package domain

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"
)

func TestNewIDIsUniqueUUIDv7(t *testing.T) {
	a, b := NewID(), NewID()
	if a == b || len(a) != 36 || a[14] != '7' {
		t.Fatalf("unexpected ids %q %q", a, b)
	}
	if a >= b {
		t.Errorf("UUIDv7 should sort by creation time: %q >= %q", a, b)
	}
}

func TestValidParent(t *testing.T) {
	tests := []struct {
		typ       NodeType
		parent    NodeType
		hasParent bool
		want      bool
	}{
		{NodeAct, "", false, true},
		{NodeAct, NodeAct, true, false},
		{NodeChapter, NodeAct, true, true},
		{NodeChapter, "", false, false},
		{NodeChapter, NodeChapter, true, false},
		{NodeScene, NodeChapter, true, true},
		{NodeScene, NodeAct, true, false},
		{NodeScene, "", false, false},
		{"bogus", NodeAct, true, false},
	}
	for _, tc := range tests {
		if got := tc.typ.ValidParent(tc.parent, tc.hasParent); got != tc.want {
			t.Errorf("%s under (%q,%v) = %v, want %v", tc.typ, tc.parent, tc.hasParent, got, tc.want)
		}
	}
}

func TestEnumsValid(t *testing.T) {
	if !StatusApproved.Valid() || SceneStatus("").Valid() || SceneStatus("x").Valid() {
		t.Error("SceneStatus.Valid")
	}
	if !AuthorRefineAI.Valid() || AuthorType("ai").Valid() {
		t.Error("AuthorType.Valid")
	}
	if !BibleTimeline.Valid() || BibleCategory("").Valid() {
		t.Error("BibleCategory.Valid")
	}
	if !ProviderGemini.Valid() || ProviderKind("x").Valid() {
		t.Error("ProviderKind.Valid")
	}
	if !ModeAutoRefine.Valid() || PipelineMode("x").Valid() || ModeSummarize.Valid() {
		t.Error("PipelineMode.Valid")
	}
}

func TestCountWords(t *testing.T) {
	tests := []struct {
		name string
		md   string
		want int
	}{
		{"empty", "", 0},
		{"plain", "Il gatto dorme sul divano.", 5},
		{"heading and emphasis", "# Capitolo uno\n\nUna *vera* **notte** _buia_.", 6},
		{"blockquote and list", "> citazione breve\n- uno\n- due", 4},
		{"italian apostrophe counts two", "l'alba", 2},
		{"curly apostrophe", "dell’altra riva", 3},
		{"accents", "Perché è già così tardi?", 5},
		{"link keeps text only", "Vai a [questa pagina](https://example.com/a/b) ora", 5},
		{"image alt", "![una foto](x.png)", 2},
		{"dialogue dash", "— Vieni qui — disse.", 3},
		{"numbers", "Alle 10 e 30", 4},
		{"only syntax", "# \n***\n---\n> ", 0},
		{"cjk and latin", "Hello мир", 2},
	}
	for _, tc := range tests {
		if got := CountWords(tc.md); got != tc.want {
			t.Errorf("%s: CountWords(%q) = %d, want %d", tc.name, tc.md, got, tc.want)
		}
	}
}

func TestParagraphs(t *testing.T) {
	got := Paragraphs("Uno.\r\n\r\n\n\nDue\ncontinua.\n\n  \n\nTre.")
	if len(got) != 3 || got[1] != "Due\ncontinua." {
		t.Errorf("Paragraphs = %q", got)
	}
	if Paragraphs("") == nil {
		t.Error("Paragraphs must not return nil")
	}
}

func TestProjectSettings(t *testing.T) {
	d := DefaultProjectSettings()
	if d.RefineThreshold != 8.0 || d.RefineMaxLoops != 3 || d.ContextParagraphs != 3 || d.ReviewCriteria == nil {
		t.Fatalf("defaults: %+v", d)
	}
	if err := d.Validate(); err != nil {
		t.Fatalf("defaults invalid: %v", err)
	}
	bad := []func(*ProjectSettings){
		func(s *ProjectSettings) { s.RefineThreshold = -1 },
		func(s *ProjectSettings) { s.RefineThreshold = 10.5 },
		func(s *ProjectSettings) { s.RefineMaxLoops = 4 },
		func(s *ProjectSettings) { s.RefineMaxLoops = -1 },
		func(s *ProjectSettings) { s.ContextParagraphs = -1 },
		func(s *ProjectSettings) { s.ReviewCriteria = []ReviewCriterion{{Name: " ", Weight: 1}} },
		func(s *ProjectSettings) { s.ReviewCriteria = []ReviewCriterion{{Name: "Ritmo", Weight: -1}} },
		func(s *ProjectSettings) {
			s.ReviewCriteria = []ReviewCriterion{{Name: "Ritmo", Weight: 1}, {Name: "ritmo", Weight: 2}}
		},
	}
	for i, mut := range bad {
		s := DefaultProjectSettings()
		mut(&s)
		if err := s.Validate(); !errors.Is(err, ErrInvalidInput) {
			t.Errorf("case %d: err = %v, want ErrInvalidInput", i, err)
		}
	}
	s := DefaultProjectSettings()
	s.RefineMaxLoops = 0
	if err := s.Validate(); err != nil {
		t.Errorf("0 loops must be valid: %v", err)
	}
}

func TestNewTreeNodeChildrenNeverNil(t *testing.T) {
	b, err := json.Marshal(NewTreeNode(Node{ID: "a", Type: NodeAct}))
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(b), `"children":[]`) || !strings.Contains(string(b), `"id":"a"`) {
		t.Errorf("json = %s", b)
	}
}

func TestReviewReportNormalize(t *testing.T) {
	var r ReviewReport
	r.Normalize()
	b, _ := json.Marshal(r)
	if strings.Contains(string(b), "null") {
		t.Errorf("normalized report contains null: %s", b)
	}
	keep := ReviewReport{RewriteInstructions: []string{"x"}}
	keep.Normalize()
	if len(keep.RewriteInstructions) != 1 {
		t.Error("Normalize must keep existing values")
	}
}

func validReport() ReviewReport {
	r := ReviewReport{
		Score: 7, Verdict: VerdictPass, ExecutiveSummary: "ok",
		SubScores:        SubScores{Pacing: 7, Dialogue: 7, Consistency: 7, ShowDontTell: 7},
		ContinuityAlerts: []ContinuityAlert{{Severity: SeverityHigh}},
		StyleCritiques:   []StyleCritique{{Category: CritiquePacing}},
	}
	r.Normalize()
	return r
}

func TestReviewReportValidate(t *testing.T) {
	if err := validReport().Validate(); err != nil {
		t.Fatalf("valid report rejected: %v", err)
	}
	cases := map[string]func(*ReviewReport){
		"score low":     func(r *ReviewReport) { r.Score = 0.5 },
		"score high":    func(r *ReviewReport) { r.Score = 10.5 },
		"verdict":       func(r *ReviewReport) { r.Verdict = "maybe" },
		"empty verdict": func(r *ReviewReport) { r.Verdict = "" },
		"subscore low":  func(r *ReviewReport) { r.SubScores.Dialogue = 0 },
		"subscore high": func(r *ReviewReport) { r.SubScores.ShowDontTell = 11 },
		"severity":      func(r *ReviewReport) { r.ContinuityAlerts[0].Severity = "low" },
		"category":      func(r *ReviewReport) { r.StyleCritiques[0].Category = "tone" },
	}
	for name, mut := range cases {
		r := validReport()
		mut(&r)
		if err := r.Validate(); !errors.Is(err, ErrInvalidInput) {
			t.Errorf("%s: err = %v, want ErrInvalidInput", name, err)
		}
	}
	for _, s := range []float64{1, 10} {
		r := validReport()
		r.Score = s
		if err := r.Validate(); err != nil {
			t.Errorf("score %v rejected: %v", s, err)
		}
	}
}

func TestDefaultRoleMatrix(t *testing.T) {
	m := DefaultRoleMatrix()
	if m.Writer.Temperature != 0.75 || m.Reviewer.Temperature != 0.15 || m.Summarizer.Temperature != 0.3 {
		t.Errorf("temperatures: %+v", m)
	}
	if m.Writer.Role != RoleWriter || m.Reviewer.Role != RoleReviewer || m.Summarizer.Role != RoleSummarizer {
		t.Error("roles not set")
	}
}

func TestValidReasoningEffort(t *testing.T) {
	for _, e := range []string{"", "none", "minimal", "low", "medium", "high"} {
		if !ValidReasoningEffort(e) {
			t.Errorf("%q should be valid", e)
		}
	}
	for _, e := range []string{"None", "extreme", " low"} {
		if ValidReasoningEffort(e) {
			t.Errorf("%q should be invalid", e)
		}
	}
	if DefaultRoleMatrix().Writer.ReasoningEffort != "" {
		t.Error("default effort must be empty")
	}
}

func TestRevisionSummary(t *testing.T) {
	r := Revision{ID: "r", SceneID: "s", VersionNum: 2, ContentMD: "x"}
	if s := r.Summary(); s.ID != "r" || s.VersionNum != 2 {
		t.Errorf("summary: %+v", s)
	}
}
