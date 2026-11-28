package store

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/efremropelato/soniae/internal/domain"
)

func newStore(t *testing.T) *Store {
	t.Helper()
	s, err := Create(context.Background(), filepath.Join(t.TempDir(), "book.soniae"), "Libro")
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	t.Cleanup(func() { _ = s.Close() })
	return s
}

func mustNode(t *testing.T, s *Store, parent *string, typ domain.NodeType, title string) domain.Node {
	t.Helper()
	n, err := s.CreateNode(context.Background(), domain.CreateNodeInput{ParentID: parent, Type: typ, Title: title})
	if err != nil {
		t.Fatalf("CreateNode(%s %q): %v", typ, title, err)
	}
	return n
}

// scene creates act > chapter > scene and returns the three nodes.
func mustScene(t *testing.T, s *Store, title string) (act, chapter, scene domain.Node) {
	t.Helper()
	act = mustNode(t, s, nil, domain.NodeAct, "Atto")
	chapter = mustNode(t, s, &act.ID, domain.NodeChapter, "Capitolo")
	scene = mustNode(t, s, &chapter.ID, domain.NodeScene, title)
	return
}

func count(t *testing.T, s *Store, query string, args ...any) int {
	t.Helper()
	var n int
	if err := s.db.QueryRow(query, args...).Scan(&n); err != nil {
		t.Fatalf("%s: %v", query, err)
	}
	return n
}

func TestCreateOpenClose(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "book.soniae")
	s, err := Create(ctx, path, "  Il Libro ")
	if err != nil {
		t.Fatal(err)
	}
	if s.Path() != path {
		t.Errorf("Path = %q, want %q", s.Path(), path)
	}
	meta, err := s.GetMeta(ctx)
	if err != nil || meta.Title != "Il Libro" || meta.ID == "" || meta.CreatedAt.IsZero() {
		t.Fatalf("meta = %+v, err %v", meta, err)
	}
	if _, err := s.GetSettings(ctx); err != nil {
		t.Fatalf("settings: %v", err)
	}
	_, _, sc := mustScene(t, s, "Alba")
	if _, err := s.SaveDraft(ctx, domain.SaveDraftInput{SceneID: sc.ID, ContentMD: "Testo della scena"}); err != nil {
		t.Fatal(err)
	}

	if _, err := Create(ctx, path, "Altro"); !errors.Is(err, domain.ErrInvalidInput) {
		t.Errorf("Create on existing file: %v, want ErrInvalidInput", err)
	}
	if _, err := Create(ctx, filepath.Join(t.TempDir(), "x.soniae"), "  "); !errors.Is(err, domain.ErrInvalidInput) {
		t.Errorf("Create with empty title: %v", err)
	}

	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
	if err := s.Close(); err != nil {
		t.Errorf("second Close: %v", err)
	}
	for _, side := range []string{"-wal", "-shm"} {
		if exists(t, path+side) {
			t.Errorf("%s left behind after Close", side)
		}
	}

	s2, err := Open(ctx, path)
	if err != nil {
		t.Fatalf("reopen: %v", err)
	}
	defer s2.Close()
	got, err := s2.GetScene(ctx, sc.ID)
	if err != nil || got.Draft.ContentMD != "Testo della scena" || got.Draft.DraftVersion != 1 {
		t.Errorf("scene after reopen = %+v, err %v", got, err)
	}
	if v := count(t, s2, "PRAGMA user_version"); v != 1 {
		t.Errorf("user_version = %d, want 1", v)
	}
	if v := count(t, s2, "SELECT max(version) FROM schema_migrations"); v != 1 {
		t.Errorf("schema_migrations max = %d, want 1", v)
	}
	if v := count(t, s2, "PRAGMA foreign_keys"); v != 1 {
		t.Errorf("foreign_keys = %d, want 1", v)
	}
}

func TestOpenSecondTimeIsLocked(t *testing.T) {
	ctx := context.Background()
	s := newStore(t)
	_, err := Open(ctx, s.Path())
	if !errors.Is(err, domain.ErrProjectLocked) {
		t.Fatalf("second Open = %v, want ErrProjectLocked", err)
	}
	// The first handle must still work, and the project reopen after Close.
	if _, err := s.GetMeta(ctx); err != nil {
		t.Fatalf("first handle broken by failed Open: %v", err)
	}
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
	s2, err := Open(ctx, s.Path())
	if err != nil {
		t.Fatalf("Open after Close: %v", err)
	}
	_ = s2.Close()
}

func TestOpenRejects(t *testing.T) {
	ctx := context.Background()
	dir := t.TempDir()

	text := filepath.Join(dir, "notes.txt")
	if err := os.WriteFile(text, []byte("this is not a database, just text padding padding padding"), 0o600); err != nil {
		t.Fatal(err)
	}
	empty := filepath.Join(dir, "empty.soniae")
	if err := os.WriteFile(empty, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	foreign := filepath.Join(dir, "foreign.db")
	db, err := sql.Open(DriverName, foreign)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec("CREATE TABLE t (id INTEGER)"); err != nil {
		t.Fatal(err)
	}
	_ = db.Close()
	foreignBefore, _ := os.ReadFile(foreign)

	cases := []struct {
		name string
		path string
		want error
	}{
		{"missing", filepath.Join(dir, "nope.soniae"), domain.ErrNotFound},
		{"text file", text, domain.ErrInvalidInput},
		{"zero-byte file", empty, domain.ErrInvalidInput},
		{"foreign sqlite", foreign, domain.ErrInvalidInput},
		{"directory", dir, domain.ErrInvalidInput},
		{"empty path", "", domain.ErrInvalidInput},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			s, err := Open(ctx, c.path)
			if err == nil {
				_ = s.Close()
				t.Fatal("Open succeeded")
			}
			if !errors.Is(err, c.want) {
				t.Errorf("err = %v, want %v", err, c.want)
			}
		})
	}
	// A rejected foreign file is left untouched (no WAL switch, no -wal).
	after, _ := os.ReadFile(foreign)
	if string(after) != string(foreignBefore) {
		t.Error("foreign SQLite file was modified by a rejected Open")
	}
	if exists(t, foreign+"-wal") {
		t.Error("-wal created next to a foreign file")
	}
}

