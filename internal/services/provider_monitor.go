package services

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	"github.com/efremropelato/soniae/internal/domain"
	"github.com/efremropelato/soniae/internal/engine"
	"github.com/efremropelato/soniae/internal/llm"
)

const (
	// checkTimeout bounds the reachability check of one provider.
	checkTimeout = 15 * time.Second
	// checkConcurrency caps the providers checked at the same time.
	checkConcurrency = 4
	// critiqueTimeout bounds a critique prompt test.
	critiqueTimeout = 120 * time.Second
)

// CheckProviders checks every configured provider in parallel (at most
// checkConcurrency at a time, checkTimeout each) by listing its models: it
// costs no tokens. The statuses follow the order of the configuration. A
// failure is reported in the status (stable error code and a message without
// secrets), never as the error of the call.
func (s *ProviderService) CheckProviders(ctx context.Context) ([]domain.ProviderStatus, error) {
	entries := s.cfg.Get().Providers
	out := make([]domain.ProviderStatus, len(entries))
	sem := make(chan struct{}, checkConcurrency)
	var wg sync.WaitGroup
	for i, e := range entries {
		wg.Add(1)
		go func() {
			defer wg.Done()
			select {
			case sem <- struct{}{}:
				defer func() { <-sem }()
			case <-ctx.Done():
				out[i] = failedStatus(e.ID, 0, ctx.Err(), nil)
				return
			}
			out[i] = s.checkProvider(ctx, e.ID)
		}()
	}
	wg.Wait()
	return out, nil
}

func (s *ProviderService) checkProvider(ctx context.Context, id string) domain.ProviderStatus {
	drv, err := s.registry.ForProvider(id)
	if err != nil {
		return failedStatus(id, 0, s.mapProviderError(id, err), s)
	}
	ctx, cancel := context.WithTimeout(ctx, checkTimeout)
	defer cancel()
	start := time.Now()
	models, err := drv.Models(ctx)
	latency := time.Since(start)
	if err != nil {
		return failedStatus(id, latency, s.mapProviderError(id, err), s)
	}
	return domain.ProviderStatus{
		ProviderID: id, OK: true, LatencyMs: latency.Milliseconds(), ModelCount: len(models),
		CheckedAt: time.Now().UTC(),
	}
}

// failedStatus builds the status of a failed check from a service error.
func failedStatus(id string, latency time.Duration, err error, s *ProviderService) domain.ProviderStatus {
	var ae *AppError
	ok := errors.As(toAppError(err), &ae)
	st := domain.ProviderStatus{ProviderID: id, LatencyMs: latency.Milliseconds(), CheckedAt: time.Now().UTC()}
	if !ok {
		st.ErrorCode, st.Error = string(CodeInternal), internalMessage
		return st
	}
	st.ErrorCode, st.Error = string(ae.Code), ae.Message
	if ae.Code == CodeCanceled && errors.Is(err, context.DeadlineExceeded) {
		st.Error = "the provider did not answer in time"
	}
	if s != nil && ae.Code == CodeKeyringUnavailable {
		st.Error = keyringUnavailableMessage
	}
	return st
}

// CritiqueTestInput is the input of ProviderService.TestCritique. Text is the
// passage to judge; Beat is the scene beat, optional. Role picks the profile
// (default reviewer); ProviderID and Model override the profile's provider
// and model, and a ProviderID that differs from the profile's needs a Model.
type CritiqueTestInput struct {
	Text       string      `json:"text"`
	Beat       string      `json:"beat"`
	Role       domain.Role `json:"role"`
	ProviderID string      `json:"providerId"`
	Model      string      `json:"model"`
}

// CritiqueTestResult is the outcome of a critique prompt test. Nothing of it
// is persisted.
type CritiqueTestResult struct {
	Report    domain.ReviewReport `json:"report"`
	Usage     domain.UsageRecord  `json:"usage"`
	LatencyMs int64               `json:"latencyMs"`
	RawJSON   string              `json:"rawJson"`
}

