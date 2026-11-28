package engine

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/efremropelato/soniae/internal/domain"
	"github.com/efremropelato/soniae/internal/llm"
)

// MaxFinishedJobs is how many concluded jobs Jobs and Job still report.
const MaxFinishedJobs = 50

// ErrShutdown is returned by Start once the engine has been shut down.
var ErrShutdown = errors.New("pipeline engine is shut down")

// Option configures an Engine.
type Option func(*Engine)

// WithClock injects the clock used for batching, timestamps and TTFT.
func WithClock(c Clock) Option { return func(e *Engine) { e.clock = c } }

// WithErrorCoder sets the function that maps a job error to the stable code
// stored in JobInfo.ErrorCode. The service layer owns the codes.
func WithErrorCoder(f func(error) string) Option { return func(e *Engine) { e.coder = f } }

// Engine runs scene pipelines as cancellable background jobs.
type Engine struct {
	src   SceneSource
	sink  RevisionSink
	res   Resolver
	lst   Listener
	clock Clock
	coder func(error) string

	jobs sync.Map // jobID -> *job

	mu       sync.Mutex
	closed   bool
	busy     map[string]string // sceneID -> jobID of the running job
	finished []string          // concluded job IDs, oldest first
	wg       sync.WaitGroup
}

// job is the engine-side state of one pipeline run.
type job struct {
	cancel context.CancelFunc

	mu   sync.Mutex
	info domain.JobInfo
}

func (j *job) snapshot() domain.JobInfo {
	j.mu.Lock()
	defer j.mu.Unlock()
	return j.info
}

func (j *job) update(f func(*domain.JobInfo)) {
	j.mu.Lock()
	defer j.mu.Unlock()
	f(&j.info)
}

// New returns an Engine. lst may be nil (events are dropped).
func New(src SceneSource, sink RevisionSink, res Resolver, lst Listener, opts ...Option) *Engine {
	e := &Engine{
		src: src, sink: sink, res: res, lst: lst,
		clock: realClock{},
		busy:  make(map[string]string),
	}
	if e.lst == nil {
		e.lst = nopListener{}
	}
	for _, o := range opts {
		o(e)
	}
	return e
}

// Start launches the pipeline of a scene and returns its job ID at once.
// Only domain.ModeWriter exists in M3: the other valid modes return
// domain.ErrModeNotAvailable. A scene runs one job at a time
// (domain.ErrSceneBusy).
func (e *Engine) Start(sceneID string, mode domain.PipelineMode) (string, error) {
	if strings.TrimSpace(sceneID) == "" {
		return "", fmt.Errorf("%w: empty scene ID", domain.ErrInvalidInput)
	}
	if !mode.Valid() {
		return "", fmt.Errorf("%w: unknown pipeline mode %q", domain.ErrInvalidInput, mode)
	}
	if mode != domain.ModeWriter {
		return "", fmt.Errorf("%w: %s", domain.ErrModeNotAvailable, mode)
	}

	ctx, cancel := context.WithCancel(context.Background())
	j := &job{cancel: cancel, info: domain.JobInfo{
		JobID: domain.NewID(), SceneID: sceneID, Mode: mode,
		Stage: string(StageAssembling), Status: domain.JobRunning, StartedAt: e.clock.Now(),
	}}

	e.mu.Lock()
	if e.closed {
		e.mu.Unlock()
		cancel()
		return "", ErrShutdown
	}
	if _, ok := e.busy[sceneID]; ok {
		e.mu.Unlock()
		cancel()
		return "", fmt.Errorf("%w: scene %s", domain.ErrSceneBusy, sceneID)
	}
	e.busy[sceneID] = j.info.JobID
	e.jobs.Store(j.info.JobID, j)
	e.wg.Add(1)
	e.mu.Unlock()

	go e.run(ctx, j)
	return j.info.JobID, nil
}

// Cancel stops a job: the stream is closed at once and no revision is saved.
// It returns domain.ErrNotFound for an unknown job and is a no-op for a job
// that already ended.
func (e *Engine) Cancel(jobID string) error {
	v, ok := e.jobs.Load(jobID)
	if !ok {
		return fmt.Errorf("%w: job %s", domain.ErrNotFound, jobID)
	}
	v.(*job).cancel()
	return nil
}

