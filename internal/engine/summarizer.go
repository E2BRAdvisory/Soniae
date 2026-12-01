package engine

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"strings"

	"github.com/efremropelato/soniae/internal/domain"
	"github.com/efremropelato/soniae/internal/llm"
)

// ApproveResult is the outcome of Approve: the approved scene, the active
// revision that froze its text and the Summarizer job that was started.
type ApproveResult struct {
	Node     domain.Node
	Revision domain.Revision
	JobID    string
}

// Approve approves a scene (ADR 0016) and starts the Summarizer in a
// background job of the same registry (cancelable, one job per scene). The
// approval is synchronous and does not depend on the Summarizer: if the job
// fails the scene stays approved and its summary is missing. revisionID is
// the active revision the author saw (domain.ErrStaleBase otherwise).
func (e *Engine) Approve(ctx context.Context, sceneID, revisionID string) (ApproveResult, error) {
	if strings.TrimSpace(sceneID) == "" {
		return ApproveResult{}, fmt.Errorf("%w: empty scene ID", domain.ErrInvalidInput)
	}
	// The scene is reserved first, so no pipeline can start between the
	// approval and the summary.
	jctx, j, err := e.newJob(sceneID, domain.ModeSummarize, false)
	if err != nil {
		return ApproveResult{}, err
	}
	node, rev, err := e.sink.ApproveScene(ctx, sceneID, revisionID)
	if err != nil {
		e.abandon(j)
		return ApproveResult{}, err
	}
	j.update(func(i *domain.JobInfo) { i.RevisionID = rev.ID })
	e.jobs.Store(j.info.JobID, j)
	go e.run(jctx, j, func(ctx context.Context, j *job) error { return e.runSummary(ctx, j, rev) })
	return ApproveResult{Node: node, Revision: rev, JobID: j.info.JobID}, nil
}

// runSummary writes the summary of the approved scene and rebuilds the one of
// its chapter from the summaries of the chapter's approved scenes (ADR 0008).
func (e *Engine) runSummary(ctx context.Context, j *job, rev domain.Revision) error {
	info := j.snapshot()
	e.setStage(j, StageAssembling, 0)
	prov, profile, err := e.res.Resolve(domain.RoleSummarizer)
	if err != nil {
		return fmt.Errorf("assembling: resolve summarizer: %w", err)
	}
	sc, err := e.src.LoadSceneContext(ctx, info.SceneID)
	if err != nil {
		return fmt.Errorf("assembling: load scene context: %w", err)
	}
	j.update(func(i *domain.JobInfo) { i.Model = profile.Model })

	system, err := renderSummarizerSystem(false)
	if err != nil {
		return err
	}
	user, err := renderSummarizerScene(summarizerData{
		ChapterTitle: sc.ChapterTitle, SceneTitle: strings.TrimSpace(sc.Scene.Title), Text: strings.TrimSpace(rev.ContentMD),
	})
	if err != nil {
		return err
	}
	out, err := e.summarize(ctx, j, prov, profile, Prompt{System: system, User: user})
	if err != nil {
		return err
	}
	wctx := context.WithoutCancel(ctx)
	saved, err := e.sink.SaveSceneSummary(wctx, info.SceneID, rev.ID, out.Summary)
	if err != nil {
		return fmt.Errorf("save scene summary: %w", err)
	}
	j.update(func(i *domain.JobInfo) { i.Facts = out.Facts })
	if !saved {
		slog.Info("scene summary dropped: the scene is no longer approved or its text changed", "job", info.JobID, "scene", info.SceneID)
		return nil
	}
	if sc.Scene.ParentID == nil {
		return nil
	}
	return e.rebuildChapterSummary(ctx, j, prov, profile, sc)
}

