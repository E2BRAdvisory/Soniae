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
	"testing"
	"time"

	"go.uber.org/goleak"
)

func modelsServer(routes map[string]string) (*httptest.Server, *sync.Map) {
	hits := &sync.Map{}
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Store(r.Method+" "+r.URL.Path, true)
		body, ok := routes[r.URL.Path]
		if !ok {
			http.NotFound(w, r)
			return
		}
		_, _ = io.WriteString(w, body)
	})), hits
}

func windows(t *testing.T, c *OpenAI) map[string]int {
	t.Helper()
	ms, err := c.Models(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	out := map[string]int{}
	for _, m := range ms {
		out[m.ID] = m.ContextWindow
	}
	return out
}

func TestModelsPlainNoEnrichment(t *testing.T) {
	srv, _ := modelsServer(map[string]string{"/v1/models": `{"data":[{"id":"gpt-x"},{"id":"gpt-y"}]}`})
	defer srv.Close()
	c, closeIdle := newTestClient(srv, "")
	defer closeIdle()
	got := windows(t, c)
	if len(got) != 2 || got["gpt-x"] != 0 || got["gpt-y"] != 0 {
		t.Fatalf("%v", got)
	}
}

func TestModelsContextFromList(t *testing.T) {
	srv, hits := modelsServer(map[string]string{"/v1/models": `{"data":[{"id":"a","context_length":32000},{"id":"b","max_model_len":4096}]}`})
	defer srv.Close()
	c, closeIdle := newTestClient(srv, "")
	defer closeIdle()
	got := windows(t, c)
	if got["a"] != 32000 || got["b"] != 4096 {
		t.Fatalf("%v", got)
	}
	if _, probed := hits.Load("GET /api/v0/models"); probed {
		t.Error("enrichment should not run when /models already has the windows")
	}
}

func TestModelsLMStudioEnrichment(t *testing.T) {
	srv, _ := modelsServer(map[string]string{
		"/v1/models":     `{"data":[{"id":"qwen"},{"id":"other"}]}`,
		"/api/v0/models": `{"data":[{"id":"qwen","max_context_length":131072,"loaded_context_length":4096}]}`,
	})
	defer srv.Close()
	c, closeIdle := newTestClient(srv, "")
	defer closeIdle()
	got := windows(t, c)
	if got["qwen"] != 131072 || got["other"] != 0 {
		t.Fatalf("%v", got)
	}
}

func TestModelsOllamaEnrichment(t *testing.T) {
	var mu sync.Mutex
	var shown []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/v1/models":
			_, _ = io.WriteString(w, `{"data":[{"id":"llama3"},{"id":"gemma"},{"id":"embed"},{"id":"x1"},{"id":"x2"},{"id":"x3"}]}`)
		case "/api/show":
			var in struct{ Model string }
			_ = json.NewDecoder(r.Body).Decode(&in)
			mu.Lock()
			shown = append(shown, in.Model)
			mu.Unlock()
			switch in.Model {
			case "llama3":
				_, _ = io.WriteString(w, `{"model_info":{"general.architecture":"llama","llama.context_length":8192,"other.context_length":1}}`)
			case "gemma":
				_, _ = io.WriteString(w, `{"model_info":{"general.architecture":"gemma2","gemma2.context_length":16384}}`)
			case "embed":
				_, _ = io.WriteString(w, `{"model_info":{"bert.context_length":512}}`) // no architecture key: suffix fallback
			default:
				http.Error(w, "boom", http.StatusInternalServerError)
			}
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()
	c, closeIdle := newTestClient(srv, "")
	defer closeIdle()
	got := windows(t, c)
	if got["llama3"] != 8192 || got["gemma"] != 16384 || got["embed"] != 512 || got["x1"] != 0 {
		t.Fatalf("%v", got)
	}
	mu.Lock()
	defer mu.Unlock()
	if len(shown) != 6 {
		t.Errorf("api/show called for %v", shown)
	}
}

func TestModelsEnrichmentTimeoutIsNotAnError(t *testing.T) {
	defer goleak.VerifyNone(t)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/v1/models" {
			_, _ = io.WriteString(w, `{"data":[{"id":"m"}]}`)
			return
		}
		_, _ = io.Copy(io.Discard, r.Body)
		<-r.Context().Done()
	}))
	c, closeIdle := newTestClient(srv, "", WithEnrichTimeout(50*time.Millisecond))
	begin := time.Now()
	got := windows(t, c)
	if got["m"] != 0 || time.Since(begin) > time.Second {
		t.Fatalf("%v after %v", got, time.Since(begin))
	}
	closeIdle()
	srv.Close()
}

