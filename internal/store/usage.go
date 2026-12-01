package store

import (
	"context"
	"database/sql"
	"fmt"
	"time"

	"github.com/efremropelato/soniae/internal/domain"
)

// maxRecentUsage caps RecentUsage.
const maxRecentUsage = 500

// UsageSummary totals llm_usage per role, provider and model for the calls
// made at or after since (the zero time means all of them). Rows come back
// ordered by role, provider and model. Averages ignore the calls that did not
// measure the value (non-streamed calls have no TTFT).
func (s *Store) UsageSummary(ctx context.Context, since time.Time) ([]domain.UsageTotals, error) {
	var from string
	if !since.IsZero() {
		from = since.UTC().Format(timeLayout)
	}
	rows, err := s.g.QueryContext(ctx, `SELECT role, provider_id, model, COUNT(*),
			SUM(tokens_in), SUM(tokens_out), SUM(tokens_cached), SUM(tokens_cache_write),
			COALESCE(AVG(NULLIF(ttft_ms, 0)), 0), COALESCE(AVG(NULLIF(duration_ms, 0)), 0), MAX(created_at)
		FROM llm_usage WHERE created_at >= ?
		GROUP BY role, provider_id, model
		ORDER BY role, provider_id, model`, from)
	if err != nil {
		return nil, fmt.Errorf("usage summary: %w", err)
	}
	defer rows.Close()
	out := []domain.UsageTotals{}
	for rows.Next() {
		var t domain.UsageTotals
		var role, last string
		if err := rows.Scan(&role, &t.ProviderID, &t.Model, &t.Calls, &t.TokensIn, &t.TokensOut,
			&t.TokensCached, &t.TokensCacheWrite, &t.AvgTTFTMs, &t.AvgDurationMs, &last); err != nil {
			return nil, fmt.Errorf("usage summary: %w", err)
		}
		t.Role = domain.Role(role)
		if t.LastAt, err = parseTime(last); err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("usage summary: %w", err)
	}
	return out, nil
}

// RecentUsage lists the latest calls, newest first. limit is clamped to
// 1..500 (a non-positive limit means 50).
func (s *Store) RecentUsage(ctx context.Context, limit int) ([]domain.UsageEntry, error) {
	switch {
	case limit <= 0:
		limit = 50
	case limit > maxRecentUsage:
		limit = maxRecentUsage
	}
	rows, err := s.g.QueryContext(ctx, `SELECT id, job_id, scene_id, role, provider_id, model,
			tokens_in, tokens_out, tokens_cached, tokens_cache_write, ttft_ms, duration_ms, created_at
		FROM llm_usage ORDER BY created_at DESC, rowid DESC LIMIT ?`, limit)
	if err != nil {
		return nil, fmt.Errorf("recent usage: %w", err)
	}
	defer rows.Close()
	out := []domain.UsageEntry{}
	for rows.Next() {
		var e domain.UsageEntry
		var scene sql.NullString
		var ttft sql.NullInt64
		var role, created string
		if err := rows.Scan(&e.ID, &e.JobID, &scene, &role, &e.ProviderID, &e.Model, &e.TokensIn, &e.TokensOut,
			&e.TokensCached, &e.TokensCacheWrite, &ttft, &e.DurationMs, &created); err != nil {
			return nil, fmt.Errorf("recent usage: %w", err)
		}
		e.SceneID, e.TTFTMs, e.Role = scene.String, ttft.Int64, domain.Role(role)
		if e.CreatedAt, err = parseTime(created); err != nil {
			return nil, err
		}
		out = append(out, e)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("recent usage: %w", err)
	}
	return out, nil
}
