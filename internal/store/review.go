package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"strings"

	"github.com/efremropelato/soniae/internal/domain"
)

// SaveReview stores a Reviewer report for a revision in revision_reviews
// (ADR 0014). The revision is never updated: a revision may collect several
// reports, one per job.
func (s *Store) SaveReview(ctx context.Context, revisionID, jobID string, report domain.ReviewReport) (domain.RevisionReview, error) {
	report.Normalize()
	if err := report.Validate(); err != nil {
		return domain.RevisionReview{}, fmt.Errorf("save review: %w", err)
	}
	raw, err := json.Marshal(report)
	if err != nil {
		return domain.RevisionReview{}, fmt.Errorf("save review: %w", err)
	}
	var out domain.RevisionReview
	err = s.inTx(ctx, func(tx guarded) error {
		if _, err := loadRevision(ctx, tx, revisionID); err != nil {
			return err
		}
		id := domain.NewID()
		stamp := s.stamp()
		if _, err := tx.ExecContext(ctx, `INSERT INTO revision_reviews (id, revision_id, job_id, score, report_json, created_at)
			VALUES (?, ?, ?, ?, ?, ?)`, id, revisionID, jobID, report.Score, string(raw), stamp); err != nil {
			return err
		}
		out = domain.RevisionReview{ID: id, RevisionID: revisionID, JobID: jobID, Score: report.Score, Report: report}
		out.CreatedAt, err = parseTime(stamp)
		return err
	})
	if err != nil {
		return domain.RevisionReview{}, fmt.Errorf("save review: %w", err)
	}
	return out, nil
}

// ListRevisionReviews returns the Reviewer reports of every revision of a
// scene, newest first.
func (s *Store) ListRevisionReviews(ctx context.Context, sceneID string) ([]domain.RevisionReview, error) {
	if err := requireScene(ctx, s.g, sceneID); err != nil {
		return nil, fmt.Errorf("list revision reviews: %w", err)
	}
	rows, err := s.g.QueryContext(ctx, `SELECT r.id, r.revision_id, r.job_id, r.score, r.report_json, r.created_at
		FROM revision_reviews r JOIN scene_revisions v ON v.id = r.revision_id
		WHERE v.scene_id = ? ORDER BY r.created_at DESC, r.rowid DESC`, sceneID)
	if err != nil {
		return nil, fmt.Errorf("list revision reviews: %w", err)
	}
	defer rows.Close()
	out := []domain.RevisionReview{}
	for rows.Next() {
		var r domain.RevisionReview
		var raw, created string
		if err := rows.Scan(&r.ID, &r.RevisionID, &r.JobID, &r.Score, &raw, &created); err != nil {
			return nil, fmt.Errorf("list revision reviews: %w", err)
		}
		if err := json.Unmarshal([]byte(raw), &r.Report); err != nil {
			return nil, fmt.Errorf("list revision reviews: decode report %s: %w", r.ID, err)
		}
		r.Report.Normalize()
		if r.CreatedAt, err = parseTime(created); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("list revision reviews: %w", err)
	}
	return out, nil
}

// TransitionScene moves a scene to the status an automatic pipeline step
// calls for (ADR 0015: in_review when the Reviewer starts, needs_revision
// when a job leaves a proposal). It is a no-op when the scene already has
// that status. Leaving Approved clears the scene and chapter summaries
// (ADR 0008). Approval itself goes through ApproveScene.
func (s *Store) TransitionScene(ctx context.Context, sceneID string, to domain.SceneStatus) error {
	if to == domain.StatusApproved {
		return fmt.Errorf("%w: use ApproveScene to approve a scene", domain.ErrInvalidInput)
	}
	err := s.inTx(ctx, func(tx guarded) error {
		if err := requireScene(ctx, tx, sceneID); err != nil {
			return err
		}
		n, err := loadNode(ctx, tx, sceneID)
		if err != nil {
			return err
		}
		if n.Status == to {
			return nil
		}
		_, err = s.updateNodeTx(ctx, tx, domain.UpdateNodeInput{ID: sceneID, Status: &to})
		return err
	})
	if err != nil {
		return fmt.Errorf("transition scene: %w", err)
	}
	return nil
}

