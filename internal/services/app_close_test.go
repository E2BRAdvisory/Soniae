package services

import (
	"context"
	"sync"
	"testing"
	"time"

	"go.uber.org/goleak"
)

type fakeClock struct{ ch chan time.Time }

func newFakeClock() *fakeClock { return &fakeClock{ch: make(chan time.Time, 1)} }

func (c *fakeClock) After(time.Duration) <-chan time.Time { return c.ch }
func (c *fakeClock) fire()                                { c.ch <- time.Now() }

// fakeCloser records the order of the close flow in the shared log.
type fakeCloser struct {
	open bool
	log  *orderLog
}

func (f *fakeCloser) isOpen() bool { return f.open }
func (f *fakeCloser) closeProject() error {
	f.log.add("close")
	return nil
}

type orderLog struct {
	mu    sync.Mutex
	steps []string
}

func (o *orderLog) add(s string) {
	o.mu.Lock()
	o.steps = append(o.steps, s)
	o.mu.Unlock()
}

func (o *orderLog) get() []string {
	o.mu.Lock()
	defer o.mu.Unlock()
	return append([]string(nil), o.steps...)
}

// logEmitter records flush events in the order log and keeps their tokens.
type logEmitter struct {
	log    *orderLog
	tokens chan string
}

func (e *logEmitter) Emit(name string, data any) {
	if name == EventAppFlush {
		e.log.add("flush")
		e.tokens <- data.(AppFlushEvent).Token
	}
}

type gateEnv struct {
	gate  *closeGate
	clk   *fakeClock
	log   *orderLog
	em    *logEmitter
	quits chan struct{}
}

func newGateEnv(open bool) *gateEnv {
	l := &orderLog{}
	e := &gateEnv{
		clk:   newFakeClock(),
		log:   l,
		em:    &logEmitter{log: l, tokens: make(chan string, 4)},
		quits: make(chan struct{}, 4),
	}
	e.gate = newCloseGate(e.em, &fakeCloser{open: open, log: l}, func() {
		l.add("quit")
		e.quits <- struct{}{}
	})
	e.gate.clk = e.clk
	return e
}

func (e *gateEnv) waitQuit(t *testing.T) {
	t.Helper()
	select {
	case <-e.quits:
	case <-time.After(5 * time.Second):
		t.Fatalf("quit never called; steps = %v", e.log.get())
	}
}

func (e *gateEnv) token(t *testing.T) string {
	t.Helper()
	select {
	case tok := <-e.em.tokens:
		return tok
	case <-time.After(5 * time.Second):
		t.Fatal("no soniae:app:flush emitted")
		return ""
	}
}

func wantSteps(t *testing.T, got []string, want ...string) {
	t.Helper()
	if len(got) != len(want) {
		t.Fatalf("steps = %v, want %v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("steps = %v, want %v", got, want)
		}
	}
}

func TestCloseGateConfirmed(t *testing.T) {
	defer goleak.VerifyNone(t, goleak.IgnoreCurrent())
	e := newGateEnv(true)
	if e.gate.Request() {
		t.Fatal("the first attempt must be vetoed")
	}
	e.gate.Confirm(e.token(t), true)
	e.waitQuit(t)
	// Flush first, then the project is closed, then the app quits.
	wantSteps(t, e.log.get(), "flush", "close", "quit")
	if !e.gate.Request() {
		t.Error("after the handshake the close must be allowed (no re-entry)")
	}
}

func TestCloseGateTimeoutProceeds(t *testing.T) {
	defer goleak.VerifyNone(t, goleak.IgnoreCurrent())
	e := newGateEnv(true)
	e.gate.Request()
	_ = e.token(t)
	e.clk.fire() // the frontend never answers
	e.waitQuit(t)
	wantSteps(t, e.log.get(), "flush", "close", "quit")
	if !e.gate.Request() {
		t.Error("close must be allowed after the timeout flow")
	}
}

