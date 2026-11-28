package store

import (
	"context"
	"fmt"
	"strings"
	"unicode"

	"github.com/efremropelato/soniae/internal/domain"
)

// Search limits.
const (
	defaultSearchLimit = 50
	maxSearchLimit     = 200
)

// ftsQuery turns free user input into a safe FTS5 query: whitespace-separated
// terms, each a double-quoted string (inner quotes doubled), implicitly ANDed,
// the last one as a prefix. Terms without any letter or digit are dropped.
// An empty result means "no query".
func ftsQuery(input string) string {
	var terms []string
	for _, f := range strings.Fields(input) {
		if !strings.ContainsFunc(f, func(r rune) bool { return unicode.IsLetter(r) || unicode.IsDigit(r) }) {
			continue
		}
		f = strings.Map(func(r rune) rune {
			if r == 0 {
				return -1
			}
			return r
		}, f)
		terms = append(terms, `"`+strings.ReplaceAll(f, `"`, `""`)+`"`)
	}
	if len(terms) == 0 {
		return ""
	}
	terms[len(terms)-1] += "*"
	return strings.Join(terms, " ")
}

// Search runs a full-text query over scene titles and drafts, best match
// first. limit defaults to 50 and is capped at 200.
func (s *Store) Search(ctx context.Context, query string, limit int) ([]domain.SearchHit, error) {
	hits := []domain.SearchHit{}
	q := ftsQuery(query)
	if q == "" {
		return hits, nil
	}
	if limit <= 0 {
		limit = defaultSearchLimit
	}
	limit = min(limit, maxSearchLimit)
	rows, err := s.db.QueryContext(ctx, `SELECT scene_id, title, snippet(manuscript_fts, 2, '«', '»', '…', 12)
		FROM manuscript_fts WHERE manuscript_fts MATCH ? ORDER BY rank LIMIT ?`, q, limit)
	if err != nil {
		return nil, fmt.Errorf("search: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var h domain.SearchHit
		if err := rows.Scan(&h.SceneID, &h.Title, &h.Snippet); err != nil {
			return nil, fmt.Errorf("search: %w", err)
		}
		hits = append(hits, h)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("search: %w", err)
	}
	return hits, nil
}
