package llm

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"go.uber.org/goleak"
)

func newAnthropicTest(srv *httptest.Server, key string) (*Anthropic, func()) {
	tr := &http.Transport{}
	return NewAnthropic(srv.URL, key, WithDriverHTTPClient(&http.Client{Transport: tr})), tr.CloseIdleConnections
}

func anEv(typ, payload string) string {
	return "event: " + typ + "\ndata: " + payload + "\n\n"
}

func anText(s string) string {
	b, _ := json.Marshal(s)
	return anEv("content_block_delta", `{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":`+string(b)+`}}`)
}

const anStart = `{"type":"message_start","message":{"usage":{"input_tokens":10,"output_tokens":1,"cache_read_input_tokens":300,"cache_creation_input_tokens":50}}}`

func anStop(reason string, out int) string {
	return anEv("message_delta", `{"type":"message_delta","delta":{"stop_reason":"`+reason+`"},"usage":{"output_tokens":`+itoa(out)+`}}`) +
		anEv("message_stop", `{"type":"message_stop"}`)
}

func itoa(n int) string { b, _ := json.Marshal(n); return string(b) }

// captured records the last request body and headers.
type captured struct {
	body   map[string]any
	header http.Header
	path   string
	n      atomic.Int32
}

func (c *captured) handler(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		c.n.Add(1)
		c.header, c.path = r.Header.Clone(), r.URL.RequestURI()
		raw, _ := io.ReadAll(r.Body)
		c.body = nil
		_ = json.Unmarshal(raw, &c.body)
		next(w, r)
	}
}

func TestAnthropicStreamTextThinkingUsageCache(t *testing.T) {
	defer goleak.VerifyNone(t)
	stream := anEv("message_start", anStart) +
		anEv("ping", `{"type":"ping"}`) +
		": keep-alive\n\n" +
		anEv("content_block_start", `{"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":""}}`) +
		anEv("content_block_delta", `{"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"hmm "}}`) +
		anEv("content_block_delta", `{"type":"content_block_delta","index":0,"delta":{"type":"signature_delta","signature":"abc"}}`) +
		anText("Ciao ") + anText("mondo") + anStop("end_turn", 7)
	var cap captured
	srv := httptest.NewServer(cap.handler(serveSSE(stream)))
	defer srv.Close()
	c, closeIdle := newAnthropicTest(srv, testKey)
	defer closeIdle()

	req := Request{Model: "claude-x", Temperature: 0.5, MaxTokens: 100, Messages: []Message{
		{Role: RoleSystem, Content: "sys A"},
		{Role: RoleSystem, Content: "sys B"},
		{Role: RoleUser, Content: "bible", CacheBreakpoint: true},
		{Role: RoleAssistant, Content: "ok"},
		{Role: RoleUser, Content: "beat"},
	}}
	got := collect(context.Background(), c, req)
	if got.err != nil || got.text != "Ciao mondo" || got.reasoning != "hmm " {
		t.Fatalf("got %+v", got)
	}
	u := got.usage
	if u == nil || u.InputTokens != 360 || u.OutputTokens != 7 || u.CachedTokens != 300 || u.CacheWriteTokens != 50 || u.TTFT <= 0 {
		t.Fatalf("usage = %+v", u)
	}
	if cap.header.Get("x-api-key") != testKey || cap.header.Get("anthropic-version") != "2023-06-01" || cap.header.Get("Authorization") != "" {
		t.Errorf("headers = %v", cap.header)
	}
	if cap.path != "/v1/messages" || cap.body["stream"] != true || cap.body["max_tokens"] != 100.0 || cap.body["temperature"] != 0.5 {
		t.Errorf("path %q body %v", cap.path, cap.body)
	}
	if _, ok := cap.body["thinking"]; ok {
		t.Error("thinking must not be sent without a budget")
	}
	sys := cap.body["system"].([]any)
	if len(sys) != 2 || sys[0].(map[string]any)["cache_control"] != nil || sys[1].(map[string]any)["cache_control"].(map[string]any)["type"] != "ephemeral" {
		t.Errorf("system = %v", sys)
	}
	msgs := cap.body["messages"].([]any)
	if len(msgs) != 3 || msgs[1].(map[string]any)["role"] != "assistant" {
		t.Fatalf("messages = %v", msgs)
	}
	first := msgs[0].(map[string]any)["content"].([]any)[0].(map[string]any)
	if first["cache_control"] == nil || first["text"] != "bible" {
		t.Errorf("breakpoint block = %v", first)
	}
	if last := msgs[2].(map[string]any)["content"].([]any)[0].(map[string]any); last["cache_control"] != nil {
		t.Errorf("beat must not be cached: %v", last)
	}
}