func TestCloseGateSecondAttemptDuringFlush(t *testing.T) {
	defer goleak.VerifyNone(t, goleak.IgnoreCurrent())
	e := newGateEnv(true)
	e.gate.Request()
	tok := e.token(t)
	// Impatient user: Cmd+Q again and the window button, while waiting.
	if e.gate.Request() {
		t.Fatal("Cmd+Q during the flush must stay vetoed")
	}
	if e.gate.Request() {
		t.Fatal("the window button during the flush must stay vetoed")
	}
	e.gate.Confirm(tok, true)
	e.waitQuit(t)
	wantSteps(t, e.log.get(), "flush", "close", "quit") // one flow only
	select {
	case <-e.em.tokens:
		t.Error("a second flush was emitted")
	default:
	}
}

func TestCloseGateIgnoresWrongAndLateTokens(t *testing.T) {
	defer goleak.VerifyNone(t, goleak.IgnoreCurrent())
	e := newGateEnv(true)
	e.gate.Confirm("early", true) // before any flush
	e.gate.Request()
	tok := e.token(t)
	e.gate.Confirm("", true)
	e.gate.Confirm(tok+"x", true)
	select {
	case <-e.quits:
		t.Fatal("a wrong token confirmed the flush")
	case <-time.After(50 * time.Millisecond):
	}
	e.gate.Confirm(tok, true)
	e.waitQuit(t)
	e.gate.Confirm(tok, true) // duplicate after completion: no panic
}

func TestCloseGateNoProjectSkipsFlush(t *testing.T) {
	defer goleak.VerifyNone(t, goleak.IgnoreCurrent())
	e := newGateEnv(false)
	if e.gate.Request() {
		t.Fatal("the first attempt is still vetoed (quit happens from the flow)")
	}
	e.waitQuit(t)
	wantSteps(t, e.log.get(), "close", "quit")
}

func TestCloseGateDuringRunningJob(t *testing.T) {
	ctx := context.Background()
	defer goleak.VerifyNone(t, goleak.IgnoreCurrent())
	srv := newStreamServer(t, "primo ", "secondo")
	srv.hang = true
	env := newStudioEnv(t, srv)
	id := env.run(t)
	env.em.waitFor(t, "the first chunk", func() bool { return env.em.chunkText(id) != "" })

	l := &orderLog{}
	em := &logEmitter{log: l, tokens: make(chan string, 1)}
	quits := make(chan struct{}, 1)
	gate := newCloseGate(em, env.project, func() { quits <- struct{}{} })
	gate.clk = newFakeClock()

	if gate.Request() {
		t.Fatal("first attempt must be vetoed")
	}
	gate.Confirm(<-em.tokens, true)
	select {
	case <-quits:
	case <-time.After(5 * time.Second):
		t.Fatal("quit never called")
	}
	// The job was canceled and the project is closed.
	ev := errorEvent(t, env.em.waitTerminal(t, id))
	if ev.Code != "canceled" {
		t.Errorf("error event = %+v", ev)
	}
	if env.project.isOpen() {
		t.Error("project still open after the close flow")
	}
	_, err := env.studio.GetJob(ctx, id)
	wantCode(t, err, CodeNoProjectOpen)

	_ = env.studio.ServiceShutdown()
	srv.Close()
}

func (e *gateEnv) waitIdle(t *testing.T) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		e.gate.mu.Lock()
		st := e.gate.state
		e.gate.mu.Unlock()
		if st == gateIdle {
			return
		}
		time.Sleep(time.Millisecond)
	}
	t.Fatal("gate never went back to idle")
}

