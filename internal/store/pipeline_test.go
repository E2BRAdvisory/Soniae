package store

import (
	"context"
	"errors"
	"testing"

	"github.com/efremropelato/soniae/internal/domain"
)

func setDraft(t *testing.T, s *Store, sceneID, md string) domain.Draft {
	t.Helper()
	d, err := s.GetScene(context.Background(), sceneID)
	if err != nil {
		t.Fatal(err)
	}
	out, err := s.SaveDraft(context.Background(),
		domain.SaveDraftInput{SceneID: sceneID, ContentMD: md, ExpectedVersion: d.Draft.DraftVersion})
	if err != nil {
		t.Fatal(err)
	}
	return out
}

func setSummary(t *testing.T, s *Store, id, summary string) {
	t.Helper()
	if _, err := s.db.Exec("UPDATE manuscript_nodes SET summary = ? WHERE id = ?", summary, id); err != nil {
		t.Fatal(err)
	}
}

func TestLoadSceneContextReadingOrder(t *testing.T) {
	ctx := context.Background()
	s := newStore(t)
	a1 := mustNode(t, s, nil, domain.NodeAct, "A1")
	c1 := mustNode(t, s, &a1.ID, domain.NodeChapter, "C1")
	s1 := mustNode(t, s, &c1.ID, domain.NodeScene, "S1")
	s2 := mustNode(t, s, &c1.ID, domain.NodeScene, "S2")
	c2 := mustNode(t, s, &a1.ID, domain.NodeChapter, "C2")
	cEmpty := mustNode(t, s, &a1.ID, domain.NodeChapter, "CEmpty")
	c3 := mustNode(t, s, &a1.ID, domain.NodeChapter, "C3")
	s3 := mustNode(t, s, &c2.ID, domain.NodeScene, "S3")
	s4 := mustNode(t, s, &c3.ID, domain.NodeScene, "S4")
	a2 := mustNode(t, s, nil, domain.NodeAct, "A2")
	c4 := mustNode(t, s, &a2.ID, domain.NodeChapter, "C4")
	s5 := mustNode(t, s, &c4.ID, domain.NodeScene, "S5")
	_ = cEmpty
	for _, sc := range []domain.Node{s1, s2, s3, s4, s5} {
		setDraft(t, s, sc.ID, "text of "+sc.Title)
	}
	setSummary(t, s, c1.ID, "sum C1")
	setSummary(t, s, c2.ID, "")
	setSummary(t, s, cEmpty.ID, "sum CEmpty")
	setSummary(t, s, c3.ID, "sum C3")
	setSummary(t, s, c4.ID, "sum C4")

	tests := []struct {
		name      string
		scene     domain.Node
		prev      string
		summaries []string
	}{
		{"first scene", s1, "", []string{}},
		{"same chapter", s2, "S1", []string{}},
		{"first of chapter 2 goes back to chapter 1", s3, "S2", []string{"C1"}},
		{"empty chapters are skipped", s4, "S3", []string{"C1", "CEmpty"}},
		{"first of act 2 goes back to act 1", s5, "S4", []string{"C1", "CEmpty", "C3"}},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			sc, err := s.LoadSceneContext(ctx, tc.scene.ID)
			if err != nil {
				t.Fatal(err)
			}
			if tc.prev == "" {
				if sc.PreviousScene != nil {
					t.Errorf("PreviousScene = %+v, want nil", sc.PreviousScene)
				}
			} else if sc.PreviousScene == nil || sc.PreviousScene.Title != tc.prev ||
				sc.PreviousScene.ContentMD != "text of "+tc.prev {
				t.Errorf("PreviousScene = %+v, want %s", sc.PreviousScene, tc.prev)
			}
			if sc.ChapterSummaries == nil || len(sc.ChapterSummaries) != len(tc.summaries) {
				t.Fatalf("summaries = %+v, want %v", sc.ChapterSummaries, tc.summaries)
			}
			for i, w := range tc.summaries {
				if sc.ChapterSummaries[i].Title != w {
					t.Errorf("summary %d = %q, want %q", i, sc.ChapterSummaries[i].Title, w)
				}
			}
			if sc.Scene.ID != tc.scene.ID || sc.Draft.ContentMD != "text of "+tc.scene.Title ||
				sc.Meta.Title != "Libro" || sc.Bible == nil {
				t.Errorf("bad context: %+v", sc)
			}
		})
	}
}

