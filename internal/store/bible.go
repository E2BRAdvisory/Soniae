package store

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/efremropelato/soniae/internal/domain"
)

const bibleCols = "id, category, name, summary, details_json, updated_at"

func scanBible(sc scanner) (domain.BibleEntry, error) {
	var e domain.BibleEntry
	var details, updated string
	if err := sc.Scan(&e.ID, &e.Category, &e.Name, &e.Summary, &details, &updated); err != nil {
		return e, err
	}
	e.Details = json.RawMessage(details)
	t, err := parseTime(updated)
	if err != nil {
		return e, err
	}
	e.UpdatedAt = t
	return e, nil
}

// ListBible returns the Story Bible entries ordered by name. An empty
// category lists all of them.
func (s *Store) ListBible(ctx context.Context, category domain.BibleCategory) ([]domain.BibleEntry, error) {
	q := "SELECT " + bibleCols + " FROM bible_entries"
	var args []any
	if category != "" {
		if !category.Valid() {
			return nil, fmt.Errorf("%w: unknown bible category %q", domain.ErrInvalidInput, category)
		}
		q += " WHERE category = ?"
		args = append(args, string(category))
	}
	q += " ORDER BY name COLLATE NOCASE, name, id"
	rows, err := s.db.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, fmt.Errorf("list bible: %w", err)
	}
	defer rows.Close()
	out := []domain.BibleEntry{}
	for rows.Next() {
		e, err := scanBible(rows)
		if err != nil {
			return nil, fmt.Errorf("list bible: %w", err)
		}
		out = append(out, e)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("list bible: %w", err)
	}
	return out, nil
}

// normalizeDetails checks that details is a JSON object and compacts it;
// empty input becomes "{}".
func normalizeDetails(raw json.RawMessage) (string, error) {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 {
		return "{}", nil
	}
	if trimmed[0] != '{' || !json.Valid(trimmed) {
		return "", fmt.Errorf("%w: bible details must be a JSON object", domain.ErrInvalidInput)
	}
	var buf bytes.Buffer
	if err := json.Compact(&buf, trimmed); err != nil {
		return "", fmt.Errorf("%w: bible details must be a JSON object", domain.ErrInvalidInput)
	}
	return buf.String(), nil
}

// SaveBibleEntry creates (empty ID) or updates an entry.
func (s *Store) SaveBibleEntry(ctx context.Context, in domain.BibleEntryInput) (domain.BibleEntry, error) {
	name := strings.TrimSpace(in.Name)
	if name == "" {
		return domain.BibleEntry{}, fmt.Errorf("%w: bible entry name is empty", domain.ErrInvalidInput)
	}
	if !in.Category.Valid() {
		return domain.BibleEntry{}, fmt.Errorf("%w: unknown bible category %q", domain.ErrInvalidInput, in.Category)
	}
	details, err := normalizeDetails(in.Details)
	if err != nil {
		return domain.BibleEntry{}, err
	}
	id := in.ID
	if id == "" {
		id = domain.NewID()
		_, err = s.db.ExecContext(ctx, `INSERT INTO bible_entries (id, category, name, summary, details_json, updated_at)
			VALUES (?, ?, ?, ?, ?, ?)`, id, string(in.Category), name, in.Summary, details, s.stamp())
	} else {
		var res sql.Result
		res, err = s.db.ExecContext(ctx, `UPDATE bible_entries SET category = ?, name = ?, summary = ?,
			details_json = ?, updated_at = ? WHERE id = ?`,
			string(in.Category), name, in.Summary, details, s.stamp(), id)
		if err == nil {
			if n, _ := res.RowsAffected(); n == 0 {
				return domain.BibleEntry{}, fmt.Errorf("save bible entry: %w", notFound("bible entry", id))
			}
		}
	}
	if err != nil {
		return domain.BibleEntry{}, fmt.Errorf("save bible entry: %w", err)
	}
	e, err := scanBible(s.db.QueryRowContext(ctx, "SELECT "+bibleCols+" FROM bible_entries WHERE id = ?", id))
	if err != nil {
		return e, fmt.Errorf("save bible entry: %w", err)
	}
	return e, nil
}

// DeleteBibleEntry removes an entry; its scene links cascade.
func (s *Store) DeleteBibleEntry(ctx context.Context, id string) error {
	res, err := s.db.ExecContext(ctx, "DELETE FROM bible_entries WHERE id = ?", id)
	if err != nil {
		return fmt.Errorf("delete bible entry: %w", err)
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return fmt.Errorf("delete bible entry: %w", notFound("bible entry", id))
	}
	return nil
}

// LinkBible adds or removes the link between a scene and a bible entry. It
// is idempotent in both directions.
func (s *Store) LinkBible(ctx context.Context, sceneID, bibleID string, linked bool) error {
	err := s.inTx(ctx, func(tx *sql.Tx) error {
		if err := requireScene(ctx, tx, sceneID); err != nil {
			return err
		}
		var one int
		if err := tx.QueryRowContext(ctx, "SELECT 1 FROM bible_entries WHERE id = ?", bibleID).Scan(&one); err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				return notFound("bible entry", bibleID)
			}
			return err
		}
		if linked {
			_, err := tx.ExecContext(ctx,
				"INSERT OR IGNORE INTO scene_bible_links (scene_id, bible_id) VALUES (?, ?)", sceneID, bibleID)
			return err
		}
		_, err := tx.ExecContext(ctx, "DELETE FROM scene_bible_links WHERE scene_id = ? AND bible_id = ?", sceneID, bibleID)
		return err
	})
	if err != nil {
		return fmt.Errorf("link bible: %w", err)
	}
	return nil
}

// ListSceneBibleIDs returns the IDs of the entries linked to a scene,
// ordered by entry name.
func (s *Store) ListSceneBibleIDs(ctx context.Context, sceneID string) ([]string, error) {
	if err := requireScene(ctx, s.db, sceneID); err != nil {
		return nil, fmt.Errorf("list scene bible ids: %w", err)
	}
	return sceneBibleIDs(ctx, s.db, sceneID)
}

func sceneBibleIDs(ctx context.Context, q querier, sceneID string) ([]string, error) {
	rows, err := q.QueryContext(ctx, `SELECT l.bible_id FROM scene_bible_links l
		JOIN bible_entries b ON b.id = l.bible_id WHERE l.scene_id = ?
		ORDER BY b.name COLLATE NOCASE, b.id`, sceneID)
	if err != nil {
		return nil, fmt.Errorf("list scene bible ids: %w", err)
	}
	defer rows.Close()
	ids := []string{}
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

// requireScene checks that id exists and is a scene.
func requireScene(ctx context.Context, q querier, id string) error {
	var typ string
	err := q.QueryRowContext(ctx, "SELECT node_type FROM manuscript_nodes WHERE id = ?", id).Scan(&typ)
	if errors.Is(err, sql.ErrNoRows) {
		return notFound("scene", id)
	}
	if err != nil {
		return err
	}
	if domain.NodeType(typ) != domain.NodeScene {
		return fmt.Errorf("%w: node %s is not a scene", domain.ErrInvalidInput, id)
	}
	return nil
}
