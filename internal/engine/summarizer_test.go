package engine

import (
	"context"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/efremropelato/soniae/internal/domain"
	"github.com/efremropelato/soniae/internal/llm"
)

func summaryJSON(summary string, facts ...string) json.RawMessage {
	if facts == nil {
		facts = []string{}
	}
	b, _ := json.Marshal(map[string]any{"summary": summary, "facts": facts})
	return b
}

func newSummaryRig(t *testing.T, jsons []jsonStep, opts ...Option) *rig {
	t.Helper()
	r := newRig(t, nil, opts...)
	r.prov.jsons = jsons
	r.res.summarizer = &domain.RoleProfile{Role: domain.RoleSummarizer, Model: "model-s", Temperature: 0.3, MaxOutputTokens: 400, ContextWindow: 100000}
	cid := "c2"
	r.src.sc.Scene.ParentID = &cid
	r.src.sc.ChapterTitle = "Capitolo 2"
	return r
}

func TestApproveStartsTheSummarizer(t *testing.T) {
	r := newSummaryRig(t, []jsonStep{
		{raw: summaryJSON("Anna torna alla torre.", "La torre è storta.", " ", "Anna ha 30 anni."), usage: llm.Usage{InputTokens: 120, OutputTokens: 30}},
		{raw: summaryJSON("Il capitolo racconta il ritorno.")},
	})
	r.src.chapterScenes = []domain.SceneSummary{{ID: "s1", Title: "A", Summary: "Uno."}, {ID: "s2", Title: "B", Summary: "Due."}}

	res, err := r.eng.Approve(context.Background(), "s2", "rev-9")
	if err != nil {
		t.Fatal(err)
	}
	if res.JobID == "" || res.Node.Status != domain.StatusApproved || res.Revision.ID != "human-rev" {
		t.Fatalf("result %+v", res)
	}
	info := r.finish(t, res.JobID)
	r.eng.Wait()

	if info.Status != domain.JobCompleted || info.Mode != domain.ModeSummarize || info.RevisionID != "human-rev" || info.Model != "model-s" {
		t.Fatalf("info %+v", info)
	}
	if !slices.Equal(info.Facts, []string{"La torre è storta.", "Anna ha 30 anni."}) {
		t.Fatalf("facts %v", info.Facts)
	}
	if !slices.Equal(r.sink.approved, []string{"s2/rev-9"}) {
		t.Fatalf("approved %v", r.sink.approved)
	}
	if !slices.Equal(r.sink.sceneSummary, []string{"s2=Anna torna alla torre."}) || !slices.Equal(r.sink.chapterSum, []string{"c2=Il capitolo racconta il ritorno."}) {
		t.Fatalf("scene %v chapter %v", r.sink.sceneSummary, r.sink.chapterSum)
	}
	// The scene call reads the approved revision, the chapter call the scene summaries.
	if u := r.prov.jsonReqs[0].Messages; !strings.Contains(u[len(u)-1].Content, "Testo approvato.") {
		t.Fatalf("scene prompt: %+v", u)
	}
	if u := r.prov.jsonReqs[1].Messages; !strings.Contains(u[len(u)-1].Content, "Uno.") || !strings.Contains(u[len(u)-1].Content, "Due.") {
		t.Fatalf("chapter prompt: %+v", u)
	}
	// Usage is accounted to the Summarizer role.
	if len(r.sink.usage) != 2 || r.sink.usage[0].Role != domain.RoleSummarizer || r.sink.usage[0].Model != "model-s" || r.sink.usage[0].TokensIn != 120 {
		t.Fatalf("usage %+v", r.sink.usage)
	}
	stages, errs, _ := r.lst.snapshot()
	if !slices.Equal(stages, []Stage{StageAssembling, StageCompleted}) || len(errs) != 0 {
		t.Fatalf("stages %v errs %v", stages, errs)
	}
	// An approval job never touches the scene status.
	if len(r.sink.transitions) != 0 {
		t.Fatalf("transitions %v", r.sink.transitions)
	}
	// The approval is saved before the model is called.
	if r.log.index("approve") >= r.log.index("json:scene_summary") {
		t.Fatalf("order %v", r.log.get())
	}
}

