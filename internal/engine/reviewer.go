package engine

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/efremropelato/soniae/internal/domain"
	"github.com/efremropelato/soniae/internal/llm"
)

// ErrReviewInvalidJSON reports a Reviewer that did not return a valid report
// after the retry (stable code review_invalid_json).
var ErrReviewInvalidJSON = errors.New("the Reviewer did not return a valid report")

// ErrSummaryInvalidJSON is ErrReviewInvalidJSON for the Summarizer (stable
// code summary_invalid_json).
var ErrSummaryInvalidJSON = errors.New("the Summarizer did not return a valid summary")

// jsonAttempts is the number of tries of a structured call: the first one
// and a single retry (FR-03.3).
const jsonAttempts = 2

func isInvalidJSON(err error) bool { return errors.Is(err, llm.ErrInvalidJSON) }

// reviewer is the resolved Reviewer role.
type reviewer struct {
	prov    llm.Provider
	profile domain.RoleProfile
}

// PackReview builds the Reviewer prompt: the text to judge, the Story Bible
// entries linked to the scene (with their IDs, so the Reviewer can cite them
// in bible_entry_id), the beat and the rubric of the project settings. The
// cards go in the stable message, so the reviews of Auto-Refine share the
// cacheable prefix. Nothing
// is ever cut: when it does not fit the model window the error wraps
// domain.ErrContextOverflow, never a provider error.
func PackReview(sc domain.SceneContext, text string, p domain.RoleProfile) (Prompt, error) {
	system, err := renderReviewerSystem(sc.Meta, sc.Settings)
	if err != nil {
		return Prompt{}, err
	}
	d := reviewerUserData{
		Beat:       strings.TrimSpace(sc.Scene.BeatPrompt),
		SceneTitle: strings.TrimSpace(sc.Scene.Title),
		Text:       strings.TrimSpace(text),
	}
	for _, e := range sc.Bible {
		d.Cards = append(d.Cards, reviewCard{
			ID: e.ID, Name: e.Name, Category: categoryLabel(e.Category),
			Summary: strings.TrimSpace(e.Summary), Details: compactDetails(e.Details),
		})
	}
	stable, err := renderReviewerStable(d)
	if err != nil {
		return Prompt{}, err
	}
	user, err := renderReviewerUser(d)
	if err != nil {
		return Prompt{}, err
	}
	if err := checkFit(p, system, stable, user); err != nil {
		return Prompt{}, fmt.Errorf("review prompt: %w", err)
	}
	return Prompt{System: system, Stable: stable, User: user}, nil
}

// checkFit verifies that a prompt that cannot be cut fits the budget of the
// profile (window minus output reserve minus the custom system prompt, as in
// Pack) and wraps domain.ErrContextOverflow when it does not.
func checkFit(p domain.RoleProfile, system string, users ...string) error {
	window, reserve, custom := fitParams(p)
	budget := window - reserve - custom
	need := EstimateTokensFor(p.Model, system) + messageOverheadTokens
	for _, u := range users {
		if u != "" {
			need += EstimateTokensFor(p.Model, u) + messageOverheadTokens
		}
	}
	if need > budget {
		return fmt.Errorf("%w: the prompt needs about %d tokens but the budget is %d (window %d, output reserve %d, custom system prompt %d)",
			domain.ErrContextOverflow, need, budget, window, reserve, custom)
	}
	return nil
}

