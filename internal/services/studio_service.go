package services

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"

	"github.com/efremropelato/soniae/internal/domain"
	"github.com/efremropelato/soniae/internal/engine"
	"github.com/efremropelato/soniae/internal/store"
)

// Emitter delivers a push event to the frontend. In production it is
// backed by the Wails event manager (see NewWailsEmitter); tests use a fake.
type Emitter interface {
	Emit(name string, data any)
}

// NewWailsEmitter adapts a Wails application to Emitter.
func NewWailsEmitter(app *application.App) Emitter { return wailsEmitter{app: app} }

// LazyEmitter is an Emitter whose target is set after construction, to
// break the cycle between application.New (which needs the services) and
// the Wails event manager (which needs the app). Events emitted before Set
// are dropped.
type LazyEmitter struct {
	mu sync.RWMutex
	em Emitter
}

// NewLazyEmitter returns a LazyEmitter with no target yet.
func NewLazyEmitter() *LazyEmitter { return &LazyEmitter{} }

// Set sets the target emitter.
func (l *LazyEmitter) Set(em Emitter) {
	l.mu.Lock()
	l.em = em
	l.mu.Unlock()
}

// Emit forwards to the target, if any.
func (l *LazyEmitter) Emit(name string, data any) {
	l.mu.RLock()
	em := l.em
	l.mu.RUnlock()
	if em != nil {
		em.Emit(name, data)
	}
}

type wailsEmitter struct{ app *application.App }

func (e wailsEmitter) Emit(name string, data any) { e.app.Event.Emit(name, data) }

// AcceptMergeResult is the outcome of AcceptMerge: the active human revision
// (new, or the existing one when the merged text equals it) and the draft
// that now holds the merged text.
type AcceptMergeResult struct {
	Revision domain.Revision `json:"revision"`
	Draft    domain.Draft    `json:"draft"`
}

// cancelWait bounds how long DeleteNode waits for the canceled jobs to end.
const cancelWait = 2 * time.Second

// StudioService runs the scene pipeline (Writer, Reviewer, Auto-Refine) and
// the Summarizer on the open project. It keeps one engine.Engine per open
// project, created and torn down by the lifecycle hooks ProjectService calls
// (see projectObserver). Jobs run in cancellable goroutines (TR-04) and report
// through soniae:* events.
type StudioService struct {
	project *ProjectService
	res     engine.Resolver
	events  *eventQueue

	mu  sync.Mutex
	eng *engine.Engine
}

// NewStudioService returns a StudioService bound to project. res turns a role
// into a provider (the llm.Registry) and em receives the push events; em may
// be nil (events are then dropped). Everything is injected at construction,
// not through public setters, because public methods become TypeScript
// bindings: use a LazyEmitter when the Wails app does not exist yet.
func NewStudioService(project *ProjectService, res engine.Resolver, em Emitter) *StudioService {
	s := &StudioService{project: project, res: res, events: newEventQueue(em)}
	project.setObserver(s)
	return s
}

func (s *StudioService) engine() *engine.Engine {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.eng
}

// projectOpened creates the engine of the project (projectObserver).
func (s *StudioService) projectOpened(st *store.Store) {
	e := engine.New(st, st, s.res, studioListener{q: s.events}, engine.WithErrorCoder(errorCode))
	s.mu.Lock()
	old := s.eng
	s.eng = e
	s.mu.Unlock()
	if old != nil { // defensive: a project is always closed before the next opens
		old.Shutdown()
	}
}

// projectClosing stops the jobs of the project and waits for them, so none
// writes to a closed file (projectObserver). The jobs write to the store
// directly, never through ProjectService, so waiting under its lock cannot
// deadlock.
func (s *StudioService) projectClosing() {
	s.mu.Lock()
	e := s.eng
	s.eng = nil
	s.mu.Unlock()
	if e != nil {
		e.CancelAll()
		e.Wait()
	}
}