func TestAnthropicCacheBreakpointLimit(t *testing.T) {
	var msgs []Message
	msgs = append(msgs, Message{Role: RoleSystem, Content: "s"})
	for range 6 {
		msgs = append(msgs, Message{Role: RoleUser, Content: "u", CacheBreakpoint: true})
	}
	sys, out := anthropicPrompt(msgs)
	n := 0
	if sys[0].CacheControl != nil {
		n++
	}
	for _, m := range out {
		if m.Content[0].CacheControl != nil {
			n++
		}
	}
	// The system block is last-of-system: 1 + 3 message breakpoints at most.
	if n > anthropicMaxBreakpoints {
		t.Fatalf("%d breakpoints", n)
	}
}

func TestAnthropicThinkingRequest(t *testing.T) {
	cases := []struct {
		name       string
		req        Request
		wantBudget float64
		wantMax    float64
		thinking   bool
	}{
		{"budget capped below max_tokens", Request{ReasoningBudget: 5000, MaxTokens: 2000}, 1999, 2000, true},
		{"max_tokens leaves no room", Request{ReasoningBudget: 5000, MaxTokens: 1024}, 0, 1024, false},
		{"max_tokens just above the minimum", Request{ReasoningBudget: 5000, MaxTokens: 1025}, 1024, 1025, true},
		{"max_tokens already above", Request{ReasoningBudget: 2000, MaxTokens: 4000}, 2000, 4000, true},
		{"minimum 1024", Request{ReasoningBudget: 10, MaxTokens: 4000}, 1024, 4000, true},
		{"effort medium", Request{ReasoningEffort: "medium", MaxTokens: 9000}, 8192, 9000, true},
		{"effort none", Request{ReasoningEffort: "none", ReasoningBudget: 5000, MaxTokens: 100}, 0, 100, false},
		{"no max_tokens", Request{ReasoningEffort: "low"}, 2048, 4096, true},
		{"default max below budget", Request{ReasoningEffort: "high"}, 4095, 4096, true},
		{"default max", Request{}, 0, 4096, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			var cap captured
			srv := httptest.NewServer(cap.handler(serveSSE(anEv("message_start", anStart) + anText("x") + anStop("end_turn", 1))))
			defer srv.Close()
			c, closeIdle := newAnthropicTest(srv, "k")
			defer closeIdle()
			tc.req.Model, tc.req.Temperature = "m", 0.7
			tc.req.TopP = ptr(0.9)
			tc.req.Messages = []Message{{Role: RoleUser, Content: "hi"}}
			if got := collect(context.Background(), c, tc.req); got.err != nil {
				t.Fatal(got.err)
			}
			th, has := cap.body["thinking"].(map[string]any)
			if has != tc.thinking {
				t.Fatalf("thinking = %v", cap.body["thinking"])
			}
			if has {
				if th["type"] != "enabled" || th["budget_tokens"] != tc.wantBudget {
					t.Errorf("thinking = %v", th)
				}
				if _, ok := cap.body["temperature"]; ok {
					t.Error("temperature sent with thinking")
				}
				if _, ok := cap.body["top_p"]; ok {
					t.Error("top_p sent with thinking")
				}
			} else if cap.body["temperature"] != 0.7 || cap.body["top_p"] != 0.9 {
				t.Errorf("sampling = %v %v", cap.body["temperature"], cap.body["top_p"])
			}
			if cap.body["max_tokens"] != tc.wantMax {
				t.Errorf("max_tokens = %v, want %v", cap.body["max_tokens"], tc.wantMax)
			}
		})
	}
}

func ptr[T any](v T) *T { return &v }

