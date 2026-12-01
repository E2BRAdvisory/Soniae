package store

import (
	"context"
	"fmt"
)

// ListDraftTexts returns the current working text (scene_drafts.content_md)
// of every scene, keyed by scene ID. The export compiles the manuscript from
// it: it is what the author sees in the editor (ADR 0010).
func (s *Store) ListDraftTexts(ctx context.Context) (map[string]string, error) {
	rows, err := s.g.QueryContext(ctx, "SELECT scene_id, content_md FROM scene_drafts")
	if err != nil {
		return nil, fmt.Errorf("list draft texts: %w", err)
	}
	defer rows.Close()
	out := map[string]string{}
	for rows.Next() {
		var id, md string
		if err := rows.Scan(&id, &md); err != nil {
			return nil, fmt.Errorf("list draft texts: %w", err)
		}
		out[id] = md
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("list draft texts: %w", err)
	}
	return out, nil
}
