package llm

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"go.uber.org/goleak"
)

func newGeminiTest(srv *httptest.Server, key string, opts ...DriverOption) (*Gemini, func()) {
	tr := &http.Transport{}
	opts = append([]DriverOption{WithDriverHTTPClient(&http.Client{Transport: tr})}, opts...)
	return NewGemini(srv.URL+"/v1beta", key, opts...), tr.CloseIdleConnections
}

func gemEv(payload string) string { return "data: " + payload + "\n\n" }

func gemText(s string, thought bool) string {
	b, _ := json.Marshal(s)
	th := ""
	if thought {
		th = `,"thought":true`
	}
	return gemEv(`{"candidates":[{"content":{"role":"model","parts":[{"text":` + string(b) + th + `}]}}]}`)
}

func gemFinish(reason string, usage string) string {
	return gemEv(`{"candidates":[{"content":{"parts":[{"text":""}]},"finishReason":"` + reason + `"}],"usageMetadata":` + usage + `}`)
}

const gemUsageJSON = `{"promptTokenCount":100,"candidatesTokenCount":7,"thoughtsTokenCount":20,"cachedContentTokenCount":60}`

func TestGeminiStreamTextThinkingUsage(t *testing.T) {
	defer goleak.VerifyNone(t)
	stream := ": keep-alive\n\n" + gemText("pondering", true) + gemText("Ciao ", false) +
		gemEv(`{"candidates":[{"content":{"parts":[{"text":"mon"}]}}],"usageMetadata":{"promptTokenCount":1}}`) +
		gemText("do", false) + gemFinish("STOP", gemUsageJSON)
	var cap captured
	srv := httptest.NewServer(cap.handler(serveSSE(stream)))
	defer srv.Close()
	c, closeIdle := newGeminiTest(srv, testKey)
	defer closeIdle()
	req := Request{
		Model: "models/gemini-x", Temperature: 0.4, TopP: ptr(0.8), MaxTokens: 300, Stop: []string{"END"},
		ReasoningBudget: 2048, Messages: []Message{
			{Role: RoleSystem, Content: "sys"}, {Role: RoleUser, Content: "q"}, {Role: RoleAssistant, Content: "a"}, {Role: RoleUser, Content: "beat"},
		},
	}
	got := collect(context.Background(), c, req)
	if got.err != nil || got.text != "Ciao mondo" || got.reasoning != "pondering" {
		t.Fatalf("got %+v", got)
	}
	u := got.usage
	if u == nil || u.InputTokens != 100 || u.OutputTokens != 27 || u.CachedTokens != 60 || u.TTFT <= 0 {
		t.Fatalf("usage = %+v", u)
	}
	if cap.path != "/v1beta/models/gemini-x:streamGenerateContent?alt=sse" {
		t.Errorf("path = %s", cap.path)
	}
	if cap.header.Get("x-goog-api-key") != testKey || strings.Contains(cap.path, "key=") {
		t.Errorf("key placement: header %v path %s", cap.header, cap.path)
	}
	si := cap.body["systemInstruction"].(map[string]any)["parts"].([]any)[0].(map[string]any)["text"]
	if si != "sys" {
		t.Errorf("systemInstruction = %v", cap.body["systemInstruction"])
	}
	contents := cap.body["contents"].([]any)
	if len(contents) != 3 || contents[1].(map[string]any)["role"] != "model" {
		t.Errorf("contents = %v", contents)
	}
	gc := cap.body["generationConfig"].(map[string]any)
	tc := gc["thinkingConfig"].(map[string]any)
	if gc["temperature"] != 0.4 || gc["topP"] != 0.8 || gc["maxOutputTokens"] != 300.0 || tc["thinkingBudget"] != 150.0 || tc["includeThoughts"] != true {
		t.Errorf("generationConfig = %v", gc)
	}
	if stop := gc["stopSequences"].([]any); len(stop) != 1 || stop[0] != "END" {
		t.Errorf("stop = %v", stop)
	}
}

