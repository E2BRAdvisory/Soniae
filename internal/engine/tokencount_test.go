package engine

import (
	"context"
	"errors"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/efremropelato/soniae/internal/domain"
	"github.com/efremropelato/soniae/internal/llm"
)

// countingProvider is a fakeProvider that implements llm.TokenCounter.
type countingProvider struct {
	*fakeProvider
	// count decides the answer for a request.
	count func(req llm.Request) (int, error)

	mu    sync.Mutex
	reqs_ []llm.Request
}

func (p *countingProvider) CountTokens(ctx context.Context, req llm.Request) (int, error) {
	p.mu.Lock()
	p.reqs_ = append(p.reqs_, req)
	p.mu.Unlock()
	return p.count(req)
}

func (p *countingProvider) counted() []llm.Request {
	p.mu.Lock()
	defer p.mu.Unlock()
	return slices.Clone(p.reqs_)
}

// withCounter makes the rig's provider a token counter.
func (r *rig) withCounter(count func(req llm.Request) (int, error)) *countingProvider {
	cp := &countingProvider{fakeProvider: r.prov, count: count}
	r.res.prov = cp
	return cp
}

func fixed(n int) func(llm.Request) (int, error) {
	return func(llm.Request) (int, error) { return n, nil }
}

func TestPromptMessages(t *testing.T) {
	m := Prompt{System: "s", Stable: "b", User: "u"}.Messages()
	if len(m) != 3 || m[0].Role != llm.RoleSystem || m[1].Role != llm.RoleUser || !m[1].CacheBreakpoint ||
		m[2].Role != llm.RoleUser || m[2].CacheBreakpoint || m[1].Content != "b" || m[2].Content != "u" {
		t.Fatalf("%+v", m)
	}
	m = Prompt{System: "s", User: "u"}.Messages()
	if len(m) != 2 || m[1].CacheBreakpoint {
		t.Fatalf("no stable part, no message: %+v", m)
	}
}

// The prefix of the cache must be identical in every call of a job, whatever
// the rest of the prompt does.
func TestAutoRefineKeepsTheCachePrefix(t *testing.T) {
	r := newReviewRig(t,
		[][]step{oneStream("Prima stesura."), oneStream("Seconda stesura.")},
		[]jsonStep{{raw: reportJSON(4, nil)}, {raw: reportJSON(9, nil)}})
	r.finish(t, r.startMode(t, domain.ModeAutoRefine))
	r.eng.Wait()

	prefix := func(reqs []llm.Request) {
		t.Helper()
		if len(reqs) != 2 {
			t.Fatalf("%d calls, want 2", len(reqs))
		}
		a, b := reqs[0].Messages, reqs[1].Messages
		// [custom system prompt,] system, stable, variable.
		n := len(a)
		if n < 3 || len(b) != n {
			t.Fatalf("messages: %d and %d", n, len(b))
		}
		if !slices.Equal(a[:n-1], b[:n-1]) || !a[n-2].CacheBreakpoint || !strings.Contains(a[n-2].Content, "<scheda") {
			t.Fatalf("the cacheable prefix changed between the calls:\n%+v\n%+v", a[:n-1], b[:n-1])
		}
		if a[n-1].Content == b[n-1].Content {
			t.Fatal("the variable part must differ between the calls")
		}
	}
	prefix(r.prov.reqs)
	prefix(r.prov.jsonReqs)
}

func TestCountTokensWithinBudgetKeepsThePrompt(t *testing.T) {
	r := newRig(t, oneStream("Testo."))
	cp := r.withCounter(fixed(321))
	r.finish(t, r.start(t, "s2"))
	r.eng.Wait()

	got := cp.counted()
	if len(got) != 1 {
		t.Fatalf("%d counts, want 1", len(got))
	}
	// The count sees exactly the payload that is streamed.
	if !slices.Equal(got[0].Messages, r.prov.reqs[0].Messages) || got[0].Model != "model-w" {
		t.Fatalf("counted %+v, streamed %+v", got[0].Messages, r.prov.reqs[0].Messages)
	}
	// With no usage from the provider the counted size is the tokens in.
	if len(r.sink.usage) != 1 || r.sink.usage[0].TokensIn != 321 {
		t.Fatalf("usage %+v", r.sink.usage)
	}
}