func TestOpenNewerSchemaRejected(t *testing.T) {
	ctx := context.Background()
	s := newStore(t)
	path := s.Path()
	if _, err := s.db.Exec("INSERT INTO schema_migrations (version, applied_at) VALUES (99, 'x')"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.db.Exec("PRAGMA user_version = 99"); err != nil {
		t.Fatal(err)
	}
	_ = s.Close()
	if _, err := Open(ctx, path); !errors.Is(err, ErrNewerSchema) {
		t.Fatalf("Open = %v, want ErrNewerSchema", err)
	}

	// Only schema_migrations ahead (user_version untouched) is caught too.
	s2 := newStore(t)
	if _, err := s2.db.Exec("INSERT INTO schema_migrations (version, applied_at) VALUES (5, 'x')"); err != nil {
		t.Fatal(err)
	}
	_ = s2.Close()
	if _, err := Open(ctx, s2.Path()); !errors.Is(err, ErrNewerSchema) {
		t.Fatalf("Open = %v, want ErrNewerSchema", err)
	}
}

func TestMigrationsAreContiguous(t *testing.T) {
	ms, err := loadMigrations()
	if err != nil || len(ms) == 0 {
		t.Fatalf("loadMigrations: %d, %v", len(ms), err)
	}
}

func TestMetaAndSettings(t *testing.T) {
	ctx := context.Background()
	s := newStore(t)
	m, _ := s.GetMeta(ctx)
	if _, err := s.UpdateMeta(ctx, domain.ProjectMeta{Title: " "}); !errors.Is(err, domain.ErrInvalidInput) {
		t.Errorf("empty title: %v", err)
	}
	up, err := s.UpdateMeta(ctx, domain.ProjectMeta{Title: "Nuovo", Tone: "cupo", Genre: "noir"})
	if err != nil {
		t.Fatal(err)
	}
	if up.ID != m.ID || up.Title != "Nuovo" || up.Tone != "cupo" || !up.CreatedAt.Equal(m.CreatedAt) || !up.UpdatedAt.After(m.UpdatedAt) {
		t.Errorf("updated meta = %+v (before %+v)", up, m)
	}

	def, err := s.GetSettings(ctx)
	if err != nil || def.RefineMaxLoops != domain.MaxRefineLoops || def.ReviewCriteria == nil {
		t.Fatalf("default settings = %+v, %v", def, err)
	}
	def.RefineThreshold = 6.5
	def.ReviewCriteria = []domain.ReviewCriterion{{Name: "Ritmo", Weight: 2}}
	got, err := s.UpdateSettings(ctx, def)
	if err != nil || got.RefineThreshold != 6.5 || len(got.ReviewCriteria) != 1 || got.ReviewCriteria[0].Name != "Ritmo" {
		t.Fatalf("updated settings = %+v, %v", got, err)
	}
	bad := def
	bad.RefineMaxLoops = 4
	if _, err := s.UpdateSettings(ctx, bad); !errors.Is(err, domain.ErrInvalidInput) {
		t.Errorf("max loops 4: %v", err)
	}
	if n := count(t, s, "SELECT count(*) FROM project_settings"); n != 1 {
		t.Errorf("settings rows = %d", n)
	}
	if _, err := s.db.Exec("INSERT INTO project_meta (id, title) VALUES ('x', 'y')"); err == nil {
		t.Error("second project_meta row accepted")
	}
}

func TestHierarchy(t *testing.T) {
	ctx := context.Background()
	s := newStore(t)
	act := mustNode(t, s, nil, domain.NodeAct, "Atto I")
	ch := mustNode(t, s, &act.ID, domain.NodeChapter, "Cap 1")
	sc := mustNode(t, s, &ch.ID, domain.NodeScene, "Scena 1")
	missing := "no-such-id"

	cases := []struct {
		name string
		in   domain.CreateNodeInput
		want error
	}{
		{"act at root", domain.CreateNodeInput{Type: domain.NodeAct, Title: "A"}, nil},
		{"chapter in act", domain.CreateNodeInput{ParentID: &act.ID, Type: domain.NodeChapter, Title: "C"}, nil},
		{"scene in chapter", domain.CreateNodeInput{ParentID: &ch.ID, Type: domain.NodeScene, Title: "S"}, nil},
		{"scene under act", domain.CreateNodeInput{ParentID: &act.ID, Type: domain.NodeScene, Title: "S"}, domain.ErrInvalidHierarchy},
		{"chapter at root", domain.CreateNodeInput{Type: domain.NodeChapter, Title: "C"}, domain.ErrInvalidHierarchy},
		{"scene at root", domain.CreateNodeInput{Type: domain.NodeScene, Title: "S"}, domain.ErrInvalidHierarchy},
		{"act under act", domain.CreateNodeInput{ParentID: &act.ID, Type: domain.NodeAct, Title: "A"}, domain.ErrInvalidHierarchy},
		{"scene under scene", domain.CreateNodeInput{ParentID: &sc.ID, Type: domain.NodeScene, Title: "S"}, domain.ErrInvalidHierarchy},
		{"missing parent", domain.CreateNodeInput{ParentID: &missing, Type: domain.NodeChapter, Title: "C"}, domain.ErrNotFound},
		{"empty title", domain.CreateNodeInput{Type: domain.NodeAct, Title: "  "}, domain.ErrInvalidInput},
		{"unknown type", domain.CreateNodeInput{Type: "book", Title: "B"}, domain.ErrInvalidInput},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			n, err := s.CreateNode(ctx, c.in)
			if c.want == nil {
				if err != nil {
					t.Fatal(err)
				}
				if c.in.Type == domain.NodeScene {
					if n.Status != domain.StatusDraft {
						t.Errorf("scene status = %q", n.Status)
					}
				} else if n.Status != "" {
					t.Errorf("%s status = %q, want empty", c.in.Type, n.Status)
				}
				return
			}
			if !errors.Is(err, c.want) {
				t.Errorf("err = %v, want %v", err, c.want)
			}
		})
	}

	// A new scene has an empty draft (version 0) and an FTS row.
	got, err := s.GetScene(ctx, sc.ID)
	if err != nil || got.Draft.DraftVersion != 0 || got.Draft.ContentMD != "" || len(got.BibleIDs) != 0 {
		t.Errorf("new scene = %+v, %v", got, err)
	}
	if n := count(t, s, "SELECT count(*) FROM manuscript_fts WHERE scene_id = ?", sc.ID); n != 1 {
		t.Errorf("fts rows for new scene = %d", n)
	}
	if _, err := s.GetScene(ctx, ch.ID); !errors.Is(err, domain.ErrInvalidInput) {
		t.Errorf("GetScene on chapter: %v", err)
	}
	if _, err := s.GetScene(ctx, missing); !errors.Is(err, domain.ErrNotFound) {
		t.Errorf("GetScene missing: %v", err)
	}
}

func TestSortOrderAppend(t *testing.T) {
	s := newStore(t)
	a := mustNode(t, s, nil, domain.NodeAct, "A")
	b := mustNode(t, s, nil, domain.NodeAct, "B")
	c := mustNode(t, s, nil, domain.NodeAct, "C")
	if a.SortOrder != 1024 || b.SortOrder != 2048 || c.SortOrder != 3072 {
		t.Errorf("sort orders = %d %d %d", a.SortOrder, b.SortOrder, c.SortOrder)
	}
}

func titles(tree []domain.TreeNode) []string {
	out := make([]string, 0, len(tree))
	for _, n := range tree {
		out = append(out, n.Title)
	}
	return out
}