func TestAnthropicTopPRejectedRetry(t *testing.T) {
	var calls atomic.Int32
	var hadTopP atomic.Bool
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var b map[string]any
		_ = json.NewDecoder(r.Body).Decode(&b)
		hadTopP.Store(b["top_p"] != nil)
		if calls.Add(1) == 1 {
			w.WriteHeader(http.StatusBadRequest)
			_, _ = io.WriteString(w, `{"type":"error","error":{"type":"invalid_request_error","message":"temperature and top_p cannot both be specified for this model."}}`)
			return
		}
		serveSSE(anEv("message_start", anStart)+anText("ok")+anStop("end_turn", 1))(w, r)
	}))
	defer srv.Close()
	c, closeIdle := newAnthropicTest(srv, "k")
	defer closeIdle()
	req := Request{Model: "m", TopP: ptr(0.9), Messages: []Message{{Role: RoleUser, Content: "hi"}}}
	if got := collect(context.Background(), c, req); got.err != nil || got.text != "ok" {
		t.Fatalf("got %+v", got)
	}
	if calls.Load() != 2 || hadTopP.Load() {
		t.Fatalf("calls %d, top_p on retry %v", calls.Load(), hadTopP.Load())
	}
	collect(context.Background(), c, req) // remembered: no extra round trip
	if calls.Load() != 3 {
		t.Errorf("calls = %d, want 3", calls.Load())
	}
}

func TestAnthropicFinishLength(t *testing.T) {
	stream := anEv("message_start", anStart) + anText("cut") + anStop("max_tokens", 5)
	srv := httptest.NewServer(serveSSE(stream))
	defer srv.Close()
	c, closeIdle := newAnthropicTest(srv, "k")
	defer closeIdle()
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
}

func TestAnthropicReasoningExhaustedAndEmpty(t *testing.T) {
	think := anEv("message_start", anStart) +
		anEv("content_block_delta", `{"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"..."}}`) + anStop("max_tokens", 5)
	srv := httptest.NewServer(serveSSE(think))
	c, closeIdle := newAnthropicTest(srv, "k")
	if got := collect(context.Background(), c, simpleReq); !errors.Is(got.err, ErrReasoningExhausted) {
		t.Errorf("exhausted: %+v", got)
	}
	closeIdle()
	srv.Close()

	srv = httptest.NewServer(serveSSE(anEv("message_start", anStart) + anStop("end_turn", 0)))
	c, closeIdle = newAnthropicTest(srv, "k")
	if got := collect(context.Background(), c, simpleReq); !errors.Is(got.err, ErrEmptyResponse) {
		t.Errorf("empty: %+v", got)
	}
	closeIdle()
	srv.Close()

	srv = httptest.NewServer(serveSSE(""))
	c, closeIdle = newAnthropicTest(srv, "k")
	defer closeIdle()
	defer srv.Close()
	if got := collect(context.Background(), c, simpleReq); !errors.Is(got.err, ErrEmptyResponse) {
		t.Errorf("no data: %+v", got)
	}
}

func TestAnthropicMidStreamError(t *testing.T) {
	defer goleak.VerifyNone(t)
	stream := anEv("message_start", anStart) + anText("par") +
		anEv("error", withKey(`{"type":"error","error":{"type":"overloaded_error","message":"Overloaded KEY"}}`))
	srv := httptest.NewServer(serveSSE(stream))
	defer srv.Close()
	c, closeIdle := newAnthropicTest(srv, testKey)
	defer closeIdle()
	got := collect(context.Background(), c, simpleReq)
	var ae *APIError
	if !errors.Is(got.err, ErrUnavailable) || !errors.As(got.err, &ae) || ae.Code != "overloaded_error" {
		t.Fatalf("err = %v", got.err)
	}
	if got.text != "par" || strings.Contains(got.err.Error(), testKey) {
		t.Errorf("text %q err %q", got.text, got.err)
	}
}

func TestAnthropicHTTPErrors(t *testing.T) {
	for _, tc := range []struct {
		status int
		body   string
		want   error
	}{
		{401, `{"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}`, ErrAuth},
		{403, `{"type":"error","error":{"type":"permission_error","message":"no"}}`, ErrAuth},
		{429, `{"type":"error","error":{"type":"rate_limit_error","message":"slow"}}`, ErrRateLimited},
		{529, `{"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}`, ErrUnavailable},
		{400, `{"type":"error","error":{"type":"invalid_request_error","message":"prompt is too long: 300000 tokens"}}`, ErrContextLength},
		{400, `{"type":"error","error":{"type":"invalid_request_error","message":"bad"}}`, ErrBadRequest},
	} {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Retry-After", "3")
			w.WriteHeader(tc.status)
			_, _ = io.WriteString(w, tc.body)
		}))
		c, closeIdle := newAnthropicTest(srv, "k")
		got := collect(context.Background(), c, simpleReq)
		if !errors.Is(got.err, tc.want) {
			t.Errorf("%d: err = %v, want %v", tc.status, got.err, tc.want)
		}
		closeIdle()
		srv.Close()
	}
}

