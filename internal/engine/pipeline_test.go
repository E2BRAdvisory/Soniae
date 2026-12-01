package engine

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"iter"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/efremropelato/soniae/internal/domain"
	"github.com/efremropelato/soniae/internal/llm"
)

// --- fakes -----------------------------------------------------------------

// log records the order of the calls that cross the engine boundary.
type callLog struct {
	mu   sync.Mutex
	list []string
}

func (l *callLog) add(s string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.list = append(l.list, s)
}

func (l *callLog) get() []string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return slices.Clone(l.list)
}

func (l *callLog) index(s string) int { return slices.Index(l.get(), s) }

type fakeSource struct {
	log   *callLog
	sc    domain.SceneContext
	err   error
	loads atomic.Int32
	// onLoad runs on every load, before the context is returned.
	onLoad func(n int)
	block  bool // wait for ctx cancellation, like a stuck database

	chapterScenes []domain.SceneSummary
	chapterErr    error
}

func (f *fakeSource) LoadSceneContext(ctx context.Context, _ string) (domain.SceneContext, error) {
	f.log.add("load")
	n := int(f.loads.Add(1))
	if f.onLoad != nil {
		f.onLoad(n)
	}
	if f.block {
		<-ctx.Done()
		return domain.SceneContext{}, ctx.Err()
	}
	return f.sc, f.err
}

func (f *fakeSource) ChapterSceneSummaries(context.Context, string) ([]domain.SceneSummary, error) {
	f.log.add("chapter-summaries")
	return f.chapterScenes, f.chapterErr
}

type createdRev struct {
	scene, model, content string
	author                domain.AuthorType
	active                bool
	ctxErr                error
}

type fakeSink struct {
	log *callLog
	// src, when set, makes the snapshot carry the source's current draft,
	// like the store does.
	src *fakeSource
	// onSnapshot runs before the snapshot is taken (e.g. to edit the draft).
	onSnapshot func()

	mu        sync.Mutex
	snapshots int
	revisions []createdRev
	usage     []domain.UsageRecord
	createErr error
	usageErr  error

	reviews      []savedReview
	transitions  []domain.SceneStatus
	approveErr   error
	approved     []string
	sceneSummary []string
	chapterSum   []string
	notApproved  bool // SaveSceneSummary reports false
	staleChapter bool // SaveChapterSummary reports false
	chapterUsed  [][]domain.SceneSummary
	sceneRevs    []string
	saveReviewEr error
	approveText  string
}

type savedReview struct {
	revisionID, jobID string
	report            domain.ReviewReport
}

func (f *fakeSink) SaveReview(_ context.Context, revisionID, jobID string, r domain.ReviewReport) (domain.RevisionReview, error) {
	f.log.add("save-review")
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.saveReviewEr != nil {
		return domain.RevisionReview{}, f.saveReviewEr
	}
	f.reviews = append(f.reviews, savedReview{revisionID, jobID, r})
	return domain.RevisionReview{ID: "rv-1", RevisionID: revisionID, JobID: jobID, Score: r.Score, Report: r}, nil
}

func (f *fakeSink) TransitionScene(_ context.Context, _ string, to domain.SceneStatus) error {
	f.log.add("status:" + string(to))
	f.mu.Lock()
	defer f.mu.Unlock()
	f.transitions = append(f.transitions, to)
	return nil
}

func (f *fakeSink) ApproveScene(_ context.Context, sceneID, revisionID string) (domain.Node, domain.Revision, error) {
	f.log.add("approve")
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.approveErr != nil {
		return domain.Node{}, domain.Revision{}, f.approveErr
	}
	f.approved = append(f.approved, sceneID+"/"+revisionID)
	text := f.approveText
	if text == "" {
		text = "Testo approvato."
	}
	return domain.Node{ID: sceneID, Status: domain.StatusApproved},
		domain.Revision{ID: "human-rev", SceneID: sceneID, AuthorType: domain.AuthorHuman, ContentMD: text}, nil
}

func (f *fakeSink) SaveSceneSummary(_ context.Context, sceneID, revisionID, summary string) (bool, error) {
	f.log.add("save-scene-summary")
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.notApproved {
		return false, nil
	}
	f.sceneSummary = append(f.sceneSummary, sceneID+"="+summary)
	f.sceneRevs = append(f.sceneRevs, revisionID)
	return true, nil
}

func (f *fakeSink) SaveChapterSummary(_ context.Context, chapterID, summary string, used []domain.SceneSummary) (bool, error) {
	f.log.add("save-chapter-summary")
	f.mu.Lock()
	defer f.mu.Unlock()
	f.chapterUsed = append(f.chapterUsed, used)
	if f.staleChapter {
		return false, nil
	}
	f.chapterSum = append(f.chapterSum, chapterID+"="+summary)
	return true, nil
}