// nodeDeleting cancels the jobs of the scenes in the subtree about to be
// deleted and waits briefly for them to end (projectObserver).
func (s *StudioService) nodeDeleting(ctx context.Context, st *store.Store, nodeID string) {
	e := s.engine()
	if e == nil {
		return
	}
	running := map[string]string{} // sceneID -> jobID
	for _, j := range e.Jobs() {
		if j.Status == domain.JobRunning {
			running[j.SceneID] = j.JobID
		}
	}
	if len(running) == 0 {
		return
	}
	tree, err := st.GetTree(ctx)
	if err != nil {
		return // DeleteNode reports the same failure
	}
	var jobIDs []string
	var walk func(nodes []domain.TreeNode, inside bool)
	walk = func(nodes []domain.TreeNode, inside bool) {
		for _, n := range nodes {
			in := inside || n.ID == nodeID
			if id, ok := running[n.ID]; ok && in {
				jobIDs = append(jobIDs, id)
			}
			walk(n.Children, in)
		}
	}
	walk(tree, false)
	for _, id := range jobIDs {
		_ = e.Cancel(id)
	}
	deadline := time.Now().Add(cancelWait)
	for _, id := range jobIDs {
		for time.Now().Before(deadline) {
			if info, ok := e.Job(id); !ok || info.Status != domain.JobRunning {
				break
			}
			time.Sleep(5 * time.Millisecond)
		}
	}
}

// withEngine runs fn with the engine of the open project, under the project
// read lock: closing the project waits for fn.
func withEngine[T any](s *StudioService, fn func(e *engine.Engine) (T, error)) (T, error) {
	return withStore(s.project, func(*store.Store) (T, error) {
		e := s.engine()
		if e == nil {
			var zero T
			return zero, domain.ErrNoProjectOpen
		}
		return fn(e)
	})
}

// RunScenePipeline starts the pipeline of a scene and returns its job ID at
// once. Progress arrives as soniae:* events. mode is writer (Writer only),
// writer_review (Writer then Reviewer) or auto_refine (the Writer is called
// again with the Reviewer directives while the score is under the project
// threshold, at most RefineMaxLoops times); a scene runs one job at a time
// (scene_busy). Every output is a new non-active revision.
func (s *StudioService) RunScenePipeline(_ context.Context, sceneID string, mode domain.PipelineMode) (string, error) {
	return withEngine(s, func(e *engine.Engine) (string, error) { return e.Start(sceneID, mode) })
}

// CancelJob asks a running job to stop. The job ends with a
// soniae:pipeline:error event with code "canceled"; text already streamed is
// kept as a non-active partial revision (ADR 0015).
// A job that already ended is a no-op; an unknown one is not_found.
func (s *StudioService) CancelJob(_ context.Context, jobID string) error {
	_, err := withEngine(s, func(e *engine.Engine) (struct{}, error) { return struct{}{}, e.Cancel(jobID) })
	return err
}

// ListJobs returns the running jobs and the last concluded ones of the open
// project, newest first.
func (s *StudioService) ListJobs(_ context.Context) ([]domain.JobInfo, error) {
	return withEngine(s, func(e *engine.Engine) ([]domain.JobInfo, error) { return e.Jobs(), nil })
}

// GetJob returns the state of a job (not_found if unknown or forgotten).
func (s *StudioService) GetJob(_ context.Context, jobID string) (domain.JobInfo, error) {
	return withEngine(s, func(e *engine.Engine) (domain.JobInfo, error) {
		info, ok := e.Job(jobID)
		if !ok {
			return domain.JobInfo{}, fmt.Errorf("%w: job %s", domain.ErrNotFound, jobID)
		}
		return info, nil
	})
}

// AcceptMerge applies the author's merged text (ADR 0007). baseRevisionID
// must still be the active revision of the scene, otherwise stale_base and
// nothing changes. The merged text becomes the active human revision and the
// draft.
func (s *StudioService) AcceptMerge(ctx context.Context, sceneID, baseRevisionID, mergedMD string) (AcceptMergeResult, error) {
	return withStore(s.project, func(st *store.Store) (AcceptMergeResult, error) {
		rev, draft, err := st.AcceptMerge(ctx, sceneID, baseRevisionID, mergedMD)
		return AcceptMergeResult{Revision: rev, Draft: draft}, err
	})
}

// ApproveSceneResult is the outcome of ApproveScene.
type ApproveSceneResult struct {
	// Node is the approved scene.
	Node domain.Node `json:"node"`
	// Revision is the active human revision that froze the approved text.
	Revision domain.Revision `json:"revision"`
	// SummaryJobID is the Summarizer job started in the background. It ends
	// with soniae:pipeline:stage "completed" or soniae:pipeline:error; its
	// JobInfo carries the extracted facts.
	SummaryJobID string `json:"summaryJobId"`
}

