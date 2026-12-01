package llm

import (
	"context"
	"errors"
	"net/http/httptest"
	"strings"
	"testing"
)

// strictReq is what Prompt.Messages produces: system, stable (breakpoint), variable.
func strictReq() Request {
	return Request{Model: "m", Messages: []Message{
		{Role: RoleSystem, Content: "sys"},
		{Role: RoleUser, Content: "bible", CacheBreakpoint: true},
		{Role: RoleUser, Content: "beat"},
	}}
}

func TestOpenAIMergesAdjacentRoles(t *testing.T) {
	var cap captured
	srv := httptest.NewServer(cap.handler(serveSSE(contentEvent("x") + stopEvent)))
	defer srv.Close()
	c, closeIdle := newTestClient(srv, "")
	defer closeIdle()
	req := strictReq()
	req.Messages = append([]Message{{Role: RoleSystem, Content: "custom"}}, req.Messages...)
	if got := collect(context.Background(), c, req); got.err != nil {
		t.Fatal(got.err)
	}
	msgs := cap.body["messages"].([]any)
	if len(msgs) != 2 {
		t.Fatalf("messages = %v", msgs)
	}
	if m := msgs[0].(map[string]any); m["role"] != "system" || m["content"] != "custom\n\nsys" {
		t.Errorf("system = %v", m)
	}
	if m := msgs[1].(map[string]any); m["role"] != "user" || m["content"] != "bible\n\nbeat" {
		t.Errorf("user = %v", m)
	}
	if len(req.Messages) != 4 {
		t.Error("the caller's slice must not change")
	}
}

func TestAnthropicKeepsCacheBlocksInOneMessage(t *testing.T) {
	var cap captured
	srv := httptest.NewServer(cap.handler(serveSSE(anEv("message_start", anStart) + anText("x") + anStop("end_turn", 1))))
	defer srv.Close()
	c, closeIdle := newAnthropicTest(srv, "k")
	defer closeIdle()
	if got := collect(context.Background(), c, strictReq()); got.err != nil {
		t.Fatal(got.err)
	}
	msgs := cap.body["messages"].([]any)
	if len(msgs) != 1 {
		t.Fatalf("messages = %v", msgs)
	}
	blocks := msgs[0].(map[string]any)["content"].([]any)
	if len(blocks) != 2 || blocks[0].(map[string]any)["cache_control"] == nil || blocks[1].(map[string]any)["cache_control"] != nil ||
		blocks[0].(map[string]any)["text"] != "bible" || blocks[1].(map[string]any)["text"] != "beat" {
		t.Errorf("blocks = %v", blocks)
	}
}

func TestGeminiMergesAdjacentUserPartsWithoutCache(t *testing.T) {
	var cap captured
	srv := httptest.NewServer(cap.handler(serveSSE(gemText("x", false) + gemFinish("STOP", gemUsageJSON))))
	defer srv.Close()
	c, closeIdle := newGeminiTest(srv, "k")
	defer closeIdle()
	if got := collect(context.Background(), c, strictReq()); got.err != nil {
		t.Fatal(got.err)
	}
	contents := cap.body["contents"].([]any)
	if len(contents) != 1 {
		t.Fatalf("contents = %v", contents)
	}
	parts := contents[0].(map[string]any)["parts"].([]any)
	if len(parts) != 2 || parts[0].(map[string]any)["text"] != "bible" || parts[1].(map[string]any)["text"] != "beat" {
		t.Errorf("parts = %v", parts)
	}
}

func TestGeminiThinkingBudgetLeavesRoomForTheText(t *testing.T) {
	for _, tc := range []struct {
		name   string
		req    Request
		budget float64
	}{
		{"capped to half of the output", Request{MaxTokens: 1000, ReasoningBudget: 8000}, 500},
		{"under the cap is kept", Request{MaxTokens: 4000, ReasoningBudget: 1000}, 1000},
		{"no max, no cap", Request{ReasoningBudget: 8000}, 8000},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var cap captured
			srv := httptest.NewServer(cap.handler(serveSSE(gemText("x", false) + gemFinish("STOP", gemUsageJSON))))
			defer srv.Close()
			c, closeIdle := newGeminiTest(srv, "k")
			defer closeIdle()
			req := tc.req
			req.Model, req.Messages = "m", []Message{{Role: RoleUser, Content: "hi"}}
			if got := collect(context.Background(), c, req); got.err != nil {
				t.Fatal(got.err)
			}
			gc := cap.body["generationConfig"].(map[string]any)
			if got := gc["thinkingConfig"].(map[string]any)["thinkingBudget"]; got != tc.budget {
				t.Errorf("thinkingBudget = %v, want %v", got, tc.budget)
			}
		})
	}
}

func TestTruncatedStreamsAreUnavailable(t *testing.T) {
	cases := map[string]struct {
		stream string
		make   func(srv *httptest.Server) (Provider, func())
	}{
		"openai no DONE no finish": {contentEvent("abc"), func(s *httptest.Server) (Provider, func()) { return newTestClient(s, "") }},
		"anthropic no message_stop": {
			anEv("message_start", anStart) + anEv("content_block_delta", `{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"abc"}}`),
			func(s *httptest.Server) (Provider, func()) { return newAnthropicTest(s, "k") },
		},
		"gemini no finishReason": {gemText("abc", false), func(s *httptest.Server) (Provider, func()) { return newGeminiTest(s, "k") }},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			srv := httptest.NewServer(serveSSE(tc.stream))
			defer srv.Close()
			p, closeIdle := tc.make(srv)
			defer closeIdle()
			got := collect(context.Background(), p, strictReq())
			if got.text != "abc" || !errors.Is(got.err, ErrUnavailable) || !strings.Contains(got.err.Error(), "interrupted") {
				t.Fatalf("%+v", got)
			}
		})
	}
}

func TestOpenAIDoneWithoutFinishReasonIsComplete(t *testing.T) {
	srv := httptest.NewServer(serveSSE(contentEvent("abc") + "data: [DONE]\n\n"))
	defer srv.Close()
	c, closeIdle := newTestClient(srv, "")
	defer closeIdle()
	if got := collect(context.Background(), c, strictReq()); got.err != nil || got.text != "abc" {
		t.Fatalf("%+v", got)
	}
}