func TestAnthropicCancelStopsStream(t *testing.T) {
	defer goleak.VerifyNone(t)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = io.WriteString(w, anEv("message_start", anStart)+anText("first"))
		w.(http.Flusher).Flush()
		<-r.Context().Done()
	}))
	defer srv.Close()
	c, closeIdle := newAnthropicTest(srv, "k")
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

func TestAnthropicModelsPagination(t *testing.T) {
	var cap captured
	srv := httptest.NewServer(cap.handler(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("after_id") == "" {
			_, _ = io.WriteString(w, `{"data":[{"id":"claude-a"},{"id":"claude-b","max_input_tokens":1000000}],"has_more":true,"last_id":"claude-b"}`)
			return
		}
		if r.URL.Query().Get("after_id") != "claude-b" {
			t.Errorf("after_id = %q", r.URL.Query().Get("after_id"))
		}
		_, _ = io.WriteString(w, `{"data":[{"id":"other"}],"has_more":false,"last_id":"other"}`)
	}))
	defer srv.Close()
	c, closeIdle := newAnthropicTest(srv, "k")
	defer closeIdle()
	models, err := c.Models(context.Background())
	if err != nil || len(models) != 3 || cap.n.Load() != 2 {
		t.Fatalf("models = %+v, %v (%d calls)", models, err, cap.n.Load())
	}
	if models[0].ContextWindow != 200000 || models[1].ContextWindow != 1000000 || models[2].ContextWindow != 0 {
		t.Errorf("windows = %+v", models)
	}
	if cap.header.Get("x-api-key") != "k" {
		t.Errorf("headers = %v", cap.header)
	}
}

func TestAnthropicCountTokens(t *testing.T) {
	var cap captured
	srv := httptest.NewServer(cap.handler(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.WriteString(w, `{"input_tokens":42}`)
	}))
	defer srv.Close()
	c, closeIdle := newAnthropicTest(srv, "k")
	defer closeIdle()
	var tc TokenCounter = c
	n, err := tc.CountTokens(context.Background(), Request{Model: "m", MaxTokens: 50, Messages: []Message{{Role: RoleSystem, Content: "s"}, {Role: RoleUser, Content: "hi"}}})
	if err != nil || n != 42 || cap.path != "/v1/messages/count_tokens" {
		t.Fatalf("n=%d err=%v path=%s", n, err, cap.path)
	}
	for _, k := range []string{"stream", "max_tokens", "temperature"} {
		if _, ok := cap.body[k]; ok {
			t.Errorf("%s must not be sent to count_tokens", k)
		}
	}
	if cap.body["system"] == nil || cap.body["messages"] == nil {
		t.Errorf("body = %v", cap.body)
	}
}

func toolStream(parts ...string) string {
	s := anEv("message_start", anStart) +
		anEv("content_block_start", `{"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"t","name":"report","input":{}}}`)
	for _, p := range parts {
		b, _ := json.Marshal(p)
		s += anEv("content_block_delta", `{"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":`+string(b)+`}}`)
	}
	return s + anStop("tool_use", 9)
}

func TestAnthropicGenerateJSONTool(t *testing.T) {
	var cap captured
	srv := httptest.NewServer(cap.handler(serveSSE(toolStream(`{"score":`, `8}`))))
	defer srv.Close()
	c, closeIdle := newAnthropicTest(srv, "k")
	defer closeIdle()
	schema := JSONSchema{Name: "report", Schema: json.RawMessage(`{"type":"object","properties":{"score":{"type":"integer"}}}`)}
	req := simpleReq
	req.ReasoningBudget = 4000 // must be ignored with a forced tool
	doc, usage, err := c.GenerateJSON(context.Background(), req, schema)
	if err != nil || string(doc) != `{"score":8}` {
		t.Fatalf("doc=%s err=%v", doc, err)
	}
	if usage.OutputTokens != 9 || usage.CachedTokens != 300 {
		t.Errorf("usage = %+v", usage)
	}
	tools := cap.body["tools"].([]any)
	tool := tools[0].(map[string]any)
	if tool["name"] != "report" || tool["input_schema"].(map[string]any)["type"] != "object" {
		t.Errorf("tools = %v", tools)
	}
	if tc := cap.body["tool_choice"].(map[string]any); tc["type"] != "tool" || tc["name"] != "report" {
		t.Errorf("tool_choice = %v", tc)
	}
	if _, ok := cap.body["thinking"]; ok {
		t.Error("thinking sent with a forced tool")
	}
}

