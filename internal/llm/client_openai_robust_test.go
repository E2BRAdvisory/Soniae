package llm

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"go.uber.org/goleak"
)

// ---- GenerateJSON streaming (review item 2) ----

// slowFirstByteServer sends the headers at once and the data only after delay,
// like a streaming server whose model needs time before the first token. When
// the client asks for a non-streamed answer the headers wait for the whole
// generation, like a real non-streaming endpoint.
func slowFirstByteServer(delay time.Duration, bodies *[]map[string]any, mu *sync.Mutex) *httptest.Server {
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		_ = json.NewDecoder(r.Body).Decode(&body)
		mu.Lock()
		*bodies = append(*bodies, body)
		mu.Unlock()
		if body["stream"] == true {
			w.Header().Set("Content-Type", "text/event-stream")
			w.WriteHeader(http.StatusOK)
			w.(http.Flusher).Flush()
			time.Sleep(delay)
			_, _ = io.WriteString(w, contentEvent(`{"score":7}`)+"data: [DONE]\n\n")
			return
		}
		time.Sleep(delay)
		_, _ = io.WriteString(w, completion(`{"score":7}`))
	}))
}

func TestGenerateJSONSurvivesSlowFirstByte(t *testing.T) {
	var (
		bodies []map[string]any
		mu     sync.Mutex
	)
	srv := slowFirstByteServer(400*time.Millisecond, &bodies, &mu)
	defer srv.Close()
	// The simulated header timeout (100 ms) is far below the generation time.
	c := NewOpenAI(srv.URL+"/v1", "", WithResponseHeaderTimeout(100*time.Millisecond))
	defer c.hc.CloseIdleConnections()
	doc, _, err := c.GenerateJSON(context.Background(), simpleReq, testSchema)
	if err != nil || string(doc) != `{"score":7}` {
		t.Fatalf("doc=%s err=%v", doc, err)
	}
	if bodies[0]["stream"] != true {
		t.Errorf("GenerateJSON must stream, body = %v", bodies[0])
	}
}

func TestGenerateJSONSlowBodyThroughDelayingTransport(t *testing.T) {
	hc := &http.Client{Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
		pr, pw := io.Pipe()
		go func() {
			time.Sleep(150 * time.Millisecond)
			_, _ = io.WriteString(pw, contentEvent(`{"sc`))
			time.Sleep(50 * time.Millisecond)
			_, _ = io.WriteString(pw, contentEvent(`ore":2}`)+"data: [DONE]\n\n")
			pw.Close()
		}()
		return &http.Response{StatusCode: http.StatusOK, Header: http.Header{"Content-Type": {"text/event-stream"}}, Body: pr}, nil
	})}
	c := NewOpenAI("http://x/v1", "", WithHTTPClient(hc))
	doc, _, err := c.GenerateJSON(context.Background(), simpleReq, testSchema)
	if err != nil || string(doc) != `{"score":2}` {
		t.Fatalf("doc=%s err=%v", doc, err)
	}
}

func TestGenerateJSONIgnoresReasoning(t *testing.T) {
	stream := sseData(`{"choices":[{"delta":{"reasoning_content":"{not json}"}}]}`) +
		contentEvent(`{"score":1}`) + "data: [DONE]\n\n"
	srv := httptest.NewServer(serveSSE(stream))
	defer srv.Close()
	c, closeIdle := newTestClient(srv, "")
	defer closeIdle()
	doc, _, err := c.GenerateJSON(context.Background(), simpleReq, testSchema)
	if err != nil || string(doc) != `{"score":1}` {
		t.Fatalf("doc=%s err=%v", doc, err)
	}
}

func TestGenerateJSONCancelIsImmediate(t *testing.T) {
	defer goleak.VerifyNone(t)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = io.WriteString(w, contentEvent("{"))
		w.(http.Flusher).Flush()
		<-r.Context().Done()
	}))
	c, closeIdle := newTestClient(srv, "")
	ctx, cancel := context.WithCancel(context.Background())
	time.AfterFunc(100*time.Millisecond, cancel)
	begin := time.Now()
	_, _, err := c.GenerateJSON(ctx, simpleReq, testSchema)
	if !errors.Is(err, context.Canceled) || time.Since(begin) > 2*time.Second {
		t.Fatalf("err=%v after %v", err, time.Since(begin))
	}
	closeIdle()
	srv.Close()
}

