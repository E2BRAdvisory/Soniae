package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/efremropelato/soniae/internal/domain"
)

// GetMeta returns the project metadata.
func (s *Store) GetMeta(ctx context.Context) (domain.ProjectMeta, error) {
	return getMeta(ctx, s.g)
}

func getMeta(ctx context.Context, q querier) (domain.ProjectMeta, error) {
	var m domain.ProjectMeta
	var created, updated string
	err := q.QueryRowContext(ctx, `SELECT id, title, genre, logline, tone, pov, tense, style_guide,
		created_at, updated_at FROM project_meta`).Scan(&m.ID, &m.Title, &m.Genre, &m.Logline, &m.Tone,
		&m.POV, &m.Tense, &m.StyleGuide, &created, &updated)
	if errors.Is(err, sql.ErrNoRows) {
		return m, notFound("project meta", "")
	}
	if err != nil {
		return m, fmt.Errorf("get project meta: %w", err)
	}
	if m.CreatedAt, err = parseTime(created); err != nil {
		return m, err
	}
	if m.UpdatedAt, err = parseTime(updated); err != nil {
		return m, err
	}
	return m, nil
}

// UpdateMeta replaces the editable metadata fields (ID and CreatedAt are
// ignored) and refreshes updated_at.
func (s *Store) UpdateMeta(ctx context.Context, in domain.ProjectMeta) (domain.ProjectMeta, error) {
	title := strings.TrimSpace(in.Title)
	if title == "" {
		return domain.ProjectMeta{}, fmt.Errorf("%w: project title is empty", domain.ErrInvalidInput)
	}
	res, err := s.g.ExecContext(ctx, `UPDATE project_meta SET title = ?, genre = ?, logline = ?, tone = ?,
		pov = ?, tense = ?, style_guide = ?, updated_at = ?`,
		title, in.Genre, in.Logline, in.Tone, in.POV, in.Tense, in.StyleGuide, s.stamp())
	if err != nil {
		return domain.ProjectMeta{}, fmt.Errorf("update project meta: %w", err)
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return domain.ProjectMeta{}, notFound("project meta", "")
	}
	return s.GetMeta(ctx)
}

func insertSettings(ctx context.Context, q querier, st domain.ProjectSettings) error {
	criteria := st.ReviewCriteria
	if criteria == nil {
		criteria = []domain.ReviewCriterion{}
	}
	raw, err := json.Marshal(criteria)
	if err != nil {
		return err
	}
	_, err = q.ExecContext(ctx, `INSERT INTO project_settings
		(id, refine_threshold, refine_max_loops, review_criteria_json, context_paragraphs)
		VALUES (1, ?, ?, ?, ?)
		ON CONFLICT(id) DO UPDATE SET refine_threshold = excluded.refine_threshold,
		refine_max_loops = excluded.refine_max_loops,
		review_criteria_json = excluded.review_criteria_json,
		context_paragraphs = excluded.context_paragraphs`,
		st.RefineThreshold, st.RefineMaxLoops, string(raw), st.ContextParagraphs)
	return err
}

// GetSettings returns the project settings.
func (s *Store) GetSettings(ctx context.Context) (domain.ProjectSettings, error) {
	return getSettings(ctx, s.g)
}

func getSettings(ctx context.Context, q querier) (domain.ProjectSettings, error) {
	var st domain.ProjectSettings
	var raw string
	err := q.QueryRowContext(ctx, `SELECT refine_threshold, refine_max_loops, review_criteria_json,
		context_paragraphs FROM project_settings WHERE id = 1`).
		Scan(&st.RefineThreshold, &st.RefineMaxLoops, &raw, &st.ContextParagraphs)
	if errors.Is(err, sql.ErrNoRows) {
		return st, notFound("project settings", "")
	}
	if err != nil {
		return st, fmt.Errorf("get settings: %w", err)
	}
	st.ReviewCriteria = []domain.ReviewCriterion{}
	if err := json.Unmarshal([]byte(raw), &st.ReviewCriteria); err != nil {
		return st, fmt.Errorf("decode review criteria: %w", err)
	}
	if st.ReviewCriteria == nil {
		st.ReviewCriteria = []domain.ReviewCriterion{}
	}
	return st, nil
}

// UpdateSettings validates and stores the settings.
func (s *Store) UpdateSettings(ctx context.Context, st domain.ProjectSettings) (domain.ProjectSettings, error) {
	if err := st.Validate(); err != nil {
		return domain.ProjectSettings{}, err
	}
	if err := insertSettings(ctx, s.g, st); err != nil {
		return domain.ProjectSettings{}, fmt.Errorf("update settings: %w", err)
	}
	return s.GetSettings(ctx)
}
