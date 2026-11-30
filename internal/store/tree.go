package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"

	"github.com/efremropelato/soniae/internal/domain"
)

// sortStep is the gap between sibling sort_order values (ADR 0005).
const sortStep = 1024

const nodeCols = `id, parent_id, node_type, sort_order, title, beat_prompt, summary,
	COALESCE(status, ''), active_revision_id`

type scanner interface{ Scan(dest ...any) error }

func scanNode(sc scanner) (domain.Node, error) {
	var n domain.Node
	var parent, active sql.NullString
	if err := sc.Scan(&n.ID, &parent, &n.Type, &n.SortOrder, &n.Title, &n.BeatPrompt, &n.Summary,
		&n.Status, &active); err != nil {
		return n, err
	}
	if parent.Valid {
		n.ParentID = &parent.String
	}
	if active.Valid {
		n.ActiveRevisionID = &active.String
	}
	return n, nil
}

// loadNode reads a node without its word count.
func loadNode(ctx context.Context, q querier, id string) (domain.Node, error) {
	n, err := scanNode(q.QueryRowContext(ctx, "SELECT "+nodeCols+" FROM manuscript_nodes WHERE id = ?", id))
	if errors.Is(err, sql.ErrNoRows) {
		return n, notFound("node", id)
	}
	if err != nil {
		return n, fmt.Errorf("load node %s: %w", id, err)
	}
	return n, nil
}

// subtreeWords counts the words of the drafts of all scenes under (and
// including) id.
func subtreeWords(ctx context.Context, q querier, id string) (int, error) {
	rows, err := q.QueryContext(ctx, `WITH RECURSIVE sub(id) AS (
		SELECT ? UNION ALL SELECT m.id FROM manuscript_nodes m JOIN sub ON m.parent_id = sub.id)
		SELECT d.content_md FROM scene_drafts d JOIN sub ON sub.id = d.scene_id`, id)
	if err != nil {
		return 0, fmt.Errorf("count words: %w", err)
	}
	defer rows.Close()
	total := 0
	for rows.Next() {
		var md string
		if err := rows.Scan(&md); err != nil {
			return 0, err
		}
		total += domain.CountWords(md)
	}
	return total, rows.Err()
}

// GetNode returns a node with its word count.
func (s *Store) GetNode(ctx context.Context, id string) (domain.Node, error) {
	return getNodeWithWords(ctx, s.g, id)
}

func getNodeWithWords(ctx context.Context, q querier, id string) (domain.Node, error) {
	n, err := loadNode(ctx, q, id)
	if err != nil {
		return n, err
	}
	n.WordCount, err = subtreeWords(ctx, q, id)
	return n, err
}

// GetTree returns the whole manuscript tree ordered by sort_order. Scene word
// counts come from the working drafts; acts and chapters sum their children.
func (s *Store) GetTree(ctx context.Context) ([]domain.TreeNode, error) {
	rows, err := s.g.QueryContext(ctx, `SELECT `+nodeCols+`, COALESCE(d.content_md, '')
		FROM manuscript_nodes n LEFT JOIN scene_drafts d ON d.scene_id = n.id
		ORDER BY n.sort_order, n.id`)
	if err != nil {
		return nil, fmt.Errorf("get tree: %w", err)
	}
	defer rows.Close()

	var nodes []domain.Node
	children := map[string][]int{} // parent id ("" = root) -> node indexes in order
	for rows.Next() {
		var n domain.Node
		var parent, active sql.NullString
		var md string
		if err := rows.Scan(&n.ID, &parent, &n.Type, &n.SortOrder, &n.Title, &n.BeatPrompt, &n.Summary,
			&n.Status, &active, &md); err != nil {
			return nil, fmt.Errorf("get tree: %w", err)
		}
		if parent.Valid {
			n.ParentID = &parent.String
		}
		if active.Valid {
			n.ActiveRevisionID = &active.String
		}
		if n.Type == domain.NodeScene {
			n.WordCount = domain.CountWords(md)
		}
		nodes = append(nodes, n)
		key := ""
		if n.ParentID != nil {
			key = *n.ParentID
		}
		children[key] = append(children[key], len(nodes)-1)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("get tree: %w", err)
	}

	var build func(idx int) domain.TreeNode
	build = func(idx int) domain.TreeNode {
		tn := domain.NewTreeNode(nodes[idx])
		for _, ci := range children[tn.ID] {
			child := build(ci)
			if tn.Type != domain.NodeScene {
				tn.WordCount += child.WordCount
			}
			tn.Children = append(tn.Children, child)
		}
		return tn
	}
	roots := []domain.TreeNode{}
	for _, ri := range children[""] {
		roots = append(roots, build(ri))
	}
	return roots, nil
}