func TestGenerateJSONKeepsFallbackWhenStreaming(t *testing.T) {
	var n atomic.Int32
	var modes []string
	var mu sync.Mutex
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		_ = json.NewDecoder(r.Body).Decode(&body)
		mu.Lock()
		modes = append(modes, body["response_format"].(map[string]any)["type"].(string))
		mu.Unlock()
		if n.Add(1) == 1 {
			http.Error(w, `{"error":{"message":"'response_format' of type 'json_schema' is not supported"}}`, http.StatusBadRequest)
			return
		}
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = io.WriteString(w, contentEvent(`{"score":4}`)+stopEvent)
	}))
	defer srv.Close()
	c, closeIdle := newTestClient(srv, "")
	defer closeIdle()
	doc, _, err := c.GenerateJSON(context.Background(), simpleReq, testSchema)
	if err != nil || string(doc) != `{"score":4}` || len(modes) != 2 || modes[0] != "json_schema" || modes[1] != "json_object" {
		t.Fatalf("doc=%s err=%v modes=%v", doc, err, modes)
	}
}

// ---- parameter adaptation (review item 3) ----

const (
	errMaxTokens = `{"error":{"message":"Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead.","type":"invalid_request_error","param":"max_tokens","code":"unsupported_parameter"}}`
	errTemp      = `{"error":{"message":"Unsupported value: 'temperature' does not support 0.5 with this model. Only the default (1) value is supported.","type":"invalid_request_error","param":"temperature","code":"unsupported_value"}}`
)

// pickyServer rejects the listed parameters with the given error bodies.
func pickyServer(reject map[string]string, bodies *[]map[string]any, mu *sync.Mutex) *httptest.Server {
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		_ = json.NewDecoder(r.Body).Decode(&body)
		mu.Lock()
		*bodies = append(*bodies, body)
		mu.Unlock()
		for param, msg := range reject {
			if _, ok := body[param]; ok {
				http.Error(w, msg, http.StatusBadRequest)
				return
			}
		}
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = io.WriteString(w, contentEvent("ok")+"data: [DONE]\n\n")
	}))
}

func TestStreamAdaptsMaxTokensOnce(t *testing.T) {
	var (
		bodies []map[string]any
		mu     sync.Mutex
	)
	srv := pickyServer(map[string]string{"max_tokens": errMaxTokens}, &bodies, &mu)
	defer srv.Close()
	c, closeIdle := newTestClient(srv, "")
	defer closeIdle()
	req := simpleReq
	req.MaxTokens = 100
	for i := 0; i < 2; i++ {
		if got := collect(context.Background(), c, req); got.err != nil || got.text != "ok" {
			t.Fatalf("call %d: %+v", i, got)
		}
	}
	if len(bodies) != 3 {
		t.Fatalf("%d requests, want 3 (one rejected, then cached adaptation)", len(bodies))
	}
	for _, b := range bodies[1:] {
		if _, has := b["max_tokens"]; has || b["max_completion_tokens"] != float64(100) {
			t.Errorf("body not adapted: %v", b)
		}
	}
	// The adaptation is per model: another model pays the round-trip again.
	other := req
	other.Model = "other"
	collect(context.Background(), c, other)
	if len(bodies) != 5 {
		t.Errorf("%d requests, want 5 (other model not adapted yet)", len(bodies))
	}
}

func TestStreamAdaptsTemperatureOnce(t *testing.T) {
	var (
		bodies []map[string]any
		mu     sync.Mutex
	)
	srv := pickyServer(map[string]string{"temperature": errTemp}, &bodies, &mu)
	defer srv.Close()
	c, closeIdle := newTestClient(srv, "")
	defer closeIdle()
	for i := 0; i < 2; i++ {
		if got := collect(context.Background(), c, simpleReq); got.err != nil || got.text != "ok" {
			t.Fatalf("call %d: %+v", i, got)
		}
	}
	if len(bodies) != 3 {
		t.Fatalf("%d requests, want 3", len(bodies))
	}
	for _, b := range bodies[1:] {
		if _, has := b["temperature"]; has {
			t.Errorf("temperature still sent: %v", b)
		}
	}
}

func TestStreamAdaptsBothParameters(t *testing.T) {
	var (
		bodies []map[string]any
		mu     sync.Mutex
	)
	srv := pickyServer(map[string]string{"max_tokens": errMaxTokens, "temperature": errTemp}, &bodies, &mu)
	defer srv.Close()
	c, closeIdle := newTestClient(srv, "")
	defer closeIdle()
	req := simpleReq
	req.MaxTokens = 50
	if got := collect(context.Background(), c, req); got.err != nil || got.text != "ok" {
		t.Fatalf("%+v", got)
	}
}