func TestGeminiThinkingMapping(t *testing.T) {
	for _, tc := range []struct {
		req    Request
		set    bool
		budget float64
	}{
		{Request{ReasoningEffort: "none", ReasoningBudget: 9}, true, 0},
		{Request{ReasoningEffort: "high"}, true, 16384},
		{Request{ReasoningEffort: "low", ReasoningBudget: 3000}, true, 3000},
		{Request{}, false, 0},
	} {
		var cap captured
		srv := httptest.NewServer(cap.handler(serveSSE(gemText("x", false) + gemFinish("STOP", gemUsageJSON))))
		c, closeIdle := newGeminiTest(srv, "k")
		tc.req.Model, tc.req.Messages = "m", []Message{{Role: RoleUser, Content: "hi"}}
		collect(context.Background(), c, tc.req)
		got, has := cap.body["generationConfig"].(map[string]any)["thinkingConfig"].(map[string]any)
		if has != tc.set || (has && got["thinkingBudget"] != tc.budget) {
			t.Errorf("%+v -> %v", tc.req, got)
		}
		if has && tc.budget == 0 && got["includeThoughts"] != false {
			t.Errorf("includeThoughts with budget 0: %v", got)
		}
		closeIdle()
		srv.Close()
	}
}

func TestGeminiThinkingRejectedRetry(t *testing.T) {
	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var b map[string]any
		_ = json.NewDecoder(r.Body).Decode(&b)
		if calls.Add(1) == 1 {
			if b["generationConfig"].(map[string]any)["thinkingConfig"] == nil {
				t.Error("first call must carry thinkingConfig")
			}
			w.WriteHeader(http.StatusBadRequest)
			_, _ = io.WriteString(w, `{"error":{"code":400,"message":"Budget 0 is invalid. This model only works in thinking mode.","status":"INVALID_ARGUMENT","details":"thinking"}}`)
			return
		}
		if b["generationConfig"].(map[string]any)["thinkingConfig"] != nil {
			t.Error("retry must omit thinkingConfig")
		}
		serveSSE(gemText("ok", false)+gemFinish("STOP", gemUsageJSON))(w, r)
	}))
	defer srv.Close()
	c, closeIdle := newGeminiTest(srv, testKey)
	defer closeIdle()
	req := Request{Model: "m", ReasoningEffort: "none", Messages: []Message{{Role: RoleUser, Content: "hi"}}}
	if got := collect(context.Background(), c, req); got.err != nil || got.text != "ok" {
		t.Fatalf("got %+v err %v", got, got.err)
	}
	collect(context.Background(), c, req)
	if calls.Load() != 3 {
		t.Errorf("calls = %d, want 3 (rejection remembered)", calls.Load())
	}
}

func TestGeminiFinishLengthAndExhausted(t *testing.T) {
	srv := httptest.NewServer(serveSSE(gemText("cut", false) + gemFinish("MAX_TOKENS", gemUsageJSON)))
	c, closeIdle := newGeminiTest(srv, "k")
	var fin string
	for ch, err := range c.Stream(context.Background(), simpleReq) {
		if err != nil {
			t.Fatal(err)
		}
		if ch.FinishReason != "" {
			fin = ch.FinishReason
		}
	}
	if fin != "length" {
		t.Errorf("finish = %q", fin)
	}
	closeIdle()
	srv.Close()

	// All the output went to thinking.
	srv = httptest.NewServer(serveSSE(gemText("hmm", true) + gemFinish("MAX_TOKENS", gemUsageJSON)))
	c, closeIdle = newGeminiTest(srv, "k")
	if got := collect(context.Background(), c, simpleReq); !errors.Is(got.err, ErrReasoningExhausted) {
		t.Errorf("exhausted: %+v", got)
	}
	closeIdle()
	srv.Close()

	// Hidden thoughts (includeThoughts off): only the usage tells.
	srv = httptest.NewServer(serveSSE(gemFinish("MAX_TOKENS", gemUsageJSON)))
	c, closeIdle = newGeminiTest(srv, "k")
	defer closeIdle()
	defer srv.Close()
	if got := collect(context.Background(), c, simpleReq); !errors.Is(got.err, ErrReasoningExhausted) {
		t.Errorf("hidden thoughts: %+v", got)
	}
}