func (f *fakeSink) SnapshotScene(context.Context, string) (domain.Revision, error) {
	f.log.add("snapshot")
	if f.onSnapshot != nil {
		f.onSnapshot()
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	f.snapshots++
	rev := domain.Revision{ID: "snap-1", AuthorType: domain.AuthorHuman}
	if f.src != nil {
		rev.ContentMD = f.src.sc.Draft.ContentMD
	}
	return rev, nil
}

func (f *fakeSink) CreateRevision(ctx context.Context, scene string, a domain.AuthorType, model, content string, active bool) (domain.Revision, error) {
	f.log.add("create")
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.createErr != nil {
		return domain.Revision{}, f.createErr
	}
	f.revisions = append(f.revisions, createdRev{scene, model, content, a, active, ctx.Err()})
	return domain.Revision{ID: "rev-1", SceneID: scene, AuthorType: a, ModelUsed: model, ContentMD: content}, nil
}

func (f *fakeSink) RecordUsage(_ context.Context, u domain.UsageRecord) error {
	f.log.add("usage")
	f.mu.Lock()
	defer f.mu.Unlock()
	f.usage = append(f.usage, u)
	return f.usageErr
}

type fakeResolver struct {
	log     *callLog
	prov    llm.Provider
	profile domain.RoleProfile
	err     error
	// Optional per-role profiles and errors (Reviewer, Summarizer).
	reviewer, summarizer       *domain.RoleProfile
	reviewerErr, summarizerErr error
	mu                         sync.Mutex
	roles                      []domain.Role
}

func (f *fakeResolver) Resolve(r domain.Role) (llm.Provider, domain.RoleProfile, error) {
	f.log.add("resolve")
	f.mu.Lock()
	f.roles = append(f.roles, r)
	f.mu.Unlock()
	switch {
	case r == domain.RoleReviewer && (f.reviewerErr != nil || f.reviewer != nil):
		if f.reviewerErr != nil {
			return nil, domain.RoleProfile{}, f.reviewerErr
		}
		return f.prov, *f.reviewer, nil
	case r == domain.RoleSummarizer && (f.summarizerErr != nil || f.summarizer != nil):
		if f.summarizerErr != nil {
			return nil, domain.RoleProfile{}, f.summarizerErr
		}
		return f.prov, *f.summarizer, nil
	}
	return f.prov, f.profile, f.err
}

// step is one scripted event of the fake stream.
type step struct {
	chunk llm.Chunk
	err   error
	// wait, when set, blocks the stream until it is closed or ctx ends.
	wait chan struct{}
}

type fakeProvider struct {
	log   *callLog
	steps []step
	// started is closed when the stream is opened.
	started chan struct{}
	once    sync.Once
	// afterLast runs after the last chunk was accepted by the consumer.
	afterLast func()

	// jsons scripts the successive GenerateJSON calls (Reviewer, Summarizer).
	jsons []jsonStep
	// streams, when set, scripts the successive Stream calls (refine passes)
	// instead of steps.
	streams [][]step

	mu       sync.Mutex
	calls    int
	reqs     []llm.Request
	jsonReqs []llm.Request
}

func (p *fakeProvider) Stream(ctx context.Context, req llm.Request) iter.Seq2[llm.Chunk, error] {
	return func(yield func(llm.Chunk, error) bool) {
		p.log.add("stream")
		p.mu.Lock()
		p.calls++
		p.reqs = append(p.reqs, req)
		steps := p.steps
		if n := p.calls - 1; n < len(p.streams) {
			steps = p.streams[n]
		}
		p.mu.Unlock()
		if p.started != nil {
			p.once.Do(func() { close(p.started) })
		}
		for _, s := range steps {
			if s.wait != nil {
				select {
				case <-s.wait:
				case <-ctx.Done():
					yield(llm.Chunk{}, ctx.Err())
					return
				}
			}
			if s.err != nil {
				yield(llm.Chunk{}, s.err)
				return
			}
			if !yield(s.chunk, nil) {
				return
			}
		}
		if p.afterLast != nil {
			p.afterLast()
		}
	}
}

func (p *fakeProvider) Models(context.Context) ([]domain.ModelInfo, error) { return nil, nil }
func (p *fakeProvider) GenerateJSON(ctx context.Context, req llm.Request, schema llm.JSONSchema) (json.RawMessage, llm.Usage, error) {
	p.log.add("json:" + schema.Name)
	p.mu.Lock()
	p.jsonReqs = append(p.jsonReqs, req)
	i := len(p.jsonReqs) - 1
	p.mu.Unlock()
	if p.started != nil {
		p.once.Do(func() { close(p.started) })
	}
	if i >= len(p.jsons) {
		return nil, llm.Usage{}, errors.New("unexpected GenerateJSON call")
	}
	j := p.jsons[i]
	if j.wait != nil {
		select {
		case <-j.wait:
		case <-ctx.Done():
			return nil, llm.Usage{}, ctx.Err()
		}
	}
	if err := ctx.Err(); err != nil {
		return nil, llm.Usage{}, err
	}
	return j.raw, j.usage, j.err
}

// jsonStep is one scripted answer of GenerateJSON.
type jsonStep struct {
	raw   json.RawMessage
	usage llm.Usage
	err   error
	wait  chan struct{}
}

func (p *fakeProvider) Ping(context.Context, string) (domain.ConnectionTest, error) {
	return domain.ConnectionTest{}, nil
}

func (p *fakeProvider) callCount() int {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.calls
}

// listenerRec records stage and error events.
type listenerRec struct {
	log *callLog

	mu      sync.Mutex
	stages  []Stage
	iters   []int
	errs    []error
	chunks  []chunkEvt
	reports []reportEvt
	usages  []domain.UsageRecord
}

func (l *listenerRec) Usage(u domain.UsageRecord) {
	l.log.add("lst-usage")
	l.mu.Lock()
	defer l.mu.Unlock()
	l.usages = append(l.usages, u)
}

func (l *listenerRec) Stage(_, _ string, s Stage, it int) {
	l.log.add("stage:" + string(s))
	l.mu.Lock()
	defer l.mu.Unlock()
	l.stages = append(l.stages, s)
	l.iters = append(l.iters, it)
}

func (l *listenerRec) Chunk(_, _, d, r string) {
	l.log.add("chunk")
	l.mu.Lock()
	defer l.mu.Unlock()
	l.chunks = append(l.chunks, chunkEvt{d, r})
}

func (l *listenerRec) Report(_, _, revisionID string, r domain.ReviewReport) {
	l.log.add("report")
	l.mu.Lock()
	defer l.mu.Unlock()
	l.reports = append(l.reports, reportEvt{revisionID, r})
}

type reportEvt struct {
	revisionID string
	report     domain.ReviewReport
}

func (l *listenerRec) Error(_, _ string, err error) {
	l.log.add("error")
	l.mu.Lock()
	defer l.mu.Unlock()
	l.errs = append(l.errs, err)
}

func (l *listenerRec) snapshot() (stages []Stage, errs []error, chunks []chunkEvt) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return slices.Clone(l.stages), slices.Clone(l.errs), slices.Clone(l.chunks)
}

