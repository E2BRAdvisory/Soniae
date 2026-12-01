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
// The mode picks how far it goes: the Writer alone, Writer and Reviewer, or
// Auto-Refine. A scene runs one job at a time (domain.ErrSceneBusy).
func (e *Engine) Start(sceneID string, mode domain.PipelineMode) (string, error) {
	if strings.TrimSpace(sceneID) == "" {
		return "", fmt.Errorf("%w: empty scene ID", domain.ErrInvalidInput)
	}
	if !mode.Valid() {
		return "", fmt.Errorf("%w: unknown pipeline mode %q", domain.ErrInvalidInput, mode)
	}
	ctx, j, err := e.newJob(sceneID, mode, true)
	if err != nil {
		return "", err
	}
	go e.run(ctx, j, e.runPipeline)
	return j.info.JobID, nil
}

// newJob registers a job and reserves its scene. With publish false the job
// stays invisible (not in Job and Jobs, not cancelable) until the caller
// publishes it with e.jobs.Store; abandon undoes the reservation.
func (e *Engine) newJob(sceneID string, mode domain.PipelineMode, publish bool) (context.Context, *job, error) {
	ctx, cancel := context.WithCancel(context.Background())
	j := &job{cancel: cancel, info: domain.JobInfo{
		JobID: domain.NewID(), SceneID: sceneID, Mode: mode,
		Stage: string(StageAssembling), Status: domain.JobRunning, StartedAt: e.clock.Now(),
		Facts: []string{},
	}}

	e.mu.Lock()
	defer e.mu.Unlock()
	if e.closed {
		cancel()
		return nil, nil, ErrShutdown
	}
	if _, ok := e.busy[sceneID]; ok {
		cancel()
		return nil, nil, fmt.Errorf("%w: scene %s", domain.ErrSceneBusy, sceneID)
	}
	e.busy[sceneID] = j.info.JobID
	if publish {
		e.jobs.Store(j.info.JobID, j)
	}
	e.wg.Add(1)
	return ctx, j, nil
}

// abandon releases a job that never started.
func (e *Engine) abandon(j *job) {
	j.cancel()
	e.mu.Lock()
	delete(e.busy, j.info.SceneID)
	e.mu.Unlock()
	e.wg.Done()
}

// Cancel stops a job: the stream or the provider call is closed at once. Text
// already streamed is kept as a non-active partial revision (ADR 0015).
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
func (e *Engine) run(ctx context.Context, j *job, body func(context.Context, *job) error) {
	defer e.wg.Done()
	defer j.cancel() // release the context resources
	err := safely(ctx, j, body)
	e.settleScene(ctx, j)
	e.conclude(ctx, j, err)
}

func safely(ctx context.Context, j *job, body func(context.Context, *job) error) (err error) {
	defer func() {
		if r := recover(); r != nil {
			err = fmt.Errorf("pipeline panic: %v", r)
		}
	}()
	return body(ctx, j)
}

// settleScene leaves the scene in needs_revision when the job produced a
// proposal, whatever its outcome (ADR 0015: the author has something to
// decide). It runs before the job is concluded, ignores the job context and
// never fails the job.
func (e *Engine) settleScene(ctx context.Context, j *job) {
	info := j.snapshot()
	if info.Mode == domain.ModeSummarize || info.RevisionID == "" {
		return
	}
	e.transition(context.WithoutCancel(ctx), info, domain.StatusNeedsRevision)
}

// transition applies an automatic status change. A scene deleted in the
// meantime is ignored; any other failure is logged: the status is a
// convenience, it must not fail the job.
func (e *Engine) transition(ctx context.Context, info domain.JobInfo, to domain.SceneStatus) {
	err := e.sink.TransitionScene(ctx, info.SceneID, to)
	switch {
	case err == nil:
	case errors.Is(err, domain.ErrNotFound):
		slog.Info("scene status not updated: scene no longer exists", "job", info.JobID, "scene", info.SceneID)
	default:
		slog.Warn("scene status transition failed", "job", info.JobID, "to", to, "error", err)
	}
}

// conclude records the outcome, frees the scene and notifies the Listener.
// The job is already settled when the Listener hears about it, so a client
// that reacts to the event can query or restart the scene at once.
func (e *Engine) conclude(ctx context.Context, j *job, err error) {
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
	info := j.snapshot()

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
	e.lst.Stage(info.JobID, info.SceneID, StageCompleted, info.Iteration)
}