// review runs the Reviewer on the text of a revision, saves the report and
// emits it. The report is normalized before: verdict recomputed from the
// score and the refine threshold, Bible IDs outside the scene cleared
// (ADR 0014). Invalid output gets one retry, then ErrReviewInvalidJSON.
func (e *Engine) review(ctx context.Context, j *job, rv reviewer, sc domain.SceneContext, text, revisionID string) (domain.ReviewReport, error) {
	info := j.snapshot()
	prompt, err := PackReview(sc, text, rv.profile)
	if err != nil {
		return domain.ReviewReport{}, stageErr("reviewing", err)
	}
	linked := make(map[string]bool, len(sc.Bible))
	for _, b := range sc.Bible {
		linked[b.ID] = true
	}

	if err := e.checkCounted(ctx, rv.prov, rv.profile, prompt); err != nil {
		return domain.ReviewReport{}, stageErr("reviewing", fmt.Errorf("review prompt: %w", err))
	}
	messages := prompt.Messages()
	var report domain.ReviewReport
	var lastErr error
	for attempt := 0; attempt < jsonAttempts; attempt++ {
		req := llm.Request{Messages: messages}
		llm.ApplyProfile(&req, rv.profile)
		started := e.clock.Now()
		raw, usage, err := rv.prov.GenerateJSON(ctx, req, ReviewSchema())
		if err != nil && !errors.Is(err, llm.ErrInvalidJSON) {
			return domain.ReviewReport{}, stageErr("reviewing", err)
		}
		e.recordJSONUsage(ctx, info, domain.RoleReviewer, rv.profile, prompt, raw, usage, e.clock.Now().Sub(started))
		if err != nil {
			// The driver already retried once on output that is not JSON:
			// another round here would double the paid calls.
			lastErr = err
			break
		}
		report, err = parseReview(raw, sc.Settings.RefineThreshold, linked)
		if err == nil {
			lastErr = nil
			break
		}
		if ctx.Err() != nil {
			return domain.ReviewReport{}, ctx.Err()
		}
		lastErr = err
		messages = append(append([]llm.Message(nil), prompt.Messages()...), llm.Message{
			Role:    llm.RoleUser,
			Content: fmt.Sprintf("La risposta precedente non era valida (%s). Rispondi di nuovo con un unico oggetto JSON conforme allo schema.", reason(err)),
		})
	}
	if lastErr != nil {
		return domain.ReviewReport{}, stageErr("reviewing", fmt.Errorf("%w: %s", ErrReviewInvalidJSON, reason(lastErr)))
	}

	saved, err := e.sink.SaveReview(context.WithoutCancel(ctx), revisionID, info.JobID, report)
	if err != nil {
		return domain.ReviewReport{}, fmt.Errorf("save review: %w", err)
	}
	e.lst.Report(info.JobID, info.SceneID, revisionID, saved.Report)
	return saved.Report, nil
}

// reason is a short, secret-free description of an invalid answer.
func reason(err error) string {
	s := err.Error()
	if len(s) > 200 {
		s = s[:200]
	}
	return s
}

// parseReview decodes and checks a Reviewer answer and applies the engine's
// own rules: the verdict follows the score and the threshold, and a
// bible_entry_id that is not one of the linked entries becomes empty.
func parseReview(raw json.RawMessage, threshold float64, linked map[string]bool) (domain.ReviewReport, error) {
	var r domain.ReviewReport
	if err := json.Unmarshal(raw, &r); err != nil {
		return domain.ReviewReport{}, fmt.Errorf("decode report: %w", err)
	}
	r.Normalize()
	r.Verdict = domain.VerdictNeedsRefine
	if r.Score >= threshold {
		r.Verdict = domain.VerdictPass
	}
	if err := r.Validate(); err != nil {
		return domain.ReviewReport{}, err
	}
	for i := range r.ContinuityAlerts {
		if id := r.ContinuityAlerts[i].BibleEntryID; id != "" && !linked[id] {
			r.ContinuityAlerts[i].BibleEntryID = ""
		}
	}
	return r, nil
}

// recordJSONUsage accounts a structured call; when the provider reports no
// usage the cost is estimated from the prompt and the answer.
func (e *Engine) recordJSONUsage(ctx context.Context, info domain.JobInfo, role domain.Role, profile domain.RoleProfile, p Prompt, raw json.RawMessage, u llm.Usage, d time.Duration) {
	model := profile.Model
	rec := domain.UsageRecord{
		JobID: info.JobID, SceneID: info.SceneID, Role: role, Model: model,
		TokensIn: u.InputTokens, TokensOut: u.OutputTokens, TokensCached: u.CachedTokens,
		CacheWriteTokens: u.CacheWriteTokens, DurationMs: d.Milliseconds(),
	}
	if rec.TokensIn == 0 {
		rec.TokensIn = EstimateTokensFor(model, p.System) + EstimateTokensFor(model, p.Stable) + EstimateTokensFor(model, p.User) + 2*messageOverheadTokens
		if p.Stable != "" {
			rec.TokensIn += messageOverheadTokens
		}
	}
	if rec.TokensOut == 0 {
		rec.TokensOut = EstimateTokensFor(model, string(raw))
	}
	e.recordUsage(context.WithoutCancel(ctx), info, profile, rec)
}