// rig wires an Engine to the fakes.
type rig struct {
	log  *callLog
	src  *fakeSource
	sink *fakeSink
	res  *fakeResolver
	prov *fakeProvider
	lst  *listenerRec
	clk  *fakeClock
	eng  *Engine
}

func textChunks(parts ...string) []step {
	var out []step
	for _, p := range parts {
		out = append(out, step{chunk: llm.Chunk{Delta: p}})
	}
	return out
}

func newRig(t *testing.T, steps []step, opts ...Option) *rig {
	t.Helper()
	log := &callLog{}
	r := &rig{log: log, clk: newFakeClock()}
	r.src = &fakeSource{log: log, sc: baseContext()}
	r.sink = &fakeSink{log: log, src: r.src}
	r.prov = &fakeProvider{log: log, steps: steps, started: make(chan struct{})}
	r.res = &fakeResolver{log: log, prov: r.prov, profile: domain.RoleProfile{
		Role: domain.RoleWriter, Model: "model-w", Temperature: 0.75, MaxOutputTokens: 1000,
		ContextWindow: 100000, SystemPrompt: "Custom rules.",
	}}
	r.lst = &listenerRec{log: log}
	r.eng = New(r.src, r.sink, r.res, r.lst, append([]Option{WithClock(r.clk)}, opts...)...)
	t.Cleanup(r.eng.Shutdown)
	return r
}

func (r *rig) start(t *testing.T, scene string) string {
	t.Helper()
	id, err := r.eng.Start(scene, domain.ModeWriter)
	if err != nil {
		t.Fatal(err)
	}
	return id
}

// finish waits for the end of the job and returns its final state.
func (r *rig) finish(t *testing.T, id string) domain.JobInfo {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		if info, ok := r.eng.Job(id); ok && info.Status != domain.JobRunning {
			return info
		}
		time.Sleep(time.Millisecond)
	}
	t.Fatal("job did not finish")
	return domain.JobInfo{}
}

func waitClosed(t *testing.T, ch <-chan struct{}) {
	t.Helper()
	select {
	case <-ch:
	case <-time.After(5 * time.Second):
		t.Fatal("timeout waiting for the stream to start")
	}
}

func stop(s Stage) string { return "stage:" + string(s) }

// --- tests -----------------------------------------------------------------

func TestWriterHappyPath(t *testing.T) {
	steps := textChunks("Anna ", "torna ", "alla torre.")
	steps = append(steps, step{chunk: llm.Chunk{FinishReason: "stop", Usage: &llm.Usage{InputTokens: 321, OutputTokens: 12, CachedTokens: 5, TTFT: 40 * time.Millisecond}}})
	r := newRig(t, steps)
	id := r.start(t, "s2")
	info := r.finish(t, id)
	r.eng.Wait()

	if info.Status != domain.JobCompleted || info.Stage != "completed" || info.FinishedAt == nil {
		t.Fatalf("info: %+v", info)
	}
	if info.SnapshotRevisionID != "snap-1" || info.RevisionID != "rev-1" || info.Model != "model-w" || info.Truncated || info.ErrorCode != "" {
		t.Fatalf("info: %+v", info)
	}
	stages, errs, _ := r.lst.snapshot()
	if !slices.Equal(stages, []Stage{StageAssembling, StageWriting, StageCompleted}) || len(errs) != 0 {
		t.Fatalf("stages %v errs %v", stages, errs)
	}
	for _, it := range r.lst.iters {
		if it != 0 {
			t.Fatalf("iteration %v", r.lst.iters)
		}
	}
	if len(r.sink.revisions) != 1 {
		t.Fatalf("revisions: %+v", r.sink.revisions)
	}
	rev := r.sink.revisions[0]
	if rev.author != domain.AuthorWriterAI || rev.model != "model-w" || rev.active || rev.content != "Anna torna alla torre." || rev.scene != "s2" {
		t.Fatalf("revision: %+v", rev)
	}
	if len(r.sink.usage) != 1 {
		t.Fatalf("usage: %+v", r.sink.usage)
	}
	u := r.sink.usage[0]
	if u.Role != domain.RoleWriter || u.JobID != id || u.SceneID != "s2" || u.Model != "model-w" ||
		u.TokensIn != 321 || u.TokensOut != 12 || u.TokensCached != 5 || u.TTFTMs != 40 {
		t.Fatalf("usage: %+v", u)
	}
	if !slices.Equal(r.res.roles, []domain.Role{domain.RoleWriter}) {
		t.Fatalf("roles %v", r.res.roles)
	}
	if jobs := r.eng.Jobs(); len(jobs) != 1 || jobs[0].JobID != id {
		t.Fatalf("jobs: %+v", jobs)
	}
}

