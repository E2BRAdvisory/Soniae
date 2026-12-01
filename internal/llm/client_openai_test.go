package llm

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"go.uber.org/goleak"
)

const testKey = "sk-test-SECRET-123456"

// withKey puts the test key in a template, standing in for a server echoing it.
func withKey(s string) string { return strings.ReplaceAll(s, "KEY", testKey) }

// newTestClient returns a driver on its own transport so tests can check for
// leaked goroutines.
func newTestClient(srv *httptest.Server, key string, opts ...OpenAIOption) (*OpenAI, func()) {
	tr := &http.Transport{}
	opts = append([]OpenAIOption{WithHTTPClient(&http.Client{Transport: tr})}, opts...)
	return NewOpenAI(srv.URL+"/v1", key, opts...), tr.CloseIdleConnections
}

func sseData(payload string) string { return "data: " + payload + "\n\n" }

func contentEvent(s string) string {
	b, _ := json.Marshal(s)
	return sseData(`{"choices":[{"delta":{"content":` + string(b) + `}}]}`)
}

// stopEvent is the last chunk of a complete stream (finish_reason set).
const stopEvent = `data: {"choices":[{"delta":{},"finish_reason":"stop"}]}` + "\n\n"

func serveSSE(body string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = io.WriteString(w, body)
	}
}

type collected struct {
	text, reasoning string
	usage           *Usage
	err             error
}

func collect(ctx context.Context, p Provider, req Request) collected {
	var c collected
	for ch, err := range p.Stream(ctx, req) {
		if err != nil {
			c.err = err
			return c
		}
		c.text += ch.Delta
		c.reasoning += ch.ReasoningDelta
		if ch.Usage != nil {
			c.usage = ch.Usage
		}
	}
	return c
}

var simpleReq = Request{Model: "m", Messages: []Message{{Role: RoleUser, Content: "hi"}}, Temperature: 0.5}

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestStreamTextReasoningUsage(t *testing.T) {
	stream := ": keep-alive\n\n" +
		sseData(`{"choices":[{"delta":{"role":"assistant","content":""}}]}`) +
		sseData(`{"choices":[{"delta":{"reasoning_content":"think1 "}}]}`) +
		sseData(`{"choices":[{"delta":{"reasoning":"think2"}}]}`) +
		contentEvent("Ciao ") + contentEvent("è <think>inline</think>fine") +
		sseData(`{"choices":[{"delta":{},"finish_reason":"stop"}]}`) +
		sseData(`{"choices":[],"usage":{"prompt_tokens":11,"completion_tokens":5,"prompt_tokens_details":{"cached_tokens":4}}}`) +
		"data: [DONE]\n\n" +
		contentEvent("ignored after DONE")
	var gotBody map[string]any
	var gotAuth string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotAuth = r.Header.Get("Authorization")
		if r.URL.Path != "/v1/chat/completions" || r.Method != http.MethodPost {
			t.Errorf("unexpected %s %s", r.Method, r.URL.Path)
		}
		_ = json.NewDecoder(r.Body).Decode(&gotBody)
		time.Sleep(20 * time.Millisecond)
		serveSSE(stream)(w, r)
	}))
	defer srv.Close()
	c, closeIdle := newTestClient(srv, testKey)
	defer closeIdle()
	topP := 0.9
	req := simpleReq
	req.TopP = &topP
	req.MaxTokens = 100
	req.ReasoningEffort = "low"
	req.Stop = []string{"END"}
	got := collect(context.Background(), c, req)
	if got.err != nil {
		t.Fatal(got.err)
	}
	if got.text != "Ciao è fine" {
		t.Errorf("text = %q", got.text)
	}
	if got.reasoning != "think1 think2inline" {
		t.Errorf("reasoning = %q", got.reasoning)
	}
	if got.usage == nil || got.usage.InputTokens != 11 || got.usage.OutputTokens != 5 || got.usage.CachedTokens != 4 {
		t.Fatalf("usage = %+v", got.usage)
	}
	if got.usage.TTFT < 20*time.Millisecond {
		t.Errorf("TTFT = %v, want >= 20ms", got.usage.TTFT)
	}
	if gotAuth != "Bearer "+testKey {
		t.Errorf("auth = %q", gotAuth)
	}
	so, _ := gotBody["stream_options"].(map[string]any)
	if gotBody["stream"] != true || so["include_usage"] != true || gotBody["max_tokens"] != float64(100) ||
		gotBody["top_p"] != 0.9 || gotBody["reasoning_effort"] != "low" || gotBody["model"] != "m" {
		t.Errorf("body = %v", gotBody)
	}
}