func TestGeminiBlocked(t *testing.T) {
	for name, body := range map[string]string{
		"safety":   gemText("par", false) + gemFinish("SAFETY", gemUsageJSON),
		"recite":   gemFinish("RECITATION", gemUsageJSON),
		"blocklst": gemFinish("BLOCKLIST", gemUsageJSON),
		"prompt":   gemEv(`{"promptFeedback":{"blockReason":"SAFETY"}}`),
	} {
		srv := httptest.NewServer(serveSSE(body))
		c, closeIdle := newGeminiTest(srv, "k")
		got := collect(context.Background(), c, simpleReq)
		if !errors.Is(got.err, ErrBadRequest) || !strings.Contains(got.err.Error(), "blocked") {
			t.Errorf("%s: err = %v", name, got.err)
		}
		closeIdle()
		srv.Close()
	}
}

func TestGeminiMidStreamError(t *testing.T) {
	defer goleak.VerifyNone(t)
	stream := gemText("par", false) + gemEv(withKey(`{"error":{"code":429,"message":"quota KEY","status":"RESOURCE_EXHAUSTED"}}`))
	srv := httptest.NewServer(serveSSE(stream))
	defer srv.Close()
	c, closeIdle := newGeminiTest(srv, testKey)
	defer closeIdle()
	got := collect(context.Background(), c, simpleReq)
	if !errors.Is(got.err, ErrRateLimited) || got.text != "par" || strings.Contains(got.err.Error(), testKey) {
		t.Fatalf("got %+v", got)
	}
}

func TestGeminiHTTPErrors(t *testing.T) {
	for _, tc := range []struct {
		status int
		body   string
		want   error
	}{
		{429, `{"error":{"code":429,"message":"quota","status":"RESOURCE_EXHAUSTED"}}`, ErrRateLimited},
		{403, `{"error":{"code":403,"message":"nope","status":"PERMISSION_DENIED"}}`, ErrAuth},
		{400, `{"error":{"code":400,"message":"API key not valid","status":"INVALID_ARGUMENT"}}`, ErrBadRequest},
		{401, `{"error":{"code":401,"message":"bad","status":"UNAUTHENTICATED"}}`, ErrAuth},
		{400, `{"error":{"code":400,"message":"The input token count (2000000) exceeds the maximum number of tokens allowed (1048576).","status":"INVALID_ARGUMENT"}}`, ErrContextLength},
		{503, `{"error":{"code":503,"message":"overloaded","status":"UNAVAILABLE"}}`, ErrUnavailable},
	} {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(tc.status)
			_, _ = io.WriteString(w, tc.body)
		}))
		c, closeIdle := newGeminiTest(srv, "k")
		if got := collect(context.Background(), c, simpleReq); !errors.Is(got.err, tc.want) {
			t.Errorf("%d: err = %v, want %v", tc.status, got.err, tc.want)
		}
		closeIdle()
		srv.Close()
	}
	// A classified in-stream error with a bare status code.
	if e := classify(0, "x", "INVALID_ARGUMENT 400", "", 0); !errors.Is(e, ErrBadRequest) {
		t.Errorf("in-stream invalid argument: %v", e)
	}
}

func TestGeminiCancelStopsStream(t *testing.T) {
	defer goleak.VerifyNone(t)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = io.WriteString(w, gemText("first", false))
		w.(http.Flusher).Flush()
		<-r.Context().Done()
	}))
	defer srv.Close()
	c, closeIdle := newGeminiTest(srv, "k")
	defer closeIdle()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	var gotErr error
	done := make(chan struct{})
	go func() {
		defer close(done)
		for ch, err := range c.Stream(ctx, simpleReq) {
			if err != nil {
				gotErr = err
				return
			}
			if ch.Delta == "first" {
				cancel()
			}
		}
	}()
	select {
	case <-done:
	case <-time.After(3 * time.Second):
		t.Fatal("stream did not stop after cancel")
	}
	if !errors.Is(gotErr, context.Canceled) {
		t.Errorf("err = %v", gotErr)
	}
}