func TestWriterCallOrderSnapshotBeforeModel(t *testing.T) {
	r := newRig(t, textChunks("ok"))
	r.finish(t, r.start(t, "s2"))
	r.eng.Wait()
	log := r.log.get()
	snap, stream, create, usage, completed := r.log.index("snapshot"), r.log.index("stream"), r.log.index("create"), r.log.index("usage"), r.log.index(stop(StageCompleted))
	if snap < 0 || stream < 0 || snap > stream || stream > create || create > usage || usage > completed {
		t.Fatalf("order: %v", log)
	}
	if r.log.index("load") > snap {
		t.Fatalf("scene context must be loaded first: %v", log)
	}
}

func TestWriterRequestUsesProfileAndPackedPrompt(t *testing.T) {
	r := newRig(t, textChunks("ok"))
	r.finish(t, r.start(t, "s2"))
	r.eng.Wait()
	req := r.prov.reqs[0]
	if req.Model != "model-w" || req.Temperature != 0.75 || req.MaxTokens != 1000 {
		t.Fatalf("request: %+v", req)
	}
	// ApplyProfile prepends the custom system prompt: custom, packed system,
	// stable user message (Bible cards, cache breakpoint), variable user message.
	if len(req.Messages) != 4 || req.Messages[0].Content != "Custom rules." || req.Messages[1].Role != llm.RoleSystem ||
		req.Messages[2].Role != llm.RoleUser || req.Messages[3].Role != llm.RoleUser {
		t.Fatalf("messages: %+v", req.Messages)
	}
	if strings.Count(req.Messages[1].Content, "Custom rules.") != 0 {
		t.Fatal("custom system prompt duplicated in the packed system prompt")
	}
	if !req.Messages[2].CacheBreakpoint || req.Messages[0].CacheBreakpoint || req.Messages[1].CacheBreakpoint || req.Messages[3].CacheBreakpoint {
		t.Fatalf("only the stable message carries the cache breakpoint: %+v", req.Messages)
	}
	if !strings.Contains(req.Messages[2].Content, "<scheda nome=\"Anna\"") || strings.Contains(req.Messages[3].Content, "<scheda") {
		t.Fatalf("the Bible cards belong to the stable message:\n%s\n---\n%s", req.Messages[2].Content, req.Messages[3].Content)
	}
	if !strings.Contains(req.Messages[3].Content, "Anna torna alla torre.") {
		t.Fatalf("beat missing from the user prompt")
	}
}

func TestWriterBatchesChunks(t *testing.T) {
	var parts []string
	for i := 0; i < 200; i++ {
		parts = append(parts, "x")
	}
	r := newRig(t, textChunks(parts...))
	r.finish(t, r.start(t, "s2"))
	r.eng.Wait()
	_, _, chunks := r.lst.snapshot()
	var got string
	for _, c := range chunks {
		if c.delta == "" && c.reasoning == "" {
			t.Fatal("empty chunk event")
		}
		got += c.delta
	}
	// The fake clock is frozen: one leading batch plus the final flush.
	if got != strings.Repeat("x", 200) || len(chunks) != 2 {
		t.Fatalf("got %d bytes in %d events", len(got), len(chunks))
	}
	if r.log.index("chunk") > r.log.index(stop(StageCompleted)) || slices.Index(r.log.get(), "chunk") < 0 {
		t.Fatal("final flush must precede completed")
	}
	last := slices.Index(r.log.get(), stop(StageCompleted))
	for i, e := range r.log.get() {
		if e == "chunk" && i > last {
			t.Fatal("chunk after completed")
		}
	}
}

func TestWriterSeparatesReasoning(t *testing.T) {
	steps := []step{
		{chunk: llm.Chunk{ReasoningDelta: "hmm "}},
		{chunk: llm.Chunk{ReasoningDelta: "let me think"}},
		{chunk: llm.Chunk{Delta: "Testo."}},
	}
	r := newRig(t, steps)
	r.finish(t, r.start(t, "s2"))
	r.eng.Wait()
	if r.sink.revisions[0].content != "Testo." {
		t.Fatalf("reasoning leaked into the revision: %q", r.sink.revisions[0].content)
	}
	_, _, chunks := r.lst.snapshot()
	var d, rs string
	for _, c := range chunks {
		d += c.delta
		rs += c.reasoning
	}
	if d != "Testo." || rs != "hmm let me think" {
		t.Fatalf("delta %q reasoning %q", d, rs)
	}
}

func TestWriterTruncatedByLength(t *testing.T) {
	steps := append(textChunks("Testo tronco"), step{chunk: llm.Chunk{FinishReason: "length"}})
	r := newRig(t, steps)
	info := r.finish(t, r.start(t, "s2"))
	r.eng.Wait()
	if info.Status != domain.JobCompleted || !info.Truncated || len(r.sink.revisions) != 1 {
		t.Fatalf("info %+v revisions %d", info, len(r.sink.revisions))
	}
}

func TestWriterEstimatesUsageWhenProviderReportsNone(t *testing.T) {
	r := newRig(t, textChunks(strings.Repeat("a", 350)))
	r.finish(t, r.start(t, "s2"))
	r.eng.Wait()
	u := r.sink.usage[0]
	if u.TokensOut != 129 || u.TokensIn <= 0 {
		t.Fatalf("usage %+v", u)
	}
}