func TestLoadSceneContextReorderedAndEmptyChapterBetween(t *testing.T) {
	ctx := context.Background()
	s := newStore(t)
	_, c1, s1 := mustScene(t, s, "S1")
	s2 := mustNode(t, s, &c1.ID, domain.NodeScene, "S2")
	setDraft(t, s, s1.ID, "one")
	// Move S2 before S1: reading order follows sort_order.
	if _, err := s.MoveNode(ctx, domain.MoveNodeInput{ID: s2.ID, NewParentID: &c1.ID, Index: 0}); err != nil {
		t.Fatal(err)
	}
	sc, err := s.LoadSceneContext(ctx, s1.ID)
	if err != nil || sc.PreviousScene == nil || sc.PreviousScene.ID != s2.ID {
		t.Fatalf("ctx = %+v, err %v", sc.PreviousScene, err)
	}
}

func TestLoadSceneContextBible(t *testing.T) {
	ctx := context.Background()
	s := newStore(t)
	_, _, sc := mustScene(t, s, "S")
	mk := func(cat domain.BibleCategory, name string) string {
		e, err := s.SaveBibleEntry(ctx, domain.BibleEntryInput{Category: cat, Name: name})
		if err != nil {
			t.Fatal(err)
		}
		return e.ID
	}
	ids := map[string]string{
		"tl":   mk(domain.BibleTimeline, "Anno 1"),
		"lore": mk(domain.BibleLore, "Magia"),
		"locB": mk(domain.BibleLocation, "Bosco"),
		"locA": mk(domain.BibleLocation, "Antro"),
		"chB":  mk(domain.BibleCharacter, "Zeno"),
		"chA":  mk(domain.BibleCharacter, "Ada"),
	}
	mk(domain.BibleCharacter, "Unlinked")
	for _, id := range ids {
		if err := s.LinkBible(ctx, sc.ID, id, true); err != nil {
			t.Fatal(err)
		}
	}
	got, err := s.LoadSceneContext(ctx, sc.ID)
	if err != nil {
		t.Fatal(err)
	}
	want := []string{"Ada", "Zeno", "Antro", "Bosco", "Magia", "Anno 1"}
	if len(got.Bible) != len(want) {
		t.Fatalf("bible = %d entries, want %d", len(got.Bible), len(want))
	}
	for i, w := range want {
		if got.Bible[i].Name != w {
			t.Errorf("bible[%d] = %q, want %q", i, got.Bible[i].Name, w)
		}
	}
}

func TestLoadSceneContextErrors(t *testing.T) {
	ctx := context.Background()
	s := newStore(t)
	act, chapter, _ := mustScene(t, s, "S")
	if _, err := s.LoadSceneContext(ctx, "nope"); !errors.Is(err, domain.ErrNotFound) {
		t.Errorf("missing: %v, want ErrNotFound", err)
	}
	for _, id := range []string{act.ID, chapter.ID} {
		if _, err := s.LoadSceneContext(ctx, id); !errors.Is(err, domain.ErrInvalidInput) {
			t.Errorf("non-scene: %v, want ErrInvalidInput", err)
		}
	}
}