// rebuildChapterSummary regenerates the summary of the chapter from the
// summaries of its approved scenes. A single scene is its own chapter
// summary, with no model call.
func (e *Engine) rebuildChapterSummary(ctx context.Context, j *job, prov llm.Provider, profile domain.RoleProfile, sc domain.SceneContext) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	chapterID := *sc.Scene.ParentID
	scenes, err := e.src.ChapterSceneSummaries(ctx, chapterID)
	if err != nil {
		return fmt.Errorf("chapter summary: load scene summaries: %w", err)
	}
	var summary string
	switch len(scenes) {
	case 0:
		return nil
	case 1:
		summary = scenes[0].Summary
	default:
		system, err := renderSummarizerSystem(true)
		if err != nil {
			return err
		}
		user, err := renderSummarizerChapter(summarizerData{ChapterTitle: sc.ChapterTitle, Scenes: scenes})
		if err != nil {
			return err
		}
		out, err := e.summarize(ctx, j, prov, profile, Prompt{System: system, User: user})
		if err != nil {
			return stageErr("chapter summary", err)
		}
		summary = out.Summary
	}
	// The save is conditional: if a scene was reopened or approved while the
	// model ran, the summary is stale and is dropped (ADR 0008).
	saved, err := e.sink.SaveChapterSummary(context.WithoutCancel(ctx), chapterID, summary, scenes)
	if err != nil {
		return fmt.Errorf("save chapter summary: %w", err)
	}
	if !saved {
		slog.Info("chapter summary dropped: the approved scenes changed meanwhile", "job", j.snapshot().JobID, "chapter", chapterID)
	}
	return nil
}

// summaryOutput is the Summarizer answer, as SummarySchema describes it.
type summaryOutput struct {
	Summary string   `json:"summary"`
	Facts   []string `json:"facts"`
}

// summarize runs one structured Summarizer call with a single retry on an
// invalid answer (ErrSummaryInvalidJSON afterwards). The prompt is checked
// against the model window first (domain.ErrContextOverflow).
func (e *Engine) summarize(ctx context.Context, j *job, prov llm.Provider, profile domain.RoleProfile, p Prompt) (summaryOutput, error) {
	info := j.snapshot()
	if err := checkFit(profile, p.System, p.User); err != nil {
		return summaryOutput{}, fmt.Errorf("summary prompt: %w", err)
	}
	if err := e.checkCounted(ctx, prov, profile, p); err != nil {
		return summaryOutput{}, fmt.Errorf("summary prompt: %w", err)
	}
	messages := p.Messages()
	var lastErr error
	for attempt := 0; attempt < jsonAttempts; attempt++ {
		req := llm.Request{Messages: messages}
		llm.ApplyProfile(&req, profile)
		started := e.clock.Now()
		raw, usage, err := prov.GenerateJSON(ctx, req, SummarySchema())
		if err != nil && !isInvalidJSON(err) {
			return summaryOutput{}, err
		}
		e.recordJSONUsage(ctx, info, domain.RoleSummarizer, profile, p, raw, usage, e.clock.Now().Sub(started))
		if err != nil {
			// The driver already retried output that is not JSON.
			lastErr = err
			break
		}
		var out summaryOutput
		{
			if err = json.Unmarshal(raw, &out); err == nil && strings.TrimSpace(out.Summary) == "" {
				err = fmt.Errorf("empty summary")
			}
		}
		if err == nil {
			out.Summary = strings.TrimSpace(out.Summary)
			facts := []string{}
			for _, f := range out.Facts {
				if f = strings.TrimSpace(f); f != "" {
					facts = append(facts, f)
				}
			}
			out.Facts = facts
			return out, nil
		}
		if ctx.Err() != nil {
			return summaryOutput{}, ctx.Err()
		}
		lastErr = err
		messages = append(append([]llm.Message(nil), p.Messages()...), llm.Message{
			Role:    llm.RoleUser,
			Content: fmt.Sprintf("La risposta precedente non era valida (%s). Rispondi di nuovo con un unico oggetto JSON conforme allo schema.", reason(err)),
		})
	}
	return summaryOutput{}, fmt.Errorf("%w: %s", ErrSummaryInvalidJSON, reason(lastErr))
}
