package services

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"go.uber.org/goleak"

	"github.com/efremropelato/soniae/internal/appconfig"
	"github.com/efremropelato/soniae/internal/domain"
	"github.com/efremropelato/soniae/internal/engine"
	"github.com/efremropelato/soniae/internal/keyring"
	"github.com/efremropelato/soniae/internal/llm"
)

type fakeEvent struct {
	name string
	data any
}

type fakeEmitter struct {
	mu     sync.Mutex
	events []fakeEvent
	// gate, when set, blocks every Emit until it is closed.
	gate chan struct{}
}

func (f *fakeEmitter) Emit(name string, data any) {
	if f.gate != nil {
		<-f.gate
	}
	f.mu.Lock()
	f.events = append(f.events, fakeEvent{name, data})
	f.mu.Unlock()
}

func (f *fakeEmitter) snapshot() []fakeEvent {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]fakeEvent(nil), f.events...)
}

// forJob returns the events of one job, in order.
func (f *fakeEmitter) forJob(jobID string) []fakeEvent {
	var out []fakeEvent
	for _, e := range f.snapshot() {
		switch p := e.data.(type) {
		case PipelineStageEvent:
			if p.JobID == jobID {
				out = append(out, e)
			}
		case WriterChunkEvent:
			if p.JobID == jobID {
				out = append(out, e)
			}
		case PipelineErrorEvent:
			if p.JobID == jobID {
				out = append(out, e)
			}
		}
	}
	return out
}

func (f *fakeEmitter) waitFor(t *testing.T, what string, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	for !cond() {
		if time.Now().After(deadline) {
			t.Fatalf("timed out waiting for %s; events: %+v", what, f.snapshot())
		}
		time.Sleep(2 * time.Millisecond)
	}
}

// waitTerminal waits for the completed or error event of a job.
func (f *fakeEmitter) waitTerminal(t *testing.T, jobID string) []fakeEvent {
	t.Helper()
	f.waitFor(t, "terminal event of "+jobID, func() bool {
		evs := f.forJob(jobID)
		if len(evs) == 0 {
			return false
		}
		switch p := evs[len(evs)-1].data.(type) {
		case PipelineStageEvent:
			return p.Stage == StageCompleted
		case PipelineErrorEvent:
			return true
		}
		return false
	})
	return f.forJob(jobID)
}

// waitStage waits until the job reported the stage.
func (f *fakeEmitter) waitStage(t *testing.T, jobID string, stage PipelineStage) {
	t.Helper()
	f.waitFor(t, string(stage)+" of "+jobID, func() bool {
		for _, e := range f.forJob(jobID) {
			if p, ok := e.data.(PipelineStageEvent); ok && p.Stage == stage {
				return true
			}
		}
		return false
	})
}

func (f *fakeEmitter) chunkText(jobID string) string {
	var sb strings.Builder
	for _, e := range f.forJob(jobID) {
		if p, ok := e.data.(WriterChunkEvent); ok {
			sb.WriteString(p.Delta)
		}
	}
	return sb.String()
}

// streamServer is an OpenAI-compatible server that streams chunks as SSE
// with a delay between them. With hang set it stops after the first chunk
// and waits for the client to go away (a stuck model).
type streamServer struct {
	*httptest.Server
	chunks   []string
	delay    time.Duration
	hang     bool
	requests atomic.Int32
}

func newStreamServer(t *testing.T, chunks ...string) *streamServer {
	t.Helper()
	s := &streamServer{chunks: chunks, delay: 40 * time.Millisecond}
	s.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		s.requests.Add(1)
		w.Header().Set("Content-Type", "text/event-stream")
		fl := w.(http.Flusher)
		for i, c := range s.chunks {
			body, _ := json.Marshal(map[string]any{"choices": []any{map[string]any{"delta": map[string]string{"content": c}}}})
			fmt.Fprintf(w, "data: %s\n\n", body)
			fl.Flush()
			if s.hang && i == 0 {
				<-r.Context().Done()
				return
			}
			select {
			case <-r.Context().Done():
				return
			case <-time.After(s.delay):
			}
		}
		fmt.Fprint(w, "data: {\"choices\":[{\"delta\":{},\"finish_reason\":\"stop\"}]}\n\n")
		fmt.Fprint(w, "data: {\"choices\":[],\"usage\":{\"prompt_tokens\":11,\"completion_tokens\":5}}\n\n")
		fmt.Fprint(w, "data: [DONE]\n\n")
		fl.Flush()
	}))
	t.Cleanup(s.Close)
	return s
}