func TestPackCountedRepacksOnceWithASmallerBudget(t *testing.T) {
	sc := baseContext()
	full, rep, err := Pack(sc, profile(100000, 1000))
	if err != nil || !strings.Contains(full.User, "Anna lascia il villaggio.") || rep.Trimmed() {
		t.Fatalf("setup: %v %+v", err, rep)
	}
	// A window whose budget leaves 20 tokens of slack over the whole prompt.
	budget := rep.PromptTokens + 20
	p := profile(budget+1000, 1000)
	r := newRig(t, nil)

	var n int
	cp := &countingProvider{fakeProvider: r.prov, count: func(llm.Request) (int, error) { n++; return budget + 30, nil }}
	prompt, rep2, err := r.eng.packCounted(context.Background(), cp, sc, p, nil)
	if err != nil {
		t.Fatal(err)
	}
	if n != 1 {
		t.Fatalf("%d counts, want exactly one (the repack is not counted again)", n)
	}
	if !rep2.Repacked || rep2.CountedTokens != budget+30 || rep2.BudgetTokens != budget {
		t.Fatalf("report %+v", rep2)
	}
	if !rep2.Trimmed() || strings.Contains(prompt.User, "Anna lascia il villaggio.") || rep2.Excluded[0].Kind != ExcludedSummary {
		t.Fatalf("the oldest summary must go first: %+v\n%s", rep2.Excluded, prompt.User)
	}
	if prompt.Stable != full.Stable {
		t.Fatal("the Bible cards are never cut")
	}
	if rep2.Tokens() != budget+30 {
		t.Fatalf("Tokens() %d", rep2.Tokens())
	}
}

func TestPackCountedIgnoresACountThatFails(t *testing.T) {
	r := newRig(t, oneStream("Testo."))
	cp := r.withCounter(func(llm.Request) (int, error) { return 0, errors.New("count endpoint down") })
	info := r.finish(t, r.start(t, "s2"))
	r.eng.Wait()
	if info.Status != domain.JobCompleted || len(cp.counted()) != 1 {
		t.Fatalf("info %+v counts %d", info, len(cp.counted()))
	}
	// The estimate is used: nothing was counted.
	if len(r.sink.usage) != 1 || r.sink.usage[0].TokensIn <= 0 {
		t.Fatalf("usage %+v", r.sink.usage)
	}
}

func TestPackCountedTimesOut(t *testing.T) {
	old := countTimeout
	countTimeout = 20 * time.Millisecond
	t.Cleanup(func() { countTimeout = old })

	r := newRig(t, oneStream("Testo."))
	r.withCounter(func(llm.Request) (int, error) { time.Sleep(200 * time.Millisecond); return 0, context.DeadlineExceeded })
	info := r.finish(t, r.start(t, "s2"))
	r.eng.Wait()
	if info.Status != domain.JobCompleted {
		t.Fatalf("a slow counter must not fail the job: %+v", info)
	}
}

func TestCountTokensOverTheBudgetThatCannotBeCutIsContextOverflow(t *testing.T) {
	r := newRig(t, oneStream("Testo."))
	r.withCounter(fixed(10_000_000))
	info := r.finish(t, r.start(t, "s2"))
	r.eng.Wait()
	_, errs, _ := r.lst.snapshot()
	if info.Status != domain.JobFailed || len(errs) != 1 || !errors.Is(errs[0], domain.ErrContextOverflow) {
		t.Fatalf("info %+v errs %v", info, errs)
	}
	if r.prov.callCount() != 0 || r.sink.snapshots != 0 {
		t.Fatalf("no model call and no snapshot expected: calls %d snapshots %d", r.prov.callCount(), r.sink.snapshots)
	}
}

func TestReviewerCountOverTheWindowIsContextOverflow(t *testing.T) {
	r := newReviewRig(t, [][]step{oneStream("Testo.")}, []jsonStep{{raw: reportJSON(9, nil)}})
	r.withCounter(func(req llm.Request) (int, error) {
		if req.Model == "model-r" {
			return 99_600, nil // window 100000 minus the 500 of output reserve
		}
		return 100, nil
	})
	info := r.finish(t, r.startMode(t, domain.ModeWriterReview))
	r.eng.Wait()
	_, errs, _ := r.lst.snapshot()
	if info.Status != domain.JobFailed || len(errs) != 1 || !errors.Is(errs[0], domain.ErrContextOverflow) {
		t.Fatalf("info %+v errs %v", info, errs)
	}
	if len(r.prov.jsonReqs) != 0 || len(r.sink.reviews) != 0 {
		t.Fatal("the Reviewer must not be called")
	}
}

func TestReviewerCountWithinTheWindowProceeds(t *testing.T) {
	r := newReviewRig(t, [][]step{oneStream("Testo.")}, []jsonStep{{raw: reportJSON(9, nil)}})
	r.withCounter(fixed(99_500))
	info := r.finish(t, r.startMode(t, domain.ModeWriterReview))
	r.eng.Wait()
	if info.Status != domain.JobCompleted || len(r.sink.reviews) != 1 {
		t.Fatalf("info %+v", info)
	}
}