func TestWriterTTFTFromClockWhenDriverGivesNone(t *testing.T) {
	gate := make(chan struct{})
	steps := []step{{wait: gate, chunk: llm.Chunk{Delta: "ciao"}}}
	r := newRig(t, steps)
	id := r.start(t, "s2")
	waitClosed(t, r.prov.started)
	r.clk.Advance(120 * time.Millisecond)
	close(gate)
	r.finish(t, id)
	r.eng.Wait()
	if got := r.sink.usage[0].TTFTMs; got != 120 {
		t.Fatalf("ttft %d", got)
	}
}

func TestWriterEmptyResponseIsAnError(t *testing.T) {
	for name, steps := range map[string][]step{
		"no output":       {{chunk: llm.Chunk{FinishReason: "stop"}}},
		"whitespace only": textChunks("  \n\n "),
		"reasoning only":  {{chunk: llm.Chunk{ReasoningDelta: "thinking"}}},
	} {
		t.Run(name, func(t *testing.T) {
			r := newRig(t, steps)
			info := r.finish(t, r.start(t, "s2"))
			r.eng.Wait()
			_, errs, _ := r.lst.snapshot()
			if info.Status != domain.JobFailed || len(errs) != 1 || !errors.Is(errs[0], llm.ErrEmptyResponse) {
				t.Fatalf("info %+v errs %v", info, errs)
			}
			if len(r.sink.revisions) != 0 || len(r.sink.usage) != 0 {
				t.Fatal("nothing must be saved for an empty response")
			}
		})
	}
}

func TestWriterProviderErrorMidStream(t *testing.T) {
	boom := &llm.APIError{Kind: llm.ErrUnavailable, Message: "overloaded"}
	steps := append(textChunks("Meta frase "), step{err: boom})
	r := newRig(t, steps, WithErrorCoder(func(err error) string {
		if errors.Is(err, llm.ErrUnavailable) {
			return "provider_unavailable"
		}
		return "other"
	}))
	info := r.finish(t, r.start(t, "s2"))
	r.eng.Wait()
	stages, errs, chunks := r.lst.snapshot()
	if info.Status != domain.JobFailed || info.ErrorCode != "provider_unavailable" {
		t.Fatalf("info %+v", info)
	}
	if len(errs) != 1 || !errors.Is(errs[0], llm.ErrUnavailable) {
		t.Fatalf("errs %v", errs)
	}
	if slices.Contains(stages, StageCompleted) {
		t.Fatalf("stages %v", stages)
	}
	// The text received before the failure is kept as a non-active partial.
	if len(r.sink.revisions) != 1 || r.sink.revisions[0].active || r.sink.revisions[0].content != "Meta frase" ||
		!info.Partial || info.RevisionID != "rev-1" {
		t.Fatalf("revisions %+v info %+v", r.sink.revisions, info)
	}
	// The text received before the failure is still flushed to the UI.
	if len(chunks) == 0 || chunks[0].delta != "Meta frase " {
		t.Fatalf("chunks %+v", chunks)
	}
	if r.log.index("chunk") > r.log.index("error") {
		t.Fatal("flush must precede the error")
	}
}

func TestWriterOverflowFailsBeforeCallingTheProvider(t *testing.T) {
	r := newRig(t, textChunks("never"))
	r.src.sc.Draft.ContentMD = strings.Repeat("Una frase lunga. ", 3000)
	r.res.profile.ContextWindow = 4096
	info := r.finish(t, r.start(t, "s2"))
	r.eng.Wait()
	_, errs, _ := r.lst.snapshot()
	if info.Status != domain.JobFailed || len(errs) != 1 || !errors.Is(errs[0], domain.ErrContextOverflow) {
		t.Fatalf("info %+v errs %v", info, errs)
	}
	if r.prov.callCount() != 0 || r.sink.snapshots != 0 || len(r.sink.revisions) != 0 {
		t.Fatalf("provider calls %d snapshots %d", r.prov.callCount(), r.sink.snapshots)
	}
}

func TestWriterMissingBeatFails(t *testing.T) {
	r := newRig(t, textChunks("never"))
	r.src.sc.Scene.BeatPrompt = ""
	info := r.finish(t, r.start(t, "s2"))
	r.eng.Wait()
	_, errs, _ := r.lst.snapshot()
	if info.Status != domain.JobFailed || len(errs) != 1 || !errors.Is(errs[0], domain.ErrInvalidInput) || r.prov.callCount() != 0 {
		t.Fatalf("info %+v errs %v", info, errs)
	}
}

func TestWriterSetupErrors(t *testing.T) {
	t.Run("load", func(t *testing.T) {
		r := newRig(t, textChunks("x"))
		r.src.err = domain.ErrNotFound
		info := r.finish(t, r.start(t, "s2"))
		_, errs, _ := r.lst.snapshot()
		if info.Status != domain.JobFailed || len(errs) != 1 || !errors.Is(errs[0], domain.ErrNotFound) {
			t.Fatalf("info %+v errs %v", info, errs)
		}
	})
	t.Run("role not configured", func(t *testing.T) {
		r := newRig(t, textChunks("x"))
		r.res.err = llm.ErrRoleNotConfigured
		info := r.finish(t, r.start(t, "s2"))
		_, errs, _ := r.lst.snapshot()
		if info.Status != domain.JobFailed || len(errs) != 1 || !errors.Is(errs[0], llm.ErrRoleNotConfigured) || r.sink.snapshots != 0 {
			t.Fatalf("info %+v errs %v", info, errs)
		}
	})
	t.Run("save fails", func(t *testing.T) {
		r := newRig(t, textChunks("x"))
		r.sink.createErr = errors.New("disk full")
		info := r.finish(t, r.start(t, "s2"))
		_, errs, _ := r.lst.snapshot()
		if info.Status != domain.JobFailed || len(errs) != 1 || info.RevisionID != "" || len(r.sink.usage) != 0 {
			t.Fatalf("info %+v errs %v", info, errs)
		}
	})
}

