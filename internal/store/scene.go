package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"

	"github.com/efremropelato/soniae/internal/domain"
)

func loadDraft(ctx context.Context, q querier, sceneID string) (domain.Draft, error) {
	var d domain.Draft
	var base sql.NullString
	var updated string
	err := q.QueryRowContext(ctx, `SELECT scene_id, content_md, base_revision_id, draft_version, updated_at
		FROM scene_drafts WHERE scene_id = ?`, sceneID).Scan(&d.SceneID, &d.ContentMD, &base, &d.DraftVersion, &updated)
	if errors.Is(err, sql.ErrNoRows) {
		return d, notFound("draft of scene", sceneID)
	}
	if err != nil {
		return d, fmt.Errorf("load draft %s: %w", sceneID, err)
	}
	if base.Valid {
		d.BaseRevisionID = &base.String
	}
	if d.UpdatedAt, err = parseTime(updated); err != nil {
		return d, err
	}
	return d, nil
}

// GetScene returns the editor view of a scene: node, working draft and the
// IDs of the linked bible entries.
func (s *Store) GetScene(ctx context.Context, id string) (domain.Scene, error) {
	var out domain.Scene
	err := s.inTx(ctx, func(tx *sql.Tx) error {
		if err := requireScene(ctx, tx, id); err != nil {
			return err
		}
		var err error
		if out.Node, err = getNodeWithWords(ctx, tx, id); err != nil {
			return err
		}
		if out.Draft, err = loadDraft(ctx, tx, id); err != nil {
			return err
		}
		out.BibleIDs, err = sceneBibleIDs(ctx, tx, id)
		return err
	})
	if err != nil {
		return domain.Scene{}, fmt.Errorf("get scene: %w", err)
	}
	return out, nil
}

// SaveDraft stores the working text with optimistic concurrency: it fails
// with domain.ErrDraftConflict when the draft is no longer at
// in.ExpectedVersion. The FTS row is updated in the same transaction.
func (s *Store) SaveDraft(ctx context.Context, in domain.SaveDraftInput) (domain.Draft, error) {
	var out domain.Draft
	err := s.inTx(ctx, func(tx *sql.Tx) error {
		if err := requireScene(ctx, tx, in.SceneID); err != nil {
			return err
		}
		res, err := tx.ExecContext(ctx, `UPDATE scene_drafts SET content_md = ?, draft_version = draft_version + 1,
			updated_at = ? WHERE scene_id = ? AND draft_version = ?`,
			in.ContentMD, s.stamp(), in.SceneID, in.ExpectedVersion)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return fmt.Errorf("%w: scene %s is not at version %d", domain.ErrDraftConflict, in.SceneID, in.ExpectedVersion)
		}
		if err := reindexScene(ctx, tx, in.SceneID); err != nil {
			return err
		}
		out, err = loadDraft(ctx, tx, in.SceneID)
		return err
	})
	if err != nil {
		return domain.Draft{}, fmt.Errorf("save draft: %w", err)
	}
	return out, nil
}