// ApproveScene approves a scene (ADR 0016): the status becomes approved, the
// text is frozen as a human revision (ADR 0004) and a Summarizer job starts
// in the background to write the scene summary and rebuild the chapter one
// (ADR 0008). revisionID is the active revision the caller saw (stale_base
// if it changed; empty when the scene has none). The approval does not depend
// on the Summarizer: if the job fails the scene stays approved and its
// summary is missing. A scene with a running job is scene_busy.
func (s *StudioService) ApproveScene(ctx context.Context, sceneID, revisionID string) (ApproveSceneResult, error) {
	return withEngine(s, func(e *engine.Engine) (ApproveSceneResult, error) {
		r, err := e.Approve(ctx, sceneID, revisionID)
		return ApproveSceneResult{Node: r.Node, Revision: r.Revision, SummaryJobID: r.JobID}, err
	})
}

// ListRevisionReviews returns the stored Reviewer reports of every revision
// of a scene, newest first.
func (s *StudioService) ListRevisionReviews(ctx context.Context, sceneID string) ([]domain.RevisionReview, error) {
	return withStore(s.project, func(st *store.Store) ([]domain.RevisionReview, error) {
		return st.ListRevisionReviews(ctx, sceneID)
	})
}

// ServiceShutdown refuses new jobs, cancels the running ones and waits for
// them, then flushes the pending events.
func (s *StudioService) ServiceShutdown() error {
	if e := s.engine(); e != nil {
		e.Shutdown()
	}
	s.events.close()
	return nil
}

// studioListener translates the engine progress into the TR-04 events.
type studioListener struct{ q *eventQueue }

func (l studioListener) Stage(jobID, sceneID string, stage engine.Stage, iteration int) {
	l.q.push(EventPipelineStage, PipelineStageEvent{
		JobID: jobID, SceneID: sceneID, Stage: PipelineStage(stage), Iteration: iteration,
	})
}

func (l studioListener) Chunk(jobID, sceneID, delta, reasoningDelta string) {
	l.q.push(EventWriterChunk, WriterChunkEvent{
		JobID: jobID, SceneID: sceneID, Delta: delta, ReasoningDelta: reasoningDelta,
	})
}

func (l studioListener) Report(jobID, sceneID, revisionID string, report domain.ReviewReport) {
	l.q.push(EventReviewerReport, ReviewerReportEvent{
		JobID: jobID, SceneID: sceneID, RevisionID: revisionID, Report: report,
	})
}

func (l studioListener) Error(jobID, sceneID string, err error) {
	var ae *AppError
	if !errors.As(toAppError(err), &ae) {
		return
	}
	l.q.push(EventPipelineError, PipelineErrorEvent{JobID: jobID, SceneID: sceneID, Code: string(ae.Code), Message: ae.Message})
}

// eventQueue hands events to the Emitter from its own goroutine, in order,
// so that a slow Emitter never blocks the engine. The queue is unbounded:
// chunks are batched every 25 ms, so it stays tiny, and dropping one would
// corrupt the streamed text. The goroutine runs only while events are
// pending, and close drains the queue before returning.
type eventQueue struct {
	em Emitter

	mu      sync.Mutex
	pending []queuedEvent
	running bool
	closed  bool
	idle    *sync.Cond
}

type queuedEvent struct {
	name string
	data any
}

func newEventQueue(em Emitter) *eventQueue {
	q := &eventQueue{em: em}
	q.idle = sync.NewCond(&q.mu)
	return q
}

func (q *eventQueue) push(name string, data any) {
	if q.em == nil {
		return
	}
	q.mu.Lock()
	defer q.mu.Unlock()
	if q.closed {
		return
	}
	q.pending = append(q.pending, queuedEvent{name, data})
	if !q.running {
		q.running = true
		go q.drain()
	}
}

func (q *eventQueue) drain() {
	q.mu.Lock()
	for len(q.pending) > 0 {
		batch := q.pending
		q.pending = nil
		q.mu.Unlock()
		for _, ev := range batch {
			q.em.Emit(ev.name, ev.data)
		}
		q.mu.Lock()
	}
	q.running = false
	q.idle.Broadcast()
	q.mu.Unlock()
}

// close stops accepting events and waits until the queued ones are delivered.
func (q *eventQueue) close() {
	q.mu.Lock()
	q.closed = true
	for q.running {
		q.idle.Wait()
	}
	q.mu.Unlock()
}
