package engine

import (
	"context"
	"fmt"
	"log/slog"
	"time"

	"github.com/efremropelato/soniae/internal/domain"
	"github.com/efremropelato/soniae/internal/llm"
)

// countTimeout bounds a provider token count: it is an optimization of the
// estimate, it must never hold the job up. A variable only for the tests.
var countTimeout = 10 * time.Second

const (
	// repackMarginPercent and repackMarginMin are the safety margin added to
	// the excess when the prompt is packed again after a count.
	repackMarginPercent = 10
	repackMarginMin     = 64
)

// fitParams returns the window of the profile, the output reserve and the
// estimated cost of its custom system prompt, as Pack uses them.
func fitParams(p domain.RoleProfile) (window, reserve, custom int) {
	window = p.ContextWindow
	if window <= 0 {
		window = DefaultContextWindow
	}
	reserve = p.MaxOutputTokens
	if reserve <= 0 {
		reserve = window * OutputReservePercent / 100
	}
	if p.SystemPrompt != "" {
		custom = EstimateTokensFor(p.Model, p.SystemPrompt) + messageOverheadTokens
	}
	return window, reserve, custom
}

// Tokens returns the best figure for the prompt size: the provider's count
// when there is one, the estimate otherwise.
func (r PackReport) Tokens() int {
	if r.CountedTokens > 0 {
		return r.CountedTokens
	}
	return r.PromptTokens
}

// countPrompt asks the provider for the exact size of the final payload (the
// profile applied, the custom system prompt included). It reports false when
// the provider has no counter (llm.TokenCounter) or the count failed or timed
// out: the caller then keeps the estimate. The error is logged without the
// request content.
func countPrompt(ctx context.Context, prov llm.Provider, profile domain.RoleProfile, p Prompt) (int, bool) {
	tc, ok := prov.(llm.TokenCounter)
	if !ok {
		return 0, false
	}
	req := llm.Request{Messages: p.Messages()}
	llm.ApplyProfile(&req, profile)
	cctx, cancel := context.WithTimeout(ctx, countTimeout)
	defer cancel()
	n, err := tc.CountTokens(cctx, req)
	if err != nil {
		if ctx.Err() == nil {
			slog.Warn("token count failed, using the estimate", "role", profile.Role, "model", profile.Model, "error", err)
		}
		return 0, false
	}
	return n, n > 0
}

// packCounted packs the Writer prompt (a first draft, or a refine pass when
// directives are given) and, when the provider can count tokens, checks the
// estimate against the real size of the final payload (ADR 0009). If the
// count exceeds the budget, the prompt is packed once more with the budget
// reduced by the excess plus a margin; the result is not counted again.
// When even the reduced budget cannot hold what is never cut, the error wraps
// domain.ErrContextOverflow, as for an estimate that is too high.
func (e *Engine) packCounted(ctx context.Context, prov llm.Provider, sc domain.SceneContext, profile domain.RoleProfile, directives []string) (Prompt, PackReport, error) {
	prompt, rep, err := pack(sc, profile, directives, 0)
	if err != nil {
		return Prompt{}, PackReport{}, err
	}
	n, ok := countPrompt(ctx, prov, profile, prompt)
	if !ok {
		return prompt, rep, nil
	}
	// n is the size of the final payload, the custom system prompt included,
	// while BudgetTokens already has the custom prompt subtracted: compare on
	// the same reference, window - output reserve.
	room := rep.BudgetTokens + rep.CustomSystemTokens
	if n <= room {
		rep.CountedTokens = n
		return prompt, rep, nil
	}
	excess := n - room
	reduce := excess + max(excess*repackMarginPercent/100, repackMarginMin)
	prompt, rep, err = pack(sc, profile, directives, reduce)
	if err != nil {
		return Prompt{}, PackReport{}, fmt.Errorf("the provider counts %d tokens, %d over the budget: %w", n, excess, err)
	}
	rep.CountedTokens, rep.Repacked = n, true
	return prompt, rep, nil
}

// checkCounted is the check of the prompts that are never cut (Reviewer,
// Summarizer): when the provider can count tokens and the real size leaves
// no room for the output reserve in the window, it returns an error wrapping
// domain.ErrContextOverflow. Without a counter, or when the count fails, it
// does nothing: the estimate was already checked by checkFit.
func (e *Engine) checkCounted(ctx context.Context, prov llm.Provider, profile domain.RoleProfile, p Prompt) error {
	n, ok := countPrompt(ctx, prov, profile, p)
	if !ok {
		return nil
	}
	window, reserve, _ := fitParams(profile)
	if n > window-reserve {
		return fmt.Errorf("%w: the provider counts %d tokens but the room is %d (window %d, output reserve %d)",
			domain.ErrContextOverflow, n, window-reserve, window, reserve)
	}
	return nil
}
