//go:build integration

package services

import (
	"context"
	"database/sql"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/efremropelato/soniae/internal/domain"
)

// Optional end-to-end test of the Writer pipeline against a local Ollama (the
// only network it uses):
//
//	SONIAE_OLLAMA_MODEL=gemma3:1b-it-qat task test-ollama
//
// SONIAE_OLLAMA_URL defaults to http://localhost:11434/v1.
func TestOllamaWriterPipeline(t *testing.T) {
	model := os.Getenv("SONIAE_OLLAMA_MODEL")
	if model == "" {
		t.Skip("SONIAE_OLLAMA_MODEL not set")
	}
	url := os.Getenv("SONIAE_OLLAMA_URL")
	if url == "" {
		url = "http://localhost:11434/v1"
	}
	ctx := context.Background()
	env := newStudioEnvFor(t, url, model, 400)
	beat := "Marta lascia la casa dei nonni all'alba, senza salutare nessuno. Scrivi in italiano, in prosa narrativa."
	if _, err := env.project.UpdateNode(ctx, domain.UpdateNodeInput{ID: env.scene.ID, BeatPrompt: &beat}); err != nil {
		t.Fatal(err)
	}
	env.saveDraft(t, env.scene.ID, "Marta guardava la casa.")

	id := env.run(t)
	deadline := time.Now().Add(4 * time.Minute)
	env.em.waitFor(t, "the job to end", func() bool {
		if time.Now().After(deadline) {
			t.Fatal("pipeline timed out")
		}
		return env.job(t, id).Status != domain.JobRunning
	})
	evs := env.em.waitTerminal(t, id)
	j := env.job(t, id)
	if j.Status != domain.JobCompleted {
		t.Fatalf("job = %+v, events = %+v", j, evs)
	}

	streamed := env.em.chunkText(id)
	rev, err := env.project.GetRevision(ctx, j.RevisionID)
	if err != nil {
		t.Fatal(err)
	}
	if strings.TrimSpace(rev.ContentMD) == "" || rev.AuthorType != domain.AuthorWriterAI || rev.ModelUsed != model {
		t.Fatalf("revision = %+v", rev)
	}
	if strings.TrimSpace(streamed) != rev.ContentMD {
		t.Errorf("streamed text differs from the revision:\n%q\n%q", streamed, rev.ContentMD)
	}
	t.Logf("generated text (%d chars):\n%s", len(rev.ContentMD), rev.ContentMD)

	cp := filepath.Join(env.dir, "copy.soniae")
	if err := env.project.SaveProjectCopy(ctx, cp); err != nil {
		t.Fatal(err)
	}
	db, err := sql.Open("sqlite", cp)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	var in, out int
	if err := db.QueryRow("SELECT tokens_in, tokens_out FROM llm_usage WHERE job_id = ?", id).Scan(&in, &out); err != nil {
		t.Fatal(err)
	}
	if in <= 0 || out <= 0 {
		t.Errorf("usage = %d in, %d out", in, out)
	}
	t.Logf("usage: %d tokens in, %d tokens out (model %s)", in, out, j.Model)

	// The author accepts the AI text.
	res, err := env.studio.AcceptMerge(ctx, env.scene.ID, j.SnapshotRevisionID, rev.ContentMD)
	if err != nil {
		t.Fatal(err)
	}
	if res.Revision.AuthorType != domain.AuthorHuman || res.Draft.ContentMD != rev.ContentMD {
		t.Errorf("AcceptMerge = %+v", res)
	}
}
