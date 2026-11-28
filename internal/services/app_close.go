package services

import (
	"crypto/rand"
	"encoding/hex"
	"log/slog"
	"sync"
	"time"
)

// flushTimeout is how long the close handshake waits for the frontend to
// confirm that it has saved its pending state.
const flushTimeout = 3 * time.Second

// clock is the time source of closeGate; tests inject a fake.
type clock interface {
	After(d time.Duration) <-chan time.Time
}

type realClock struct{}

func (realClock) After(d time.Duration) <-chan time.Time { return time.After(d) }

// projectCloser is the part of ProjectService the close flow needs.
// closeProject cancels the running jobs and checkpoints the file (ADR 0002).
type projectCloser interface {
	isOpen() bool
	closeProject() error
}

type gateState int

const (
	gateIdle gateState = iota
	gateFlushing
	gateDone
)

// closeGate is the quit handshake. The first attempt to close the main
// window or quit the app is vetoed: the gate asks the frontend to flush
// (soniae:app:flush {token}) and waits for AppService.FlushDone(token, saved)
// for at most flushTimeout. If the frontend saved, the gate closes the project
// (jobs are canceled and the file is checkpointed) and really quits. If it
// reports saved=false the exit is canceled and the gate goes back to idle: the
// window stays open and the author chooses between retrying and
// AppService.QuitWithoutSaving. A frontend that does not answer in time is
// treated as gone and the app quits (with a warning). Further attempts while
// the flow runs are vetoed without starting a second one; once it is done
// every attempt is allowed, so quit never re-enters the flow.
//
// Request never blocks: Wails calls it on the main thread (Cmd+Q) or from the
// window event loop, and the WebView needs those to deliver FlushDone.
type closeGate struct {
	em      Emitter
	proj    projectCloser
	quit    func()
	clk     clock
	timeout time.Duration

	mu    sync.Mutex
	state gateState
	token string
	ack   chan bool // receives the "saved" answer of the awaited token
}

func newCloseGate(em Emitter, proj projectCloser, quit func()) *closeGate {
	return &closeGate{em: em, proj: proj, quit: quit, clk: realClock{}, timeout: flushTimeout}
}

// Request reports whether the close may proceed now. When it does not, the
// flow is running (or was just started) and will call quit when done.
func (g *closeGate) Request() bool {
	g.mu.Lock()
	switch g.state {
	case gateDone:
		g.mu.Unlock()
		return true
	case gateFlushing:
		g.mu.Unlock()
		return false
	}
	g.state = gateFlushing
	g.mu.Unlock()
	go g.run(true)
	return false
}

// Confirm is the frontend's answer to soniae:app:flush. A token that is not
// the one awaited (stale, late after the timeout, or wrong) is ignored.
func (g *closeGate) Confirm(token string, saved bool) {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.state != gateFlushing || g.ack == nil || token == "" || token != g.token {
		return
	}
	g.ack <- saved // buffered (1) and nilled below: never blocks, never twice
	g.ack = nil
}

// QuitWithoutSaving is the author's explicit choice to leave with unsaved
// changes: the project is closed (checkpoint, jobs canceled) and the app
// quits without asking the frontend to flush again. While a flush is already
// waiting for the frontend it stops waiting and proceeds.
func (g *closeGate) QuitWithoutSaving() {
	g.mu.Lock()
	switch g.state {
	case gateDone:
		g.mu.Unlock()
		return
	case gateFlushing:
		if g.ack != nil {
			g.ack <- true
			g.ack = nil
		}
		g.mu.Unlock()
		return
	}
	g.state = gateFlushing
	g.mu.Unlock()
	go g.run(false)
}

func (g *closeGate) run(withFlush bool) {
	// Without an open project the frontend has nothing to save.
	if withFlush && g.proj.isOpen() && !g.flush() {
		g.mu.Lock()
		g.state = gateIdle
		g.mu.Unlock()
		return
	}
	if err := g.proj.closeProject(); err != nil {
		// Quitting anyway: the data is committed, only the WAL checkpoint
		// is missing and SQLite recovers it at the next open.
		slog.Warn("closing the project on quit", "err", err)
	}
	g.mu.Lock()
	g.state = gateDone
	g.mu.Unlock()
	g.quit()
}

// flush asks the frontend to save and reports whether the exit may go on:
// false only when the frontend answered that it could not save.
func (g *closeGate) flush() bool {
	token := newToken()
	ack := make(chan bool, 1)
	g.mu.Lock()
	g.token, g.ack = token, ack
	g.mu.Unlock()

	g.em.Emit(EventAppFlush, AppFlushEvent{Token: token})
	saved := true
	select {
	case saved = <-ack:
		if !saved {
			slog.Info("frontend could not save its pending state, quit canceled")
		}
	case <-g.clk.After(g.timeout):
		slog.Warn("frontend did not confirm the flush in time, closing anyway", "timeout", g.timeout)
	}

	g.mu.Lock()
	g.token, g.ack = "", nil
	g.mu.Unlock()
	return saved
}

func newToken() string {
	b := make([]byte, 8)
	if _, err := rand.Read(b); err != nil {
		return time.Now().Format("20060102150405.000000000")
	}
	return hex.EncodeToString(b)
}