func TestGeminiModelsPagination(t *testing.T) {
	var cap captured
	srv := httptest.NewServer(cap.handler(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("pageToken") == "" {
			_, _ = io.WriteString(w, `{"models":[
				{"name":"models/gemini-a","inputTokenLimit":1048576,"supportedGenerationMethods":["generateContent","countTokens"]},
				{"name":"models/embed","inputTokenLimit":2048,"supportedGenerationMethods":["embedContent"]}],"nextPageToken":"P2"}`)
			return
		}
		if r.URL.Query().Get("pageToken") != "P2" {
			t.Errorf("pageToken = %q", r.URL.Query().Get("pageToken"))
		}
		_, _ = io.WriteString(w, `{"models":[{"name":"models/gemini-b","inputTokenLimit":32768,"supportedGenerationMethods":["generateContent"]}]}`)
	}))
	defer srv.Close()
	c, closeIdle := newGeminiTest(srv, "k")
	defer closeIdle()
	models, err := c.Models(context.Background())
	if err != nil || len(models) != 2 || cap.n.Load() != 2 {
		t.Fatalf("models = %+v, %v", models, err)
	}
	if models[0].ID != "gemini-a" || models[0].ContextWindow != 1048576 || models[1].ID != "gemini-b" {
		t.Errorf("models = %+v", models)
	}
	if cap.header.Get("x-goog-api-key") != "k" || strings.Contains(cap.path, "key=") {
		t.Errorf("key placement: %v %s", cap.header, cap.path)
	}
}

func TestGeminiCountTokens(t *testing.T) {
	var cap captured
	srv := httptest.NewServer(cap.handler(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.WriteString(w, `{"totalTokens":77}`)
	}))
	defer srv.Close()
	c, closeIdle := newGeminiTest(srv, "k")
	defer closeIdle()
	var tc TokenCounter = c
	n, err := tc.CountTokens(context.Background(), Request{Model: "g", Messages: []Message{{Role: RoleSystem, Content: "s"}, {Role: RoleUser, Content: "hi"}}})
	if err != nil || n != 77 || cap.path != "/v1beta/models/g:countTokens" {
		t.Fatalf("n=%d err=%v path=%s", n, err, cap.path)
	}
	inner := cap.body["generateContentRequest"].(map[string]any)
	if inner["model"] != "models/g" || inner["systemInstruction"] == nil || inner["contents"] == nil {
		t.Errorf("body = %v", cap.body)
	}
}

var jsonSchemaDoc = JSONSchema{Name: "report", Schema: json.RawMessage(`{"type":"object","additionalProperties":false,"properties":{"score":{"type":"integer"},"sub":{"type":"object","additionalProperties":false,"properties":{}}}}`)}

func TestGeminiGenerateJSON(t *testing.T) {
	var cap captured
	srv := httptest.NewServer(cap.handler(serveSSE(gemText(`{"score":`, false) + gemText(`6}`, false) + gemFinish("STOP", gemUsageJSON))))
	defer srv.Close()
	c, closeIdle := newGeminiTest(srv, "k")
	defer closeIdle()
	doc, usage, err := c.GenerateJSON(context.Background(), simpleReq, jsonSchemaDoc)
	if err != nil || string(doc) != `{"score":6}` || usage.OutputTokens != 27 {
		t.Fatalf("doc=%s usage=%+v err=%v", doc, usage, err)
	}
	gc := cap.body["generationConfig"].(map[string]any)
	if gc["responseMimeType"] != "application/json" || gc["responseSchema"] != nil {
		t.Errorf("gc = %v", gc)
	}
	sch := gc["responseJsonSchema"].(map[string]any)
	if sch["additionalProperties"] != false {
		t.Errorf("schema must go as is: %v", sch)
	}
}

func TestGeminiGenerateJSONFallbackSchema(t *testing.T) {
	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var b map[string]any
		_ = json.NewDecoder(r.Body).Decode(&b)
		gc := b["generationConfig"].(map[string]any)
		if calls.Add(1) == 1 {
			w.WriteHeader(http.StatusBadRequest)
			_, _ = io.WriteString(w, `{"error":{"code":400,"message":"Invalid JSON payload received. Unknown name \"responseJsonSchema\" at 'generation_config': Cannot find field.","status":"INVALID_ARGUMENT"}}`)
			return
		}
		if gc["responseJsonSchema"] != nil || gc["responseSchema"] == nil {
			t.Errorf("fallback config = %v", gc)
		}
		if strings.Contains(mustJSON(gc["responseSchema"]), "additionalProperties") {
			t.Errorf("additionalProperties not stripped: %v", gc["responseSchema"])
		}
		serveSSE(gemText(`{"score":1}`, false)+gemFinish("STOP", gemUsageJSON))(w, r)
	}))
	defer srv.Close()
	c, closeIdle := newGeminiTest(srv, "k")
	defer closeIdle()
	doc, _, err := c.GenerateJSON(context.Background(), simpleReq, jsonSchemaDoc)
	if err != nil || string(doc) != `{"score":1}` || calls.Load() != 2 {
		t.Fatalf("doc=%s err=%v calls=%d", doc, err, calls.Load())
	}
}