func TestRecordUsage(t *testing.T) {
	ctx := context.Background()
	s := newStore(t)
	_, _, sc := mustScene(t, s, "S")
	rec := domain.UsageRecord{
		JobID: "j1", SceneID: sc.ID, Role: domain.RoleWriter, Model: "m",
		TokensIn: 10, TokensOut: 20, TokensCached: 3, TTFTMs: 150,
	}
	if err := s.RecordUsage(ctx, rec); err != nil {
		t.Fatal(err)
	}
	var in, out, cached, ttft int
	var scene, role, created string
	if err := s.db.QueryRow(`SELECT scene_id, role, tokens_in, tokens_out, tokens_cached, ttft_ms, created_at
		FROM llm_usage WHERE job_id = 'j1'`).Scan(&scene, &role, &in, &out, &cached, &ttft, &created); err != nil {
		t.Fatal(err)
	}
	if scene != sc.ID || role != "writer" || in != 10 || out != 20 || cached != 3 || ttft != 150 || created == "" {
		t.Errorf("row = %s %s %d %d %d %d", scene, role, in, out, cached, ttft)
	}

	// Scene deleted afterwards: SET NULL keeps the row.
	if err := s.DeleteNode(ctx, sc.ID); err != nil {
		t.Fatal(err)
	}
	if n := count(t, s, "SELECT COUNT(*) FROM llm_usage WHERE job_id = 'j1' AND scene_id IS NULL"); n != 1 {
		t.Errorf("rows with NULL scene = %d, want 1", n)
	}
	// Unknown scene at insert time: stored as NULL, no FK failure.
	rec.JobID = "j2"
	if err := s.RecordUsage(ctx, rec); err != nil {
		t.Fatalf("deleted scene: %v", err)
	}
	if n := count(t, s, "SELECT COUNT(*) FROM llm_usage WHERE job_id = 'j2' AND scene_id IS NULL"); n != 1 {
		t.Errorf("j2 rows with NULL scene = %d, want 1", n)
	}

	for name, bad := range map[string]domain.UsageRecord{
		"role":   {JobID: "j", Role: "poet"},
		"in":     {JobID: "j", Role: domain.RoleWriter, TokensIn: -1},
		"out":    {JobID: "j", Role: domain.RoleWriter, TokensOut: -1},
		"cached": {JobID: "j", Role: domain.RoleWriter, TokensCached: -1},
	} {
		if err := s.RecordUsage(ctx, bad); !errors.Is(err, domain.ErrInvalidInput) {
			t.Errorf("%s: %v, want ErrInvalidInput", name, err)
		}
	}
	if n := count(t, s, "SELECT COUNT(*) FROM llm_usage"); n != 2 {
		t.Errorf("rows = %d, want 2", n)
	}
}

func TestAcceptMerge(t *testing.T) {
	ctx := context.Background()
	s := newStore(t)
	_, _, sc := mustScene(t, s, "S")
	setDraft(t, s, sc.ID, "human text")
	base, err := s.SnapshotScene(ctx, sc.ID)
	if err != nil {
		t.Fatal(err)
	}
	ai, err := s.CreateRevision(ctx, sc.ID, domain.AuthorWriterAI, "model", "ai text", false)
	if err != nil {
		t.Fatal(err)
	}
	before, _ := s.GetScene(ctx, sc.ID)

	t.Run("stale base changes nothing", func(t *testing.T) {
		_, _, err := s.AcceptMerge(ctx, sc.ID, ai.ID, "merged")
		if !errors.Is(err, domain.ErrStaleBase) {
			t.Fatalf("err = %v, want ErrStaleBase", err)
		}
		after, _ := s.GetScene(ctx, sc.ID)
		if after.Draft.ContentMD != before.Draft.ContentMD || after.Draft.DraftVersion != before.Draft.DraftVersion ||
			*after.Draft.BaseRevisionID != base.ID || !after.Draft.UpdatedAt.Equal(before.Draft.UpdatedAt) || *after.Node.ActiveRevisionID != base.ID {
			t.Errorf("state changed: %+v", after)
		}
		if n := count(t, s, "SELECT COUNT(*) FROM scene_revisions WHERE scene_id = ?", sc.ID); n != 2 {
			t.Errorf("revisions = %d, want 2", n)
		}
	})

	t.Run("missing scene", func(t *testing.T) {
		if _, _, err := s.AcceptMerge(ctx, "nope", base.ID, "x"); !errors.Is(err, domain.ErrNotFound) {
			t.Errorf("err = %v, want ErrNotFound", err)
		}
	})

	t.Run("correct base", func(t *testing.T) {
		rev, draft, err := s.AcceptMerge(ctx, sc.ID, base.ID, "merged zebra")
		if err != nil {
			t.Fatal(err)
		}
		if rev.AuthorType != domain.AuthorHuman || rev.ContentMD != "merged zebra" || rev.VersionNum != 3 {
			t.Errorf("revision = %+v", rev)
		}
		if draft.ContentMD != "merged zebra" || draft.BaseRevisionID == nil || *draft.BaseRevisionID != rev.ID ||
			draft.DraftVersion != before.Draft.DraftVersion+1 {
			t.Errorf("draft = %+v (before version %d)", draft, before.Draft.DraftVersion)
		}
		got, _ := s.GetScene(ctx, sc.ID)
		if *got.Node.ActiveRevisionID != rev.ID {
			t.Errorf("active = %s, want %s", *got.Node.ActiveRevisionID, rev.ID)
		}
		// The AI revision stays inactive and untouched.
		kept, err := s.GetRevision(ctx, ai.ID)
		if err != nil || kept.ContentMD != "ai text" || kept.AuthorType != domain.AuthorWriterAI {
			t.Errorf("ai revision = %+v, err %v", kept, err)
		}
		hits, err := s.Search(ctx, "zebra", 10)
		if err != nil || len(hits) != 1 || hits[0].SceneID != sc.ID {
			t.Errorf("fts hits = %+v, err %v", hits, err)
		}
		if hits, _ := s.Search(ctx, "human", 10); len(hits) != 0 {
			t.Errorf("old text still indexed: %+v", hits)
		}

		// The old base is now stale.
		if _, _, err := s.AcceptMerge(ctx, sc.ID, base.ID, "again"); !errors.Is(err, domain.ErrStaleBase) {
			t.Errorf("old base: %v, want ErrStaleBase", err)
		}

		// Identical content: no duplicate revision, draft still advances.
		rev2, draft2, err := s.AcceptMerge(ctx, sc.ID, rev.ID, "merged zebra")
		if err != nil {
			t.Fatal(err)
		}
		if rev2.ID != rev.ID {
			t.Errorf("duplicate revision created: %s vs %s", rev2.ID, rev.ID)
		}
		if draft2.DraftVersion != draft.DraftVersion+1 {
			t.Errorf("draft version = %d, want %d", draft2.DraftVersion, draft.DraftVersion+1)
		}
		if n := count(t, s, "SELECT COUNT(*) FROM scene_revisions WHERE scene_id = ?", sc.ID); n != 3 {
			t.Errorf("revisions = %d, want 3", n)
		}
	})
}