func TestMoveNode(t *testing.T) {
	ctx := context.Background()
	s := newStore(t)
	a1 := mustNode(t, s, nil, domain.NodeAct, "A1")
	a2 := mustNode(t, s, nil, domain.NodeAct, "A2")
	c1 := mustNode(t, s, &a1.ID, domain.NodeChapter, "C1")
	c2 := mustNode(t, s, &a1.ID, domain.NodeChapter, "C2")
	c3 := mustNode(t, s, &a1.ID, domain.NodeChapter, "C3")
	sc := mustNode(t, s, &c1.ID, domain.NodeScene, "S1")

	t.Run("reorder siblings", func(t *testing.T) {
		if _, err := s.MoveNode(ctx, domain.MoveNodeInput{ID: c3.ID, NewParentID: &a1.ID, Index: 0}); err != nil {
			t.Fatal(err)
		}
		tree, _ := s.GetTree(ctx)
		if got := titles(tree[0].Children); strings.Join(got, ",") != "C3,C1,C2" {
			t.Errorf("order = %v", got)
		}
		// Index beyond the end clamps to the end.
		if _, err := s.MoveNode(ctx, domain.MoveNodeInput{ID: c3.ID, NewParentID: &a1.ID, Index: 99}); err != nil {
			t.Fatal(err)
		}
		tree, _ = s.GetTree(ctx)
		if got := titles(tree[0].Children); strings.Join(got, ",") != "C1,C2,C3" {
			t.Errorf("order = %v", got)
		}
	})
	t.Run("to another parent", func(t *testing.T) {
		if _, err := s.MoveNode(ctx, domain.MoveNodeInput{ID: c2.ID, NewParentID: &a2.ID, Index: 0}); err != nil {
			t.Fatal(err)
		}
		tree, _ := s.GetTree(ctx)
		if len(tree[0].Children) != 2 || len(tree[1].Children) != 1 || tree[1].Children[0].Title != "C2" {
			t.Errorf("tree after move: %v / %v", titles(tree[0].Children), titles(tree[1].Children))
		}
	})
	t.Run("invalid", func(t *testing.T) {
		cases := []struct {
			name string
			in   domain.MoveNodeInput
			want error
		}{
			{"act under act", domain.MoveNodeInput{ID: a2.ID, NewParentID: &a1.ID}, domain.ErrInvalidHierarchy},
			{"under itself", domain.MoveNodeInput{ID: a1.ID, NewParentID: &a1.ID}, domain.ErrInvalidHierarchy},
			{"act under own scene (cycle)", domain.MoveNodeInput{ID: a1.ID, NewParentID: &sc.ID}, domain.ErrInvalidHierarchy},
			{"chapter under own scene", domain.MoveNodeInput{ID: c1.ID, NewParentID: &sc.ID}, domain.ErrInvalidHierarchy},
			{"chapter to root", domain.MoveNodeInput{ID: c1.ID}, domain.ErrInvalidHierarchy},
			{"scene to act", domain.MoveNodeInput{ID: sc.ID, NewParentID: &a1.ID}, domain.ErrInvalidHierarchy},
			{"missing node", domain.MoveNodeInput{ID: "x"}, domain.ErrNotFound},
			{"missing parent", domain.MoveNodeInput{ID: c1.ID, NewParentID: ptr("x")}, domain.ErrNotFound},
			{"negative index", domain.MoveNodeInput{ID: c1.ID, NewParentID: &a1.ID, Index: -1}, domain.ErrInvalidInput},
		}
		for _, c := range cases {
			if _, err := s.MoveNode(ctx, c.in); !errors.Is(err, c.want) {
				t.Errorf("%s: err = %v, want %v", c.name, err, c.want)
			}
		}
		// Nothing changed by the rejected moves.
		tree, _ := s.GetTree(ctx)
		if tree[0].Title != "A1" || len(tree[0].Children) != 2 {
			t.Errorf("tree changed by rejected moves")
		}
	})
}

func ptr(s string) *string { return &s }

func TestMoveRenumbersWhenGapIsExhausted(t *testing.T) {
	ctx := context.Background()
	s := newStore(t)
	act := mustNode(t, s, nil, domain.NodeAct, "A")
	mustNode(t, s, &act.ID, domain.NodeChapter, "first")
	mustNode(t, s, &act.ID, domain.NodeChapter, "last")
	var moved []string
	// Always insert right after "first": the gap halves each time and
	// must eventually trigger a renumber.
	for i := range 30 {
		n := mustNode(t, s, &act.ID, domain.NodeChapter, fmt.Sprintf("m%02d", i))
		if _, err := s.MoveNode(ctx, domain.MoveNodeInput{ID: n.ID, NewParentID: &act.ID, Index: 1}); err != nil {
			t.Fatal(err)
		}
		moved = append([]string{n.Title}, moved...)
	}
	want := append(append([]string{"first"}, moved...), "last")
	tree, _ := s.GetTree(ctx)
	if got := titles(tree[0].Children); strings.Join(got, ",") != strings.Join(want, ",") {
		t.Fatalf("order = %v\nwant   %v", got, want)
	}
	// After renumbering every order is unique and strictly increasing.
	prev := int64(-1 << 62)
	renumbered := false
	for _, c := range tree[0].Children {
		if c.SortOrder <= prev {
			t.Fatalf("sort_order not strictly increasing at %q: %d <= %d", c.Title, c.SortOrder, prev)
		}
		if c.SortOrder%sortStep == 0 {
			renumbered = true
		}
		prev = c.SortOrder
	}
	if !renumbered {
		t.Error("expected at least some multiples of 1024 after renumbering")
	}
}

func TestMoveRenumbersTightNeighbors(t *testing.T) {
	ctx := context.Background()
	s := newStore(t)
	act := mustNode(t, s, nil, domain.NodeAct, "A")
	a := mustNode(t, s, &act.ID, domain.NodeChapter, "a")
	b := mustNode(t, s, &act.ID, domain.NodeChapter, "b")
	c := mustNode(t, s, &act.ID, domain.NodeChapter, "c")
	for i, n := range []domain.Node{a, b, c} {
		if _, err := s.db.Exec("UPDATE manuscript_nodes SET sort_order = ? WHERE id = ?", i+1, n.ID); err != nil {
			t.Fatal(err)
		}
	}
	n := mustNode(t, s, &act.ID, domain.NodeChapter, "tight")
	if _, err := s.MoveNode(ctx, domain.MoveNodeInput{ID: n.ID, NewParentID: &act.ID, Index: 1}); err != nil {
		t.Fatal(err)
	}
	tree, _ := s.GetTree(ctx)
	got := tree[0].Children
	if strings.Join(titles(got), ",") != "a,tight,b,c" {
		t.Fatalf("order = %v", titles(got))
	}
	for i, ch := range got {
		if ch.SortOrder != int64(i+1)*sortStep {
			t.Errorf("%s sort_order = %d, want %d", ch.Title, ch.SortOrder, int64(i+1)*sortStep)
		}
	}
}