func TestWriterUsageFailureDoesNotFailTheJob(t *testing.T) {
	r := newRig(t, textChunks("ok"))
	r.sink.usageErr = errors.New("db busy")
	info := r.finish(t, r.start(t, "s2"))
	if info.Status != domain.JobCompleted || info.RevisionID == "" {
		t.Fatalf("info %+v", info)
	}
}

func TestStartValidation(t *testing.T) {
	r := newRig(t, textChunks("x"))
	// The summarize mode only exists as the job ApproveScene starts.
	if _, err := r.eng.Start("s2", domain.ModeSummarize); !errors.Is(err, domain.ErrInvalidInput) {
		t.Errorf("summarize: %v", err)
	}
	if _, err := r.eng.Start("s2", "bogus"); !errors.Is(err, domain.ErrInvalidInput) {
		t.Errorf("bogus: %v", err)
	}
	if _, err := r.eng.Start("", domain.ModeWriter); !errors.Is(err, domain.ErrInvalidInput) {
		t.Errorf("empty scene: %v", err)
	}
	if len(r.eng.Jobs()) != 0 {
		t.Fatal("a rejected start must leave no job")
	}
}

func TestSceneBusyAndRelease(t *testing.T) {
	gate := make(chan struct{})
	r := newRig(t, []step{{wait: gate, chunk: llm.Chunk{Delta: "x"}}})
	id := r.start(t, "s2")
	waitClosed(t, r.prov.started)

	if _, err := r.eng.Start("s2", domain.ModeWriter); !errors.Is(err, domain.ErrSceneBusy) {
		t.Fatalf("got %v", err)
	}
	// Another scene is independent.
	id2, err := r.eng.Start("s9", domain.ModeWriter)
	if err != nil {
		t.Fatal(err)
	}
	if id2 == id {
		t.Fatal("job IDs must be unique")
	}
	close(gate)
	r.finish(t, id)
	r.finish(t, id2)
	r.eng.Wait()
	if _, err := r.eng.Start("s2", domain.ModeWriter); err != nil {
		t.Fatalf("scene must be free after the job: %v", err)
	}
}

func TestSceneIsFreedOnFailure(t *testing.T) {
	r := newRig(t, nil)
	r.src.err = errors.New("boom")
	r.finish(t, r.start(t, "s2"))
	r.eng.Wait()
	r.src.err = nil
	r.prov.steps = textChunks("ok")
	if info := r.finish(t, r.start(t, "s2")); info.Status != domain.JobCompleted {
		t.Fatalf("%+v", info)
	}
}

func TestCancelInAssembling(t *testing.T) {
	r := newRig(t, textChunks("never"))
	r.src.block = true
	id := r.start(t, "s2")
	for r.log.index("load") < 0 {
		time.Sleep(time.Millisecond)
	}
	if err := r.eng.Cancel(id); err != nil {
		t.Fatal(err)
	}
	info := r.finish(t, id)
	r.eng.Wait()
	assertCanceled(t, r, info)
	if r.prov.callCount() != 0 || r.sink.snapshots != 0 {
		t.Fatalf("provider calls %d snapshots %d", r.prov.callCount(), r.sink.snapshots)
	}
}

func assertCanceled(t *testing.T, r *rig, info domain.JobInfo) {
	t.Helper()
	stages, errs, _ := r.lst.snapshot()
	if info.Status != domain.JobCanceled || info.FinishedAt == nil || info.ErrorCode != "" {
		t.Fatalf("info %+v", info)
	}
	if len(errs) != 1 || !errors.Is(errs[0], context.Canceled) {
		t.Fatalf("errs %v", errs)
	}
	if slices.Contains(stages, StageCompleted) {
		t.Fatalf("stages %v", stages)
	}
	if len(r.sink.revisions) != 0 || len(r.sink.usage) != 0 {
		t.Fatalf("a canceled job saved something: %+v", r.sink.revisions)
	}
}

func TestCancelDuringStreamSavesPartialRevision(t *testing.T) {
	never := make(chan struct{})
	steps := append(textChunks("Testo parziale "), step{wait: never, chunk: llm.Chunk{Delta: "mai"}})
	r := newRig(t, steps)
	id := r.start(t, "s2")
	waitClosed(t, r.prov.started)
	for r.log.index("chunk") < 0 { // the first delta went out
		time.Sleep(time.Millisecond)
	}
	if err := r.eng.Cancel(id); err != nil {
		t.Fatal(err)
	}
	info := r.finish(t, id)
	r.eng.Wait()
	stages, errs, _ := r.lst.snapshot()
	if info.Status != domain.JobCanceled || info.ErrorCode != "" || len(errs) != 1 || !errors.Is(errs[0], context.Canceled) ||
		slices.Contains(stages, StageCompleted) {
		t.Fatalf("info %+v stages %v errs %v", info, stages, errs)
	}
	if len(r.sink.revisions) != 1 || len(r.sink.usage) != 0 {
		t.Fatalf("revisions %+v usage %v", r.sink.revisions, r.sink.usage)
	}
	rev := r.sink.revisions[0]
	if rev.active || rev.author != domain.AuthorWriterAI || rev.model != "model-w" || rev.content != "Testo parziale" || rev.ctxErr != nil {
		t.Fatalf("revision %+v", rev)
	}
	if !info.Partial || info.RevisionID != "rev-1" {
		t.Fatalf("info %+v", info)
	}
	if info.SnapshotRevisionID != "snap-1" {
		t.Fatal("the human snapshot was taken before the stream")
	}
	if r.log.index("chunk") > r.log.index("error") {
		t.Fatal("flush must precede the error")
	}
}