func TestStreamNoAuthHeaderWithoutKey(t *testing.T) {
	var has bool
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, has = r.Header["Authorization"]
		serveSSE(contentEvent("ok")+"data: [DONE]\n\n")(w, r)
	}))
	defer srv.Close()
	c, closeIdle := newTestClient(srv, "")
	defer closeIdle()
	if got := collect(context.Background(), c, simpleReq); got.err != nil || has {
		t.Fatalf("err=%v hasAuth=%v", got.err, has)
	}
}

// A body split at every byte offset (also inside a UTF-8 rune or a think tag)
// must decode identically.
func TestStreamSplitAtEveryOffset(t *testing.T) {
	stream := contentEvent("<thi") + contentEvent("nk>perché</th") + contentEvent("ink>è ok") +
		sseData(`{"choices":[],"usage":{"prompt_tokens":1,"completion_tokens":2}}`) + "data: [DONE]\n\n"
	for i := 0; i <= len(stream); i++ {
		hc := &http.Client{Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
			body := io.MultiReader(strings.NewReader(stream[:i]), strings.NewReader(stream[i:]))
			return &http.Response{StatusCode: http.StatusOK, Header: http.Header{}, Body: io.NopCloser(body)}, nil
		})}
		c := NewOpenAI("http://x/v1", "", WithHTTPClient(hc))
		got := collect(context.Background(), c, simpleReq)
		if got.err != nil || got.text != "è ok" || got.reasoning != "perché" || got.usage == nil || got.usage.OutputTokens != 2 {
			t.Fatalf("split %d: %+v", i, got)
		}
	}
}

func TestStreamHugeLine(t *testing.T) {
	big := strings.Repeat("a", 200<<10)
	srv := httptest.NewServer(serveSSE(contentEvent(big) + "data: [DONE]\n\n"))
	defer srv.Close()
	c, closeIdle := newTestClient(srv, "")
	defer closeIdle()
	if got := collect(context.Background(), c, simpleReq); got.err != nil || got.text != big {
		t.Fatalf("err=%v len=%d", got.err, len(got.text))
	}
}

func TestStreamEndsWithoutDone(t *testing.T) {
	srv := httptest.NewServer(serveSSE(contentEvent("abc") + stopEvent))
	defer srv.Close()
	c, closeIdle := newTestClient(srv, "")
	defer closeIdle()
	if got := collect(context.Background(), c, simpleReq); got.err != nil || got.text != "abc" {
		t.Fatalf("%+v", got)
	}
}

func TestStreamMidStreamError(t *testing.T) {
	tests := []struct {
		name, event string
		want        error
	}{
		{"generic", `{"error":{"message":"boom","type":"server_error"}}`, ErrUnavailable},
		{"context", `{"error":{"message":"maximum context length is 8192 tokens","type":"invalid_request_error"}}`, ErrContextLength},
		{"rate", `{"error":{"message":"slow down","type":"rate_limit_error"}}`, ErrRateLimited},
		{"string error", `{"error":"overloaded"}`, ErrUnavailable},
		{"echoes key", withKey(`{"error":{"message":"bad key KEY","type":"authentication_error"}}`), ErrAuth},
	}
	for _, tc := range tests {
		srv := httptest.NewServer(serveSSE(contentEvent("partial ") + sseData(tc.event) + contentEvent("never")))
		c, closeIdle := newTestClient(srv, testKey)
		got := collect(context.Background(), c, simpleReq)
		closeIdle()
		srv.Close()
		if !errors.Is(got.err, tc.want) {
			t.Errorf("%s: err = %v, want %v", tc.name, got.err, tc.want)
			continue
		}
		if got.text != "partial " {
			t.Errorf("%s: text = %q", tc.name, got.text)
		}
		if strings.Contains(got.err.Error(), testKey) {
			t.Errorf("%s: key leaked: %v", tc.name, got.err)
		}
	}
}

func TestStreamSSEErrorEvent(t *testing.T) {
	srv := httptest.NewServer(serveSSE("event: error\ndata: {\"message\":\"nope\"}\n\n"))
	defer srv.Close()
	c, closeIdle := newTestClient(srv, "")
	defer closeIdle()
	if got := collect(context.Background(), c, simpleReq); got.err == nil {
		t.Fatal("expected error")
	}
}

func TestStreamMalformedEvent(t *testing.T) {
	srv := httptest.NewServer(serveSSE("data: {not json\n\n"))
	defer srv.Close()
	c, closeIdle := newTestClient(srv, "")
	defer closeIdle()
	if got := collect(context.Background(), c, simpleReq); !errors.Is(got.err, ErrUnavailable) {
		t.Fatalf("err = %v", got.err)
	}
}