func TestAcceptMergeDraftChangedAfterSnapshot(t *testing.T) {
	ctx := context.Background()
	s := newStore(t)
	_, _, sc := mustScene(t, s, "S")
	setDraft(t, s, sc.ID, "human text")
	base, err := s.SnapshotScene(ctx, sc.ID)
	if err != nil {
		t.Fatal(err)
	}
	typed := setDraft(t, s, sc.ID, "human text plus late edit")
	_, _, err = s.AcceptMerge(ctx, sc.ID, base.ID, "merged")
	if !errors.Is(err, domain.ErrStaleBase) {
		t.Fatalf("err = %v, want ErrStaleBase", err)
	}
	got, _ := s.GetScene(ctx, sc.ID)
	if got.Draft.ContentMD != "human text plus late edit" || got.Draft.DraftVersion != typed.DraftVersion ||
		*got.Node.ActiveRevisionID != base.ID {
		t.Errorf("state changed: %+v", got)
	}
	if n := count(t, s, "SELECT COUNT(*) FROM scene_revisions WHERE scene_id = ?", sc.ID); n != 1 {
		t.Errorf("revisions = %d, want 1", n)
	}

	// No active revision but a non-empty draft: also refused.
	_, _, sc2 := mustScene(t, s, "S2")
	setDraft(t, s, sc2.ID, "typed text")
	if _, _, err := s.AcceptMerge(ctx, sc2.ID, "", "x"); !errors.Is(err, domain.ErrStaleBase) {
		t.Errorf("no base, non-empty draft: %v, want ErrStaleBase", err)
	}
}

func TestAcceptMergeNoActiveRevision(t *testing.T) {
	ctx := context.Background()
	s := newStore(t)
	_, _, sc := mustScene(t, s, "S")
	if _, _, err := s.AcceptMerge(ctx, sc.ID, "some-rev", "x"); !errors.Is(err, domain.ErrStaleBase) {
		t.Errorf("err = %v, want ErrStaleBase", err)
	}
	rev, _, err := s.AcceptMerge(ctx, sc.ID, "", "first text")
	if err != nil || rev.VersionNum != 1 {
		t.Fatalf("rev = %+v, err %v", rev, err)
	}
}