func (s *streamServer) output() string { return strings.Join(s.chunks, "") }

type studioEnv struct {
	project *ProjectService
	studio  *StudioService
	em      *fakeEmitter
	dir     string
	scene   domain.Node
	chapter domain.Node
}

// newStudioEnv builds the services on a temporary project with one act, one
// chapter and one scene with a beat and a human draft. With srv nil the writer
// role is left unconfigured.
func newStudioEnv(t *testing.T, srv *streamServer) *studioEnv {
	t.Helper()
	if srv == nil {
		return newStudioEnvFor(t, "", "", 0)
	}
	return newStudioEnvFor(t, srv.URL+"/v1", "fake-model", 512)
}

// newStudioEnvFor is newStudioEnv against any OpenAI-compatible endpoint; an
// empty baseURL leaves the writer role unconfigured.
func newStudioEnvFor(t *testing.T, baseURL, model string, maxTokens int) *studioEnv {
	t.Helper()
	ctx := context.Background()
	dir := t.TempDir()
	cfg, err := appconfig.NewConfigStore(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	secrets := keyring.NewMemory()
	reg := NewRegistry(cfg, secrets)
	if baseURL != "" {
		prov := NewProviderService(cfg, secrets, reg)
		p, err := prov.SaveProvider(ctx, domain.ProviderConfig{Name: "Fake", Kind: domain.ProviderOpenAICompatible, BaseURL: baseURL})
		if err != nil {
			t.Fatal(err)
		}
		m := domain.DefaultRoleMatrix()
		m.Writer.ProviderID, m.Writer.Model = p.ID, model
		m.Writer.MaxOutputTokens, m.Writer.ReasoningEffort = maxTokens, domain.ReasoningNone
		// The Reviewer and the Summarizer use the same endpoint and model.
		m.Reviewer.ProviderID, m.Reviewer.Model, m.Reviewer.ReasoningEffort = p.ID, model, domain.ReasoningNone
		m.Summarizer.ProviderID, m.Summarizer.Model, m.Summarizer.ReasoningEffort = p.ID, model, domain.ReasoningNone
		if _, err := prov.SetRoleMatrix(ctx, m); err != nil {
			t.Fatal(err)
		}
	}
	em := &fakeEmitter{}
	project := NewProjectService(WithConfigDir(t.TempDir()), WithDialogs(&fakeDialogs{}))
	studio := NewStudioService(project, reg, em)
	t.Cleanup(func() {
		_ = studio.ServiceShutdown()
		_ = project.closeProject()
	})
	if _, err := project.CreateProject(ctx, filepath.Join(dir, "book.soniae"), "Libro"); err != nil {
		t.Fatal(err)
	}
	act := mustNode(t, project, nil, domain.NodeAct, "Atto I")
	ch := mustNode(t, project, &act.ID, domain.NodeChapter, "Capitolo 1")
	scene, err := project.CreateNode(ctx, domain.CreateNodeInput{
		ParentID: &ch.ID, Type: domain.NodeScene, Title: "Scena 1", BeatPrompt: "Marta lascia la casa all'alba.",
	})
	if err != nil {
		t.Fatal(err)
	}
	return &studioEnv{project: project, studio: studio, em: em, dir: dir, scene: scene, chapter: ch}
}

func (e *studioEnv) saveDraft(t *testing.T, sceneID, md string) domain.Draft {
	t.Helper()
	sc, err := e.project.GetScene(context.Background(), sceneID)
	if err != nil {
		t.Fatal(err)
	}
	d, err := e.project.SaveDraft(context.Background(), domain.SaveDraftInput{SceneID: sceneID, ContentMD: md, ExpectedVersion: sc.Draft.DraftVersion})
	if err != nil {
		t.Fatal(err)
	}
	return d
}

func (e *studioEnv) run(t *testing.T) string {
	t.Helper()
	id, err := e.studio.RunScenePipeline(context.Background(), e.scene.ID, domain.ModeWriter)
	if err != nil || id == "" {
		t.Fatalf("RunScenePipeline = %q, %v", id, err)
	}
	return id
}

func (e *studioEnv) job(t *testing.T, id string) domain.JobInfo {
	t.Helper()
	j, err := e.studio.GetJob(context.Background(), id)
	if err != nil {
		t.Fatal(err)
	}
	return j
}

func errorEvent(t *testing.T, evs []fakeEvent) PipelineErrorEvent {
	t.Helper()
	if len(evs) == 0 {
		t.Fatal("no events")
	}
	e, ok := evs[len(evs)-1].data.(PipelineErrorEvent)
	if !ok || evs[len(evs)-1].name != EventPipelineError {
		t.Fatalf("last event = %+v, want an error event", evs[len(evs)-1])
	}
	return e
}

func TestStudioPipelineEndToEnd(t *testing.T) {
	ctx := context.Background()
	srv := newStreamServer(t, "L'alba si arrampicava ", "sui tetti di Orvieto, ", "e Marta chiuse la porta ", "senza voltarsi.")
	env := newStudioEnv(t, srv)
	env.saveDraft(t, env.scene.ID, "Marta guardava la casa.")

	id := env.run(t)
	evs := env.em.waitTerminal(t, id)

	// Order: assembling, writing, chunks, completed.
	var kinds []string
	chunks := 0
	for _, e := range evs {
		switch p := e.data.(type) {
		case PipelineStageEvent:
			if e.name != EventPipelineStage || p.SceneID != env.scene.ID {
				t.Errorf("bad stage event %q %+v", e.name, p)
			}
			kinds = append(kinds, string(p.Stage))
		case WriterChunkEvent:
			if e.name != EventWriterChunk {
				t.Errorf("bad chunk event name %q", e.name)
			}
			chunks++
			if len(kinds) == 0 || kinds[len(kinds)-1] != "writing" {
				t.Errorf("chunk outside the writing stage (after %v)", kinds)
			}
		default:
			t.Errorf("unexpected event %q %T", e.name, e.data)
		}
	}
	if got := strings.Join(kinds, ","); got != "assembling,writing,completed" {
		t.Fatalf("stages = %s", got)
	}
	if chunks < 2 {
		t.Errorf("chunk events = %d, want the stream batched in at least 2", chunks)
	}
	if got := env.em.chunkText(id); got != srv.output() {
		t.Errorf("streamed text = %q, want %q", got, srv.output())
	}

	// The job, the revisions, the usage.
	j := env.job(t, id)
	if j.Status != domain.JobCompleted || j.RevisionID == "" || j.SnapshotRevisionID == "" || j.Model != "fake-model" || j.ErrorCode != "" || j.FinishedAt == nil {
		t.Fatalf("job = %+v", j)
	}
	rev, err := env.project.GetRevision(ctx, j.RevisionID)
	if err != nil {
		t.Fatal(err)
	}
	if rev.AuthorType != domain.AuthorWriterAI || rev.ModelUsed != "fake-model" || rev.ContentMD != srv.output() {
		t.Errorf("writer revision = %+v", rev)
	}
	snap, err := env.project.GetRevision(ctx, j.SnapshotRevisionID)
	if err != nil {
		t.Fatal(err)
	}
	if snap.AuthorType != domain.AuthorHuman || snap.ContentMD != "Marta guardava la casa." {
		t.Errorf("snapshot = %+v", snap)
	}
	sc, err := env.project.GetScene(ctx, env.scene.ID)
	if err != nil {
		t.Fatal(err)
	}
	if sc.Node.ActiveRevisionID == nil || *sc.Node.ActiveRevisionID != snap.ID {
		t.Errorf("active revision = %v, want the human snapshot %s (the AI revision must not be active)", sc.Node.ActiveRevisionID, snap.ID)
	}
	if sc.Draft.ContentMD != "Marta guardava la casa." {
		t.Errorf("draft = %q: the pipeline must not touch the human text", sc.Draft.ContentMD)
	}
	if jobs, _ := env.studio.ListJobs(ctx); len(jobs) != 1 || jobs[0].JobID != id {
		t.Errorf("ListJobs = %+v", jobs)
	}

	// llm_usage, read from a copy (the open file is locked).
	cp := filepath.Join(env.dir, "copy.soniae")
	if err := env.project.SaveProjectCopy(ctx, cp); err != nil {
		t.Fatal(err)
	}
	db, err := sql.Open("sqlite", cp)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	var role, model string
	var in, out int
	if err := db.QueryRow("SELECT role, model, tokens_in, tokens_out FROM llm_usage WHERE job_id = ?", id).Scan(&role, &model, &in, &out); err != nil {
		t.Fatal(err)
	}
	if role != "writer" || model != "fake-model" || in != 11 || out != 5 {
		t.Errorf("usage = %s %s %d/%d", role, model, in, out)
	}

	// AcceptMerge on top of the snapshot, then a second merge on the old base.
	res, err := env.studio.AcceptMerge(ctx, env.scene.ID, snap.ID, "Testo fuso dall'autore.")
	if err != nil {
		t.Fatal(err)
	}
	if res.Revision.AuthorType != domain.AuthorHuman || res.Revision.ContentMD != "Testo fuso dall'autore." ||
		res.Draft.ContentMD != "Testo fuso dall'autore." || res.Draft.BaseRevisionID == nil || *res.Draft.BaseRevisionID != res.Revision.ID {
		t.Errorf("AcceptMerge = %+v", res)
	}
	sc, _ = env.project.GetScene(ctx, env.scene.ID)
	if sc.Node.ActiveRevisionID == nil || *sc.Node.ActiveRevisionID != res.Revision.ID {
		t.Errorf("active after merge = %v", sc.Node.ActiveRevisionID)
	}
	_, err = env.studio.AcceptMerge(ctx, env.scene.ID, snap.ID, "altro")
	wantCode(t, err, CodeStaleBase)
	if !errors.Is(err, domain.ErrStaleBase) {
		t.Errorf("stale_base must wrap domain.ErrStaleBase: %v", err)
	}
}

func TestAcceptMergeRefusesDraftEditedDuringJob(t *testing.T) {
	ctx := context.Background()
	srv := newStreamServer(t, "Testo AI.")
	env := newStudioEnv(t, srv)
	env.saveDraft(t, env.scene.ID, "Testo umano.")
	id := env.run(t)
	env.em.waitTerminal(t, id)
	j := env.job(t, id)
	if j.SnapshotRevisionID == "" {
		t.Fatalf("job = %+v", j)
	}
	env.saveDraft(t, env.scene.ID, "Scritto durante il job.")
	_, err := env.studio.AcceptMerge(ctx, env.scene.ID, j.SnapshotRevisionID, "fusione")
	wantCode(t, err, CodeStaleBase)
	after, _ := env.project.GetScene(ctx, env.scene.ID)
	if after.Draft.ContentMD != "Scritto durante il job." {
		t.Errorf("draft overwritten: %q", after.Draft.ContentMD)
	}
}

func TestStudioMissingBeatFails(t *testing.T) {
	srv := newStreamServer(t, "x")
	env := newStudioEnv(t, srv)
	empty := ""
	if _, err := env.project.UpdateNode(context.Background(), domain.UpdateNodeInput{ID: env.scene.ID, BeatPrompt: &empty}); err != nil {
		t.Fatal(err)
	}
	id := env.run(t)
	ev := errorEvent(t, env.em.waitTerminal(t, id))
	if ev.Code != string(CodeInvalidInput) || ev.SceneID != env.scene.ID || ev.Message == "" {
		t.Errorf("error event = %+v", ev)
	}
	if j := env.job(t, id); j.Status != domain.JobFailed || j.ErrorCode != string(CodeInvalidInput) {
		t.Errorf("job = %+v", j)
	}
	if srv.requests.Load() != 0 {
		t.Error("the provider must not be called without a beat")
	}
}

func TestStudioRoleNotConfigured(t *testing.T) {
	env := newStudioEnv(t, nil)
	id := env.run(t)
	ev := errorEvent(t, env.em.waitTerminal(t, id))
	if ev.Code != string(CodeRoleNotConfigured) {
		t.Errorf("error event = %+v", ev)
	}
	if j := env.job(t, id); j.Status != domain.JobFailed || j.ErrorCode != string(CodeRoleNotConfigured) {
		t.Errorf("job = %+v", j)
	}
	revs, _ := env.project.ListRevisions(context.Background(), env.scene.ID)
	if len(revs) != 0 {
		t.Errorf("a misconfigured role must leave no revision: %+v", revs)
	}
}

func TestStudioSceneBusyAndDraftSaveDuringJob(t *testing.T) {
	ctx := context.Background()
	srv := newStreamServer(t, "uno ", "due")
	srv.hang = true
	env := newStudioEnv(t, srv)
	id := env.run(t)
	env.em.waitStage(t, id, StageWriting)

	_, err := env.studio.RunScenePipeline(ctx, env.scene.ID, domain.ModeWriter)
	wantCode(t, err, CodeSceneBusy)

	// The human text is never lost: SaveDraft is allowed during a job.
	d := env.saveDraft(t, env.scene.ID, "Testo scritto durante il job.")
	if d.ContentMD != "Testo scritto durante il job." {
		t.Errorf("draft = %+v", d)
	}

	if err := env.studio.CancelJob(ctx, id); err != nil {
		t.Fatal(err)
	}
	env.em.waitTerminal(t, id)
	// The scene is free again.
	id2 := env.run(t)
	_ = env.studio.CancelJob(ctx, id2)
	env.em.waitTerminal(t, id2)
}

func TestStudioCancelDuringStream(t *testing.T) {
	ctx := context.Background()
	srv := newStreamServer(t, "primo ", "secondo")
	srv.hang = true
	env := newStudioEnv(t, srv)
	id := env.run(t)
	env.em.waitFor(t, "the first chunk", func() bool { return env.em.chunkText(id) != "" })

	if err := env.studio.CancelJob(ctx, id); err != nil {
		t.Fatal(err)
	}
	ev := errorEvent(t, env.em.waitTerminal(t, id))
	if ev.Code != "canceled" || ev.JobID != id {
		t.Errorf("error event = %+v", ev)
	}
	j := env.job(t, id)
	if j.Status != domain.JobCanceled || !j.Partial || j.RevisionID == "" || j.SnapshotRevisionID == "" {
		t.Errorf("job = %+v", j)
	}
	revs, err := env.project.ListRevisions(ctx, env.scene.ID)
	if err != nil {
		t.Fatal(err)
	}
	// The streamed text is kept as a non-active writer_ai proposal (ADR 0015).
	var partials int
	for _, r := range revs {
		if r.AuthorType == domain.AuthorWriterAI {
			partials++
			if r.ID != j.RevisionID {
				t.Errorf("unexpected writer_ai revision: %+v", r)
			}
		}
	}
	if partials != 1 {
		t.Errorf("writer_ai revisions = %d, want 1", partials)
	}
	sc, err := env.project.GetScene(ctx, env.scene.ID)
	if err != nil {
		t.Fatal(err)
	}
	if sc.Node.ActiveRevisionID != nil && *sc.Node.ActiveRevisionID == j.RevisionID {
		t.Error("the partial revision must not be active")
	}
	// Canceling a job that already ended is a no-op; an unknown one is not found.
	if err := env.studio.CancelJob(ctx, id); err != nil {
		t.Errorf("cancel of an ended job: %v", err)
	}
	wantCode(t, env.studio.CancelJob(ctx, "nope"), CodeNotFound)
	_, err = env.studio.GetJob(ctx, "nope")
	wantCode(t, err, CodeNotFound)
}

// within fails the test if fn does not return in time (a deadlock).
func within(t *testing.T, d time.Duration, what string, fn func()) {
	t.Helper()
	done := make(chan struct{})
	go func() { defer close(done); fn() }()
	select {
	case <-done:
	case <-time.After(d):
		t.Fatalf("%s did not return within %v: deadlock", what, d)
	}
}

func TestStudioCloseOrSwitchProjectDuringJob(t *testing.T) {
	for _, tc := range []string{"close", "switch"} {
		t.Run(tc, func(t *testing.T) {
			ctx := context.Background()
			defer goleak.VerifyNone(t, goleak.IgnoreCurrent())
			srv := newStreamServer(t, "primo ", "secondo")
			srv.hang = true
			env := newStudioEnv(t, srv)
			id := env.run(t)
			env.em.waitFor(t, "the first chunk", func() bool { return env.em.chunkText(id) != "" })

			within(t, 5*time.Second, tc+" project", func() {
				if tc == "close" {
					if err := env.project.CloseProject(ctx); err != nil {
						t.Error(err)
					}
					return
				}
				if _, err := env.project.CreateProject(ctx, filepath.Join(env.dir, "other.soniae"), "Altro"); err != nil {
					t.Error(err)
				}
			})
			// The job was stopped before the file closed.
			ev := errorEvent(t, env.em.waitTerminal(t, id))
			if ev.Code != "canceled" {
				t.Errorf("error event = %+v", ev)
			}
			if tc == "close" {
				_, err := env.studio.GetJob(ctx, id)
				wantCode(t, err, CodeNoProjectOpen)
			} else {
				// The new project has its own engine: the old job is not listed.
				if jobs, err := env.studio.ListJobs(ctx); err != nil || len(jobs) != 0 {
					t.Errorf("ListJobs = %+v, %v", jobs, err)
				}
			}
			_ = env.studio.ServiceShutdown()
			_ = env.project.closeProject()
			srv.Close()
			if tr, ok := http.DefaultTransport.(*http.Transport); ok {
				tr.CloseIdleConnections()
			}
		})
	}
}

func TestStudioDeleteNodeCancelsSceneJobs(t *testing.T) {
	ctx := context.Background()
	srv := newStreamServer(t, "primo ", "secondo")
	srv.hang = true
	env := newStudioEnv(t, srv)
	id := env.run(t)
	env.em.waitFor(t, "the first chunk", func() bool { return env.em.chunkText(id) != "" })

	within(t, 5*time.Second, "DeleteNode", func() {
		if err := env.project.DeleteNode(ctx, env.chapter.ID); err != nil {
			t.Error(err)
		}
	})
	if ev := errorEvent(t, env.em.waitTerminal(t, id)); ev.Code != "canceled" {
		t.Errorf("error event = %+v", ev)
	}
	if j := env.job(t, id); j.Status != domain.JobCanceled {
		t.Errorf("job = %+v", j)
	}
	_, err := env.project.GetScene(ctx, env.scene.ID)
	wantCode(t, err, CodeNotFound)
}

func TestStudioDeleteNodeLeavesOtherJobs(t *testing.T) {
	ctx := context.Background()
	srv := newStreamServer(t, "primo ", "secondo")
	srv.hang = true
	env := newStudioEnv(t, srv)
	other := mustNode(t, env.project, nil, domain.NodeAct, "Atto II")
	id := env.run(t)
	env.em.waitFor(t, "the first chunk", func() bool { return env.em.chunkText(id) != "" })
	if err := env.project.DeleteNode(ctx, other.ID); err != nil {
		t.Fatal(err)
	}
	if j := env.job(t, id); j.Status != domain.JobRunning {
		t.Errorf("an unrelated delete must not touch the job: %+v", j)
	}
}

func TestStudioSlowEmitterDoesNotBlockEngine(t *testing.T) {
	srv := newStreamServer(t, "uno ", "due")
	env := newStudioEnv(t, srv)
	env.em.gate = make(chan struct{})
	id := env.run(t)
	// The Emitter is stuck, yet the job completes.
	deadline := time.Now().Add(10 * time.Second)
	for env.job(t, id).Status == domain.JobRunning {
		if time.Now().After(deadline) {
			t.Fatal("the engine is blocked by a slow Emitter")
		}
		time.Sleep(5 * time.Millisecond)
	}
	if j := env.job(t, id); j.Status != domain.JobCompleted {
		t.Fatalf("job = %+v", j)
	}
	close(env.em.gate)
	env.em.waitTerminal(t, id)
	if got := env.em.chunkText(id); got != "uno due" {
		t.Errorf("text = %q", got)
	}
}

func TestStudioModeAndInputErrors(t *testing.T) {
	ctx := context.Background()
	env := newStudioEnv(t, newStreamServer(t, "x"))
	_, err := env.studio.RunScenePipeline(ctx, env.scene.ID, "nope")
	wantCode(t, err, CodeInvalidInput)
	// The summarize mode only exists as the job ApproveScene starts.
	_, err = env.studio.RunScenePipeline(ctx, env.scene.ID, domain.ModeSummarize)
	wantCode(t, err, CodeInvalidInput)
	_, err = env.studio.RunScenePipeline(ctx, "", domain.ModeWriter)
	wantCode(t, err, CodeInvalidInput)
	// An unknown scene fails the job, not the call.
	id, err := env.studio.RunScenePipeline(ctx, "missing", domain.ModeWriter)
	if err != nil {
		t.Fatal(err)
	}
	if ev := errorEvent(t, env.em.waitTerminal(t, id)); ev.Code != string(CodeNotFound) {
		t.Errorf("error event = %+v", ev)
	}
}

func TestStudioShutdownRefusesNewJobs(t *testing.T) {
	env := newStudioEnv(t, newStreamServer(t, "x"))
	if err := env.studio.ServiceShutdown(); err != nil {
		t.Fatal(err)
	}
	_, err := env.studio.RunScenePipeline(context.Background(), env.scene.ID, domain.ModeWriter)
	wantCode(t, err, CodeShuttingDown)
	if !errors.Is(err, engine.ErrShutdown) {
		t.Errorf("err = %v", err)
	}
}

func TestStudioNoProjectOpen(t *testing.T) {
	ctx := context.Background()
	cfg, _ := appconfig.NewConfigStore(t.TempDir())
	project := NewProjectService(WithConfigDir(t.TempDir()), WithDialogs(&fakeDialogs{}))
	s := NewStudioService(project, NewRegistry(cfg, keyring.NewMemory()), nil)
	t.Cleanup(func() { _ = s.ServiceShutdown() })

	_, err := s.RunScenePipeline(ctx, "s", domain.ModeWriter)
	wantCode(t, err, CodeNoProjectOpen)
	wantCode(t, s.CancelJob(ctx, "j"), CodeNoProjectOpen)
	_, err = s.ListJobs(ctx)
	wantCode(t, err, CodeNoProjectOpen)
	_, err = s.GetJob(ctx, "j")
	wantCode(t, err, CodeNoProjectOpen)
	_, err = s.AcceptMerge(ctx, "s", "", "x")
	wantCode(t, err, CodeNoProjectOpen)
	_, err = s.ApproveScene(ctx, "s", "")
	wantCode(t, err, CodeNoProjectOpen)
	_, err = s.ListRevisionReviews(ctx, "s")
	wantCode(t, err, CodeNoProjectOpen)
}

func TestStudioObserverOnAlreadyOpenProject(t *testing.T) {
	// A StudioService created after the project was opened still gets an engine.
	ctx := context.Background()
	cfg, _ := appconfig.NewConfigStore(t.TempDir())
	project := NewProjectService(WithConfigDir(t.TempDir()), WithDialogs(&fakeDialogs{}))
	t.Cleanup(func() { _ = project.closeProject() })
	if _, err := project.CreateProject(ctx, filepath.Join(t.TempDir(), "p.soniae"), "P"); err != nil {
		t.Fatal(err)
	}
	s := NewStudioService(project, NewRegistry(cfg, keyring.NewMemory()), nil)
	t.Cleanup(func() { _ = s.ServiceShutdown() })
	if jobs, err := s.ListJobs(ctx); err != nil || len(jobs) != 0 {
		t.Errorf("ListJobs = %+v, %v", jobs, err)
	}
}

func TestPipelineErrorCodes(t *testing.T) {
	tests := []struct {
		err  error
		want ErrorCode
	}{
		{fmt.Errorf("x: %w", domain.ErrSceneBusy), CodeSceneBusy},
		{fmt.Errorf("x: %w", domain.ErrModeNotAvailable), CodeModeNotAvailable},
		{fmt.Errorf("x: %w", domain.ErrContextOverflow), CodeContextOverflow},
		{fmt.Errorf("x: %w", domain.ErrStaleBase), CodeStaleBase},
		{fmt.Errorf("writing: %w", llm.ErrEmptyResponse), CodeEmptyResponse},
		{fmt.Errorf("x: %w", engine.ErrShutdown), CodeShuttingDown},
		{fmt.Errorf("reviewing: %w: bad", engine.ErrReviewInvalidJSON), CodeReviewInvalidJSON},
		{fmt.Errorf("x: %w", engine.ErrSummaryInvalidJSON), CodeSummaryInvalidJSON},
		{context.Canceled, CodeCanceled},
	}
	for _, tc := range tests {
		wantCode(t, toAppError(tc.err), tc.want)
		if got := errorCode(tc.err); got != string(tc.want) {
			t.Errorf("errorCode(%v) = %q, want %q", tc.err, got, tc.want)
		}
	}
	if errorCode(nil) != "" {
		t.Error("errorCode(nil) must be empty")
	}
}

func TestLazyEmitter(t *testing.T) {
	l := NewLazyEmitter()
	l.Emit("dropped", nil) // no target yet: must not panic
	em := &fakeEmitter{}
	l.Set(em)
	l.Emit("kept", 1)
	if evs := em.snapshot(); len(evs) != 1 || evs[0].name != "kept" {
		t.Errorf("events = %v", evs)
	}
}