func TestApproveSingleSceneChapterNeedsNoSecondCall(t *testing.T) {
	r := newSummaryRig(t, []jsonStep{{raw: summaryJSON("Solo una scena.")}})
	r.src.chapterScenes = []domain.SceneSummary{{ID: "s2", Title: "B", Summary: "Solo una scena."}}
	res, err := r.eng.Approve(context.Background(), "s2", "")
	if err != nil {
		t.Fatal(err)
	}
	r.finish(t, res.JobID)
	r.eng.Wait()
	if len(r.prov.jsonReqs) != 1 || !slices.Equal(r.sink.chapterSum, []string{"c2=Solo una scena."}) {
		t.Fatalf("calls %d chapter %v", len(r.prov.jsonReqs), r.sink.chapterSum)
	}
}

func TestApproveFailureLeavesNoJobAndFreesTheScene(t *testing.T) {
	r := newSummaryRig(t, nil)
	r.sink.approveErr = domain.ErrStaleBase
	if _, err := r.eng.Approve(context.Background(), "s2", "old"); !errors.Is(err, domain.ErrStaleBase) {
		t.Fatalf("got %v", err)
	}
	if len(r.eng.Jobs()) != 0 || r.prov.callCount() != 0 {
		t.Fatal("a refused approval must leave nothing behind")
	}
	r.sink.approveErr = nil
	r.prov.jsons = []jsonStep{{raw: summaryJSON("ok")}}
	res, err := r.eng.Approve(context.Background(), "s2", "")
	if err != nil {
		t.Fatalf("the scene must be free again: %v", err)
	}
	r.finish(t, res.JobID)
}

func TestApproveRefusedWhileAPipelineRuns(t *testing.T) {
	gate := make(chan struct{})
	r := newSummaryRig(t, nil)
	r.prov.steps = []step{{wait: gate, chunk: llm.Chunk{Delta: "x"}}}
	id := r.start(t, "s2")
	waitClosed(t, r.prov.started)
	if _, err := r.eng.Approve(context.Background(), "s2", ""); !errors.Is(err, domain.ErrSceneBusy) {
		t.Fatalf("got %v", err)
	}
	if len(r.sink.approved) != 0 {
		t.Fatal("the scene must not be approved while a job runs")
	}
	close(gate)
	r.finish(t, id)
}

func TestSummarizerFailureLeavesTheApprovalAndReportsTheError(t *testing.T) {
	for name, tc := range map[string]struct {
		setup func(r *rig)
		is    error
	}{
		"role not configured": {func(r *rig) { r.res.summarizerErr = llm.ErrRoleNotConfigured }, llm.ErrRoleNotConfigured},
		"invalid twice": {func(r *rig) {
			r.prov.jsons = []jsonStep{{raw: json.RawMessage("{}")}, {raw: json.RawMessage(`{"summary":"  ","facts":[]}`)}}
		}, ErrSummaryInvalidJSON},
		"provider error": {func(r *rig) { r.prov.jsons = []jsonStep{{err: &llm.APIError{Kind: llm.ErrUnavailable}}} }, llm.ErrUnavailable},
		"prompt overflow": {func(r *rig) {
			r.res.summarizer.ContextWindow = 4096
			r.src.sc.Scene.Title = "x"
			r.eng.sink.(*fakeSink).approveText = strings.Repeat("Una frase lunga. ", 3000)
		}, domain.ErrContextOverflow},
	} {
		t.Run(name, func(t *testing.T) {
			r := newSummaryRig(t, nil)
			tc.setup(r)
			res, err := r.eng.Approve(context.Background(), "s2", "")
			if err != nil {
				t.Fatal(err)
			}
			info := r.finish(t, res.JobID)
			r.eng.Wait()
			_, errs, _ := r.lst.snapshot()
			if info.Status != domain.JobFailed || len(errs) != 1 || !errors.Is(errs[0], tc.is) {
				t.Fatalf("info %+v errs %v", info, errs)
			}
			if len(r.sink.approved) != 1 || len(r.sink.sceneSummary) != 0 || len(r.sink.chapterSum) != 0 {
				t.Fatalf("the scene stays approved with no summary: %+v", r.sink)
			}
		})
	}
}

