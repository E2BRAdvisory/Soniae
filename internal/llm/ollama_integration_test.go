//go:build integration

package llm

import (
	"context"
	"encoding/json"
	"os"
	"strings"
	"testing"
	"time"
)

// Optional tests against a local Ollama (the only network they use):
//
//	SONIAE_OLLAMA_MODEL=gemma3:1b-it-qat task test-ollama
//
// SONIAE_OLLAMA_URL defaults to http://localhost:11434/v1.
func ollamaDriver(t *testing.T) (*OpenAI, string) {
	t.Helper()
	model := os.Getenv("SONIAE_OLLAMA_MODEL")
	if model == "" {
		t.Skip("SONIAE_OLLAMA_MODEL not set")
	}
	url := os.Getenv("SONIAE_OLLAMA_URL")
	if url == "" {
		url = "http://localhost:11434/v1"
	}
	return NewOpenAI(url, ""), model
}

func TestOllamaModels(t *testing.T) {
	c, model := ollamaDriver(t)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	models, err := c.Models(ctx)
	if err != nil {
		t.Fatal(err)
	}
	for _, m := range models {
		if m.ID == model {
			if m.ContextWindow <= 0 {
				t.Errorf("model %s has no context window", model)
			}
			return
		}
	}
	t.Fatalf("model %s not in %v", model, models)
}

func TestOllamaPing(t *testing.T) {
	c, model := ollamaDriver(t)
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	res, err := c.Ping(ctx, model)
	if err != nil || !res.OK {
		t.Fatalf("res=%+v err=%v", res, err)
	}
	t.Logf("TTFT %d ms", res.TTFTMs)
}

func TestOllamaStream(t *testing.T) {
	c, model := ollamaDriver(t)
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	got := collect(ctx, c, Request{
		Model:           model,
		Messages:        []Message{{Role: RoleUser, Content: "Write one short sentence about the sea."}},
		Temperature:     0.5,
		MaxTokens:       150,
		ReasoningEffort: "none",
	})
	if got.err != nil {
		t.Fatal(got.err)
	}
	if strings.TrimSpace(got.text) == "" {
		t.Fatal("empty text")
	}
	t.Logf("text=%q reasoning=%d chars usage=%+v", got.text, len(got.reasoning), got.usage)
}

func TestOllamaGenerateJSON(t *testing.T) {
	c, model := ollamaDriver(t)
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	schema := JSONSchema{Name: "review", Schema: json.RawMessage(`{"type":"object","properties":{"score":{"type":"number"},"notes":{"type":"array","items":{"type":"string"}}},"required":["score","notes"],"additionalProperties":false}`)}
	doc, _, err := c.GenerateJSON(ctx, Request{
		Model:           model,
		Messages:        []Message{{Role: RoleUser, Content: "Review the sentence 'The sea was calm.' Give a score from 0 to 100 and one short note."}},
		MaxTokens:       400,
		ReasoningEffort: "none",
	}, schema)
	if err != nil {
		t.Fatal(err)
	}
	var out struct {
		Score *float64  `json:"score"`
		Notes *[]string `json:"notes"`
	}
	if err := json.Unmarshal(doc, &out); err != nil || out.Score == nil || out.Notes == nil {
		t.Fatalf("doc %s does not satisfy the schema (err=%v)", doc, err)
	}
}
