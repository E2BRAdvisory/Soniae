package engine

import (
	"sync"
	"time"
)

// BatchInterval is the minimum time between two chunk events of a job (NFR:
// deltas go out in batches every 25 ms, never one event per token).
const BatchInterval = 25 * time.Millisecond

// Batcher coalesces streamed deltas and delivers them to the Listener at most
// once per interval. The first delta after a quiet period goes out at once
// (lowest latency); the following ones are held and sent together when the
// interval has elapsed. Flush delivers whatever is pending synchronously.
// Empty batches are never delivered. It is safe for concurrent use and keeps
// no goroutine: the only deferred work is a clock timer, stopped by Flush.
type Batcher struct {
	clock    Clock
	interval time.Duration
	lst      Listener
	jobID    string
	sceneID  string

	mu        sync.Mutex
	delta     []byte
	reasoning []byte
	last      time.Time
	sent      bool
	timer     Timer
	gen       uint64 // invalidates a timer callback that lost the race with Flush
}

// NewBatcher returns a Batcher that delivers to lst for the given job. A
// non-positive interval means BatchInterval.
func NewBatcher(clock Clock, interval time.Duration, lst Listener, jobID, sceneID string) *Batcher {
	if interval <= 0 {
		interval = BatchInterval
	}
	return &Batcher{clock: clock, interval: interval, lst: lst, jobID: jobID, sceneID: sceneID}
}

// Add queues a delta and a reasoning delta (either may be empty).
func (b *Batcher) Add(delta, reasoning string) {
	if delta == "" && reasoning == "" {
		return
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	b.delta = append(b.delta, delta...)
	b.reasoning = append(b.reasoning, reasoning...)
	if b.timer != nil {
		return // a delivery is already scheduled
	}
	wait := time.Duration(0)
	if b.sent {
		wait = b.interval - b.clock.Now().Sub(b.last)
	}
	if wait <= 0 {
		b.emitLocked()
		return
	}
	gen := b.gen
	b.timer = b.clock.AfterFunc(wait, func() { b.fire(gen) })
}

func (b *Batcher) fire(gen uint64) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if gen != b.gen {
		return
	}
	b.timer = nil
	b.emitLocked()
}

// Flush delivers the pending text synchronously and cancels the scheduled
// delivery. Call it before the completed stage and when the job fails or is
// canceled.
func (b *Batcher) Flush() {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.gen++
	if b.timer != nil {
		b.timer.Stop()
		b.timer = nil
	}
	b.emitLocked()
}

// emitLocked delivers the pending text, if any. The Listener is called with
// the lock held so batches reach it in order.
func (b *Batcher) emitLocked() {
	if len(b.delta) == 0 && len(b.reasoning) == 0 {
		return
	}
	d, r := string(b.delta), string(b.reasoning)
	b.delta, b.reasoning = b.delta[:0], b.reasoning[:0]
	b.last = b.clock.Now()
	b.sent = true
	b.lst.Chunk(b.jobID, b.sceneID, d, r)
}