func TestCancelBeforeTheFirstDeltaSavesNothing(t *testing.T) {
	never := make(chan struct{})
	r := newRig(t, []step{{wait: never, chunk: llm.Chunk{Delta: "mai"}}})
	id := r.start(t, "s2")
	waitClosed(t, r.prov.started)
	if err := r.eng.Cancel(id); err != nil {
		t.Fatal(err)
	}
	info := r.finish(t, id)
	r.eng.Wait()
	assertCanceled(t, r, info)
	if info.Partial || info.RevisionID != "" {
		t.Fatalf("info %+v", info)
	}
}

func TestPartialDraftOfADeletedSceneIsIgnored(t *testing.T) {
	never := make(chan struct{})
	steps := append(textChunks("Testo "), step{wait: never, chunk: llm.Chunk{Delta: "mai"}})
	r := newRig(t, steps)
	r.sink.createErr = domain.ErrNotFound
	id := r.start(t, "s2")
	waitClosed(t, r.prov.started)
	for r.log.index("chunk") < 0 {
		time.Sleep(time.Millisecond)
	}
	_ = r.eng.Cancel(id)
	info := r.finish(t, id)
	r.eng.Wait()
	if info.Status != domain.JobCanceled || info.Partial || info.RevisionID != "" {
		t.Fatalf("info %+v", info)
	}
}

func TestCancelRightAfterTheStreamEndedKeepsTheText(t *testing.T) {
	r := newRig(t, append(textChunks("Testo completo."), step{chunk: llm.Chunk{FinishReason: "stop"}}))
	var id string
	var idMu sync.Mutex
	idMu.Lock()
	r.prov.afterLast = func() {
		idMu.Lock()
		defer idMu.Unlock()
		_ = r.eng.Cancel(id)
	}
	id = r.start(t, "s2")
	idMu.Unlock()
	info := r.finish(t, id)
	r.eng.Wait()
	if info.Status != domain.JobCompleted || len(r.sink.revisions) != 1 {
		t.Fatalf("info %+v revisions %d", info, len(r.sink.revisions))
	}
	if r.sink.revisions[0].ctxErr != nil {
		t.Fatalf("the final write used the canceled context: %v", r.sink.revisions[0].ctxErr)
	}
	if len(r.sink.usage) != 1 {
		t.Fatal("usage lost")
	}
}

func TestCancelWhenDriverStopsQuietlyIsACancel(t *testing.T) {
	r := newRig(t, nil)
	// A misbehaving driver: it ends the iteration without an error when ctx ends.
	r.res.prov = quietProvider{fakeProvider: r.prov}
	id := r.start(t, "s2")
	waitClosed(t, r.prov.started)
	_ = r.eng.Cancel(id)
	info := r.finish(t, id)
	r.eng.Wait()
	stages, errs, _ := r.lst.snapshot()
	if info.Status != domain.JobCanceled || len(errs) != 1 || !errors.Is(errs[0], context.Canceled) || slices.Contains(stages, StageCompleted) {
		t.Fatalf("info %+v stages %v errs %v", info, stages, errs)
	}
}

type quietProvider struct {
	*fakeProvider
}

func (q quietProvider) Stream(ctx context.Context, _ llm.Request) iter.Seq2[llm.Chunk, error] {
	return func(yield func(llm.Chunk, error) bool) {
		q.once.Do(func() { close(q.started) })
		yield(llm.Chunk{Delta: "partial"}, nil)
		<-ctx.Done()
	}
}

func TestCancelUnknownAndFinishedJobs(t *testing.T) {
	r := newRig(t, textChunks("ok"))
	if err := r.eng.Cancel("nope"); !errors.Is(err, domain.ErrNotFound) {
		t.Fatalf("got %v", err)
	}
	id := r.start(t, "s2")
	r.finish(t, id)
	r.eng.Wait()
	if err := r.eng.Cancel(id); err != nil {
		t.Fatalf("canceling a finished job must be a no-op: %v", err)
	}
	if info, _ := r.eng.Job(id); info.Status != domain.JobCompleted {
		t.Fatalf("a no-op cancel changed the status: %+v", info)
	}
}

func TestShutdownCancelsRunningJobs(t *testing.T) {
	never := make(chan struct{})
	r := newRig(t, []step{{wait: never}})
	id := r.start(t, "s2")
	id2, err := r.eng.Start("s9", domain.ModeWriter)
	if err != nil {
		t.Fatal(err)
	}
	waitClosed(t, r.prov.started)

	done := make(chan struct{})
	go func() { r.eng.Shutdown(); close(done) }()
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("Shutdown did not return")
	}
	for _, j := range []string{id, id2} {
		if info, _ := r.eng.Job(j); info.Status != domain.JobCanceled {
			t.Fatalf("job %s: %+v", j, info)
		}
	}
	if _, err := r.eng.Start("s2", domain.ModeWriter); !errors.Is(err, ErrShutdown) {
		t.Fatalf("got %v", err)
	}
}