func mustJSON(v any) string { b, _ := json.Marshal(v); return string(b) }

func TestGeminiGenerateJSONRetryAndInvalid(t *testing.T) {
	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if calls.Add(1) == 1 {
			serveSSE(gemText("not json at all", false)+gemFinish("STOP", gemUsageJSON))(w, r)
			return
		}
		serveSSE(gemText(`{"score":2}`, false)+gemFinish("STOP", gemUsageJSON))(w, r)
	}))
	defer srv.Close()
	c, closeIdle := newGeminiTest(srv, "k")
	defer closeIdle()
	doc, usage, err := c.GenerateJSON(context.Background(), simpleReq, jsonSchemaDoc)
	if err != nil || string(doc) != `{"score":2}` || calls.Load() != 2 || usage.OutputTokens != 54 {
		t.Fatalf("doc=%s err=%v calls=%d usage=%+v", doc, err, calls.Load(), usage)
	}

	calls.Store(0)
	bad := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		serveSSE(gemText("nope", false)+gemFinish("STOP", gemUsageJSON))(w, r)
	}))
	defer bad.Close()
	c2, closeIdle2 := newGeminiTest(bad, "k")
	defer closeIdle2()
	if _, _, err := c2.GenerateJSON(context.Background(), simpleReq, jsonSchemaDoc); !errors.Is(err, ErrInvalidJSON) || calls.Load() != 2 {
		t.Fatalf("err=%v calls=%d", err, calls.Load())
	}
}

// ---- context caching ----

type cacheServer struct {
	mu          sync.Mutex
	creates     int
	streams     []map[string]any
	failCreate  bool
	rejectCache bool
}

func (cs *cacheServer) handler() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var b map[string]any
		_ = json.NewDecoder(r.Body).Decode(&b)
		cs.mu.Lock()
		defer cs.mu.Unlock()
		if strings.HasSuffix(r.URL.Path, "/cachedContents") {
			cs.creates++
			if cs.failCreate {
				w.WriteHeader(http.StatusBadRequest)
				_, _ = io.WriteString(w, `{"error":{"code":400,"message":"Cached content is too small","status":"INVALID_ARGUMENT"}}`)
				return
			}
			_, _ = io.WriteString(w, `{"name":"cachedContents/abc"}`)
			return
		}
		cs.streams = append(cs.streams, b)
		if cs.rejectCache && b["cachedContent"] != nil {
			w.WriteHeader(http.StatusNotFound)
			_, _ = io.WriteString(w, `{"error":{"code":404,"message":"CachedContent not found","status":"NOT_FOUND"}}`)
			return
		}
		serveSSE(gemText("ok", false)+gemFinish("STOP", gemUsageJSON))(w, r)
	}
}

func bigCacheReq() Request {
	big := strings.Repeat("lorem ipsum ", 2000) // ~6000 tokens estimated
	return Request{Model: "gemini-x", Messages: []Message{
		{Role: RoleSystem, Content: "sys"},
		{Role: RoleUser, Content: big, CacheBreakpoint: true},
		{Role: RoleUser, Content: "beat"},
	}}
}