func TestSummarizerSkipsWhenTheSceneIsNoLongerApproved(t *testing.T) {
	r := newSummaryRig(t, []jsonStep{{raw: summaryJSON("Tardi.")}})
	r.sink.notApproved = true
	res, _ := r.eng.Approve(context.Background(), "s2", "")
	info := r.finish(t, res.JobID)
	r.eng.Wait()
	if info.Status != domain.JobCompleted || r.log.index("chapter-summaries") >= 0 || len(r.sink.chapterSum) != 0 {
		t.Fatalf("info %+v log %v", info, r.log.get())
	}
}

func TestChapterSummaryIsDroppedWhenScenesChangeDuringTheModelCall(t *testing.T) {
	gate := make(chan struct{})
	r := newSummaryRig(t, []jsonStep{
		{raw: summaryJSON("Scena.")},
		{wait: gate, raw: summaryJSON("Capitolo vecchio.")},
	})
	r.src.chapterScenes = []domain.SceneSummary{{ID: "s1", Summary: "Uno."}, {ID: "s2", Summary: "Due."}}
	res, err := r.eng.Approve(context.Background(), "s2", "rev-9")
	if err != nil {
		t.Fatal(err)
	}
	for {
		r.prov.mu.Lock()
		n := len(r.prov.jsonReqs)
		r.prov.mu.Unlock()
		if n >= 2 {
			break
		}
		time.Sleep(time.Millisecond)
	}
	// A scene of the chapter is reopened while the chapter call is in flight.
	r.sink.mu.Lock()
	r.sink.staleChapter = true
	r.sink.mu.Unlock()
	close(gate)
	info := r.finish(t, res.JobID)
	r.eng.Wait()
	if info.Status != domain.JobCompleted || len(r.sink.chapterSum) != 0 || len(r.sink.chapterUsed) != 1 || len(r.sink.chapterUsed[0]) != 2 {
		t.Fatalf("info %+v saved %v used %v", info, r.sink.chapterSum, r.sink.chapterUsed)
	}
	if !slices.Equal(r.sink.sceneRevs, []string{"human-rev"}) {
		t.Fatalf("scene summary must be bound to the approved revision: %v", r.sink.sceneRevs)
	}
}

func TestCancelTheSummarizer(t *testing.T) {
	gate := make(chan struct{})
	r := newSummaryRig(t, []jsonStep{{wait: gate, raw: summaryJSON("mai")}})
	res, err := r.eng.Approve(context.Background(), "s2", "")
	if err != nil {
		t.Fatal(err)
	}
	for r.log.index("json:scene_summary") < 0 {
		time.Sleep(time.Millisecond)
	}
	if err := r.eng.Cancel(res.JobID); err != nil {
		t.Fatal(err)
	}
	info := r.finish(t, res.JobID)
	r.eng.Wait()
	_, errs, _ := r.lst.snapshot()
	if info.Status != domain.JobCanceled || len(errs) != 1 || !errors.Is(errs[0], context.Canceled) || len(r.sink.sceneSummary) != 0 {
		t.Fatalf("info %+v errs %v", info, errs)
	}
}

func TestSummarizerRetriesOnceThenSucceeds(t *testing.T) {
	r := newSummaryRig(t, []jsonStep{{raw: json.RawMessage("[]")}, {raw: summaryJSON("Riuscito.")}})
	r.src.chapterScenes = []domain.SceneSummary{{ID: "s2", Summary: "Riuscito."}}
	res, _ := r.eng.Approve(context.Background(), "s2", "")
	info := r.finish(t, res.JobID)
	r.eng.Wait()
	if info.Status != domain.JobCompleted || len(r.prov.jsonReqs) != 2 {
		t.Fatalf("info %+v calls %d", info, len(r.prov.jsonReqs))
	}
}

func TestApproveValidatesInput(t *testing.T) {
	r := newSummaryRig(t, nil)
	if _, err := r.eng.Approve(context.Background(), " ", ""); !errors.Is(err, domain.ErrInvalidInput) {
		t.Fatalf("got %v", err)
	}
}

func TestApproveAfterShutdown(t *testing.T) {
	r := newSummaryRig(t, nil)
	r.eng.Shutdown()
	if _, err := r.eng.Approve(context.Background(), "s2", ""); !errors.Is(err, ErrShutdown) {
		t.Fatalf("got %v", err)
	}
}