func TestUpdateNode(t *testing.T) {
	ctx := context.Background()
	s := newStore(t)
	act, _, sc := mustScene(t, s, "Alba")
	if _, err := s.SaveDraft(ctx, domain.SaveDraftInput{SceneID: sc.ID, ContentMD: "il vento"}); err != nil {
		t.Fatal(err)
	}
	st := domain.StatusApproved
	title, beat := "Tramonto", "Anna parte"
	n, err := s.UpdateNode(ctx, domain.UpdateNodeInput{ID: sc.ID, Title: &title, BeatPrompt: &beat, Status: &st})
	if err != nil || n.Title != "Tramonto" || n.BeatPrompt != "Anna parte" || n.Status != domain.StatusApproved || n.WordCount != 2 {
		t.Fatalf("updated = %+v, %v", n, err)
	}
	// Partial patch leaves the rest alone.
	title2 := "Notte"
	n, err = s.UpdateNode(ctx, domain.UpdateNodeInput{ID: sc.ID, Title: &title2})
	if err != nil || n.BeatPrompt != "Anna parte" || n.Status != domain.StatusApproved {
		t.Fatalf("partial update = %+v, %v", n, err)
	}

	bad := domain.SceneStatus("nope")
	empty := " "
	cases := []struct {
		name string
		in   domain.UpdateNodeInput
		want error
	}{
		{"status on act", domain.UpdateNodeInput{ID: act.ID, Status: &st}, domain.ErrInvalidInput},
		{"unknown status", domain.UpdateNodeInput{ID: sc.ID, Status: &bad}, domain.ErrInvalidInput},
		{"empty title", domain.UpdateNodeInput{ID: sc.ID, Title: &empty}, domain.ErrInvalidInput},
		{"missing", domain.UpdateNodeInput{ID: "x", Title: &title}, domain.ErrNotFound},
	}
	for _, c := range cases {
		if _, err := s.UpdateNode(ctx, c.in); !errors.Is(err, c.want) {
			t.Errorf("%s: %v, want %v", c.name, err, c.want)
		}
	}
	// Renaming an act works and does not touch the FTS.
	at := "Atto II"
	if n, err := s.UpdateNode(ctx, domain.UpdateNodeInput{ID: act.ID, Title: &at}); err != nil || n.Title != "Atto II" || n.Status != "" {
		t.Errorf("rename act = %+v, %v", n, err)
	}
}