func TestAnthropicGenerateJSONRetry(t *testing.T) {
	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if calls.Add(1) == 1 {
			serveSSE(toolStream(`{"score":`))(w, r) // truncated
			return
		}
		serveSSE(toolStream(`{"score":3}`))(w, r)
	}))
	defer srv.Close()
	c, closeIdle := newAnthropicTest(srv, "k")
	defer closeIdle()
	doc, usage, err := c.GenerateJSON(context.Background(), simpleReq, JSONSchema{Name: "r", Schema: json.RawMessage(`{"type":"object"}`)})
	if err != nil || string(doc) != `{"score":3}` || calls.Load() != 2 {
		t.Fatalf("doc=%s err=%v calls=%d", doc, err, calls.Load())
	}
	if usage.OutputTokens != 18 {
		t.Errorf("usage must sum both calls: %+v", usage)
	}

	// Always invalid: two calls at most, then ErrInvalidJSON.
	calls.Store(0)
	srv2 := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		serveSSE(toolStream("not json"))(w, r)
	}))
	defer srv2.Close()
	c2, closeIdle2 := newAnthropicTest(srv2, "k")
	defer closeIdle2()
	if _, _, err := c2.GenerateJSON(context.Background(), simpleReq, JSONSchema{Name: "r", Schema: json.RawMessage(`{}`)}); !errors.Is(err, ErrInvalidJSON) || calls.Load() != 2 {
		t.Fatalf("err=%v calls=%d", err, calls.Load())
	}
}

func TestAnthropicPing(t *testing.T) {
	srv := httptest.NewServer(serveSSE(anEv("message_start", anStart) + anText("Hi") + anStop("end_turn", 1)))
	defer srv.Close()
	c, closeIdle := newAnthropicTest(srv, "k")
	defer closeIdle()
	ct, err := c.Ping(context.Background(), "m")
	if err != nil || !ct.OK {
		t.Fatalf("ping = %+v, %v", ct, err)
	}
	bad := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusUnauthorized)
		_, _ = io.WriteString(w, withKey(`{"error":{"type":"authentication_error","message":"bad x-api-key: KEY"}}`))
	}))
	defer bad.Close()
	c2, closeIdle2 := newAnthropicTest(bad, testKey)
	defer closeIdle2()
	ct, err = c2.Ping(context.Background(), "m")
	if err != nil || ct.OK || ct.Error == "" || strings.Contains(ct.Error, testKey) {
		t.Fatalf("bad ping = %+v, %v", ct, err)
	}
}

func TestAnthropicBaseNormalizeAndRedirect(t *testing.T) {
	if got := normalizeAnthropicBase(""); got != "https://api.anthropic.com" {
		t.Error(got)
	}
	if got := normalizeAnthropicBase("https://proxy.example/v1/"); got != "https://proxy.example" {
		t.Error(got)
	}
	other := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		t.Errorf("redirect followed with key %q", r.Header.Get("x-api-key"))
	}))
	defer other.Close()
	srv := httptest.NewServer(http.RedirectHandler(other.URL+"/v1/messages", http.StatusTemporaryRedirect))
	defer srv.Close()
	c := NewAnthropic(srv.URL, "k")
	if got := collect(context.Background(), c, simpleReq); !errors.Is(got.err, ErrUnavailable) {
		t.Errorf("err = %v", got.err)
	}
}

func TestSanitizeAnthropicGeminiKeys(t *testing.T) {
	for _, in := range []string{
		"bad x-api-key: sk-ant-AAAA1111",
		"headers {x-goog-api-key=AIzaSyXXXX}",
		"POST https://h/v1beta/models/m:stream?alt=sse&key=AIzaSyXXXX failed",
		`"x-api-key": "sk-ant-AAAA1111"`,
	} {
		out := sanitize(in, "")
		if strings.Contains(out, "AAAA1111") || strings.Contains(out, "AIzaSyXXXX") {
			t.Errorf("%q -> %q", in, out)
		}
	}
	if out := sanitize("invalid x-api-key", ""); out != "invalid x-api-key" {
		t.Errorf("over-redacted: %q", out)
	}
}
