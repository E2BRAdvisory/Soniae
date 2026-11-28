package services

import (
	"context"
	"fmt"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"

	"github.com/efremropelato/soniae/internal/domain"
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

// Stub pipeline timing: chunk batches go out every 25 ms (NFR).
const (
	stubChunkInterval = 25 * time.Millisecond
	stubStageDelay    = 40 * time.Millisecond
)

// stubText is the fake Writer output, streamed in batches.
var stubText = strings.Fields("L'alba si arrampicava sui tetti di Orvieto, " +
	"e la nebbia, stanca di vegliare la valle, si ritirava lentamente tra i campi. " +
	"Marta chiuse la porta senza voltarsi: aveva imparato che certi addii non vogliono testimoni.")

// StudioService runs the scene pipeline.
//
// M1.1: stub that emits realistic fake events and writes nothing. Jobs run
// in cancellable goroutines registered in a sync.Map (TR-04).
type StudioService struct {
	em Emitter

	jobs sync.Map // jobID -> *job
	wg   sync.WaitGroup

	chunkInterval time.Duration
	stageDelay    time.Duration
}

type job struct {
	cancel context.CancelFunc
	mu     sync.Mutex
	info   domain.JobInfo
}

func (j *job) setStage(stage PipelineStage) {
	j.mu.Lock()
	j.info.Stage = string(stage)
	j.mu.Unlock()
}

func (j *job) snapshot() domain.JobInfo {
	j.mu.Lock()
	defer j.mu.Unlock()
	return j.info
}

// NewStudioService returns a StudioService. em may be nil (events are then
// dropped). The emitter is injected at construction, not through a public
// setter, because public methods become TypeScript bindings: use a
// LazyEmitter when the Wails app does not exist yet.
func NewStudioService(em Emitter) *StudioService {
	return &StudioService{em: em, chunkInterval: stubChunkInterval, stageDelay: stubStageDelay}
}

func (s *StudioService) emit(name string, data any) {
	if s.em != nil {
		s.em.Emit(name, data)
	}
}

// RunScenePipeline starts the pipeline for a scene and returns its job ID
// at once. Progress arrives as soniae:* events.
func (s *StudioService) RunScenePipeline(_ context.Context, sceneID string, mode domain.PipelineMode) (string, error) {
	if sceneID == "" || !mode.Valid() {
		return "", toAppError(fmt.Errorf("%w: scene ID and a valid pipeline mode are required", domain.ErrInvalidInput))
	}
	// The job outlives the request context: it has its own, cancelled by
	// CancelJob or ServiceShutdown.
	jobCtx, cancel := context.WithCancel(context.Background())
	j := &job{cancel: cancel, info: domain.JobInfo{
		JobID: domain.NewID(), SceneID: sceneID, Mode: mode,
		Stage: string(StageAssembling), StartedAt: time.Now().UTC(),
	}}
	s.jobs.Store(j.info.JobID, j)
	s.wg.Add(1)
	go func() {
		defer s.wg.Done()
		defer cancel()
		s.runStub(jobCtx, j)
	}()
	return j.info.JobID, nil
}

// CancelJob asks a running job to stop. The job ends with a
// soniae:pipeline:error event with code "canceled".
func (s *StudioService) CancelJob(_ context.Context, jobID string) error {
	v, ok := s.jobs.Load(jobID)
	if !ok {
		return toAppError(fmt.Errorf("%w: job %s", domain.ErrNotFound, jobID))
	}
	v.(*job).cancel()
	return nil
}

// ListJobs returns the running jobs, oldest first.
func (s *StudioService) ListJobs(_ context.Context) ([]domain.JobInfo, error) {
	out := []domain.JobInfo{}
	s.jobs.Range(func(_, v any) bool {
		out = append(out, v.(*job).snapshot())
		return true
	})
	sort.Slice(out, func(a, b int) bool { return out[a].StartedAt.Before(out[b].StartedAt) })
	return out, nil
}

// ServiceShutdown cancels every job and waits for its goroutine.
func (s *StudioService) ServiceShutdown() error {
	s.jobs.Range(func(_, v any) bool {
		v.(*job).cancel()
		return true
	})
	s.wg.Wait()
	return nil
}

// wait blocks until every job goroutine has returned (tests).
func (s *StudioService) wait() { s.wg.Wait() }

// sleep waits d or until ctx is cancelled; it reports whether d elapsed.
func sleep(ctx context.Context, d time.Duration) bool {
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-t.C:
		return true
	}
}

func (s *StudioService) runStub(ctx context.Context, j *job) {
	id, scene := j.info.JobID, j.info.SceneID
	stage := func(st PipelineStage) {
		j.setStage(st)
		s.emit(EventPipelineStage, PipelineStageEvent{JobID: id, SceneID: scene, Stage: st})
	}
	cancelled := func() {
		s.jobs.Delete(id)
		s.emit(EventPipelineError, PipelineErrorEvent{
			JobID: id, SceneID: scene, Code: string(CodeCanceled), Message: "pipeline cancelled",
		})
	}

	stage(StageAssembling)
	if !sleep(ctx, s.stageDelay) {
		cancelled()
		return
	}
	stage(StageWriting)

	const wordsPerChunk = 6
	for i := 0; i < len(stubText); i += wordsPerChunk {
		if !sleep(ctx, s.chunkInterval) {
			cancelled()
			return
		}
		end := min(i+wordsPerChunk, len(stubText))
		delta := strings.Join(stubText[i:end], " ")
		if end < len(stubText) {
			delta += " "
		}
		s.emit(EventWriterChunk, WriterChunkEvent{JobID: id, SceneID: scene, Delta: delta})
	}

	// Deregister before the terminal event so that a listener reacting to
	// "completed" never sees the job still listed.
	s.jobs.Delete(id)
	s.emit(EventPipelineStage, PipelineStageEvent{JobID: id, SceneID: scene, Stage: StageCompleted})
}
