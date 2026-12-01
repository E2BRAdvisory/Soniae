package engine

import (
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/efremropelato/soniae/internal/domain"
)

type chunkEvt struct{ delta, reasoning string }

type chunkRec struct {
	mu   sync.Mutex
	evts []chunkEvt
}

func (r *chunkRec) Stage(string, string, Stage, int)                   {}
func (r *chunkRec) Error(string, string, error)                        {}
func (r *chunkRec) Usage(domain.UsageRecord)                           {}
func (r *chunkRec) Report(string, string, string, domain.ReviewReport) {}
func (r *chunkRec) Chunk(_, _, d, rs string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.evts = append(r.evts, chunkEvt{d, rs})
}

func (r *chunkRec) get() []chunkEvt {
	r.mu.Lock()
	defer r.mu.Unlock()
	return append([]chunkEvt(nil), r.evts...)
}

func TestBatcherFirstDeltaIsImmediateThenCoalesced(t *testing.T) {
	clk, rec := newFakeClock(), &chunkRec{}
	b := NewBatcher(clk, 0, rec, "j", "s")

	b.Add("a", "")
	if got := rec.get(); len(got) != 1 || got[0].delta != "a" {
		t.Fatalf("first delta not delivered at once: %+v", got)
	}
	for _, d := range []string{"b", "c", "d"} {
		b.Add(d, "")
	}
	if n := len(rec.get()); n != 1 {
		t.Fatalf("deltas inside the interval must be held, got %d events", n)
	}
	clk.Advance(24 * time.Millisecond)
	if n := len(rec.get()); n != 1 {
		t.Fatalf("delivered before 25 ms: %d events", n)
	}
	clk.Advance(1 * time.Millisecond)
	got := rec.get()
	if len(got) != 2 || got[1].delta != "bcd" {
		t.Fatalf("want one coalesced batch bcd, got %+v", got)
	}
}

func TestBatcherNeverMoreThanOneEventPerInterval(t *testing.T) {
	clk, rec := newFakeClock(), &chunkRec{}
	b := NewBatcher(clk, BatchInterval, rec, "j", "s")
	// 1000 tokens, one per millisecond: at most one event every 25 ms.
	var want strings.Builder
	for i := 0; i < 1000; i++ {
		b.Add("x", "")
		want.WriteString("x")
		clk.Advance(time.Millisecond)
	}
	b.Flush()
	evts := rec.get()
	if len(evts) > 1000/25+2 {
		t.Fatalf("too many events: %d", len(evts))
	}
	var got strings.Builder
	for _, e := range evts {
		got.WriteString(e.delta)
	}
	if got.String() != want.String() {
		t.Fatalf("text lost or reordered: %d vs %d bytes", got.Len(), want.Len())
	}
}

func TestBatcherReasoningTravelsSeparately(t *testing.T) {
	clk, rec := newFakeClock(), &chunkRec{}
	b := NewBatcher(clk, 0, rec, "j", "s")
	b.Add("", "think ")
	b.Add("", "more")
	b.Add("text", "")
	b.Flush()
	evts := rec.get()
	var d, r string
	for _, e := range evts {
		d += e.delta
		r += e.reasoning
	}
	if d != "text" || r != "think more" {
		t.Fatalf("delta=%q reasoning=%q", d, r)
	}
}

func TestBatcherFlushIsSynchronousAndCancelsTimer(t *testing.T) {
	clk, rec := newFakeClock(), &chunkRec{}
	b := NewBatcher(clk, 0, rec, "j", "s")
	b.Add("a", "")
	b.Add("b", "")
	if clk.pending() != 1 {
		t.Fatalf("expected one scheduled delivery, got %d", clk.pending())
	}
	b.Flush()
	if got := rec.get(); len(got) != 2 || got[1].delta != "b" {
		t.Fatalf("flush did not deliver synchronously: %+v", got)
	}
	if clk.pending() != 0 {
		t.Fatal("flush left a timer behind")
	}
	clk.Advance(time.Second)
	if n := len(rec.get()); n != 2 {
		t.Fatalf("stale timer delivered: %d events", n)
	}
}

func TestBatcherNoEmptyEvents(t *testing.T) {
	clk, rec := newFakeClock(), &chunkRec{}
	b := NewBatcher(clk, 0, rec, "j", "s")
	b.Add("", "")
	b.Flush()
	b.Flush()
	b.Add("a", "")
	b.Flush()
	clk.Advance(time.Second)
	got := rec.get()
	if len(got) != 1 || got[0].delta != "a" {
		t.Fatalf("got %+v", got)
	}
}

func TestBatcherConcurrentAdds(t *testing.T) {
	rec := &chunkRec{}
	b := NewBatcher(realClock{}, time.Millisecond, rec, "j", "s")
	var wg sync.WaitGroup
	for g := 0; g < 8; g++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := 0; i < 200; i++ {
				b.Add("x", "y")
			}
		}()
	}
	wg.Wait()
	b.Flush()
	var d, r int
	for _, e := range rec.get() {
		d += len(e.delta)
		r += len(e.reasoning)
	}
	if d != 1600 || r != 1600 {
		t.Fatalf("lost data: %d/%d", d, r)
	}
}
