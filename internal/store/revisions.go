package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"

	"github.com/efremropelato/soniae/internal/domain"
)

const revisionCols = "id, scene_id, version_num, author_type, model_used, content_md, word_count, created_at"

func scanRevision(sc scanner) (domain.Revision, error) {
	var r domain.Revision
	var created string
	if err := sc.Scan(&r.ID, &r.SceneID, &r.VersionNum, &r.AuthorType, &r.ModelUsed, &r.ContentMD,
		&r.WordCount, &created); err != nil {
		return r, err
	}
	t, err := parseTime(created)
	if err != nil {
		return r, err
	}
	r.CreatedAt = t
	return r, nil
}

func loadRevision(ctx context.Context, q querier, id string) (domain.Revision, error) {
	r, err := scanRevision(q.QueryRowContext(ctx, "SELECT "+revisionCols+" FROM scene_revisions WHERE id = ?", id))
	if errors.Is(err, sql.ErrNoRows) {
		return r, notFound("revision", id)
	}
	if err != nil {
		return r, fmt.Errorf("load revision %s: %w", id, err)
	}
	return r, nil
}

// insertRevision is the only writer of scene_revisions: INSERT, with
// version_num = max + 1 computed in the caller's transaction.
func (s *Store) insertRevision(ctx context.Context, tx guarded, sceneID string, author domain.AuthorType,
	model, content string, makeActive bool,
) (domain.Revision, error) {
	if !author.Valid() {
		return domain.Revision{}, fmt.Errorf("%w: unknown author type %q", domain.ErrInvalidInput, author)
	}
	if err := requireScene(ctx, tx, sceneID); err != nil {
		return domain.Revision{}, err
	}
	var next int
	if err := tx.QueryRowContext(ctx,
		"SELECT COALESCE(MAX(version_num), 0) + 1 FROM scene_revisions WHERE scene_id = ?", sceneID).Scan(&next); err != nil {
		return domain.Revision{}, err
	}
	id := domain.NewID()
	if _, err := tx.ExecContext(ctx, `INSERT INTO scene_revisions
		(id, scene_id, version_num, author_type, model_used, content_md, word_count, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
		id, sceneID, next, string(author), model, content, domain.CountWords(content), s.stamp()); err != nil {
		return domain.Revision{}, err
	}
	if makeActive {
		if _, err := tx.ExecContext(ctx, "UPDATE manuscript_nodes SET active_revision_id = ? WHERE id = ?", id, sceneID); err != nil {
			return domain.Revision{}, err
		}
		if _, err := tx.ExecContext(ctx, "UPDATE scene_drafts SET base_revision_id = ? WHERE scene_id = ?", id, sceneID); err != nil {
			return domain.Revision{}, err
		}
	}
	return loadRevision(ctx, tx, id)
}

// CreateRevision appends an immutable revision to a scene. With makeActive it
// also becomes the scene's active revision and the draft's base. Activation is
// the caller's decision: the pipeline never activates AI revisions by itself.
func (s *Store) CreateRevision(ctx context.Context, sceneID string, author domain.AuthorType,
	model, content string, makeActive bool,
) (domain.Revision, error) {
	var out domain.Revision
	err := s.inTx(ctx, func(tx guarded) error {
		var err error
		out, err = s.insertRevision(ctx, tx, sceneID, author, model, content, makeActive)
		return err
	})
	if err != nil {
		return domain.Revision{}, fmt.Errorf("create revision: %w", err)
	}
	return out, nil
}

// SnapshotScene saves the current draft as an active human revision. If the
// draft equals the active revision, that revision is returned and nothing is
// written.
func (s *Store) SnapshotScene(ctx context.Context, sceneID string) (domain.Revision, error) {
	var out domain.Revision
	err := s.inTx(ctx, func(tx guarded) error {
		var err error
		out, err = s.snapshotTx(ctx, tx, sceneID)
		return err
	})
	if err != nil {
		return domain.Revision{}, fmt.Errorf("snapshot scene: %w", err)
	}
	return out, nil
}

// snapshotTx is SnapshotScene inside the caller's transaction.
func (s *Store) snapshotTx(ctx context.Context, tx guarded, sceneID string) (domain.Revision, error) {
	if err := requireScene(ctx, tx, sceneID); err != nil {
		return domain.Revision{}, err
	}
	d, err := loadDraft(ctx, tx, sceneID)
	if err != nil {
		return domain.Revision{}, err
	}
	var active sql.NullString
	if err := tx.QueryRowContext(ctx, "SELECT active_revision_id FROM manuscript_nodes WHERE id = ?", sceneID).
		Scan(&active); err != nil {
		return domain.Revision{}, err
	}
	if active.Valid {
		cur, err := loadRevision(ctx, tx, active.String)
		if err != nil {
			return domain.Revision{}, fmt.Errorf("active revision of scene %s: %w", sceneID, err)
		}
		if cur.SceneID != sceneID {
			return domain.Revision{}, fmt.Errorf("active revision %s belongs to another scene", cur.ID)
		}
		if cur.ContentMD == d.ContentMD {
			return cur, nil
		}
	}
	return s.insertRevision(ctx, tx, sceneID, domain.AuthorHuman, "", d.ContentMD, true)
}

// ListRevisions returns the revision history of a scene, newest first.
func (s *Store) ListRevisions(ctx context.Context, sceneID string) ([]domain.RevisionSummary, error) {
	if err := requireScene(ctx, s.g, sceneID); err != nil {
		return nil, fmt.Errorf("list revisions: %w", err)
	}
	rows, err := s.g.QueryContext(ctx, `SELECT v.id, v.scene_id, v.version_num, v.author_type, v.model_used, v.word_count, v.created_at,
		(SELECT r.score FROM revision_reviews r WHERE r.revision_id = v.id ORDER BY r.created_at DESC, r.rowid DESC LIMIT 1)
		FROM scene_revisions v WHERE v.scene_id = ? ORDER BY v.version_num DESC`, sceneID)
	if err != nil {
		return nil, fmt.Errorf("list revisions: %w", err)
	}
	defer rows.Close()
	out := []domain.RevisionSummary{}
	for rows.Next() {
		var r domain.RevisionSummary
		var created string
		if err := rows.Scan(&r.ID, &r.SceneID, &r.VersionNum, &r.AuthorType, &r.ModelUsed, &r.WordCount, &created, &r.Score); err != nil {
			return nil, fmt.Errorf("list revisions: %w", err)
		}
		if r.CreatedAt, err = parseTime(created); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("list revisions: %w", err)
	}
	return out, nil
}

// GetRevision returns a revision with its content.
func (s *Store) GetRevision(ctx context.Context, id string) (domain.Revision, error) {
	return loadRevision(ctx, s.g, id)
}