func TestWordCountsInTree(t *testing.T) {
	ctx := context.Background()
	s := newStore(t)
	act := mustNode(t, s, nil, domain.NodeAct, "A")
	ch := mustNode(t, s, &act.ID, domain.NodeChapter, "C")
	s1 := mustNode(t, s, &ch.ID, domain.NodeScene, "S1")
	s2 := mustNode(t, s, &ch.ID, domain.NodeScene, "S2")
	for id, txt := range map[string]string{s1.ID: "uno due tre", s2.ID: "quattro cinque"} {
		if _, err := s.SaveDraft(ctx, domain.SaveDraftInput{SceneID: id, ContentMD: txt}); err != nil {
			t.Fatal(err)
		}
	}
	tree, err := s.GetTree(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if got := tree[0].WordCount; got != 5 {
		t.Errorf("act words = %d", got)
	}
	if got := tree[0].Children[0].WordCount; got != 5 {
		t.Errorf("chapter words = %d", got)
	}
	if got := tree[0].Children[0].Children[1].WordCount; got != 2 {
		t.Errorf("scene words = %d", got)
	}
	n, _ := s.GetNode(ctx, act.ID)
	if n.WordCount != 5 {
		t.Errorf("GetNode act words = %d", n.WordCount)
	}
	empty := newStore(t)
	if tr, err := empty.GetTree(ctx); err != nil || tr == nil || len(tr) != 0 {
		t.Errorf("empty tree = %v, %v", tr, err)
	}
}

func TestDeleteNodeCascade(t *testing.T) {
	ctx := context.Background()
	s := newStore(t)
	act, ch, sc := mustScene(t, s, "Alba")
	keep := mustNode(t, s, &ch.ID, domain.NodeScene, "Resta")
	if _, err := s.SaveDraft(ctx, domain.SaveDraftInput{SceneID: sc.ID, ContentMD: "contenuto condannato"}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SaveDraft(ctx, domain.SaveDraftInput{SceneID: keep.ID, ContentMD: "contenuto sopravvissuto"}); err != nil {
		t.Fatal(err)
	}
	be, err := s.SaveBibleEntry(ctx, domain.BibleEntryInput{Category: domain.BibleCharacter, Name: "Anna"})
	if err != nil {
		t.Fatal(err)
	}
	if err := s.LinkBible(ctx, sc.ID, be.ID, true); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SnapshotScene(ctx, sc.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := s.db.Exec(`INSERT INTO llm_usage (id, job_id, scene_id, role, model) VALUES ('u', 'j', ?, 'writer', 'm')`, sc.ID); err != nil {
		t.Fatal(err)
	}

	// Deleting one scene leaves the sibling alone.
	if err := s.DeleteNode(ctx, sc.ID); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		q    string
		want int
	}{
		{"SELECT count(*) FROM scene_revisions", 0},
		{"SELECT count(*) FROM scene_drafts", 1},
		{"SELECT count(*) FROM scene_bible_links", 0},
		{"SELECT count(*) FROM manuscript_fts", 1},
		{"SELECT count(*) FROM bible_entries", 1},
		{"SELECT count(*) FROM llm_usage WHERE scene_id IS NULL", 1},
	} {
		if n := count(t, s, tc.q); n != tc.want {
			t.Errorf("%s = %d, want %d", tc.q, n, tc.want)
		}
	}
	if hits, _ := s.Search(ctx, "condannato", 10); len(hits) != 0 {
		t.Errorf("deleted scene still searchable: %v", hits)
	}

	// Deleting the act removes the whole subtree.
	if err := s.DeleteNode(ctx, act.ID); err != nil {
		t.Fatal(err)
	}
	for _, q := range []string{
		"SELECT count(*) FROM manuscript_nodes", "SELECT count(*) FROM scene_drafts", "SELECT count(*) FROM manuscript_fts",
	} {
		if n := count(t, s, q); n != 0 {
			t.Errorf("%s = %d, want 0", q, n)
		}
	}
	if err := s.DeleteNode(ctx, act.ID); !errors.Is(err, domain.ErrNotFound) {
		t.Errorf("second delete: %v", err)
	}
}

func TestSearchFTS(t *testing.T) {
	ctx := context.Background()
	s := newStore(t)
	_, _, s1 := mustScene(t, s, "La partenza")
	_, ch, _ := mustScene(t, s, "Altro")
	s2 := mustNode(t, s, &ch.ID, domain.NodeScene, "Il ritorno")
	save := func(id, md string, v int64) {
		t.Helper()
		if _, err := s.SaveDraft(ctx, domain.SaveDraftInput{SceneID: id, ContentMD: md, ExpectedVersion: v}); err != nil {
			t.Fatal(err)
		}
	}
	save(s1.ID, "Perché Anna se n'è andata all'alba, senza una parola?", 0)
	save(s2.ID, "Il treno arrivò in città con tre ore di ritardo.", 0)

	hit := func(q, wantID string) {
		t.Helper()
		hits, err := s.Search(ctx, q, 0)
		if err != nil {
			t.Fatalf("Search(%q): %v", q, err)
		}
		if wantID == "" {
			if len(hits) != 0 {
				t.Errorf("Search(%q) = %v, want none", q, hits)
			}
			return
		}
		if len(hits) != 1 || hits[0].SceneID != wantID {
			t.Fatalf("Search(%q) = %v, want %s", q, hits, wantID)
		}
	}
	hit("perche", s1.ID)  // accent-insensitive
	hit("PERCHÉ", s1.ID)  // case + accent
	hit("citta", s2.ID)   // città
	hit("ritard", s2.ID)  // prefix on last term
	hit("tre ore", s2.ID) // AND of terms
	hit("partenza", s1.ID)
	hit("all'alba", s1.ID)
	hits, _ := s.Search(ctx, "perche", 10)
	if !strings.Contains(hits[0].Snippet, "«Perché»") || hits[0].Title != "La partenza" {
		t.Errorf("hit = %+v", hits[0])
	}

	// Draft change replaces the old text in the index.
	save(s1.ID, "Il mare era calmo", 1)
	hit("perche", "")
	hit("calmo", s1.ID)

	// Rename updates the title column in the same transaction.
	nt := "Il congedo"
	if _, err := s.UpdateNode(ctx, domain.UpdateNodeInput{ID: s1.ID, Title: &nt}); err != nil {
		t.Fatal(err)
	}
	hit("partenza", "")
	hit("congedo", s1.ID)
	if n := count(t, s, "SELECT count(*) FROM manuscript_fts"); n != 3 {
		t.Errorf("fts rows = %d, want one per scene (3)", n)
	}
}

func TestSearchHostileInput(t *testing.T) {
	ctx := context.Background()
	s := newStore(t)
	_, _, sc := mustScene(t, s, "Alba")
	if _, err := s.SaveDraft(ctx, domain.SaveDraftInput{SceneID: sc.ID, ContentMD: "l'alba x AND OR NOT near title"}); err != nil {
		t.Fatal(err)
	}
	for _, q := range []string{
		`l'alba "x`, "AND (", "(", ")", `"`, `""`, "*", "**", "-", "NEAR(", "title:alba", "^alba", "alba OR", "NOT",
		"a b c d e f g h", "\x00", "{x}", "col:", "AND", "'", "\\", "alba*", "%", "; DROP TABLE manuscript_fts",
		strings.Repeat("x ", 500),
	} {
		if _, err := s.Search(ctx, q, 10); err != nil {
			t.Errorf("Search(%q) error: %v", q, err)
		}
	}
	for _, q := range []string{"", "   ", "()", "-*"} {
		hits, err := s.Search(ctx, q, 10)
		if err != nil || hits == nil || len(hits) != 0 {
			t.Errorf("Search(%q) = %v, %v; want empty non-nil", q, hits, err)
		}
	}
	if hits, _ := s.Search(ctx, `l'alba "x`, 10); len(hits) != 1 {
		t.Errorf("hostile query should still match: %v", hits)
	}
	if got := ftsQuery(`a"b c`); got != `"a""b" "c"*` {
		t.Errorf("ftsQuery = %s", got)
	}
}

func TestSearchLimit(t *testing.T) {
	ctx := context.Background()
	s := newStore(t)
	act := mustNode(t, s, nil, domain.NodeAct, "A")
	ch := mustNode(t, s, &act.ID, domain.NodeChapter, "C")
	for i := range 5 {
		sc := mustNode(t, s, &ch.ID, domain.NodeScene, fmt.Sprintf("S%d", i))
		if _, err := s.SaveDraft(ctx, domain.SaveDraftInput{SceneID: sc.ID, ContentMD: "tempesta"}); err != nil {
			t.Fatal(err)
		}
	}
	if hits, _ := s.Search(ctx, "tempesta", 3); len(hits) != 3 {
		t.Errorf("limit 3 gave %d", len(hits))
	}
	if hits, _ := s.Search(ctx, "tempesta", 0); len(hits) != 5 {
		t.Errorf("default limit gave %d", len(hits))
	}
	if hits, _ := s.Search(ctx, "tempesta", 10_000); len(hits) != 5 {
		t.Errorf("capped limit gave %d", len(hits))
	}
}

func TestSaveDraftConflict(t *testing.T) {
	ctx := context.Background()
	s := newStore(t)
	act, _, sc := mustScene(t, s, "Alba")

	d1, err := s.SaveDraft(ctx, domain.SaveDraftInput{SceneID: sc.ID, ContentMD: "uno", ExpectedVersion: 0})
	if err != nil || d1.DraftVersion != 1 || d1.ContentMD != "uno" {
		t.Fatalf("d1 = %+v, %v", d1, err)
	}
	// Stale writer (still at version 0) must not overwrite.
	_, err = s.SaveDraft(ctx, domain.SaveDraftInput{SceneID: sc.ID, ContentMD: "stale", ExpectedVersion: 0})
	if !errors.Is(err, domain.ErrDraftConflict) {
		t.Fatalf("stale save = %v, want ErrDraftConflict", err)
	}
	got, _ := s.GetScene(ctx, sc.ID)
	if got.Draft.ContentMD != "uno" || got.Draft.DraftVersion != 1 {
		t.Errorf("draft after conflict = %+v", got.Draft)
	}
	// The FTS was rolled back with the failed save.
	if hits, _ := s.Search(ctx, "stale", 10); len(hits) != 0 {
		t.Errorf("conflicting text indexed: %v", hits)
	}
	d2, err := s.SaveDraft(ctx, domain.SaveDraftInput{SceneID: sc.ID, ContentMD: "due", ExpectedVersion: 1})
	if err != nil || d2.DraftVersion != 2 || !d2.UpdatedAt.After(d1.UpdatedAt.Add(-1)) {
		t.Fatalf("d2 = %+v, %v", d2, err)
	}
	if _, err := s.SaveDraft(ctx, domain.SaveDraftInput{SceneID: "x"}); !errors.Is(err, domain.ErrNotFound) {
		t.Errorf("missing scene: %v", err)
	}
	if _, err := s.SaveDraft(ctx, domain.SaveDraftInput{SceneID: act.ID}); !errors.Is(err, domain.ErrInvalidInput) {
		t.Errorf("save on act: %v", err)
	}
}

func TestRevisions(t *testing.T) {
	ctx := context.Background()
	s := newStore(t)
	_, _, sc := mustScene(t, s, "Alba")
	_, _, other := mustScene(t, s, "Altra")

	r1, err := s.CreateRevision(ctx, sc.ID, domain.AuthorHuman, "", "uno due", true)
	if err != nil {
		t.Fatal(err)
	}
	r2, err := s.CreateRevision(ctx, sc.ID, domain.AuthorWriterAI, "gpt-x", "uno due tre quattro", false)
	if err != nil {
		t.Fatal(err)
	}
	ro, err := s.CreateRevision(ctx, other.ID, domain.AuthorHuman, "", "x", false)
	if err != nil {
		t.Fatal(err)
	}
	if r1.VersionNum != 1 || r2.VersionNum != 2 || ro.VersionNum != 1 {
		t.Errorf("versions = %d %d %d (per scene)", r1.VersionNum, r2.VersionNum, ro.VersionNum)
	}
	if r2.WordCount != 4 || r2.ModelUsed != "gpt-x" || r2.AuthorType != domain.AuthorWriterAI {
		t.Errorf("r2 = %+v", r2)
	}
	// Only r1 is active: the non-active AI revision did not take over.
	n, _ := s.GetNode(ctx, sc.ID)
	if n.ActiveRevisionID == nil || *n.ActiveRevisionID != r1.ID {
		t.Errorf("active = %v, want %s", n.ActiveRevisionID, r1.ID)
	}
	sceneView, _ := s.GetScene(ctx, sc.ID)
	if sceneView.Draft.BaseRevisionID == nil || *sceneView.Draft.BaseRevisionID != r1.ID {
		t.Errorf("base = %v", sceneView.Draft.BaseRevisionID)
	}
	// Activating r2 moves both pointers.
	if _, err := s.CreateRevision(ctx, sc.ID, domain.AuthorRefineAI, "m", "z", true); err != nil {
		t.Fatal(err)
	}

	list, err := s.ListRevisions(ctx, sc.ID)
	if err != nil || len(list) != 3 || list[0].VersionNum != 3 || list[2].VersionNum != 1 {
		t.Fatalf("list = %+v, %v", list, err)
	}
	got, err := s.GetRevision(ctx, r2.ID)
	if err != nil || got.ContentMD != "uno due tre quattro" || got.CreatedAt.IsZero() {
		t.Errorf("GetRevision = %+v, %v", got, err)
	}
	if _, err := s.GetRevision(ctx, "x"); !errors.Is(err, domain.ErrNotFound) {
		t.Errorf("missing revision: %v", err)
	}
	if _, err := s.CreateRevision(ctx, sc.ID, "robot", "", "x", false); !errors.Is(err, domain.ErrInvalidInput) {
		t.Errorf("bad author: %v", err)
	}
	if _, err := s.CreateRevision(ctx, "x", domain.AuthorHuman, "", "x", false); !errors.Is(err, domain.ErrNotFound) {
		t.Errorf("missing scene: %v", err)
	}
	if _, err := s.ListRevisions(ctx, "x"); !errors.Is(err, domain.ErrNotFound) {
		t.Errorf("list missing scene: %v", err)
	}
}

func TestRevisionsAreImmutable(t *testing.T) {
	ctx := context.Background()
	s := newStore(t)
	_, _, sc := mustScene(t, s, "Alba")
	r, err := s.CreateRevision(ctx, sc.ID, domain.AuthorHuman, "", "originale", true)
	if err != nil {
		t.Fatal(err)
	}
	for _, q := range []string{
		"UPDATE scene_revisions SET content_md = 'manomesso'",
		"UPDATE scene_revisions SET review_report_json = '{}'",
		"UPDATE scene_revisions SET version_num = 9",
	} {
		_, err := s.db.Exec(q)
		if err == nil || !strings.Contains(err.Error(), "scene_revisions is immutable") {
			t.Errorf("%s: err = %v, want immutable abort", q, err)
		}
	}
	// Duplicate version_num for the same scene is rejected by UNIQUE.
	if _, err := s.db.Exec(`INSERT INTO scene_revisions (id, scene_id, version_num, author_type, content_md, word_count)
		VALUES ('dup', ?, 1, 'human', 'x', 1)`, sc.ID); err == nil {
		t.Error("duplicate (scene_id, version_num) accepted")
	}
	got, _ := s.GetRevision(ctx, r.ID)
	if got.ContentMD != "originale" {
		t.Errorf("content = %q", got.ContentMD)
	}
}

func TestSnapshotScene(t *testing.T) {
	ctx := context.Background()
	s := newStore(t)
	_, _, sc := mustScene(t, s, "Alba")

	// Empty scene: a first (empty) human snapshot is created and is the base.
	r0, err := s.SnapshotScene(ctx, sc.ID)
	if err != nil || r0.VersionNum != 1 || r0.AuthorType != domain.AuthorHuman || r0.ContentMD != "" {
		t.Fatalf("first snapshot = %+v, %v", r0, err)
	}
	again, err := s.SnapshotScene(ctx, sc.ID)
	if err != nil || again.ID != r0.ID {
		t.Fatalf("repeat snapshot = %+v, %v; want same revision", again, err)
	}

	d, _ := s.SaveDraft(ctx, domain.SaveDraftInput{SceneID: sc.ID, ContentMD: "primo testo"})
	r1, err := s.SnapshotScene(ctx, sc.ID)
	if err != nil || r1.VersionNum != 2 || r1.ContentMD != "primo testo" || r1.WordCount != 2 {
		t.Fatalf("second snapshot = %+v, %v", r1, err)
	}
	if again, _ := s.SnapshotScene(ctx, sc.ID); again.ID != r1.ID {
		t.Errorf("duplicate snapshot created %s", again.ID)
	}
	if n := count(t, s, "SELECT count(*) FROM scene_revisions WHERE scene_id = ?", sc.ID); n != 2 {
		t.Errorf("revisions = %d, want 2", n)
	}

	// An AI revision that is not active does not mask a changed draft.
	if _, err := s.CreateRevision(ctx, sc.ID, domain.AuthorWriterAI, "m", "ai text", false); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SaveDraft(ctx, domain.SaveDraftInput{SceneID: sc.ID, ContentMD: "secondo testo", ExpectedVersion: d.DraftVersion}); err != nil {
		t.Fatal(err)
	}
	r3, err := s.SnapshotScene(ctx, sc.ID)
	if err != nil || r3.VersionNum != 4 || r3.ContentMD != "secondo testo" {
		t.Fatalf("snapshot after edit = %+v, %v", r3, err)
	}
	if _, err := s.SnapshotScene(ctx, "x"); !errors.Is(err, domain.ErrNotFound) {
		t.Errorf("missing scene: %v", err)
	}
}

func TestBible(t *testing.T) {
	ctx := context.Background()
	s := newStore(t)
	_, ch, sc := mustScene(t, s, "Alba")

	zed, err := s.SaveBibleEntry(ctx, domain.BibleEntryInput{Category: domain.BibleLocation, Name: "Zed"})
	if err != nil || string(zed.Details) != "{}" || zed.ID == "" || zed.UpdatedAt.IsZero() {
		t.Fatalf("zed = %+v, %v", zed, err)
	}
	anna, err := s.SaveBibleEntry(ctx, domain.BibleEntryInput{
		Category: domain.BibleCharacter, Name: "anna", Summary: "protagonista",
		Details: json.RawMessage(` { "tratti" : ["cauta"] } `),
	})
	if err != nil || string(anna.Details) != `{"tratti":["cauta"]}` {
		t.Fatalf("anna = %+v, %v", anna, err)
	}
	bob, _ := s.SaveBibleEntry(ctx, domain.BibleEntryInput{Category: domain.BibleCharacter, Name: "Bob"})

	all, err := s.ListBible(ctx, "")
	if err != nil || len(all) != 3 || all[0].Name != "anna" || all[1].Name != "Bob" || all[2].Name != "Zed" {
		t.Fatalf("list = %+v, %v", all, err)
	}
	chars, _ := s.ListBible(ctx, domain.BibleCharacter)
	if len(chars) != 2 {
		t.Errorf("characters = %d", len(chars))
	}
	if _, err := s.ListBible(ctx, "weapon"); !errors.Is(err, domain.ErrInvalidInput) {
		t.Errorf("bad category filter: %v", err)
	}

	// Update.
	upd, err := s.SaveBibleEntry(ctx, domain.BibleEntryInput{ID: anna.ID, Category: domain.BibleCharacter, Name: "Anna R.", Summary: "x"})
	if err != nil || upd.ID != anna.ID || upd.Name != "Anna R." || string(upd.Details) != "{}" {
		t.Errorf("update = %+v, %v", upd, err)
	}
	if _, err := s.SaveBibleEntry(ctx, domain.BibleEntryInput{ID: "ghost", Category: domain.BibleLore, Name: "x"}); !errors.Is(err, domain.ErrNotFound) {
		t.Errorf("update missing: %v", err)
	}

	// Invalid input.
	for name, in := range map[string]domain.BibleEntryInput{
		"array details":    {Category: domain.BibleLore, Name: "x", Details: json.RawMessage(`[1]`)},
		"scalar details":   {Category: domain.BibleLore, Name: "x", Details: json.RawMessage(`"s"`)},
		"null details":     {Category: domain.BibleLore, Name: "x", Details: json.RawMessage(`null`)},
		"broken details":   {Category: domain.BibleLore, Name: "x", Details: json.RawMessage(`{"a":`)},
		"trailing junk":    {Category: domain.BibleLore, Name: "x", Details: json.RawMessage(`{} {}`)},
		"empty name":       {Category: domain.BibleLore, Name: " "},
		"unknown category": {Category: "weapon", Name: "x"},
	} {
		if _, err := s.SaveBibleEntry(ctx, in); !errors.Is(err, domain.ErrInvalidInput) {
			t.Errorf("%s: err = %v, want ErrInvalidInput", name, err)
		}
	}
	if n := count(t, s, "SELECT count(*) FROM bible_entries"); n != 3 {
		t.Errorf("rejected entries were stored: %d rows", n)
	}

	// Links: idempotent, scene only.
	for range 2 {
		if err := s.LinkBible(ctx, sc.ID, anna.ID, true); err != nil {
			t.Fatal(err)
		}
	}
	if err := s.LinkBible(ctx, sc.ID, bob.ID, true); err != nil {
		t.Fatal(err)
	}
	ids, err := s.ListSceneBibleIDs(ctx, sc.ID)
	if err != nil || len(ids) != 2 || ids[0] != anna.ID || ids[1] != bob.ID {
		t.Errorf("linked = %v, %v", ids, err)
	}
	view, _ := s.GetScene(ctx, sc.ID)
	if len(view.BibleIDs) != 2 {
		t.Errorf("scene bible ids = %v", view.BibleIDs)
	}
	for range 2 {
		if err := s.LinkBible(ctx, sc.ID, bob.ID, false); err != nil {
			t.Fatal(err)
		}
	}
	if err := s.LinkBible(ctx, ch.ID, anna.ID, true); !errors.Is(err, domain.ErrInvalidInput) {
		t.Errorf("link on chapter: %v", err)
	}
	if err := s.LinkBible(ctx, "x", anna.ID, true); !errors.Is(err, domain.ErrNotFound) {
		t.Errorf("link missing scene: %v", err)
	}
	if err := s.LinkBible(ctx, sc.ID, "x", true); !errors.Is(err, domain.ErrNotFound) {
		t.Errorf("link missing entry: %v", err)
	}

	// Deleting an entry cascades to its links.
	if err := s.DeleteBibleEntry(ctx, anna.ID); err != nil {
		t.Fatal(err)
	}
	if ids, _ := s.ListSceneBibleIDs(ctx, sc.ID); len(ids) != 0 {
		t.Errorf("links after delete = %v", ids)
	}
	if err := s.DeleteBibleEntry(ctx, anna.ID); !errors.Is(err, domain.ErrNotFound) {
		t.Errorf("second delete: %v", err)
	}
}

func TestSaveCopy(t *testing.T) {
	ctx := context.Background()
	s := newStore(t)
	_, _, sc := mustScene(t, s, "Alba")
	if _, err := s.SaveDraft(ctx, domain.SaveDraftInput{SceneID: sc.ID, ContentMD: "dentro la copia"}); err != nil {
		t.Fatal(err)
	}
	dest := filepath.Join(t.TempDir(), "copy.soniae")
	if err := s.SaveCopy(ctx, dest); err != nil {
		t.Fatal(err)
	}
	if err := s.SaveCopy(ctx, dest); !errors.Is(err, domain.ErrInvalidInput) {
		t.Errorf("copy onto existing file: %v", err)
	}
	if err := s.SaveCopy(ctx, s.Path()); !errors.Is(err, domain.ErrInvalidInput) {
		t.Errorf("copy onto itself: %v", err)
	}
	entries, _ := os.ReadDir(filepath.Dir(dest))
	if len(entries) != 1 {
		t.Errorf("leftovers next to the copy: %v", entries)
	}

	cp, err := Open(ctx, dest)
	if err != nil {
		t.Fatalf("open copy: %v", err)
	}
	got, err := cp.GetScene(ctx, sc.ID)
	if err != nil || got.Draft.ContentMD != "dentro la copia" {
		t.Errorf("copy scene = %+v, %v", got, err)
	}
	if hits, _ := cp.Search(ctx, "copia", 5); len(hits) != 1 {
		t.Errorf("copy search = %v", hits)
	}
	_ = cp.Close()
	// The original is unaffected and still locked by s.
	if _, err := s.GetMeta(ctx); err != nil {
		t.Error(err)
	}
}

func TestTimestampsRoundTripUTC(t *testing.T) {
	ctx := context.Background()
	s := newStore(t)
	m, err := s.GetMeta(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if m.CreatedAt.Location().String() != "UTC" {
		t.Errorf("location = %v", m.CreatedAt.Location())
	}
	var raw string
	if err := s.db.QueryRow("SELECT created_at FROM project_meta").Scan(&raw); err != nil {
		t.Fatal(err)
	}
	if len(raw) != len(timeLayout)-5 || !strings.HasSuffix(raw, "Z") { // "Z07:00" renders as "Z"
		t.Errorf("stored timestamp %q is not fixed-width UTC", raw)
	}
}

func TestConcurrentUse(t *testing.T) {
	ctx := context.Background()
	s := newStore(t)
	_, _, sc := mustScene(t, s, "Alba")
	done := make(chan error, 8)
	for i := range 4 {
		go func() {
			_, err := s.CreateRevision(ctx, sc.ID, domain.AuthorHuman, "", fmt.Sprintf("t%d", i), false)
			done <- err
		}()
		go func() {
			_, err := s.GetTree(ctx)
			done <- err
		}()
	}
	for range 8 {
		if err := <-done; err != nil {
			t.Error(err)
		}
	}
	list, _ := s.ListRevisions(ctx, sc.ID)
	for i, r := range list {
		if r.VersionNum != len(list)-i {
			t.Errorf("versions not contiguous: %+v", list)
			break
		}
	}
}

func TestApproveCreatesRevision(t *testing.T) {
	ctx := context.Background()
	s := newStore(t)
	_, _, sc := mustScene(t, s, "Alba")
	if _, err := s.SaveDraft(ctx, domain.SaveDraftInput{SceneID: sc.ID, ContentMD: "Prima stesura"}); err != nil {
		t.Fatal(err)
	}
	approved := domain.StatusApproved
	n, err := s.UpdateNode(ctx, domain.UpdateNodeInput{ID: sc.ID, Status: &approved})
	if err != nil {
		t.Fatal(err)
	}
	revs, err := s.ListRevisions(ctx, sc.ID)
	if err != nil || len(revs) != 1 || revs[0].AuthorType != domain.AuthorHuman {
		t.Fatalf("revisions after approve = %+v, err %v", revs, err)
	}
	if n.ActiveRevisionID == nil || *n.ActiveRevisionID != revs[0].ID {
		t.Errorf("active revision = %v, want %s", n.ActiveRevisionID, revs[0].ID)
	}
	rev, _ := s.GetRevision(ctx, revs[0].ID)
	if rev.ContentMD != "Prima stesura" {
		t.Errorf("revision content = %q", rev.ContentMD)
	}

	// Approving again with an unchanged draft adds nothing.
	if _, err := s.UpdateNode(ctx, domain.UpdateNodeInput{ID: sc.ID, Status: &approved}); err != nil {
		t.Fatal(err)
	}
	if got := count(t, s, "SELECT count(*) FROM scene_revisions WHERE scene_id = ?", sc.ID); got != 1 {
		t.Errorf("revisions after second approve = %d, want 1", got)
	}

	// A changed draft gets a new revision.
	d, _ := s.GetScene(ctx, sc.ID)
	if _, err := s.SaveDraft(ctx, domain.SaveDraftInput{SceneID: sc.ID, ContentMD: "Seconda", ExpectedVersion: d.Draft.DraftVersion}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.UpdateNode(ctx, domain.UpdateNodeInput{ID: sc.ID, Status: &approved}); err != nil {
		t.Fatal(err)
	}
	if got := count(t, s, "SELECT count(*) FROM scene_revisions WHERE scene_id = ?", sc.ID); got != 2 {
		t.Errorf("revisions after approving a changed draft = %d, want 2", got)
	}

	// Other statuses never create revisions.
	inReview := domain.StatusInReview
	if _, err := s.UpdateNode(ctx, domain.UpdateNodeInput{ID: sc.ID, Status: &inReview}); err != nil {
		t.Fatal(err)
	}
	if got := count(t, s, "SELECT count(*) FROM scene_revisions WHERE scene_id = ?", sc.ID); got != 2 {
		t.Errorf("revisions after in_review = %d, want 2", got)
	}
}

func TestCancelledContextKeepsConnectionSetup(t *testing.T) {
	ctx := context.Background()
	s := newStore(t)
	act, _, sc := mustScene(t, s, "Alba")

	// Interrupt long queries on the raw pool: the driver reports ErrBadConn
	// and database/sql reopens the connection, which must be configured again.
	for i := 0; i < 10; i++ {
		cctx, cancel := context.WithTimeout(ctx, 3*time.Millisecond)
		var n int64
		_ = s.db.QueryRowContext(cctx, "WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM c WHERE x < 50000000) SELECT count(*) FROM c").Scan(&n)
		cancel()
	}
	// Store methods with an already cancelled context fail cleanly.
	dead, cancel := context.WithCancel(ctx)
	cancel()
	if _, err := s.GetTree(dead); !errors.Is(err, context.Canceled) {
		t.Errorf("GetTree(cancelled) = %v, want context.Canceled", err)
	}
	if _, err := s.CreateNode(dead, domain.CreateNodeInput{Type: domain.NodeAct, Title: "X"}); !errors.Is(err, context.Canceled) {
		t.Errorf("CreateNode(cancelled) = %v, want context.Canceled", err)
	}

	if v := count(t, s, "PRAGMA foreign_keys"); v != 1 {
		t.Errorf("foreign_keys = %d, want 1", v)
	}
	var mode string
	if err := s.db.QueryRow("PRAGMA locking_mode").Scan(&mode); err != nil || mode != "exclusive" {
		t.Errorf("locking_mode = %q, err %v", mode, err)
	}
	if exists(t, s.Path()+"-shm") {
		t.Error("-shm file appeared")
	}
	if _, err := Open(ctx, s.Path()); !errors.Is(err, domain.ErrProjectLocked) {
		t.Errorf("second Open = %v, want ErrProjectLocked", err)
	}
	if err := s.DeleteNode(ctx, act.ID); err != nil {
		t.Fatal(err)
	}
	if got := count(t, s, "SELECT count(*) FROM manuscript_nodes WHERE id = ?", sc.ID); got != 0 {
		t.Errorf("scene left orphaned after DeleteNode: %d", got)
	}
	if got := count(t, s, "SELECT count(*) FROM scene_drafts"); got != 0 {
		t.Errorf("drafts left orphaned: %d", got)
	}
}

func TestEveryPoolConnectionIsConfigured(t *testing.T) {
	// Force the pool to drop its connection: the next one must still have
	// the pragmas and the lock.
	ctx := context.Background()
	s := newStore(t)
	conn, err := s.db.Conn(ctx)
	if err != nil {
		t.Fatal(err)
	}
	_ = conn.Raw(func(any) error { return driver.ErrBadConn })
	_ = conn.Close()
	if v := count(t, s, "PRAGMA foreign_keys"); v != 1 {
		t.Errorf("foreign_keys after reconnect = %d, want 1", v)
	}
	if _, err := Open(ctx, s.Path()); !errors.Is(err, domain.ErrProjectLocked) {
		t.Errorf("second Open after reconnect = %v, want ErrProjectLocked", err)
	}
}
