package services

import (
	"context"
	"errors"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/efremropelato/soniae/internal/domain"
)

type fakeEvent struct {
	name string
	data any
}

type fakeEmitter struct {
	mu     sync.Mutex
	events []fakeEvent
}

func (f *fakeEmitter) Emit(name string, data any) {
	f.mu.Lock()
	f.events = append(f.events, fakeEvent{name, data})
	f.mu.Unlock()
}

func (f *fakeEmitter) snapshot() []fakeEvent {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]fakeEvent(nil), f.events...)
}

func newTestStudio(t *testing.T, chunk time.Duration) (*StudioService, *fakeEmitter) {
	t.Helper()
	em := &fakeEmitter{}
	s := NewStudioService(em)
	s.chunkInterval, s.stageDelay = chunk, chunk
	t.Cleanup(func() { _ = s.ServiceShutdown() })
	return s, em
}

func TestRunScenePipelineEventSequence(t *testing.T) {
	s, em := newTestStudio(t, time.Millisecond)
	ctx := context.Background()

	id, err := s.RunScenePipeline(ctx, "scene-1", domain.ModeWriter)
	if err != nil || id == "" {
		t.Fatalf("RunScenePipeline = %q, %v", id, err)
	}
	s.wait()

	var stages []PipelineStage
	var text strings.Builder
	for _, e := range em.snapshot() {
		switch p := e.data.(type) {
		case PipelineStageEvent:
			if e.name != EventPipelineStage || p.JobID != id || p.SceneID != "scene-1" {
				t.Errorf("bad stage event %q %+v", e.name, p)
			}
			stages = append(stages, p.Stage)
		case WriterChunkEvent:
			if e.name != EventWriterChunk || p.JobID != id {
				t.Errorf("bad chunk event %q %+v", e.name, p)
			}
			text.WriteString(p.Delta)
		default:
			t.Errorf("unexpected event %q %T", e.name, e.data)
		}
	}
	want := []PipelineStage{StageAssembling, StageWriting, StageCompleted}
	if len(stages) != len(want) {
		t.Fatalf("stages = %v, want %v", stages, want)
	}
	for i := range want {
		if stages[i] != want[i] {
			t.Fatalf("stages = %v, want %v", stages, want)
		}
	}
	if !strings.Contains(text.String(), "L'alba") {
		t.Errorf("streamed text = %q", text.String())
	}
	// The last event is the terminal one, and the job is already gone.
	evs := em.snapshot()
	if last, ok := evs[len(evs)-1].data.(PipelineStageEvent); !ok || last.Stage != StageCompleted {
		t.Errorf("last event = %+v", evs[len(evs)-1])
	}
	if jobs, _ := s.ListJobs(ctx); len(jobs) != 0 {
		t.Errorf("jobs after completion = %v", jobs)
	}
}

func TestRunScenePipelineRejectsBadInput(t *testing.T) {
	s, _ := newTestStudio(t, time.Millisecond)
	ctx := context.Background()
	if _, err := s.RunScenePipeline(ctx, "", domain.ModeWriter); !errors.Is(err, domain.ErrInvalidInput) {
		t.Errorf("empty scene: %v", err)
	}
	if _, err := s.RunScenePipeline(ctx, "s", "nope"); !errors.Is(err, domain.ErrInvalidInput) {
		t.Errorf("bad mode: %v", err)
	}
}

func TestCancelJobEmitsCancelled(t *testing.T) {
	s, em := newTestStudio(t, 50*time.Millisecond)
	ctx := context.Background()

	id, err := s.RunScenePipeline(ctx, "scene-1", domain.ModeAutoRefine)
	if err != nil {
		t.Fatal(err)
	}
	jobs, _ := s.ListJobs(ctx)
	if len(jobs) != 1 || jobs[0].JobID != id || jobs[0].Mode != domain.ModeAutoRefine || jobs[0].SceneID != "scene-1" {
		t.Fatalf("ListJobs = %+v", jobs)
	}
	if err := s.CancelJob(ctx, id); err != nil {
		t.Fatal(err)
	}
	s.wait()

	evs := em.snapshot()
	last, ok := evs[len(evs)-1].data.(PipelineErrorEvent)
	if !ok || last.Code != "canceled" || last.JobID != id || evs[len(evs)-1].name != EventPipelineError {
		t.Fatalf("last event = %+v", evs[len(evs)-1])
	}
	for _, e := range evs {
		if st, ok := e.data.(PipelineStageEvent); ok && st.Stage == StageCompleted {
			t.Error("cancelled job must not complete")
		}
	}
	if jobs, _ := s.ListJobs(ctx); len(jobs) != 0 {
		t.Errorf("jobs after cancel = %v", jobs)
	}
	if err := s.CancelJob(ctx, id); !errors.Is(err, domain.ErrNotFound) {
		t.Errorf("second cancel: %v", err)
	}
}

func TestServiceShutdownStopsJobs(t *testing.T) {
	s, _ := newTestStudio(t, time.Second)
	ctx := context.Background()
	for range 3 {
		if _, err := s.RunScenePipeline(ctx, "s", domain.ModeWriter); err != nil {
			t.Fatal(err)
		}
	}
	if err := s.ServiceShutdown(); err != nil {
		t.Fatal(err)
	}
	if jobs, _ := s.ListJobs(ctx); len(jobs) != 0 {
		t.Errorf("jobs after shutdown = %v", jobs)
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

func TestStudioWithoutEmitterDoesNotPanic(t *testing.T) {
	s := NewStudioService(nil)
	s.chunkInterval, s.stageDelay = time.Millisecond, time.Millisecond
	if _, err := s.RunScenePipeline(context.Background(), "s", domain.ModeWriter); err != nil {
		t.Fatal(err)
	}
	s.wait()
}

func TestStudioErrorsCarryCodes(t *testing.T) {
	s, _ := newTestStudio(t, time.Millisecond)
	ctx := context.Background()
	_, err := s.RunScenePipeline(ctx, "", domain.ModeAutoRefine)
	wantCode(t, err, CodeInvalidInput)
	wantCode(t, s.CancelJob(ctx, "nope"), CodeNotFound)
	if string(CodeCanceled) != "canceled" {
		t.Errorf("CodeCanceled = %q", CodeCanceled)
	}
}