func TestHTTPErrors(t *testing.T) {
	long := strings.Repeat("y", 5000)
	tests := []struct {
		name   string
		status int
		header map[string]string
		body   string
		want   error
	}{
		{"401", 401, nil, withKey(`{"error":{"message":"Incorrect API key provided: KEY"}}`), ErrAuth},
		{"403 plain echo", 403, nil, withKey("forbidden KEY KEY"), ErrAuth},
		{"429", 429, map[string]string{"Retry-After": "7"}, `{"error":{"message":"too fast"}}`, ErrRateLimited},
		{"500", 500, nil, "<html>\n\tinternal error\x00 " + long + "</html>", ErrUnavailable},
		{"503", 503, nil, "", ErrUnavailable},
		{"400 ctx", 400, nil, `{"error":{"message":"This model's maximum context length is 4096 tokens","code":"context_length_exceeded"}}`, ErrContextLength},
		{"400 other", 400, nil, `{"error":{"message":"bad temperature"}}`, ErrBadRequest},
		{"404", 404, nil, `{"error":{"message":"model not found"}}`, ErrBadRequest},
	}
	for _, tc := range tests {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			for k, v := range tc.header {
				w.Header().Set(k, v)
			}
			w.WriteHeader(tc.status)
			_, _ = io.WriteString(w, tc.body)
		}))
		c, closeIdle := newTestClient(srv, testKey)
		got := collect(context.Background(), c, simpleReq)
		closeIdle()
		srv.Close()
		if !errors.Is(got.err, tc.want) {
			t.Errorf("%s: err = %v, want %v", tc.name, got.err, tc.want)
			continue
		}
		msg := got.err.Error()
		if strings.Contains(msg, testKey) || strings.ContainsAny(msg, "\n\t\x00") {
			t.Errorf("%s: unsafe message %q", tc.name, msg)
		}
		var ae *APIError
		if !errors.As(got.err, &ae) || ae.Status != tc.status || len(ae.Message) > maxErrMessage+3 {
			t.Errorf("%s: bad APIError %+v", tc.name, ae)
			continue
		}
		if tc.name == "429" && ae.RetryAfter != 7*time.Second {
			t.Errorf("RetryAfter = %v", ae.RetryAfter)
		}
	}
}

func TestSanitizeKeySplitByTruncation(t *testing.T) {
	// The key straddles the 512-byte cut: redaction must come first.
	s := strings.Repeat("z", maxErrMessage-5) + testKey
	if out := sanitize(s, testKey); strings.Contains(out, "SECRET") {
		t.Fatalf("key fragment leaked: %q", out)
	}
	if out := sanitize("Authorization: Bearer abc.def-123", ""); strings.Contains(out, "abc.def") {
		t.Fatalf("bearer leaked: %q", out)
	}
}

func TestConnectionErrorHasNoKey(t *testing.T) {
	srv := httptest.NewServer(http.NotFoundHandler())
	url := srv.URL
	srv.Close() // connection refused
	tr := &http.Transport{}
	defer tr.CloseIdleConnections()
	c := NewOpenAI(url+"/v1", testKey, WithHTTPClient(&http.Client{Transport: tr}))
	got := collect(context.Background(), c, simpleReq)
	if !errors.Is(got.err, ErrUnavailable) || strings.Contains(got.err.Error(), testKey) {
		t.Fatalf("err = %v", got.err)
	}
}

func TestStreamCancelMidStream(t *testing.T) {
	defer goleak.VerifyNone(t)
	released := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = io.WriteString(w, contentEvent("first"))
		w.(http.Flusher).Flush()
		<-r.Context().Done() // slow stream: nothing more until the client leaves
		close(released)
	}))
	c, closeIdle := newTestClient(srv, "")
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	var text string
	var gotErr error
	begin := time.Now()
	for ch, err := range c.Stream(ctx, simpleReq) {
		if err != nil {
			gotErr = err
			break
		}
		text += ch.Delta
		cancel()
	}
	if !errors.Is(gotErr, context.Canceled) || text != "first" {
		t.Fatalf("err=%v text=%q", gotErr, text)
	}
	if time.Since(begin) > 2*time.Second {
		t.Fatal("cancellation was not immediate")
	}
	select {
	case <-released:
	case <-time.After(2 * time.Second):
		t.Fatal("server never saw the disconnect")
	}
	closeIdle()
	srv.Close()
}

func TestStreamConsumerBreakClosesBody(t *testing.T) {
	defer goleak.VerifyNone(t)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.WriteString(w, contentEvent("a")+contentEvent("b"))
		w.(http.Flusher).Flush()
		<-r.Context().Done()
	}))
	c, closeIdle := newTestClient(srv, "")
	for _, err := range c.Stream(context.Background(), simpleReq) {
		_ = err // only the early break matters here
		break
	}
	closeIdle()
	srv.Close()
}