func TestModelsErrors(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, "unauthorized "+testKey, http.StatusUnauthorized)
	}))
	defer srv.Close()
	c, closeIdle := newTestClient(srv, testKey)
	defer closeIdle()
	_, err := c.Models(context.Background())
	if !errors.Is(err, ErrAuth) || strings.Contains(err.Error(), testKey) {
		t.Fatalf("err = %v", err)
	}
}

// ---- GenerateJSON ----

var testSchema = JSONSchema{Name: "review", Schema: json.RawMessage(`{"type":"object","properties":{"score":{"type":"number"}}}`)}

func completion(content string) string {
	b, _ := json.Marshal(content)
	return `{"choices":[{"message":{"content":` + string(b) + `}}],"usage":{"prompt_tokens":10,"completion_tokens":3}}`
}

type jsonServer struct {
	mu     sync.Mutex
	bodies []map[string]any
	reply  func(n int, w http.ResponseWriter)
}

func (j *jsonServer) handler(w http.ResponseWriter, r *http.Request) {
	var body map[string]any
	_ = json.NewDecoder(r.Body).Decode(&body)
	j.mu.Lock()
	j.bodies = append(j.bodies, body)
	n := len(j.bodies)
	j.mu.Unlock()
	j.reply(n, w)
}

func TestGenerateJSONSchemaMode(t *testing.T) {
	js := &jsonServer{reply: func(_ int, w http.ResponseWriter) {
		_, _ = io.WriteString(w, completion(`{"score":8.5}`))
	}}
	srv := httptest.NewServer(http.HandlerFunc(js.handler))
	defer srv.Close()
	c, closeIdle := newTestClient(srv, "")
	defer closeIdle()
	doc, usage, err := c.GenerateJSON(context.Background(), simpleReq, testSchema)
	if err != nil || string(doc) != `{"score":8.5}` {
		t.Fatalf("doc=%s err=%v", doc, err)
	}
	if usage.InputTokens != 10 || usage.OutputTokens != 3 {
		t.Errorf("usage = %+v", usage)
	}
	rf := js.bodies[0]["response_format"].(map[string]any)
	sch := rf["json_schema"].(map[string]any)
	if rf["type"] != "json_schema" || sch["name"] != "review" || sch["strict"] != true || sch["schema"] == nil || js.bodies[0]["stream"] != false {
		t.Errorf("request = %v", js.bodies[0])
	}
}

func TestGenerateJSONFallbackAndFence(t *testing.T) {
	js := &jsonServer{reply: func(n int, w http.ResponseWriter) {
		if n == 1 {
			http.Error(w, `{"error":{"message":"'response_format' of type 'json_schema' is not supported"}}`, http.StatusBadRequest)
			return
		}
		_, _ = io.WriteString(w, completion("```json\n{\"score\": 3}\n```"))
	}}
	srv := httptest.NewServer(http.HandlerFunc(js.handler))
	defer srv.Close()
	c, closeIdle := newTestClient(srv, "")
	defer closeIdle()
	doc, _, err := c.GenerateJSON(context.Background(), simpleReq, testSchema)
	if err != nil || string(doc) != `{"score": 3}` {
		t.Fatalf("doc=%s err=%v", doc, err)
	}
	if len(js.bodies) != 2 {
		t.Fatalf("%d requests", len(js.bodies))
	}
	rf := js.bodies[1]["response_format"].(map[string]any)
	msgs := js.bodies[1]["messages"].([]any)
	first := msgs[0].(map[string]any)
	if rf["type"] != "json_object" || first["role"] != "system" || !strings.Contains(first["content"].(string), "JSON Schema") || len(msgs) != 2 {
		t.Errorf("fallback request = %v", js.bodies[1])
	}
}