// Job returns the state of a running job or of one of the last
// MaxFinishedJobs concluded ones.
func (e *Engine) Job(jobID string) (domain.JobInfo, bool) {
	v, ok := e.jobs.Load(jobID)
	if !ok {
		return domain.JobInfo{}, false
	}
	return v.(*job).snapshot(), true
}

// Jobs lists the running jobs and the last concluded ones, newest first.
func (e *Engine) Jobs() []domain.JobInfo {
	out := []domain.JobInfo{}
	e.jobs.Range(func(_, v any) bool {
		out = append(out, v.(*job).snapshot())
		return true
	})
	sort.Slice(out, func(a, b int) bool {
		if !out[a].StartedAt.Equal(out[b].StartedAt) {
			return out[a].StartedAt.After(out[b].StartedAt)
		}
		return out[a].JobID > out[b].JobID
	})
	return out
}

// CancelAll cancels every running job. Pair it with Wait before closing the
// project.
func (e *Engine) CancelAll() {
	e.jobs.Range(func(_, v any) bool {
		v.(*job).cancel()
		return true
	})
}

// Wait blocks until every job has ended.
func (e *Engine) Wait() { e.wg.Wait() }

// Shutdown refuses new jobs, cancels the running ones and waits for them.
func (e *Engine) Shutdown() {
	e.mu.Lock()
	e.closed = true
	e.mu.Unlock()
	e.CancelAll()
	e.Wait()
}

// run executes a job and settles its final state.
func (e *Engine) run(ctx context.Context, j *job) {
	defer e.wg.Done()
	defer j.cancel() // release the context resources
	err := e.safeWriter(ctx, j)
	e.conclude(ctx, j, err)
}

func (e *Engine) safeWriter(ctx context.Context, j *job) (err error) {
	defer func() {
		if r := recover(); r != nil {
			err = fmt.Errorf("pipeline panic: %v", r)
		}
	}()
	return e.runWriter(ctx, j)
}

// conclude records the outcome, frees the scene and notifies the Listener.
// The job is already settled when the Listener hears about it, so a client
// that reacts to the event can query or restart the scene at once.
func (e *Engine) conclude(ctx context.Context, j *job, err error) {
	info := j.snapshot()
	if err != nil && ctx.Err() != nil {
		err = context.Canceled
	}
	now := e.clock.Now()
	j.update(func(i *domain.JobInfo) {
		i.FinishedAt = &now
		switch {
		case err == nil:
			i.Status = domain.JobCompleted
			i.Stage = string(StageCompleted)
		case errors.Is(err, context.Canceled):
			i.Status = domain.JobCanceled
		default:
			i.Status = domain.JobFailed
			if e.coder != nil {
				i.ErrorCode = e.coder(err)
			}
		}
	})

	e.mu.Lock()
	delete(e.busy, info.SceneID)
	e.finished = append(e.finished, info.JobID)
	for len(e.finished) > MaxFinishedJobs {
		e.jobs.Delete(e.finished[0])
		e.finished = e.finished[1:]
	}
	e.mu.Unlock()

	if err != nil {
		e.lst.Error(info.JobID, info.SceneID, err)
		return
	}
	e.lst.Stage(info.JobID, info.SceneID, StageCompleted, 0)
}

func (e *Engine) setStage(j *job, s Stage) {
	j.update(func(i *domain.JobInfo) { i.Stage = string(s) })
	info := j.snapshot()
	e.lst.Stage(info.JobID, info.SceneID, s, 0)
}