func (e *Engine) setStage(j *job, s Stage, iteration int) {
	j.update(func(i *domain.JobInfo) {
		i.Stage = string(s)
		i.Iteration = iteration
	})
	info := j.snapshot()
	e.lst.Stage(info.JobID, info.SceneID, s, iteration)
}

// stageErr prefixes a failure with its stage and keeps the cause matchable.
func stageErr(stage string, err error) error { return fmt.Errorf("%s: %w", stage, err) }

// runPipeline is the pipeline state machine: assembling, writing, and for
// the review modes reviewing and refining (FR-03.3, FR-03.4).
func (e *Engine) runPipeline(ctx context.Context, j *job) error {
	info := j.snapshot()
	sceneID := info.SceneID
	withReview := info.Mode != domain.ModeWriter

	// Assembling.
	e.setStage(j, StageAssembling, 0)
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
	// A review mode fails here, before the Writer spends anything, when the
	// Reviewer is not configured.
	var rv reviewer
	if withReview {
		if rv.prov, rv.profile, err = e.res.Resolve(domain.RoleReviewer); err != nil {
			return fmt.Errorf("assembling: resolve reviewer: %w", err)
		}
	}
	prompt, report, err := e.packCounted(ctx, prov, sc, profile, nil)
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
		prompt, report, err = e.packCounted(ctx, prov, sc, profile, nil)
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
	e.setStage(j, StageWriting, 0)
	gen := generation{prov: prov, profile: profile, author: domain.AuthorWriterAI, prompt: prompt, promptTokens: report.Tokens()}
	rev, text, err := e.generate(ctx, j, gen, "writing")
	if err != nil {
		return err
	}
	if !withReview {
		return nil
	}

	// Reviewing and, in Auto-Refine, refining. The review of iteration n
	// judges the text of pass n; a refine pass n+1 starts only when the
	// score is under the threshold and n is under the loop cap.
	maxLoops := min(max(sc.Settings.RefineMaxLoops, 0), domain.MaxRefineLoops)
	for iteration := 0; ; iteration++ {
		e.setStage(j, StageReviewing, iteration)
		if iteration == 0 {
			e.transition(ctx, info, domain.StatusInReview)
		}
		rep, err := e.review(ctx, j, rv, sc, text, rev.ID)
		if err != nil {
			return err
		}
		if info.Mode != domain.ModeAutoRefine || rep.Score >= sc.Settings.RefineThreshold || iteration >= maxLoops {
			return nil
		}

		e.setStage(j, StageRefining, iteration+1)
		rsc := sc
		rsc.Draft.ContentMD = text
		rprompt, rreport, err := e.packCounted(ctx, prov, rsc, profile, refineDirectives(rep))
		if err != nil {
			return stageErr("refining", err)
		}
		gen = generation{prov: prov, profile: profile, author: domain.AuthorRefineAI, prompt: rprompt, promptTokens: rreport.Tokens()}
		if rev, text, err = e.generate(ctx, j, gen, "refining"); err != nil {
			return err
		}
	}
}

// refineDirectives turns a report into the ordered directives of a refine
// pass: the Reviewer's rewrite instructions first, then the continuity
// conflicts, then the style suggestions.
func refineDirectives(r domain.ReviewReport) []string {
	var out []string
	out = append(out, r.RewriteInstructions...)
	for _, a := range r.ContinuityAlerts {
		out = append(out, fmt.Sprintf("Continuità (%s): %s (passo: «%s»)", a.Severity, a.ConflictReason, a.QuoteExcerpt))
	}
	for _, c := range r.StyleCritiques {
		out = append(out, fmt.Sprintf("Stile (%s): %s (passo: «%s»)", c.Category, c.Suggestion, c.QuoteExcerpt))
	}
	return out
}

// generation is one Writer call: the first draft or a refine pass.
type generation struct {
	prov         llm.Provider
	profile      domain.RoleProfile
	author       domain.AuthorType
	prompt       Prompt
	promptTokens int
}