// TestCritique runs the Reviewer prompt (same templates, schema and report
// validation as the pipeline) on a passage of text, so the author can try a
// model, a role profile or the project rubric without a scene or a project.
// The verdict is judged against the default refine threshold. A single call
// is made (no retry beyond the driver's own); an invalid report is the
// review_invalid_json error. Nothing is stored and nothing is accounted.
func (s *ProviderService) TestCritique(ctx context.Context, in CritiqueTestInput) (CritiqueTestResult, error) {
	text := strings.TrimSpace(in.Text)
	if text == "" {
		return CritiqueTestResult{}, invalid("text is required")
	}
	role := in.Role
	if role == "" {
		role = domain.RoleReviewer
	}
	profile, err := s.critiqueProfile(role, in.ProviderID, in.Model)
	if err != nil {
		return CritiqueTestResult{}, toAppError(err)
	}
	drv, err := s.registry.ForProvider(profile.ProviderID)
	if err != nil {
		return CritiqueTestResult{}, s.mapProviderError(profile.ProviderID, err)
	}

	settings := domain.DefaultProjectSettings()
	sc := domain.SceneContext{Settings: settings, Scene: domain.Node{BeatPrompt: strings.TrimSpace(in.Beat)}}
	prompt, err := engine.PackReview(sc, text, profile)
	if err != nil {
		return CritiqueTestResult{}, toAppError(err)
	}

	ctx, cancel := context.WithTimeout(ctx, critiqueTimeout)
	defer cancel()
	req := llm.Request{Messages: prompt.Messages()}
	llm.ApplyProfile(&req, profile)
	start := time.Now()
	raw, usage, err := drv.GenerateJSON(ctx, req, engine.ReviewSchema())
	elapsed := time.Since(start)
	if err != nil {
		return CritiqueTestResult{}, s.mapProviderError(profile.ProviderID, err)
	}
	report, err := parseCritique(raw, settings.RefineThreshold)
	if err != nil {
		return CritiqueTestResult{}, toAppError(fmt.Errorf("%w: %w", engine.ErrReviewInvalidJSON, err))
	}
	return CritiqueTestResult{
		Report: report,
		Usage: domain.UsageRecord{
			Role: role, ProviderID: profile.ProviderID, Model: profile.Model,
			TokensIn: usage.InputTokens, TokensOut: usage.OutputTokens, TokensCached: usage.CachedTokens,
			CacheWriteTokens: usage.CacheWriteTokens, TTFTMs: usage.TTFT.Milliseconds(), DurationMs: elapsed.Milliseconds(),
		},
		LatencyMs: elapsed.Milliseconds(),
		RawJSON:   string(raw),
	}, nil
}

// critiqueProfile resolves the profile of a critique test: the role's profile
// with the optional provider and model overrides applied.
func (s *ProviderService) critiqueProfile(role domain.Role, providerID, model string) (domain.RoleProfile, error) {
	m := s.cfg.RoleMatrix()
	var p domain.RoleProfile
	switch role {
	case domain.RoleWriter:
		p = m.Writer
	case domain.RoleReviewer:
		p = m.Reviewer
	case domain.RoleSummarizer:
		p = m.Summarizer
	default:
		return p, fmt.Errorf("%w: unknown role %q", domain.ErrInvalidInput, role)
	}
	providerID, model = strings.TrimSpace(providerID), strings.TrimSpace(model)
	if providerID != "" && providerID != p.ProviderID {
		if model == "" {
			return p, fmt.Errorf("%w: a model is required with another provider", domain.ErrInvalidInput)
		}
		p.ProviderID = providerID
	}
	if model != "" {
		p.Model = model
	}
	if p.ProviderID == "" || p.Model == "" {
		return p, fmt.Errorf("%w: role %q has no provider or model", llm.ErrRoleNotConfigured, role)
	}
	return p, nil
}

// parseCritique decodes and checks a Reviewer answer as the engine does: the
// verdict follows the score and the threshold, then the report is validated.
// Bible IDs are not checked: there is no scene.
func parseCritique(raw json.RawMessage, threshold float64) (domain.ReviewReport, error) {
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
	return r, nil
}