func TestGenerateJSONRetryThenSuccess(t *testing.T) {
	js := &jsonServer{reply: func(n int, w http.ResponseWriter) {
		if n == 1 {
			_, _ = io.WriteString(w, completion("Sure! here is the review"))
			return
		}
		_, _ = io.WriteString(w, completion("<think>hmm</think>{\"score\":1}"))
	}}
	srv := httptest.NewServer(http.HandlerFunc(js.handler))
	defer srv.Close()
	c, closeIdle := newTestClient(srv, "")
	defer closeIdle()
	doc, usage, err := c.GenerateJSON(context.Background(), simpleReq, testSchema)
	if err != nil || string(doc) != `{"score":1}` || usage.InputTokens != 20 {
		t.Fatalf("doc=%s usage=%+v err=%v", doc, usage, err)
	}
}

func TestGenerateJSONInvalidTwice(t *testing.T) {
	js := &jsonServer{reply: func(_ int, w http.ResponseWriter) {
		_, _ = io.WriteString(w, completion("not json {"))
	}}
	srv := httptest.NewServer(http.HandlerFunc(js.handler))
	defer srv.Close()
	c, closeIdle := newTestClient(srv, "")
	defer closeIdle()
	_, _, err := c.GenerateJSON(context.Background(), simpleReq, testSchema)
	if !errors.Is(err, ErrInvalidJSON) {
		t.Fatalf("err = %v", err)
	}
	if len(js.bodies) != 2 {
		t.Errorf("%d requests, want exactly 2 (one retry)", len(js.bodies))
	}
}

func TestGenerateJSONOtherBadRequestDoesNotFallBack(t *testing.T) {
	js := &jsonServer{reply: func(_ int, w http.ResponseWriter) {
		http.Error(w, `{"error":{"message":"unknown model"}}`, http.StatusBadRequest)
	}}
	srv := httptest.NewServer(http.HandlerFunc(js.handler))
	defer srv.Close()
	c, closeIdle := newTestClient(srv, "")
	defer closeIdle()
	_, _, err := c.GenerateJSON(context.Background(), simpleReq, testSchema)
	if !errors.Is(err, ErrBadRequest) || len(js.bodies) != 1 {
		t.Fatalf("err=%v requests=%d", err, len(js.bodies))
	}
}

// ---- Ping ----

func TestPingMeasuresTTFTAndStopsAtFirstDelta(t *testing.T) {
	defer goleak.VerifyNone(t)
	var body map[string]any
	closed := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewDecoder(r.Body).Decode(&body)
		time.Sleep(60 * time.Millisecond)
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = io.WriteString(w, contentEvent("Hi"))
		w.(http.Flusher).Flush()
		<-r.Context().Done()
		close(closed)
	}))
	c, closeIdle := newTestClient(srv, "")
	res, err := c.Ping(context.Background(), "m")
	if err != nil || !res.OK || res.TTFTMs < 55 || res.TTFTMs > 1500 {
		t.Fatalf("res=%+v err=%v", res, err)
	}
	select {
	case <-closed:
	case <-time.After(2 * time.Second):
		t.Fatal("stream not closed after the first delta")
	}
	if body["max_tokens"] != float64(8) {
		t.Errorf("max_tokens = %v", body["max_tokens"])
	}
	closeIdle()
	srv.Close()
}

func TestPingReportsFailureWithoutKey(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, "invalid key "+testKey, http.StatusUnauthorized)
	}))
	defer srv.Close()
	c, closeIdle := newTestClient(srv, testKey)
	defer closeIdle()
	res, err := c.Ping(context.Background(), "m")
	if err != nil || res.OK || res.Error == "" || strings.Contains(res.Error, testKey) {
		t.Fatalf("res=%+v err=%v", res, err)
	}
}

func TestPingEmptyStream(t *testing.T) {
	srv := httptest.NewServer(serveSSE("data: [DONE]\n\n"))
	defer srv.Close()
	c, closeIdle := newTestClient(srv, "")
	defer closeIdle()
	if res, err := c.Ping(context.Background(), "m"); err != nil || res.OK || res.Error == "" {
		t.Fatalf("res=%+v err=%v", res, err)
	}
}

func TestPingParentCancelled(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.Copy(io.Discard, r.Body) // lets the server notice the disconnect
		<-r.Context().Done()
	}))
	defer srv.Close()
	c, closeIdle := newTestClient(srv, "")
	defer closeIdle()
	ctx, cancel := context.WithCancel(context.Background())
	time.AfterFunc(50*time.Millisecond, cancel)
	if _, err := c.Ping(ctx, "m"); !errors.Is(err, context.Canceled) {
		t.Fatalf("err = %v", err)
	}
}