// generate streams the Writer, saves the result as a new non-active
// revision of the given author and accounts the call. stage names the stage
// in error messages. A canceled or failed stream keeps the text it produced
// as a partial revision (ADR 0015).
func (e *Engine) generate(ctx context.Context, j *job, g generation, stage string) (domain.Revision, string, error) {
	info := j.snapshot()
	req := llm.Request{Messages: g.prompt.Messages()}
	llm.ApplyProfile(&req, g.profile)

	res, err := e.stream(ctx, g.prov, req, info)
	if err != nil {
		e.savePartial(ctx, j, g.author, g.profile.Model, res.text)
		return domain.Revision{}, "", stageErr(stage, err)
	}
	text := strings.TrimSpace(res.text)
	if text == "" {
		return domain.Revision{}, "", stageErr(stage, llm.ErrEmptyResponse)
	}

	// Save. A cancellation that arrives after the stream ended must not lose
	// the generated text, so the writes ignore the job context.
	wctx := context.WithoutCancel(ctx)
	rev, err := e.sink.CreateRevision(wctx, info.SceneID, g.author, g.profile.Model, text, false)
	if err != nil {
		return domain.Revision{}, "", fmt.Errorf("save revision: %w", err)
	}
	j.update(func(i *domain.JobInfo) {
		i.RevisionID = rev.ID
		i.Partial = false
		i.Truncated = res.finish == "length"
	})

	usage := domain.UsageRecord{
		JobID: info.JobID, SceneID: info.SceneID, Role: domain.RoleWriter, Model: g.profile.Model,
		TokensIn: g.promptTokens, TokensOut: EstimateTokensFor(g.profile.Model, text), TTFTMs: res.ttft.Milliseconds(),
		DurationMs: res.duration.Milliseconds(),
	}
	if u := res.usage; u != nil {
		usage.TokensIn, usage.TokensOut, usage.TokensCached = u.InputTokens, u.OutputTokens, u.CachedTokens
		usage.CacheWriteTokens = u.CacheWriteTokens
		if u.TTFT > 0 {
			usage.TTFTMs = u.TTFT.Milliseconds()
		}
	}
	e.recordUsage(wctx, info, g.profile, usage)
	return rev, text, nil
}

// recordUsage accounts an LLM call: it fills the provider from the profile of
// the role, saves the record and tells the Listener. The revision or report
// is already saved: losing the accounting must not fail the job, and the
// Listener hears about the consumption even when saving it failed (the
// tokens were spent).
func (e *Engine) recordUsage(ctx context.Context, info domain.JobInfo, profile domain.RoleProfile, u domain.UsageRecord) {
	u.ProviderID = profile.ProviderID
	if err := e.sink.RecordUsage(ctx, u); err != nil {
		slog.Warn("record llm usage failed", "job", info.JobID, "role", u.Role, "error", err)
	}
	e.lst.Usage(u)
}

// savePartial stores the text of an interrupted stream as a non-active
// revision of the given author and marks the job Partial. Nothing is saved
// when no text arrived. A scene deleted in the meantime is logged and
// ignored. The write ignores the job context, like the normal save.
func (e *Engine) savePartial(ctx context.Context, j *job, author domain.AuthorType, model, text string) {
	text = strings.TrimSpace(text)
	if text == "" {
		return
	}
	info := j.snapshot()
	rev, err := e.sink.CreateRevision(context.WithoutCancel(ctx), info.SceneID, author, model, text, false)
	if err != nil {
		if errors.Is(err, domain.ErrNotFound) {
			slog.Info("partial draft dropped: scene no longer exists", "job", info.JobID, "scene", info.SceneID)
		} else {
			slog.Warn("save partial draft failed", "job", info.JobID, "error", err)
		}
		return
	}
	j.update(func(i *domain.JobInfo) {
		i.RevisionID = rev.ID
		i.Partial = true
	})
}

type streamResult struct {
	text     string
	usage    *llm.Usage
	finish   string
	ttft     time.Duration
	duration time.Duration
}

// stream consumes the provider stream, feeding the Batcher. The pending
// batch is flushed whatever the outcome, before the caller reports it.
// On failure the result still carries the text accumulated so far.
func (e *Engine) stream(ctx context.Context, prov llm.Provider, req llm.Request, info domain.JobInfo) (res streamResult, _ error) {
	var (
		sb       strings.Builder
		terminal bool
		gotFirst bool
	)
	batch := NewBatcher(e.clock, BatchInterval, e.lst, info.JobID, info.SceneID)
	defer batch.Flush()
	started := e.clock.Now()
	defer func() {
		res.text = sb.String()
		res.duration = e.clock.Now().Sub(started)
	}()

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
	return res, nil
}
