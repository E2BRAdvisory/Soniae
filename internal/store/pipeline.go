package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"

	"github.com/efremropelato/soniae/internal/domain"
)

// bibleCategoryOrder orders Bible entries for the prompt.
const bibleCategoryOrder = `CASE b.category WHEN 'character' THEN 0 WHEN 'location' THEN 1
	WHEN 'lore' THEN 2 WHEN 'timeline' THEN 3 ELSE 4 END`

type flatNode struct {
	id, title, summary string
	status             string
	typ                domain.NodeType
	parent             string // "" for acts
}

// readingOrder flattens the manuscript (acts, chapters, scenes by sort_order)
// into reading order. The result holds every node, parents before children.
func readingOrder(ctx context.Context, q querier) ([]flatNode, error) {
	rows, err := q.QueryContext(ctx, `SELECT id, COALESCE(parent_id, ''), node_type, title, summary, COALESCE(status, '')
		FROM manuscript_nodes ORDER BY sort_order, id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	children := map[string][]flatNode{}
	for rows.Next() {
		var n flatNode
		if err := rows.Scan(&n.id, &n.parent, &n.typ, &n.title, &n.summary, &n.status); err != nil {
			return nil, err
		}
		children[n.parent] = append(children[n.parent], n)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	var out []flatNode
	var walk func(parent string)
	walk = func(parent string) {
		for _, n := range children[parent] {
			out = append(out, n)
			walk(n.id)
		}
	}
	walk("")
	return out, nil
}

// LoadSceneContext reads everything the context packer needs for a scene in
// one read-only transaction (a consistent snapshot).
func (s *Store) LoadSceneContext(ctx context.Context, sceneID string) (domain.SceneContext, error) {
	var out domain.SceneContext
	err := s.inTx(ctx, func(tx guarded) error {
		if err := requireScene(ctx, tx, sceneID); err != nil {
			return err
		}
		var err error
		if out.Meta, err = getMeta(ctx, tx); err != nil {
			return err
		}
		if out.Settings, err = getSettings(ctx, tx); err != nil {
			return err
		}
		if out.Scene, err = getNodeWithWords(ctx, tx, sceneID); err != nil {
			return err
		}
		if out.Draft, err = loadDraft(ctx, tx, sceneID); err != nil {
			return err
		}
		if out.Bible, err = sceneBibleEntries(ctx, tx, sceneID); err != nil {
			return err
		}
		order, err := readingOrder(ctx, tx)
		if err != nil {
			return err
		}
		pos := -1
		for i, n := range order {
			if n.id == sceneID {
				pos = i
				break
			}
		}
		if pos < 0 {
			return notFound("scene", sceneID)
		}
		for i := pos - 1; i >= 0; i-- {
			if order[i].typ != domain.NodeScene {
				continue
			}
			prev := &domain.PreviousScene{ID: order[i].id, Title: order[i].title}
			if err := tx.QueryRowContext(ctx, "SELECT content_md FROM scene_drafts WHERE scene_id = ?", prev.ID).
				Scan(&prev.ContentMD); err != nil && !errors.Is(err, sql.ErrNoRows) {
				return err
			}
			out.PreviousScene = prev
			break
		}
		// Chapters before the scene's own chapter, in reading order.
		out.ChapterSummaries = []domain.ChapterSummary{}
		out.SceneSummaries = []domain.SceneSummary{}
		parent := out.Scene.ParentID
		for _, n := range order[:pos] {
			switch {
			case n.typ == domain.NodeChapter && parent != nil && n.id == *parent:
				out.ChapterTitle = n.title
			case n.typ == domain.NodeChapter && n.summary != "":
				out.ChapterSummaries = append(out.ChapterSummaries,
					domain.ChapterSummary{ID: n.id, Title: n.title, Summary: n.summary})
			case n.typ == domain.NodeScene && n.summary != "" && n.status == string(domain.StatusApproved) &&
				parent != nil && n.parent == *parent:
				// Approved scenes before this one in its own chapter
				// (ADR 0008: a scene that is not approved is not summarized).
				out.SceneSummaries = append(out.SceneSummaries,
					domain.SceneSummary{ID: n.id, Title: n.title, Summary: n.summary})
			}
		}
		return nil
	})
	if err != nil {
		return domain.SceneContext{}, fmt.Errorf("load scene context: %w", err)
	}
	return out, nil
}

// sceneBibleEntries returns the entries linked to a scene ordered by
// category (character, location, lore, timeline) and name.
func sceneBibleEntries(ctx context.Context, q querier, sceneID string) ([]domain.BibleEntry, error) {
	rows, err := q.QueryContext(ctx, `SELECT b.id, b.category, b.name, b.summary, b.details_json, b.updated_at
		FROM scene_bible_links l JOIN bible_entries b ON b.id = l.bible_id WHERE l.scene_id = ?
		ORDER BY `+bibleCategoryOrder+`, b.name COLLATE NOCASE, b.name, b.id`, sceneID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []domain.BibleEntry{}
	for rows.Next() {
		e, err := scanBible(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, e)
	}
	return out, rows.Err()
}

// RecordUsage accounts one LLM call in llm_usage. A scene that no longer
// exists is stored as NULL.
func (s *Store) RecordUsage(ctx context.Context, u domain.UsageRecord) error {
	switch u.Role {
	case domain.RoleWriter, domain.RoleReviewer, domain.RoleSummarizer:
	default:
		return fmt.Errorf("%w: unknown role %q", domain.ErrInvalidInput, u.Role)
	}
	if u.TokensIn < 0 || u.TokensOut < 0 || u.TokensCached < 0 || u.TTFTMs < 0 {
		return fmt.Errorf("%w: negative token or latency count", domain.ErrInvalidInput)
	}
	err := s.inTx(ctx, func(tx guarded) error {
		var scene any
		if u.SceneID != "" {
			var one int
			err := tx.QueryRowContext(ctx, "SELECT 1 FROM manuscript_nodes WHERE id = ?", u.SceneID).Scan(&one)
			switch {
			case err == nil:
				scene = u.SceneID
			case !errors.Is(err, sql.ErrNoRows):
				return err
			}
		}
		_, err := tx.ExecContext(ctx, `INSERT INTO llm_usage
			(id, job_id, scene_id, role, model, tokens_in, tokens_out, tokens_cached, ttft_ms, created_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			domain.NewID(), u.JobID, scene, string(u.Role), u.Model, u.TokensIn, u.TokensOut, u.TokensCached,
			u.TTFTMs, s.stamp())
		return err
	})
	if err != nil {
		return fmt.Errorf("record usage: %w", err)
	}
	return nil
}