// runWriter is the Writer state machine: assembling, writing, save.
func (e *Engine) runWriter(ctx context.Context, j *job) error {
	info := j.snapshot()
	sceneID := info.SceneID

	// Assembling.
	e.setStage(j, StageAssembling)
	sc, err := e.src.LoadSceneContext(ctx, sceneID)
	if err != nil {
		return fmt.Errorf("assembling: load scene context: %w", err)
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	prov, profile, err := e.res.Resolve(domain.RoleWriter)
	if err != nil {
		return fmt.Errorf("assembling: resolve writer: %w", err)
	}
	prompt, report, err := Pack(sc, profile)
	if err != nil {
		return fmt.Errorf("assembling: %w", err)
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	// The human text is saved before any model call (human-in-the-loop). It
	// comes after Resolve and Pack so a misconfigured role or an overflowing
	// prompt leaves no revision behind; Pack is pure, so the order does not
	// change what the model sees.
	snap, err := e.sink.SnapshotScene(ctx, sceneID)
	if err != nil {
		return fmt.Errorf("assembling: snapshot scene: %w", err)
	}
	// The prompt and the diff base must describe the same text. If the
	// author saved between the load and the snapshot, reload and repack once;
	// if the draft moves again, give up before calling the model.
	if snap.ContentMD != sc.Draft.ContentMD {
		sc, err = e.src.LoadSceneContext(ctx, sceneID)
		if err != nil {
			return fmt.Errorf("assembling: reload scene context: %w", err)
		}
		if snap.ContentMD != sc.Draft.ContentMD {
			return fmt.Errorf("assembling: %w: the draft changed while the job was starting", domain.ErrDraftConflict)
		}
		prompt, report, err = Pack(sc, profile)
		if err != nil {
			return fmt.Errorf("assembling: %w", err)
		}
	}
	j.update(func(i *domain.JobInfo) {
		i.SnapshotRevisionID = snap.ID
		i.Model = profile.Model
	})
	if err := ctx.Err(); err != nil {
		return err
	}

	// Writing.
	e.setStage(j, StageWriting)
	req := llm.Request{Messages: []llm.Message{
		{Role: llm.RoleSystem, Content: prompt.System},
		{Role: llm.RoleUser, Content: prompt.User},
	}}
	llm.ApplyProfile(&req, profile)

	res, err := e.stream(ctx, prov, req, info)
	if err != nil {
		return fmt.Errorf("writing: %w", err)
	}
	text := strings.TrimSpace(res.text)
	if text == "" {
		return fmt.Errorf("writing: %w", llm.ErrEmptyResponse)
	}
	truncated := res.finish == "length"

	// Save. A cancellation that arrives after the stream ended must not lose
	// the generated text, so the writes ignore the job context.
	wctx := context.WithoutCancel(ctx)
	rev, err := e.sink.CreateRevision(wctx, sceneID, domain.AuthorWriterAI, profile.Model, text, false)
	if err != nil {
		return fmt.Errorf("save revision: %w", err)
	}
	j.update(func(i *domain.JobInfo) {
		i.RevisionID = rev.ID
		i.Truncated = truncated
	})

	usage := domain.UsageRecord{
		JobID: info.JobID, SceneID: sceneID, Role: domain.RoleWriter, Model: profile.Model,
		TokensIn: report.PromptTokens, TokensOut: EstimateTokensFor(profile.Model, text), TTFTMs: res.ttft.Milliseconds(),
	}
	if u := res.usage; u != nil {
		usage.TokensIn, usage.TokensOut, usage.TokensCached = u.InputTokens, u.OutputTokens, u.CachedTokens
		if u.TTFT > 0 {
			usage.TTFTMs = u.TTFT.Milliseconds()
		}
	}
	if err := e.sink.RecordUsage(wctx, usage); err != nil {
		// The revision is saved: losing the accounting must not fail the job.
		slog.Warn("record llm usage failed", "job", info.JobID, "error", err)
	}
	return nil
}

type streamResult struct {
	text   string
	usage  *llm.Usage
	finish string
	ttft   time.Duration
}

// stream consumes the provider stream, feeding the Batcher. The pending
// batch is flushed whatever the outcome, before the caller reports it.
func (e *Engine) stream(ctx context.Context, prov llm.Provider, req llm.Request, info domain.JobInfo) (streamResult, error) {
	var (
		res      streamResult
		sb       strings.Builder
		terminal bool
		gotFirst bool
	)
	batch := NewBatcher(e.clock, BatchInterval, e.lst, info.JobID, info.SceneID)
	defer batch.Flush()

	started := e.clock.Now()
	for ch, err := range prov.Stream(ctx, req) {
		if err != nil {
			return res, err
		}
		if err := ctx.Err(); err != nil {
			return res, err
		}
		if !gotFirst && (ch.Delta != "" || ch.ReasoningDelta != "") {
			gotFirst = true
			res.ttft = e.clock.Now().Sub(started)
		}
		sb.WriteString(ch.Delta)
		batch.Add(ch.Delta, ch.ReasoningDelta)
		if ch.Usage != nil {
			u := *ch.Usage
			res.usage = &u
			terminal = true
		}
		if ch.FinishReason != "" {
			res.finish = ch.FinishReason
			terminal = true
		}
	}
	// A driver that stops quietly on cancellation must not pass for a
	// finished stream; one that reported a finish or usage did finish.
	if err := ctx.Err(); err != nil && !terminal {
		return res, err
	}
	res.text = sb.String()
	return res, nil
}
