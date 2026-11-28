package store

// M0 spikes kept as regression tests: they pin the SQLite behavior that
// ADR 0002 (EXCLUSIVE locking + WAL) and ADR 0005 (FTS5 tokenizer) rely on.

import (
	"database/sql"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	_ "modernc.org/sqlite"
)

// openExclusiveWAL opens path with the pragma order required by ADR 0002:
// locking_mode=EXCLUSIVE must be set before journal_mode=WAL, so that SQLite
// keeps the WAL index in heap memory and never creates the -shm file.
func openExclusiveWAL(t *testing.T, path string) *sql.DB {
	t.Helper()
	db, err := sql.Open(DriverName, path)
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	// An exclusive lock belongs to one connection: never pool.
	db.SetMaxOpenConns(1)
	for _, p := range []string{
		"PRAGMA locking_mode=EXCLUSIVE",
		"PRAGMA busy_timeout=0",
		"PRAGMA foreign_keys=ON",
	} {
		if _, err := db.Exec(p); err != nil {
			t.Fatalf("%s: %v", p, err)
		}
	}
	var mode string
	if err := db.QueryRow("PRAGMA journal_mode=WAL").Scan(&mode); err != nil {
		t.Fatalf("journal_mode: %v", err)
	}
	if mode != "wal" {
		t.Fatalf("journal_mode = %q, want wal", mode)
	}
	return db
}

func exists(t *testing.T, path string) bool {
	t.Helper()
	_, err := os.Stat(path)
	if err == nil {
		return true
	}
	if errors.Is(err, os.ErrNotExist) {
		return false
	}
	t.Fatalf("stat %s: %v", path, err)
	return false
}

func TestSpikeExclusiveWAL(t *testing.T) {
	path := filepath.Join(t.TempDir(), "book.soniae")
	db := openExclusiveWAL(t, path)

	if _, err := db.Exec(`CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT NOT NULL)`); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO t (v) VALUES ('uno'), ('due')`); err != nil {
		t.Fatal(err)
	}

	if exists(t, path+"-shm") {
		t.Errorf("-shm file must not exist in EXCLUSIVE+WAL mode")
	}

	// A second process (here: a second, independent pool) is locked out.
	other, err := sql.Open(DriverName, path)
	if err != nil {
		t.Fatal(err)
	}
	other.SetMaxOpenConns(1)
	var n int
	err = other.QueryRow("SELECT count(*) FROM t").Scan(&n)
	if err == nil {
		t.Errorf("second connection read the locked database (n=%d)", n)
	} else if !strings.Contains(strings.ToLower(err.Error()), "locked") &&
		!strings.Contains(strings.ToLower(err.Error()), "busy") {
		t.Errorf("unexpected error from second connection: %v", err)
	}
	_ = other.Close()

	// Portability: a consistent standalone copy with VACUUM INTO.
	copyPath := filepath.Join(t.TempDir(), "copy.soniae")
	if _, err := db.Exec("VACUUM INTO ?", copyPath); err != nil {
		t.Fatalf("vacuum into: %v", err)
	}

	// Close: checkpoint + truncate, then the WAL file must be gone.
	if _, err := db.Exec("PRAGMA wal_checkpoint(TRUNCATE)"); err != nil {
		t.Fatalf("checkpoint: %v", err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	for _, side := range []string{"-wal", "-shm"} {
		if exists(t, path+side) {
			t.Errorf("%s file left behind after Close", side)
		}
	}

	// The copy and the original reopen with their data.
	for _, p := range []string{path, copyPath} {
		re := openExclusiveWAL(t, p)
		if err := re.QueryRow("SELECT count(*) FROM t").Scan(&n); err != nil || n != 2 {
			t.Errorf("%s: count=%d err=%v, want 2 rows", filepath.Base(p), n, err)
		}
		_ = re.Close()
	}
}

func TestSpikeFTS5(t *testing.T) {
	db := openExclusiveWAL(t, filepath.Join(t.TempDir(), "fts.soniae"))
	defer db.Close()

	// Standalone FTS5 table (no external content), tokenizer from ADR 0005.
	if _, err := db.Exec(`CREATE VIRTUAL TABLE manuscript_fts USING fts5(
		scene_id UNINDEXED,
		title,
		content_md,
		tokenize = 'unicode61 remove_diacritics 2'
	)`); err != nil {
		t.Fatalf("create fts5: %v", err)
	}

	rows := []struct{ id, title, body string }{
		{"s1", "La partenza", "Perché Anna se n'è andata all'alba, senza una parola?"},
		{"s2", "Il ritorno", "Il treno arrivò in città con tre ore di ritardo."},
	}
	for _, r := range rows {
		if _, err := db.Exec(`INSERT INTO manuscript_fts (scene_id, title, content_md) VALUES (?, ?, ?)`,
			r.id, r.title, r.body); err != nil {
			t.Fatal(err)
		}
	}

	cases := []struct {
		query string
		want  string
	}{
		{"perche", "s1"},      // diacritics removed: perche matches Perché
		{"citta", "s2"},       // città
		{"partenza", "s1"},    // title column
		{"ritard*", "s2"},     // prefix query
		{"\"tre ore\"", "s2"}, // phrase query
	}
	for _, c := range cases {
		var id, snip string
		err := db.QueryRow(`SELECT scene_id, snippet(manuscript_fts, 2, '[', ']', '…', 8)
			FROM manuscript_fts WHERE manuscript_fts MATCH ? ORDER BY rank LIMIT 1`, c.query).Scan(&id, &snip)
		if err != nil {
			t.Errorf("MATCH %q: %v", c.query, err)
			continue
		}
		if id != c.want {
			t.Errorf("MATCH %q = %s, want %s", c.query, id, c.want)
		}
		if c.query != "partenza" && !strings.Contains(snip, "[") {
			t.Errorf("MATCH %q: snippet without highlight: %q", c.query, snip)
		}
	}

	// Rows are kept in sync manually (update = delete + insert).
	if _, err := db.Exec(`DELETE FROM manuscript_fts WHERE scene_id = 's2'`); err != nil {
		t.Fatal(err)
	}
	var n int
	if err := db.QueryRow(`SELECT count(*) FROM manuscript_fts WHERE manuscript_fts MATCH 'treno'`).Scan(&n); err != nil || n != 0 {
		t.Errorf("after delete: n=%d err=%v", n, err)
	}
}