func TestSummarizerCountOverTheWindowIsContextOverflow(t *testing.T) {
	r := newSummaryRig(t, []jsonStep{{raw: summaryJSON("x")}})
	r.withCounter(fixed(100_000))
	res, err := r.eng.Approve(context.Background(), "s2", "rev-9")
	if err != nil {
		t.Fatal(err)
	}
	info := r.finish(t, res.JobID)
	r.eng.Wait()
	_, errs, _ := r.lst.snapshot()
	if info.Status != domain.JobFailed || len(errs) != 1 || !errors.Is(errs[0], domain.ErrContextOverflow) || len(r.prov.jsonReqs) != 0 {
		t.Fatalf("info %+v errs %v", info, errs)
	}
}

func TestUsageIsReportedToTheListener(t *testing.T) {
	r := newReviewRig(t, [][]step{
		append(textChunks("Testo."), step{chunk: llm.Chunk{FinishReason: "stop", Usage: &llm.Usage{InputTokens: 500, OutputTokens: 40, CachedTokens: 300, CacheWriteTokens: 120}}}),
	}, []jsonStep{{raw: reportJSON(9, nil), usage: llm.Usage{InputTokens: 700, OutputTokens: 90, CacheWriteTokens: 50}}})
	r.res.profile.ProviderID = "prov-w"
	r.res.reviewer.ProviderID = "prov-r"
	r.prov.afterLast = func() { r.clk.Advance(120 * time.Millisecond) }
	r.finish(t, r.startMode(t, domain.ModeWriterReview))
	r.eng.Wait()

	got := r.lst.usages
	if len(got) != 2 || len(r.sink.usage) != 2 {
		t.Fatalf("listener %d, sink %d, want 2 each", len(got), len(r.sink.usage))
	}
	w, rv := got[0], got[1]
	if w.Role != domain.RoleWriter || w.ProviderID != "prov-w" || w.Model != "model-w" || w.TokensIn != 500 || w.TokensCached != 300 || w.CacheWriteTokens != 120 || w.DurationMs != 120 {
		t.Fatalf("writer usage %+v", w)
	}
	if rv.Role != domain.RoleReviewer || rv.ProviderID != "prov-r" || rv.CacheWriteTokens != 50 || rv.TokensIn != 700 {
		t.Fatalf("reviewer usage %+v", rv)
	}
	if !slices.Equal(got, r.sink.usage) {
		t.Fatalf("the listener must get what the sink got:\n%+v\n%+v", got, r.sink.usage)
	}
	// The usage is reported after it is saved.
	if r.log.index("usage") >= r.log.index("lst-usage") {
		t.Fatalf("order: %v", r.log.get())
	}
}

func TestUsageIsReportedEvenWhenSavingItFails(t *testing.T) {
	r := newRig(t, oneStream("Testo."))
	r.sink.usageErr = errors.New("disk full")
	info := r.finish(t, r.start(t, "s2"))
	r.eng.Wait()
	if info.Status != domain.JobCompleted || len(r.lst.usages) != 1 {
		t.Fatalf("info %+v usages %d", info, len(r.lst.usages))
	}
}

// The count includes the custom system prompt, which BudgetTokens already has
// subtracted: a payload that fits the window must not be repacked.
func TestPackCountedDoesNotSubtractTheCustomSystemPromptTwice(t *testing.T) {
	sc := baseContext()
	p := profile(100000, 1000)
	p.SystemPrompt = strings.Repeat("Scrivi in modo sobrio. ", 40)
	r := newRig(t, nil)

	room := p.ContextWindow - p.MaxOutputTokens
	cp := &countingProvider{fakeProvider: r.prov, count: fixed(room)}
	_, rep, err := r.eng.packCounted(context.Background(), cp, sc, p, nil)
	if err != nil {
		t.Fatal(err)
	}
	if rep.CustomSystemTokens == 0 || rep.Repacked || rep.CountedTokens != room {
		t.Fatalf("a payload that fits the window must be kept: %+v", rep)
	}

	// One token over the room is repacked, with the excess on the same reference.
	cp = &countingProvider{fakeProvider: r.prov, count: fixed(room + 1)}
	_, rep, err = r.eng.packCounted(context.Background(), cp, sc, p, nil)
	if err != nil || !rep.Repacked {
		t.Fatalf("%v %+v", err, rep)
	}
}