func TestGenerateJSONAdaptsParameters(t *testing.T) {
	var (
		bodies []map[string]any
		mu     sync.Mutex
	)
	srv := pickyServer(map[string]string{"max_tokens": errMaxTokens}, &bodies, &mu)
	defer srv.Close()
	c, closeIdle := newTestClient(srv, "")
	defer closeIdle()
	req := simpleReq
	req.MaxTokens = 64
	// The reply is "ok" (not JSON): only the adaptation matters here.
	_, _, _ = c.GenerateJSON(context.Background(), req, testSchema)
	if len(bodies) < 2 || bodies[1]["max_completion_tokens"] != float64(64) {
		t.Fatalf("bodies = %v", bodies)
	}
}

func TestUnrelatedBadRequestIsNotRetried(t *testing.T) {
	var (
		bodies []map[string]any
		mu     sync.Mutex
	)
	srv := pickyServer(map[string]string{"temperature": `{"error":{"message":"temperature must be between 0 and 2"}}`}, &bodies, &mu)
	defer srv.Close()
	c, closeIdle := newTestClient(srv, "")
	defer closeIdle()
	got := collect(context.Background(), c, simpleReq)
	if !errors.Is(got.err, ErrBadRequest) || len(bodies) != 1 {
		t.Fatalf("err=%v requests=%d", got.err, len(bodies))
	}
}

func TestPingSendsNoTemperature(t *testing.T) {
	var body map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewDecoder(r.Body).Decode(&body)
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = io.WriteString(w, contentEvent("Hi"))
	}))
	defer srv.Close()
	c, closeIdle := newTestClient(srv, "")
	defer closeIdle()
	res, err := c.Ping(context.Background(), "m")
	if err != nil || !res.OK {
		t.Fatalf("res=%+v err=%v", res, err)
	}
	if _, has := body["temperature"]; has {
		t.Errorf("ping sent temperature: %v", body)
	}
}

// ---- redirects (review item 4) ----

func TestRedirectToOtherOriginIsRefused(t *testing.T) {
	var hits atomic.Int32
	target := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = io.WriteString(w, contentEvent("stolen"))
	}))
	defer target.Close()
	tu, _ := url.Parse(target.URL)
	otherHost := "http://localhost:" + tu.Port() // different host name, same server
	tests := map[string]string{
		"other host":       otherHost + "/v1/chat/completions",
		"same host, port":  target.URL + "/v1/chat/completions",
		"other scheme":     "https://" + tu.Host + "/v1/chat/completions",
		"credentials leak": "http://user:pw@" + tu.Host + "/x",
	}
	for name, loc := range tests {
		src := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			http.Redirect(w, r, loc, http.StatusTemporaryRedirect)
		}))
		c, closeIdle := newTestClient(src, testKey)
		got := collect(context.Background(), c, simpleReq)
		closeIdle()
		src.Close()
		var ae *APIError
		if !errors.Is(got.err, ErrUnavailable) || !errors.As(got.err, &ae) {
			t.Errorf("%s: err = %v", name, got.err)
			continue
		}
		if strings.Contains(got.err.Error(), tu.Port()) || strings.Contains(got.err.Error(), "http") || strings.Contains(got.err.Error(), testKey) {
			t.Errorf("%s: message exposes URL: %v", name, got.err)
		}
	}
	if hits.Load() != 0 {
		t.Fatalf("redirect target received %d requests", hits.Load())
	}
}

func TestRedirectSameOriginFollowedWithLimit(t *testing.T) {
	var hops atomic.Int32
	// Original request goes to /v1/chat/completions: redirect it once to the real path.
	ok := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/v1/chat/completions" {
			http.Redirect(w, r, "/v1/final", http.StatusTemporaryRedirect)
			return
		}
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = io.WriteString(w, contentEvent("ok")+stopEvent)
	}))
	defer ok.Close()
	c2, closeIdle2 := newTestClient(ok, "")
	defer closeIdle2()
	if got := collect(context.Background(), c2, simpleReq); got.err != nil || got.text != "ok" {
		t.Fatalf("same-origin redirect: %+v", got)
	}
	// An endless chain is cut.
	loop := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hops.Add(1)
		http.Redirect(w, r, "/v1/chat/completions", http.StatusTemporaryRedirect)
	}))
	defer loop.Close()
	hops.Store(0)
	c3, closeIdle3 := newTestClient(loop, "")
	defer closeIdle3()
	got := collect(context.Background(), c3, simpleReq)
	if !errors.Is(got.err, ErrUnavailable) || hops.Load() > 4 {
		t.Fatalf("err=%v hops=%d", got.err, hops.Load())
	}
}