func TestCancelAllThenWaitKeepsTheEngineUsable(t *testing.T) {
	never := make(chan struct{})
	r := newRig(t, []step{{wait: never}})
	r.start(t, "s2")
	waitClosed(t, r.prov.started)
	r.eng.CancelAll()
	r.eng.Wait()
	r.prov.steps = textChunks("ok")
	if info := r.finish(t, r.start(t, "s2")); info.Status != domain.JobCompleted {
		t.Fatalf("%+v", info)
	}
}

func TestJobsKeepsOnlyTheLastFinished(t *testing.T) {
	r := newRig(t, textChunks("ok"))
	var first string
	for i := 0; i < MaxFinishedJobs+5; i++ {
		id := r.start(t, "s2")
		if i == 0 {
			first = id
		}
		r.finish(t, id)
		r.eng.Wait()
		r.clk.Advance(time.Millisecond)
	}
	jobs := r.eng.Jobs()
	if len(jobs) != MaxFinishedJobs {
		t.Fatalf("got %d jobs", len(jobs))
	}
	if _, ok := r.eng.Job(first); ok {
		t.Fatal("the oldest job must have been dropped")
	}
	if !jobs[0].StartedAt.After(jobs[len(jobs)-1].StartedAt) {
		t.Fatal("jobs must be listed newest first")
	}
}

func TestJobReportsRunningStage(t *testing.T) {
	gate := make(chan struct{})
	r := newRig(t, []step{{wait: gate, chunk: llm.Chunk{Delta: "x"}}})
	id := r.start(t, "s2")
	waitClosed(t, r.prov.started)
	info, ok := r.eng.Job(id)
	if !ok || info.Status != domain.JobRunning || info.Stage != "writing" || info.FinishedAt != nil || info.SceneID != "s2" || info.Mode != domain.ModeWriter {
		t.Fatalf("%+v", info)
	}
	close(gate)
	r.finish(t, id)
}

func TestNilListenerIsAccepted(t *testing.T) {
	log := &callLog{}
	prov := &fakeProvider{log: log, steps: textChunks("ok")}
	e := New(&fakeSource{log: log, sc: baseContext()}, &fakeSink{log: log},
		&fakeResolver{log: log, prov: prov, profile: domain.RoleProfile{Model: "m", ContextWindow: 100000}}, nil)
	defer e.Shutdown()
	id, err := e.Start("s2", domain.ModeWriter)
	if err != nil {
		t.Fatal(err)
	}
	e.Wait()
	if info, _ := e.Job(id); info.Status != domain.JobCompleted {
		t.Fatalf("%+v", info)
	}
}

type panicSource struct{}

func (panicSource) LoadSceneContext(context.Context, string) (domain.SceneContext, error) {
	panic("kaboom")
}

func (panicSource) ChapterSceneSummaries(context.Context, string) ([]domain.SceneSummary, error) {
	return nil, nil
}

func TestPanicBecomesAFailedJob(t *testing.T) {
	log := &callLog{}
	lst := &listenerRec{log: log}
	e := New(panicSource{}, &fakeSink{log: log}, &fakeResolver{log: log}, lst)
	defer e.Shutdown()
	id, err := e.Start("s2", domain.ModeWriter)
	if err != nil {
		t.Fatal(err)
	}
	e.Wait()
	info, _ := e.Job(id)
	_, errs, _ := lst.snapshot()
	if info.Status != domain.JobFailed || len(errs) != 1 {
		t.Fatalf("%+v %v", info, errs)
	}
	if _, err := e.Start("s2", domain.ModeWriter); errors.Is(err, domain.ErrSceneBusy) {
		t.Fatal("the scene stayed busy after a panic")
	}
	e.Wait()
}

func TestWriterDraftChangedBeforeSnapshotIsRepacked(t *testing.T) {
	r := newRig(t, textChunks("ok"))
	r.src.sc.Draft.ContentMD = "old text"
	changed := false
	r.sink.onSnapshot = func() {
		if !changed {
			changed = true
			r.src.sc.Draft.ContentMD = "new text typed meanwhile"
		}
	}
	info := r.finish(t, r.start(t, "s2"))
	r.eng.Wait()
	if info.Status != domain.JobCompleted {
		t.Fatalf("info: %+v", info)
	}
	if r.src.loads.Load() != 2 {
		t.Fatalf("loads = %d, want 2", r.src.loads.Load())
	}
	req := r.prov.reqs[len(r.prov.reqs)-1]
	if len(req.Messages) < 2 || !strings.Contains(req.Messages[len(req.Messages)-1].Content, "new text typed meanwhile") ||
		strings.Contains(req.Messages[len(req.Messages)-1].Content, "old text") {
		t.Fatalf("the prompt does not carry the snapshotted text: %+v", req.Messages)
	}
}

func TestWriterDraftKeepsChangingFailsWithConflict(t *testing.T) {
	r := newRig(t, textChunks("never"))
	// The author keeps typing: every load and every snapshot sees a new draft.
	r.src.sc.Draft.ContentMD = "v0"
	r.src.onLoad = func(n int) { r.src.sc.Draft.ContentMD = fmt.Sprintf("load%d", n) }
	r.sink.onSnapshot = func() { r.src.sc.Draft.ContentMD += "+snap" }
	info := r.finish(t, r.start(t, "s2"))
	r.eng.Wait()
	_, errs, _ := r.lst.snapshot()
	if info.Status != domain.JobFailed || len(errs) != 1 || !errors.Is(errs[0], domain.ErrDraftConflict) {
		t.Fatalf("info %+v errs %v", info, errs)
	}
	if r.prov.callCount() != 0 || len(r.sink.revisions) != 0 {
		t.Fatalf("provider calls %d revisions %d", r.prov.callCount(), len(r.sink.revisions))
	}
}