// ApproveScene approves a scene (ADR 0016) in one transaction: the status
// becomes approved and the text is frozen as a human revision (ADR 0004,
// the transaction of UpdateNode). revisionID is the revision the author saw
// as the active one: another active revision gives domain.ErrStaleBase and
// nothing changes (an empty ID matches a scene with no active revision).
// It returns the node and the active revision that holds the approved text.
func (s *Store) ApproveScene(ctx context.Context, sceneID, revisionID string) (domain.Node, domain.Revision, error) {
	var node domain.Node
	var rev domain.Revision
	err := s.inTx(ctx, func(tx guarded) error {
		if err := requireScene(ctx, tx, sceneID); err != nil {
			return err
		}
		var active sql.NullString
		if err := tx.QueryRowContext(ctx, "SELECT active_revision_id FROM manuscript_nodes WHERE id = ?", sceneID).
			Scan(&active); err != nil {
			return err
		}
		if active.String != revisionID {
			return fmt.Errorf("%w: scene %s", domain.ErrStaleBase, sceneID)
		}
		approved := domain.StatusApproved
		var err error
		if node, err = s.updateNodeTx(ctx, tx, domain.UpdateNodeInput{ID: sceneID, Status: &approved}); err != nil {
			return err
		}
		if node.ActiveRevisionID == nil {
			return fmt.Errorf("approved scene %s has no active revision", sceneID)
		}
		rev, err = loadRevision(ctx, tx, *node.ActiveRevisionID)
		return err
	})
	if err != nil {
		return domain.Node{}, domain.Revision{}, fmt.Errorf("approve scene: %w", err)
	}
	return node, rev, nil
}

// SaveSceneSummary stores the summary of an approved scene, written from the
// text of revisionID. It reports false (and writes nothing) when the scene is
// no longer approved, no longer exists or its active revision is not
// revisionID: a summary of a scene the author reopened, or of an older text,
// would break ADR 0008.
func (s *Store) SaveSceneSummary(ctx context.Context, sceneID, revisionID, summary string) (bool, error) {
	summary = strings.TrimSpace(summary)
	saved := false
	err := s.inTx(ctx, func(tx guarded) error {
		res, err := tx.ExecContext(ctx, `UPDATE manuscript_nodes SET summary = ?
			WHERE id = ? AND node_type = 'scene' AND status = 'approved' AND active_revision_id = ?`, summary, sceneID, revisionID)
		if err != nil {
			return err
		}
		n, _ := res.RowsAffected()
		saved = n > 0
		return nil
	})
	if err != nil {
		return false, fmt.Errorf("save scene summary: %w", err)
	}
	return saved, nil
}

// SaveChapterSummary stores the rolling summary of a chapter (ADR 0008) built
// from the scene summaries in used. In the same transaction it checks that the
// chapter's approved scenes with a summary are still exactly those (same IDs,
// order and summaries): otherwise a scene was reopened or approved while the
// model ran, the summary is stale and nothing is written (false, no error).
func (s *Store) SaveChapterSummary(ctx context.Context, chapterID, summary string, used []domain.SceneSummary) (bool, error) {
	saved := false
	err := s.inTx(ctx, func(tx guarded) error {
		n, err := loadNode(ctx, tx, chapterID)
		if err != nil {
			return err
		}
		if n.Type != domain.NodeChapter {
			return fmt.Errorf("%w: node %s is not a chapter", domain.ErrInvalidInput, chapterID)
		}
		cur, err := chapterSceneSummaries(ctx, tx, chapterID)
		if err != nil {
			return err
		}
		if len(cur) != len(used) {
			return nil
		}
		for i := range cur {
			if cur[i].ID != used[i].ID || cur[i].Summary != used[i].Summary {
				return nil
			}
		}
		_, err = tx.ExecContext(ctx, "UPDATE manuscript_nodes SET summary = ? WHERE id = ?", strings.TrimSpace(summary), chapterID)
		saved = err == nil
		return err
	})
	if err != nil {
		return false, fmt.Errorf("save chapter summary: %w", err)
	}
	return saved, nil
}

// ChapterSceneSummaries returns the summaries of the scenes of a chapter that
// have one, in reading order.
func (s *Store) ChapterSceneSummaries(ctx context.Context, chapterID string) ([]domain.SceneSummary, error) {
	return chapterSceneSummaries(ctx, s.g, chapterID)
}

func chapterSceneSummaries(ctx context.Context, q guarded, chapterID string) ([]domain.SceneSummary, error) {
	rows, err := q.QueryContext(ctx, `SELECT id, title, summary FROM manuscript_nodes
		WHERE parent_id = ? AND node_type = 'scene' AND status = 'approved' AND summary <> ''
		ORDER BY sort_order, id`, chapterID)
	if err != nil {
		return nil, fmt.Errorf("chapter scene summaries: %w", err)
	}
	defer rows.Close()
	out := []domain.SceneSummary{}
	for rows.Next() {
		var r domain.SceneSummary
		if err := rows.Scan(&r.ID, &r.Title, &r.Summary); err != nil {
			return nil, fmt.Errorf("chapter scene summaries: %w", err)
		}
		out = append(out, r)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("chapter scene summaries: %w", err)
	}
	return out, nil
}