func TestGeminiExplicitCache(t *testing.T) {
	cs := &cacheServer{}
	srv := httptest.NewServer(cs.handler())
	defer srv.Close()
	now := time.Unix(1000, 0)
	var nowMu sync.Mutex
	clock := func() time.Time { nowMu.Lock(); defer nowMu.Unlock(); return now }
	c, closeIdle := newGeminiTest(srv, "k", func(o *driverOpts) { o.now = clock })
	defer closeIdle()
	for range 2 {
		if got := collect(context.Background(), c, bigCacheReq()); got.err != nil || got.text != "ok" {
			t.Fatalf("got %+v", got)
		}
	}
	if cs.creates != 1 || len(cs.streams) != 2 {
		t.Fatalf("creates %d streams %d", cs.creates, len(cs.streams))
	}
	for _, b := range cs.streams {
		if b["cachedContent"] != "cachedContents/abc" || b["systemInstruction"] != nil {
			t.Errorf("stream body = %v", b)
		}
		if rest := b["contents"].([]any); len(rest) != 1 || rest[0].(map[string]any)["parts"].([]any)[0].(map[string]any)["text"] != "beat" {
			t.Errorf("contents after the prefix = %v", rest)
		}
	}
	// After the TTL a new cache is created.
	nowMu.Lock()
	now = now.Add(11 * time.Minute)
	nowMu.Unlock()
	collect(context.Background(), c, bigCacheReq())
	if cs.creates != 2 {
		t.Errorf("creates after expiry = %d", cs.creates)
	}
}

func TestGeminiCacheFallbacks(t *testing.T) {
	t.Run("creation fails", func(t *testing.T) {
		cs := &cacheServer{failCreate: true}
		srv := httptest.NewServer(cs.handler())
		defer srv.Close()
		c, closeIdle := newGeminiTest(srv, "k")
		defer closeIdle()
		for range 2 {
			if got := collect(context.Background(), c, bigCacheReq()); got.err != nil || got.text != "ok" {
				t.Fatalf("got %+v", got)
			}
		}
		if cs.creates != 1 {
			t.Errorf("creates = %d, a failed creation must not be retried at once", cs.creates)
		}
		for _, b := range cs.streams {
			if b["cachedContent"] != nil || b["systemInstruction"] == nil || len(b["contents"].([]any)) != 1 {
				t.Errorf("plain request expected (cachedContent %v)", b["cachedContent"])
			}
		}
	})
	t.Run("cache rejected by the stream", func(t *testing.T) {
		cs := &cacheServer{rejectCache: true}
		srv := httptest.NewServer(cs.handler())
		defer srv.Close()
		c, closeIdle := newGeminiTest(srv, "k")
		defer closeIdle()
		if got := collect(context.Background(), c, bigCacheReq()); got.err != nil || got.text != "ok" {
			t.Fatalf("got %+v", got)
		}
		if len(cs.streams) != 2 || cs.streams[0]["cachedContent"] == nil || cs.streams[1]["cachedContent"] != nil {
			t.Fatalf("streams = %v", cs.streams)
		}
		if _, ok := c.caches[func() string { // the dropped entry is gone
			for k := range c.caches {
				return k
			}
			return "none"
		}()]; ok {
			t.Error("rejected cache entry kept")
		}
	})
	t.Run("small prefix or no breakpoint", func(t *testing.T) {
		cs := &cacheServer{}
		srv := httptest.NewServer(cs.handler())
		defer srv.Close()
		c, closeIdle := newGeminiTest(srv, "k")
		defer closeIdle()
		req := bigCacheReq()
		req.Messages[1].Content = "short"
		collect(context.Background(), c, req)
		req = bigCacheReq()
		req.Messages[1].CacheBreakpoint = false
		collect(context.Background(), c, req)
		req = bigCacheReq()
		req.Messages[2].CacheBreakpoint = true // nothing left after the prefix
		req.Messages[1].CacheBreakpoint = false
		collect(context.Background(), c, req)
		if cs.creates != 0 {
			t.Errorf("creates = %d", cs.creates)
		}
	})
}

func TestGeminiPingAndBase(t *testing.T) {
	srv := httptest.NewServer(serveSSE(gemText("Hi", false) + gemFinish("STOP", gemUsageJSON)))
	defer srv.Close()
	c, closeIdle := newGeminiTest(srv, "k")
	defer closeIdle()
	if ct, err := c.Ping(context.Background(), "m"); err != nil || !ct.OK {
		t.Fatalf("ping = %+v, %v", ct, err)
	}
	for in, want := range map[string]string{
		"": "https://generativelanguage.googleapis.com/v1beta",
		"https://generativelanguage.googleapis.com": "https://generativelanguage.googleapis.com/v1beta",
		"https://proxy.example/gem/v1/":             "https://proxy.example/gem/v1",
	} {
		if got := normalizeGeminiBase(in); got != want {
			t.Errorf("normalizeGeminiBase(%q) = %q", in, got)
		}
	}
}