// AcceptMerge applies the author's merged text (ADR 0007) in one
// transaction: the base must still be the active revision and the draft must
// still equal its content (an empty draft when there is no base), otherwise
// domain.ErrStaleBase and nothing changes: text the author typed after the
// snapshot is never overwritten silently. The merged text becomes a new
// active human revision (none when it equals the active one) and the draft
// and the FTS row follow.
func (s *Store) AcceptMerge(ctx context.Context, sceneID, baseRevisionID, mergedMD string) (domain.Revision, domain.Draft, error) {
	var rev domain.Revision
	var draft domain.Draft
	err := s.inTx(ctx, func(tx guarded) error {
		if err := requireScene(ctx, tx, sceneID); err != nil {
			return err
		}
		var active sql.NullString
		if err := tx.QueryRowContext(ctx, "SELECT active_revision_id FROM manuscript_nodes WHERE id = ?", sceneID).
			Scan(&active); err != nil {
			return err
		}
		if active.String != baseRevisionID { // NULL active matches an empty base
			return fmt.Errorf("%w: scene %s", domain.ErrStaleBase, sceneID)
		}
		var err error
		reused := false
		curDraft, err := loadDraft(ctx, tx, sceneID)
		if err != nil {
			return err
		}
		baseContent := ""
		if active.Valid {
			cur, err := loadRevision(ctx, tx, active.String)
			if err != nil {
				return fmt.Errorf("active revision of scene %s: %w", sceneID, err)
			}
			if cur.SceneID != sceneID {
				return fmt.Errorf("active revision %s belongs to another scene", cur.ID)
			}
			baseContent = cur.ContentMD
			if cur.ContentMD == mergedMD {
				rev, reused = cur, true
			}
		}
		if curDraft.ContentMD != baseContent {
			return fmt.Errorf("%w: the draft of scene %s changed after the snapshot; recompute the diff on the current draft",
				domain.ErrStaleBase, sceneID)
		}
		if !reused {
			if rev, err = s.insertRevision(ctx, tx, sceneID, domain.AuthorHuman, "", mergedMD, true); err != nil {
				return err
			}
		}
		if _, err := tx.ExecContext(ctx, `UPDATE scene_drafts SET content_md = ?, base_revision_id = ?,
			draft_version = draft_version + 1, updated_at = ? WHERE scene_id = ?`,
			mergedMD, rev.ID, s.stamp(), sceneID); err != nil {
			return err
		}
		if err := reindexScene(ctx, tx, sceneID); err != nil {
			return err
		}
		draft, err = loadDraft(ctx, tx, sceneID)
		return err
	})
	if err != nil {
		return domain.Revision{}, domain.Draft{}, fmt.Errorf("accept merge: %w", err)
	}
	return rev, draft, nil
}