func TestCloseGateSaveFailedCancelsQuit(t *testing.T) {
	defer goleak.VerifyNone(t, goleak.IgnoreCurrent())
	e := newGateEnv(true)
	e.gate.Request()
	e.gate.Confirm(e.token(t), false)
	e.waitIdle(t)
	select {
	case <-e.quits:
		t.Fatal("quit despite a failed save")
	case <-time.After(50 * time.Millisecond):
	}
	wantSteps(t, e.log.get(), "flush") // the project stays open
	// The author retries: a new flush with a new token, now it saves.
	if e.gate.Request() {
		t.Fatal("the retry must be vetoed until the flush is done")
	}
	e.gate.Confirm(e.token(t), true)
	e.waitQuit(t)
	wantSteps(t, e.log.get(), "flush", "flush", "close", "quit")
}

func TestCloseGateQuitWithoutSaving(t *testing.T) {
	defer goleak.VerifyNone(t, goleak.IgnoreCurrent())
	e := newGateEnv(true)
	e.gate.Request()
	tok := e.token(t)
	e.gate.Confirm(tok, false)
	e.waitIdle(t)
	e.gate.Confirm(tok, true) // late token after the cancel: ignored
	e.gate.QuitWithoutSaving()
	e.waitQuit(t)
	wantSteps(t, e.log.get(), "flush", "close", "quit") // no second flush
	e.gate.QuitWithoutSaving()                          // after done: no-op
	if !e.gate.Request() {
		t.Error("close must be allowed after QuitWithoutSaving")
	}
}

func TestCloseGateQuitWithoutSavingFromIdle(t *testing.T) {
	defer goleak.VerifyNone(t, goleak.IgnoreCurrent())
	e := newGateEnv(true)
	e.gate.QuitWithoutSaving()
	e.waitQuit(t)
	wantSteps(t, e.log.get(), "close", "quit")
}

func TestCloseGateQuitWithoutSavingDuringFlush(t *testing.T) {
	defer goleak.VerifyNone(t, goleak.IgnoreCurrent())
	e := newGateEnv(true)
	e.gate.Request()
	_ = e.token(t)
	e.gate.QuitWithoutSaving()
	e.waitQuit(t)
	wantSteps(t, e.log.get(), "flush", "close", "quit")
}

func TestCloseGateNoProjectIgnoresSaved(t *testing.T) {
	defer goleak.VerifyNone(t, goleak.IgnoreCurrent())
	e := newGateEnv(false)
	e.gate.Request()
	e.waitQuit(t)
	wantSteps(t, e.log.get(), "close", "quit")
}

func TestCloseGateSaveFailedWithRunningJob(t *testing.T) {
	ctx := context.Background()
	defer goleak.VerifyNone(t, goleak.IgnoreCurrent())
	srv := newStreamServer(t, "primo ", "secondo")
	srv.hang = true
	env := newStudioEnv(t, srv)
	id := env.run(t)
	env.em.waitFor(t, "the first chunk", func() bool { return env.em.chunkText(id) != "" })

	l := &orderLog{}
	em := &logEmitter{log: l, tokens: make(chan string, 1)}
	quits := make(chan struct{}, 1)
	gate := newCloseGate(em, env.project, func() { quits <- struct{}{} })
	gate.clk = newFakeClock()

	gate.Request()
	gate.Confirm(<-em.tokens, false)
	time.Sleep(50 * time.Millisecond)
	select {
	case <-quits:
		t.Fatal("quit despite a failed save")
	default:
	}
	// Job still running, project still open.
	if !env.project.isOpen() {
		t.Fatal("project closed despite the canceled quit")
	}
	if _, err := env.studio.GetJob(ctx, id); err != nil {
		t.Errorf("job must survive a canceled quit: %v", err)
	}
	gate.QuitWithoutSaving()
	select {
	case <-quits:
	case <-time.After(5 * time.Second):
		t.Fatal("quit never called")
	}
	ev := errorEvent(t, env.em.waitTerminal(t, id))
	if ev.Code != "canceled" {
		t.Errorf("error event = %+v", ev)
	}
	if env.project.isOpen() {
		t.Error("project still open after QuitWithoutSaving")
	}
	_ = env.studio.ServiceShutdown()
	srv.Close()
}
