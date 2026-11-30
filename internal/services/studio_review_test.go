package services

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"sync"
	"testing"

	"github.com/efremropelato/soniae/internal/domain"
)

// scriptServer is an OpenAI-compatible endpoint that answers by the kind of
// request: a plain stream is the Writer, a request with a JSON schema is the
// Reviewer or the Summarizer (by schema name). Each kind pops its next
// scripted answer; the last one repeats.
type scriptServer struct {
	*httptest.Server
	mu      sync.Mutex
	writer  []string
	reviews []string
	summary []string
	calls   map[string]int
}

func newScriptServer(t *testing.T, writer, reviews, summary []string) *scriptServer {
	t.Helper()
	s := &scriptServer{writer: writer, reviews: reviews, summary: summary, calls: map[string]int{}}
	s.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		var req struct {
			ResponseFormat *struct {
				JSONSchema struct {
					Name string `json:"name"`
				} `json:"json_schema"`
			} `json:"response_format"`
		}
		_ = json.Unmarshal(body, &req)
		kind, queue := "writer", &s.writer
		if req.ResponseFormat != nil {
			switch req.ResponseFormat.JSONSchema.Name {
			case "review_report":
				kind, queue = "review", &s.reviews
			default:
				kind, queue = "summary", &s.summary
			}
		}
		s.mu.Lock()
		n := s.calls[kind]
		s.calls[kind]++
		text := (*queue)[min(n, len(*queue)-1)]
		s.mu.Unlock()

		w.Header().Set("Content-Type", "text/event-stream")
		chunk, _ := json.Marshal(map[string]any{"choices": []any{map[string]any{"delta": map[string]string{"content": text}}}})
		fmt.Fprintf(w, "data: %s\n\n", chunk)
		fmt.Fprint(w, "data: {\"choices\":[{\"delta\":{},\"finish_reason\":\"stop\"}]}\n\n")
		fmt.Fprint(w, "data: {\"choices\":[],\"usage\":{\"prompt_tokens\":50,\"completion_tokens\":20}}\n\ndata: [DONE]\n\n")
		w.(http.Flusher).Flush()
	}))
	t.Cleanup(s.Close)
	return s
}

func (s *scriptServer) count(kind string) int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.calls[kind]
}

func reviewAnswer(score float64, mod func(r *domain.ReviewReport)) string {
	r := domain.ReviewReport{
		Score: score, Verdict: domain.VerdictPass, ExecutiveSummary: "Giudizio.",
		SubScores:           domain.SubScores{Pacing: 5, Dialogue: 5, Consistency: 5, ShowDontTell: 5},
		ContinuityAlerts:    []domain.ContinuityAlert{},
		StyleCritiques:      []domain.StyleCritique{},
		RewriteInstructions: []string{"Rendi più teso il finale."},
	}
	if mod != nil {
		mod(&r)
	}
	b, _ := json.Marshal(r)
	return string(b)
}

func summaryAnswer(summary string, facts ...string) string {
	if facts == nil {
		facts = []string{}
	}
	b, _ := json.Marshal(map[string]any{"summary": summary, "facts": facts})
	return string(b)
}

func newScriptEnv(t *testing.T, srv *scriptServer) *studioEnv {
	t.Helper()
	env := newStudioEnvFor(t, srv.URL+"/v1", "fake-model", 512)
	set := domain.DefaultProjectSettings()
	set.RefineThreshold, set.RefineMaxLoops = 8, 2
	if _, err := env.project.UpdateProjectSettings(context.Background(), set); err != nil {
		t.Fatal(err)
	}
	return env
}

func (e *studioEnv) runMode(t *testing.T, mode domain.PipelineMode) string {
	t.Helper()
	id, err := e.studio.RunScenePipeline(context.Background(), e.scene.ID, mode)
	if err != nil || id == "" {
		t.Fatalf("RunScenePipeline = %q, %v", id, err)
	}
	return id
}