// reindexScene rewrites the FTS row of a scene from its current title and
// draft. Callers invoke it inside the transaction of the change.
func reindexScene(ctx context.Context, q querier, sceneID string) error {
	if _, err := q.ExecContext(ctx, "DELETE FROM manuscript_fts WHERE scene_id = ?", sceneID); err != nil {
		return fmt.Errorf("reindex scene %s: %w", sceneID, err)
	}
	if _, err := q.ExecContext(ctx, `INSERT INTO manuscript_fts (scene_id, title, content_md)
		SELECT n.id, n.title, d.content_md FROM manuscript_nodes n
		JOIN scene_drafts d ON d.scene_id = n.id WHERE n.id = ?`, sceneID); err != nil {
		return fmt.Errorf("reindex scene %s: %w", sceneID, err)
	}
	return nil
}

// CreateNode adds an act, chapter or scene at the end of its siblings.
func (s *Store) CreateNode(ctx context.Context, in domain.CreateNodeInput) (domain.Node, error) {
	title := strings.TrimSpace(in.Title)
	if title == "" {
		return domain.Node{}, fmt.Errorf("%w: node title is empty", domain.ErrInvalidInput)
	}
	if !in.Type.Valid() {
		return domain.Node{}, fmt.Errorf("%w: unknown node type %q", domain.ErrInvalidInput, in.Type)
	}
	var out domain.Node
	err := s.inTx(ctx, func(tx guarded) error {
		var parentType domain.NodeType
		if in.ParentID != nil {
			p, err := loadNode(ctx, tx, *in.ParentID)
			if err != nil {
				return err
			}
			parentType = p.Type
		}
		if !in.Type.ValidParent(parentType, in.ParentID != nil) {
			return fmt.Errorf("%w: a %s cannot be placed here", domain.ErrInvalidHierarchy, in.Type)
		}
		var maxOrder int64
		if err := tx.QueryRowContext(ctx,
			"SELECT COALESCE(MAX(sort_order), 0) FROM manuscript_nodes WHERE parent_id IS ?", in.ParentID).
			Scan(&maxOrder); err != nil {
			return err
		}
		id := domain.NewID()
		var status any
		if in.Type == domain.NodeScene {
			status = string(domain.StatusDraft)
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO manuscript_nodes
			(id, parent_id, node_type, sort_order, title, beat_prompt, status) VALUES (?, ?, ?, ?, ?, ?, ?)`,
			id, in.ParentID, string(in.Type), maxOrder+sortStep, title, in.BeatPrompt, status); err != nil {
			return err
		}
		if in.Type == domain.NodeScene {
			if _, err := tx.ExecContext(ctx,
				"INSERT INTO scene_drafts (scene_id, updated_at) VALUES (?, ?)", id, s.stamp()); err != nil {
				return err
			}
			if err := reindexScene(ctx, tx, id); err != nil {
				return err
			}
		}
		var err error
		out, err = loadNode(ctx, tx, id)
		return err
	})
	if err != nil {
		return domain.Node{}, fmt.Errorf("create node: %w", err)
	}
	return out, nil
}

// UpdateNode patches title, beat and status. Status applies to scenes only.
func (s *Store) UpdateNode(ctx context.Context, in domain.UpdateNodeInput) (domain.Node, error) {
	var out domain.Node
	err := s.inTx(ctx, func(tx guarded) error {
		var err error
		out, err = s.updateNodeTx(ctx, tx, in)
		return err
	})
	if err != nil {
		return domain.Node{}, fmt.Errorf("update node: %w", err)
	}
	return out, nil
}

// updateNodeTx is UpdateNode inside the caller's transaction.
func (s *Store) updateNodeTx(ctx context.Context, tx guarded, in domain.UpdateNodeInput) (domain.Node, error) {
	n, err := loadNode(ctx, tx, in.ID)
	if err != nil {
		return domain.Node{}, err
	}
	if in.Title != nil {
		t := strings.TrimSpace(*in.Title)
		if t == "" {
			return domain.Node{}, fmt.Errorf("%w: node title is empty", domain.ErrInvalidInput)
		}
		n.Title = t
	}
	if in.BeatPrompt != nil {
		n.BeatPrompt = *in.BeatPrompt
	}
	var status any
	if n.Type == domain.NodeScene {
		status = string(n.Status)
	}
	if in.Status != nil {
		if n.Type != domain.NodeScene {
			return domain.Node{}, fmt.Errorf("%w: only scenes have a status", domain.ErrInvalidInput)
		}
		if !in.Status.Valid() {
			return domain.Node{}, fmt.Errorf("%w: unknown status %q", domain.ErrInvalidInput, *in.Status)
		}
		status = string(*in.Status)
	}
	if _, err := tx.ExecContext(ctx,
		"UPDATE manuscript_nodes SET title = ?, beat_prompt = ?, status = ? WHERE id = ?",
		n.Title, n.BeatPrompt, status, n.ID); err != nil {
		return domain.Node{}, err
	}
	if in.Title != nil && n.Type == domain.NodeScene {
		if err := reindexScene(ctx, tx, n.ID); err != nil {
			return domain.Node{}, err
		}
	}
	// ADR 0008: a scene that leaves Approved loses its summary, and the
	// summary of its chapter (built from it) goes too: both are rebuilt by
	// the next approval.
	if in.Status != nil && n.Type == domain.NodeScene && n.Status == domain.StatusApproved && *in.Status != domain.StatusApproved {
		if err := invalidateSummaries(ctx, tx, n); err != nil {
			return domain.Node{}, err
		}
	}
	// ADR 0004: approving a scene freezes its text as an immutable human
	// revision, in the same transaction as the status change. No
	// duplicate when the draft equals the active revision.
	if in.Status != nil && *in.Status == domain.StatusApproved && n.Type == domain.NodeScene {
		if _, err := s.snapshotTx(ctx, tx, n.ID); err != nil {
			return domain.Node{}, err
		}
	}
	return getNodeWithWords(ctx, tx, n.ID)
}

// invalidateSummaries clears the summary of a scene and of its chapter.
func invalidateSummaries(ctx context.Context, tx guarded, scene domain.Node) error {
	ids := []string{scene.ID}
	if scene.ParentID != nil {
		ids = append(ids, *scene.ParentID)
	}
	for _, id := range ids {
		if _, err := tx.ExecContext(ctx, "UPDATE manuscript_nodes SET summary = '' WHERE id = ?", id); err != nil {
			return err
		}
	}
	return nil
}

type sibling struct {
	id    string
	order int64
}

// MoveNode moves a node under NewParentID (nil = root) at Index among its new
// siblings (clamped to the end). sort_order is placed between the neighbors;
// when no gap is left the siblings are renumbered (1024, 2048, ...).
func (s *Store) MoveNode(ctx context.Context, in domain.MoveNodeInput) (domain.Node, error) {
	if in.Index < 0 {
		return domain.Node{}, fmt.Errorf("%w: negative index %d", domain.ErrInvalidInput, in.Index)
	}
	var out domain.Node
	err := s.inTx(ctx, func(tx guarded) error {
		n, err := loadNode(ctx, tx, in.ID)
		if err != nil {
			return err
		}
		var parentType domain.NodeType
		if in.NewParentID != nil {
			if *in.NewParentID == n.ID {
				return fmt.Errorf("%w: a node cannot be moved under itself", domain.ErrInvalidHierarchy)
			}
			p, err := loadNode(ctx, tx, *in.NewParentID)
			if err != nil {
				return err
			}
			parentType = p.Type
			if err := checkNotDescendant(ctx, tx, n.ID, p); err != nil {
				return err
			}
		}
		if !n.Type.ValidParent(parentType, in.NewParentID != nil) {
			return fmt.Errorf("%w: a %s cannot be placed here", domain.ErrInvalidHierarchy, n.Type)
		}

		rows, err := tx.QueryContext(ctx, `SELECT id, sort_order FROM manuscript_nodes
			WHERE parent_id IS ? AND id <> ? ORDER BY sort_order, id`, in.NewParentID, n.ID)
		if err != nil {
			return err
		}
		var sibs []sibling
		for rows.Next() {
			var sb sibling
			if err := rows.Scan(&sb.id, &sb.order); err != nil {
				_ = rows.Close()
				return err
			}
			sibs = append(sibs, sb)
		}
		if err := rows.Err(); err != nil {
			_ = rows.Close()
			return err
		}
		_ = rows.Close()

		idx := min(in.Index, len(sibs))
		var lo int64
		if idx > 0 {
			lo = sibs[idx-1].order
		}
		newOrder, renumber := lo+sortStep, false
		if idx < len(sibs) {
			hi := sibs[idx].order
			if hi-lo < 2 {
				renumber = true
			} else {
				newOrder = lo + (hi-lo)/2
			}
		}

		if _, err := tx.ExecContext(ctx, "UPDATE manuscript_nodes SET parent_id = ?, sort_order = ? WHERE id = ?",
			in.NewParentID, newOrder, n.ID); err != nil {
			return err
		}
		if renumber {
			ordered := make([]string, 0, len(sibs)+1)
			for _, sb := range sibs[:idx] {
				ordered = append(ordered, sb.id)
			}
			ordered = append(ordered, n.ID)
			for _, sb := range sibs[idx:] {
				ordered = append(ordered, sb.id)
			}
			for i, id := range ordered {
				if _, err := tx.ExecContext(ctx, "UPDATE manuscript_nodes SET sort_order = ? WHERE id = ?",
					int64(i+1)*sortStep, id); err != nil {
					return err
				}
			}
		}
		out, err = getNodeWithWords(ctx, tx, n.ID)
		return err
	})
	if err != nil {
		return domain.Node{}, fmt.Errorf("move node: %w", err)
	}
	return out, nil
}

// checkNotDescendant rejects moving a node under one of its own descendants.
func checkNotDescendant(ctx context.Context, q querier, id string, newParent domain.Node) error {
	cur := newParent
	for cur.ParentID != nil {
		if *cur.ParentID == id {
			return fmt.Errorf("%w: a node cannot be moved under its own descendant", domain.ErrInvalidHierarchy)
		}
		var err error
		if cur, err = loadNode(ctx, q, *cur.ParentID); err != nil {
			return err
		}
	}
	return nil
}

// DeleteNode removes a node and its subtree: foreign keys cascade to
// children, drafts, revisions and links; the FTS rows of the scenes in the
// subtree are removed in the same transaction.
func (s *Store) DeleteNode(ctx context.Context, id string) error {
	err := s.inTx(ctx, func(tx guarded) error {
		if _, err := loadNode(ctx, tx, id); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM manuscript_fts WHERE scene_id IN (
			WITH RECURSIVE sub(id) AS (
				SELECT ? UNION ALL SELECT m.id FROM manuscript_nodes m JOIN sub ON m.parent_id = sub.id)
			SELECT id FROM sub)`, id); err != nil {
			return err
		}
		_, err := tx.ExecContext(ctx, "DELETE FROM manuscript_nodes WHERE id = ?", id)
		return err
	})
	if err != nil {
		return fmt.Errorf("delete node: %w", err)
	}
	return nil
}