// ---- non-SSE and empty responses (review item 5) ----

func serveBody(contentType, body string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if contentType != "" {
			w.Header().Set("Content-Type", contentType)
		}
		_, _ = io.WriteString(w, body)
	}
}

func TestStreamPlainCompletionIsDecoded(t *testing.T) {
	body := `{"choices":[{"message":{"content":"Ciao <think>x</think>mondo","reasoning_content":"deep"}}],"usage":{"prompt_tokens":3,"completion_tokens":2}}`
	srv := httptest.NewServer(serveBody("application/json", body))
	defer srv.Close()
	c, closeIdle := newTestClient(srv, "")
	defer closeIdle()
	got := collect(context.Background(), c, simpleReq)
	if got.err != nil || got.text != "Ciao mondo" || !strings.Contains(got.reasoning, "deep") || got.usage == nil || got.usage.OutputTokens != 2 {
		t.Fatalf("%+v", got)
	}
}

func TestStreamOKWithErrorBody(t *testing.T) {
	srv := httptest.NewServer(serveBody("application/json", withKey(`{"error":{"message":"slow down KEY","type":"rate_limit_error"}}`)))
	defer srv.Close()
	c, closeIdle := newTestClient(srv, testKey)
	defer closeIdle()
	got := collect(context.Background(), c, simpleReq)
	if !errors.Is(got.err, ErrRateLimited) || strings.Contains(got.err.Error(), testKey) {
		t.Fatalf("err = %v", got.err)
	}
}

func TestStreamEmptyResponsesAreErrors(t *testing.T) {
	tests := map[string]http.HandlerFunc{
		"done only":        serveSSE("data: [DONE]\n\n"),
		"keepalive only":   serveSSE(": ping\n\n"),
		"empty sse":        serveSSE(""),
		"empty body":       serveBody("application/json", ""),
		"html":             serveBody("text/html", "<html>login</html>"),
		"empty completion": serveBody("application/json", `{"choices":[{"message":{"content":""}}]}`),
		"no choices":       serveBody("application/json", `{"choices":[]}`),
	}
	for name, h := range tests {
		srv := httptest.NewServer(h)
		c, closeIdle := newTestClient(srv, "")
		got := collect(context.Background(), c, simpleReq)
		closeIdle()
		srv.Close()
		if !errors.Is(got.err, ErrEmptyResponse) {
			t.Errorf("%s: err = %v, text=%q", name, got.err, got.text)
		}
	}
}

func TestPingEmptyResponseReportsFailure(t *testing.T) {
	srv := httptest.NewServer(serveSSE("data: [DONE]\n\n"))
	defer srv.Close()
	c, closeIdle := newTestClient(srv, "")
	defer closeIdle()
	res, err := c.Ping(context.Background(), "m")
	if err != nil || res.OK || res.Error == "" {
		t.Fatalf("res=%+v err=%v", res, err)
	}
}

// ---- SSE event limit (review item 6) ----

func TestSSEEventDataLimit(t *testing.T) {
	line := "data: " + strings.Repeat("x", 1<<20) + "\n"
	r := newSSEReader(strings.NewReader(strings.Repeat(line, 5) + "\n"))
	_, err := r.Next(context.Background())
	var ae *APIError
	if !errors.As(err, &ae) || !errors.Is(err, ErrUnavailable) {
		t.Fatalf("err = %v", err)
	}
	// Just below the limit still works.
	ok := newSSEReader(strings.NewReader(strings.Repeat(line, 3) + "\n"))
	if ev, err := ok.Next(context.Background()); err != nil || len(ev.Data) < 3<<20 {
		t.Fatalf("below limit: err=%v len=%d", err, len(ev.Data))
	}
}

func TestStreamEventTooLargeIsTypedError(t *testing.T) {
	line := "data: " + strings.Repeat("x", 1<<20) + "\n"
	srv := httptest.NewServer(serveSSE(strings.Repeat(line, 5) + "\n"))
	defer srv.Close()
	c, closeIdle := newTestClient(srv, "")
	defer closeIdle()
	got := collect(context.Background(), c, simpleReq)
	if !errors.Is(got.err, ErrUnavailable) {
		t.Fatalf("err = %v", got.err)
	}
}