func (e *studioEnv) reportEvents() []ReviewerReportEvent {
	var out []ReviewerReportEvent
	for _, ev := range e.em.snapshot() {
		if p, ok := ev.data.(ReviewerReportEvent); ok {
			if ev.name != EventReviewerReport {
				panic("bad event name " + ev.name)
			}
			out = append(out, p)
		}
	}
	return out
}

func (e *studioEnv) stageTrail(jobID string) []string {
	var out []string
	for _, ev := range e.em.forJob(jobID) {
		if p, ok := ev.data.(PipelineStageEvent); ok {
			out = append(out, fmt.Sprintf("%s/%d", p.Stage, p.Iteration))
		}
	}
	return out
}

func (e *studioEnv) sceneNode(t *testing.T) domain.Node {
	t.Helper()
	sc, err := e.project.GetScene(context.Background(), e.scene.ID)
	if err != nil {
		t.Fatal(err)
	}
	return sc.Node
}

func (e *studioEnv) chapterSummary(t *testing.T) string {
	t.Helper()
	tree, err := e.project.GetTree(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	return tree[0].Children[0].Summary
}

func TestStudioWriterReviewEndToEnd(t *testing.T) {
	ctx := context.Background()
	srv := newScriptServer(t, []string{"Marta uscì all'alba."}, []string{reviewAnswer(5, func(r *domain.ReviewReport) {
		r.Verdict = domain.VerdictPass
		r.ContinuityAlerts = []domain.ContinuityAlert{{Severity: domain.SeverityHigh, BibleEntryID: "not-linked", QuoteExcerpt: "alba", ConflictReason: "x"}}
	})}, nil)
	env := newScriptEnv(t, srv)
	env.saveDraft(t, env.scene.ID, "Marta guardava la casa.")

	id := env.runMode(t, domain.ModeWriterReview)
	env.em.waitTerminal(t, id)

	if got, want := env.stageTrail(id), []string{"assembling/0", "writing/0", "reviewing/0", "completed/0"}; !slices.Equal(got, want) {
		t.Fatalf("stages %v, want %v", got, want)
	}
	j := env.job(t, id)
	if j.Status != domain.JobCompleted || j.RevisionID == "" {
		t.Fatalf("job %+v", j)
	}
	reports := env.reportEvents()
	if len(reports) != 1 || reports[0].JobID != id || reports[0].RevisionID != j.RevisionID || reports[0].SceneID != env.scene.ID {
		t.Fatalf("report events %+v", reports)
	}
	rep := reports[0].Report
	if rep.Verdict != domain.VerdictNeedsRefine || rep.ContinuityAlerts[0].BibleEntryID != "" {
		t.Fatalf("engine rules not applied: %+v", rep)
	}
	stored, err := env.studio.ListRevisionReviews(ctx, env.scene.ID)
	if err != nil || len(stored) != 1 || stored[0].RevisionID != j.RevisionID || stored[0].JobID != id || stored[0].Score != 5 {
		t.Fatalf("stored %+v %v", stored, err)
	}
	// Human-in-the-loop: the active revision never moved, the scene awaits a decision.
	after := env.sceneNode(t)
	if after.Status != domain.StatusNeedsRevision {
		t.Fatalf("status %s", after.Status)
	}
	if after.ActiveRevisionID == nil || *after.ActiveRevisionID == j.RevisionID {
		t.Fatalf("the AI revision must not be active (the human snapshot is): %+v", after)
	}
	if srv.count("writer") != 1 || srv.count("review") != 1 {
		t.Fatalf("calls writer %d review %d", srv.count("writer"), srv.count("review"))
	}
}

func TestStudioAutoRefineEndToEnd(t *testing.T) {
	ctx := context.Background()
	srv := newScriptServer(t,
		[]string{"Prima stesura.", "Stesura rifinita."},
		[]string{reviewAnswer(4, nil), reviewAnswer(9, nil)}, nil)
	env := newScriptEnv(t, srv)
	env.saveDraft(t, env.scene.ID, "Marta guardava la casa.")

	id := env.runMode(t, domain.ModeAutoRefine)
	env.em.waitTerminal(t, id)

	want := []string{"assembling/0", "writing/0", "reviewing/0", "refining/1", "reviewing/1", "completed/1"}
	if got := env.stageTrail(id); !slices.Equal(got, want) {
		t.Fatalf("stages %v, want %v", got, want)
	}
	revs, err := env.project.ListRevisions(ctx, env.scene.ID)
	if err != nil {
		t.Fatal(err)
	}
	var authors []domain.AuthorType
	for _, r := range slices.Backward(revs) { // oldest first
		authors = append(authors, r.AuthorType)
	}
	if !slices.Equal(authors, []domain.AuthorType{domain.AuthorHuman, domain.AuthorWriterAI, domain.AuthorRefineAI}) {
		t.Fatalf("authors %v", authors)
	}
	if revs[0].ModelUsed != "fake-model" {
		t.Fatalf("model_used %q", revs[0].ModelUsed)
	}
	if reports := env.reportEvents(); len(reports) != 2 || reports[0].Report.Verdict != domain.VerdictNeedsRefine || reports[1].Report.Verdict != domain.VerdictPass {
		t.Fatalf("reports %+v", reports)
	}
	if j := env.job(t, id); j.Iteration != 1 || j.RevisionID != revs[0].ID {
		t.Fatalf("job %+v", j)
	}
}

func TestStudioReviewInvalidJSONError(t *testing.T) {
	srv := newScriptServer(t, []string{"Testo."}, []string{"{\"score\": \"alto\"}"}, nil)
	env := newScriptEnv(t, srv)
	id := env.runMode(t, domain.ModeWriterReview)
	ev := errorEvent(t, env.em.waitTerminal(t, id))
	if ev.Code != string(CodeReviewInvalidJSON) || ev.JobID != id {
		t.Fatalf("event %+v", ev)
	}
	if srv.count("review") != 2 {
		t.Fatalf("exactly one retry expected, got %d review calls", srv.count("review"))
	}
	if j := env.job(t, id); j.ErrorCode != string(CodeReviewInvalidJSON) || j.RevisionID == "" {
		t.Fatalf("job %+v", j)
	}
	if env.sceneNode(t).Status != domain.StatusNeedsRevision {
		t.Fatal("the writer proposal waits for the author")
	}
}

func TestStudioReviewerNotConfiguredFailsFast(t *testing.T) {
	env := newStudioEnv(t, nil) // no roles at all
	id := env.runMode(t, domain.ModeWriterReview)
	ev := errorEvent(t, env.em.waitTerminal(t, id))
	if ev.Code != string(CodeRoleNotConfigured) {
		t.Fatalf("event %+v", ev)
	}
}

func TestStudioApproveSceneEndToEnd(t *testing.T) {
	ctx := context.Background()
	srv := newScriptServer(t, []string{"Una nuova stesura."}, nil, []string{
		summaryAnswer("Marta lascia la casa.", "Marta vive a Orvieto."),
		summaryAnswer("Marta parte."),
		summaryAnswer("Il capitolo racconta la partenza di Marta e l'arrivo."),
	})
	env := newScriptEnv(t, srv)
	env.saveDraft(t, env.scene.ID, "Marta chiuse la porta.")

	// Stale base is refused and changes nothing.
	_, err := env.studio.ApproveScene(ctx, env.scene.ID, "old-revision")
	wantCode(t, err, CodeStaleBase)
	if env.sceneNode(t).Status != domain.StatusDraft {
		t.Fatal("status changed by a refused approval")
	}

	res, err := env.studio.ApproveScene(ctx, env.scene.ID, "")
	if err != nil {
		t.Fatal(err)
	}
	if res.Node.Status != domain.StatusApproved || res.Revision.AuthorType != domain.AuthorHuman ||
		res.Revision.ContentMD != "Marta chiuse la porta." || res.SummaryJobID == "" {
		t.Fatalf("result %+v", res)
	}
	env.em.waitTerminal(t, res.SummaryJobID)
	j := env.job(t, res.SummaryJobID)
	if j.Status != domain.JobCompleted || j.Mode != domain.ModeSummarize || !slices.Equal(j.Facts, []string{"Marta vive a Orvieto."}) {
		t.Fatalf("job %+v", j)
	}
	if got := env.sceneNode(t).Summary; got != "Marta lascia la casa." {
		t.Fatalf("scene summary %q", got)
	}
	// One approved scene is its own chapter summary: no second model call.
	if srv.count("summary") != 1 || env.chapterSummary(t) != "Marta lascia la casa." {
		t.Fatalf("calls %d chapter %q", srv.count("summary"), env.chapterSummary(t))
	}

	// A second scene: approving it rebuilds the chapter summary with the model.
	s2, err := env.project.CreateNode(ctx, domain.CreateNodeInput{ParentID: &env.chapter.ID, Type: domain.NodeScene, Title: "Scena 2", BeatPrompt: "Arriva."})
	if err != nil {
		t.Fatal(err)
	}
	env.saveDraft(t, s2.ID, "Marta arrivò.")
	res2, err := env.studio.ApproveScene(ctx, s2.ID, "")
	if err != nil {
		t.Fatal(err)
	}
	env.em.waitTerminal(t, res2.SummaryJobID)
	if got := env.chapterSummary(t); got != "Il capitolo racconta la partenza di Marta e l'arrivo." {
		t.Fatalf("chapter summary %q", got)
	}

	// Generating on an approved scene reopens it and invalidates its summary.
	id := env.run(t)
	env.em.waitTerminal(t, id)
	n := env.sceneNode(t)
	if n.Status != domain.StatusNeedsRevision || n.Summary != "" || env.chapterSummary(t) != "" {
		t.Fatalf("scene %+v chapter %q", n, env.chapterSummary(t))
	}
}

func TestStudioApproveSceneSummarizerFailureKeepsTheApproval(t *testing.T) {
	ctx := context.Background()
	srv := newScriptServer(t, []string{"x"}, nil, []string{"not json at all"})
	env := newScriptEnv(t, srv)
	env.saveDraft(t, env.scene.ID, "Testo.")
	res, err := env.studio.ApproveScene(ctx, env.scene.ID, "")
	if err != nil {
		t.Fatal(err)
	}
	ev := errorEvent(t, env.em.waitTerminal(t, res.SummaryJobID))
	if ev.Code != string(CodeSummaryInvalidJSON) {
		t.Fatalf("event %+v", ev)
	}
	n := env.sceneNode(t)
	if n.Status != domain.StatusApproved || n.Summary != "" {
		t.Fatalf("the scene stays approved with no summary: %+v", n)
	}
}

func TestStudioApproveSceneBusyAndErrors(t *testing.T) {
	ctx := context.Background()
	srv := newStreamServer(t, "primo ", "secondo")
	srv.hang = true
	env := newStudioEnv(t, srv)
	id := env.run(t)
	env.em.waitFor(t, "the first chunk", func() bool { return env.em.chunkText(id) != "" })
	_, err := env.studio.ApproveScene(ctx, env.scene.ID, "")
	wantCode(t, err, CodeSceneBusy)
	if env.sceneNode(t).Status != domain.StatusDraft {
		t.Fatal("a busy scene must not be approved")
	}
	_, err = env.studio.ApproveScene(ctx, "missing", "")
	wantCode(t, err, CodeNotFound)
	_, err = env.studio.ApproveScene(ctx, " ", "")
	wantCode(t, err, CodeInvalidInput)
	if err := env.studio.CancelJob(ctx, id); err != nil {
		t.Fatal(err)
	}
	env.em.waitTerminal(t, id)
}

func TestStudioListRevisionReviewsUnknownScene(t *testing.T) {
	env := newStudioEnv(t, newStreamServer(t, "x"))
	_, err := env.studio.ListRevisionReviews(context.Background(), "missing")
	wantCode(t, err, CodeNotFound)
	got, err := env.studio.ListRevisionReviews(context.Background(), env.scene.ID)
	if err != nil || got == nil || len(got) != 0 {
		t.Fatalf("%v %v", got, err)
	}
}
