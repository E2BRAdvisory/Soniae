package llm

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
)

func reasoningEvent(s string) string {
	return sseData(`{"choices":[{"delta":{"reasoning":"` + s + `"}}]}`)
}

func finishEvent(why string) string {
	return sseData(`{"choices":[{"delta":{},"finish_reason":"` + why + `"}]}`)
}

const errEffort = `{"error":{"message":"Unsupported value: 'reasoning_effort' does not support 'none' with this model.","type":"invalid_request_error","param":"reasoning_effort","code":"unsupported_value"}}`

func TestStreamAdaptsReasoningEffortOnce(t *testing.T) {
	var (
		bodies []map[string]any
		mu     sync.Mutex
	)
	srv := pickyServer(map[string]string{"reasoning_effort": errEffort}, &bodies, &mu)
	defer srv.Close()
	c, closeIdle := newTestClient(srv, "")
	defer closeIdle()
	req := simpleReq
	req.ReasoningEffort = "none"
	for i := 0; i < 2; i++ {
		if got := collect(context.Background(), c, req); got.err != nil || got.text != "ok" {
			t.Fatalf("call %d: %+v", i, got)
		}
	}
	if len(bodies) != 3 {
		t.Fatalf("%d requests, want 3 (one rejected, then cached adaptation)", len(bodies))
	}
	for _, b := range bodies[1:] {
		if _, has := b["reasoning_effort"]; has {
			t.Errorf("reasoning_effort still sent: %v", b)
		}
	}
	other := req
	other.Model = "other"
	collect(context.Background(), c, other)
	if len(bodies) != 5 {
		t.Errorf("%d requests, want 5 (adaptation is per model)", len(bodies))
	}
}

func TestGenerateJSONAdaptsReasoningEffort(t *testing.T) {
	var (
		bodies []map[string]any
		mu     sync.Mutex
	)
	srv := pickyServer(map[string]string{"reasoning_effort": errEffort}, &bodies, &mu)
	defer srv.Close()
	c, closeIdle := newTestClient(srv, "")
	defer closeIdle()
	req := simpleReq
	req.ReasoningEffort = "low"
	_, _, _ = c.GenerateJSON(context.Background(), req, testSchema)
	if len(bodies) < 2 {
		t.Fatalf("bodies = %v", bodies)
	}
	if _, has := bodies[1]["reasoning_effort"]; has {
		t.Errorf("not adapted: %v", bodies[1])
	}
}

func TestRejectsReasoningEffortIsSpecific(t *testing.T) {
	mk := func(msg string) error { return &APIError{Kind: ErrBadRequest, Status: 400, Message: msg} }
	if !rejectsReasoningEffort(mk("invalid reasoning effort: none")) || !rejectsReasoningEffort(mk("reasoning_effort: unknown field")) {
		t.Error("expected a rejection")
	}
	if rejectsReasoningEffort(mk("temperature is not supported")) || rejectsReasoningEffort(&APIError{Kind: ErrUnavailable, Status: 500, Message: "reasoning_effort invalid"}) {
		t.Error("unrelated errors must not trigger the adaptation")
	}
}

func TestStreamReasoningExhausted(t *testing.T) {
	stream := reasoningEvent("hmm ") + reasoningEvent("hmm") + finishEvent("length") + "data: [DONE]\n\n"
	srv := httptest.NewServer(serveSSE(stream))
	defer srv.Close()
	c, closeIdle := newTestClient(srv, "")
	defer closeIdle()
	got := collect(context.Background(), c, simpleReq)
	if !errors.Is(got.err, ErrReasoningExhausted) || got.text != "" {
		t.Fatalf("err = %v text=%q", got.err, got.text)
	}
	if !strings.Contains(got.err.Error(), "MaxOutputTokens") {
		t.Errorf("message not actionable: %v", got.err)
	}
}

func TestStreamReasoningExhaustedPlainCompletion(t *testing.T) {
	srv := httptest.NewServer(serveBody("application/json", `{"choices":[{"message":{"content":"","reasoning":"long"},"finish_reason":"length"}]}`))
	defer srv.Close()
	c, closeIdle := newTestClient(srv, "")
	defer closeIdle()
	if got := collect(context.Background(), c, simpleReq); !errors.Is(got.err, ErrReasoningExhausted) {
		t.Fatalf("err = %v", got.err)
	}
}

func TestStreamLengthWithContentExposesFinishReason(t *testing.T) {
	stream := reasoningEvent("hmm") + contentEvent("Cut o") + finishEvent("length") + "data: [DONE]\n\n"
	srv := httptest.NewServer(serveSSE(stream))
	defer srv.Close()
	c, closeIdle := newTestClient(srv, "")
	defer closeIdle()
	var last Chunk
	var text string
	for ch, err := range c.Stream(context.Background(), simpleReq) {
		if err != nil {
			t.Fatal(err)
		}
		text += ch.Delta
		last = ch
	}
	if text != "Cut o" || last.FinishReason != "length" {
		t.Errorf("text=%q last=%+v", text, last)
	}
}

func TestStreamStopHasFinishReason(t *testing.T) {
	stream := contentEvent("ok") + finishEvent("stop") + "data: [DONE]\n\n"
	srv := httptest.NewServer(serveSSE(stream))
	defer srv.Close()
	c, closeIdle := newTestClient(srv, "")
	defer closeIdle()
	var last Chunk
	for ch, err := range c.Stream(context.Background(), simpleReq) {
		if err != nil {
			t.Fatal(err)
		}
		last = ch
	}
	if last.FinishReason != "stop" {
		t.Errorf("last = %+v", last)
	}
}

func TestGenerateJSONReasoningExhaustedIsNotRetried(t *testing.T) {
	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = io.WriteString(w, reasoningEvent("hmm")+finishEvent("length")+"data: [DONE]\n\n")
	}))
	defer srv.Close()
	c, closeIdle := newTestClient(srv, "")
	defer closeIdle()
	_, _, err := c.GenerateJSON(context.Background(), simpleReq, testSchema)
	if !errors.Is(err, ErrReasoningExhausted) || calls.Load() != 1 {
		t.Fatalf("err = %v calls=%d", err, calls.Load())
	}
}

func TestPingAcceptsReasoningOnlyFirstDelta(t *testing.T) {
	srv := httptest.NewServer(serveSSE(reasoningEvent("hmm") + finishEvent("length") + "data: [DONE]\n\n"))
	defer srv.Close()
	c, closeIdle := newTestClient(srv, "")
	defer closeIdle()
	res, err := c.Ping(context.Background(), "m")
	if err != nil || !res.OK {
		t.Fatalf("res=%+v err=%v", res, err)
	}
}
