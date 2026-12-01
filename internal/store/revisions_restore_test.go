package store

import (
	"context"
	"errors"
	"testing"

	"github.com/efremropelato/soniae/internal/domain"
)

func TestListRevisionsCarriesLatestScore(t *testing.T) {
	ctx := context.Background()
	s := newStore(t)
	_, _, sc := mustScene(t, s, "S")
	r1 := aiRevision(t, s, sc.ID)
	r2 := aiRevision(t, s, sc.ID)
	for _, sc := range []struct {
		id    string
		score float64
	}{{r1.ID, 4}, {r1.ID, 7.5}} {
		if _, err := s.SaveReview(ctx, sc.id, "job", sampleReport(sc.score)); err != nil {
			t.Fatal(err)
		}
	}
	got, err := s.ListRevisions(ctx, sc.ID)
	if err != nil || len(got) != 2 {
		t.Fatalf("%+v %v", got, err)
	}
	if got[0].ID != r2.ID || got[0].Score != nil {
		t.Errorf("unreviewed revision must have a nil score: %+v", got[0])
	}
	if got[1].ID != r1.ID || got[1].Score == nil || *got[1].Score != 7.5 {
		t.Errorf("latest score expected 7.5: %+v", got[1])
	}
}

func TestRestoreRevision(t *testing.T) {
	ctx := context.Background()
	s := newStore(t)
	_, _, sc := mustScene(t, s, "S")
	_, _, other := mustScene(t, s, "Altra")
	setDraft(t, s, sc.ID, "first text")
	v1, err := s.SnapshotScene(ctx, sc.ID)
	if err != nil {
		t.Fatal(err)
	}
	setDraft(t, s, sc.ID, "second zebra")
	v2, err := s.SnapshotScene(ctx, sc.ID)
	if err != nil {
		t.Fatal(err)
	}
	setDraft(t, s, other.ID, "other")
	ov, _ := s.SnapshotScene(ctx, other.ID)
	before, _ := s.GetScene(ctx, sc.ID)

	t.Run("revision of another scene", func(t *testing.T) {
		if _, _, err := s.RestoreRevision(ctx, sc.ID, ov.ID, v2.ID); !errors.Is(err, domain.ErrInvalidInput) {
			t.Errorf("err = %v, want ErrInvalidInput", err)
		}
		if _, _, err := s.RestoreRevision(ctx, sc.ID, "nope", v2.ID); !errors.Is(err, domain.ErrNotFound) {
			t.Errorf("err = %v, want ErrNotFound", err)
		}
		if _, _, err := s.RestoreRevision(ctx, "nope", v1.ID, v2.ID); !errors.Is(err, domain.ErrNotFound) {
			t.Errorf("err = %v, want ErrNotFound", err)
		}
	})
	t.Run("stale active", func(t *testing.T) {
		if _, _, err := s.RestoreRevision(ctx, sc.ID, v1.ID, v1.ID); !errors.Is(err, domain.ErrStaleBase) {
			t.Errorf("err = %v, want ErrStaleBase", err)
		}
	})
	if n := count(t, s, "SELECT COUNT(*) FROM scene_revisions WHERE scene_id = ?", sc.ID); n != 2 {
		t.Fatalf("failed restores wrote revisions: %d", n)
	}
	mid, _ := s.GetScene(ctx, sc.ID)
	if *mid.Node.ActiveRevisionID != v2.ID {
		t.Fatalf("active changed by a failed restore")
	}

	t.Run("identical to active", func(t *testing.T) {
		rev, draft, err := s.RestoreRevision(ctx, sc.ID, v2.ID, v2.ID)
		if err != nil || rev.ID != v2.ID {
			t.Fatalf("%+v %v", rev, err)
		}
		if n := count(t, s, "SELECT COUNT(*) FROM scene_revisions WHERE scene_id = ?", sc.ID); n != 2 {
			t.Errorf("duplicate revision: %d", n)
		}
		if draft.DraftVersion <= before.Draft.DraftVersion {
			t.Errorf("draft version did not advance: %+v", draft)
		}
	})
	t.Run("restores an older revision", func(t *testing.T) {
		rev, draft, err := s.RestoreRevision(ctx, sc.ID, v1.ID, v2.ID)
		if err != nil {
			t.Fatal(err)
		}
		if rev.ID == v1.ID || rev.VersionNum != 3 || rev.AuthorType != domain.AuthorHuman || rev.ContentMD != "first text" {
			t.Errorf("revision = %+v", rev)
		}
		if draft.ContentMD != "first text" || *draft.BaseRevisionID != rev.ID {
			t.Errorf("draft = %+v", draft)
		}
		got, _ := s.GetScene(ctx, sc.ID)
		if *got.Node.ActiveRevisionID != rev.ID {
			t.Errorf("active = %s", *got.Node.ActiveRevisionID)
		}
		if hits, _ := s.Search(ctx, "zebra", 10); len(hits) != 0 {
			t.Errorf("old text still indexed: %+v", hits)
		}
		if hits, _ := s.Search(ctx, "first", 10); len(hits) != 1 {
			t.Errorf("restored text not indexed: %+v", hits)
		}
		old, _ := s.GetRevision(ctx, v2.ID)
		if old.ContentMD != "second zebra" {
			t.Errorf("history rewritten: %+v", old)
		}
	})
	t.Run("draft with unsaved autosaved typing", func(t *testing.T) {
		act, _ := s.GetScene(ctx, sc.ID)
		activeID := *act.Node.ActiveRevisionID
		setDraft(t, s, sc.ID, "typed quokka")
		n0 := count(t, s, "SELECT COUNT(*) FROM scene_revisions WHERE scene_id = ?", sc.ID)
		rev, draft, err := s.RestoreRevision(ctx, sc.ID, v2.ID, activeID)
		if err != nil {
			t.Fatal(err)
		}
		if n := count(t, s, "SELECT COUNT(*) FROM scene_revisions WHERE scene_id = ?", sc.ID); n != n0+2 {
			t.Fatalf("revisions = %d, want %d (draft snapshot + restore)", n, n0+2)
		}
		if rev.ContentMD != "second zebra" || rev.VersionNum != 5 || draft.ContentMD != "second zebra" {
			t.Errorf("restore = %+v / %+v", rev, draft)
		}
		revs, _ := s.ListRevisions(ctx, sc.ID)
		snap, _ := s.GetRevision(ctx, revs[1].ID)
		if snap.ContentMD != "typed quokka" || snap.VersionNum != 4 || snap.AuthorType != domain.AuthorHuman {
			t.Errorf("draft snapshot = %+v", snap)
		}
		if hits, _ := s.Search(ctx, "quokka", 10); len(hits) != 0 {
			t.Errorf("snapshot text indexed although not active: %+v", hits)
		}
		if _, _, err := s.RestoreRevision(ctx, sc.ID, v1.ID, activeID); !errors.Is(err, domain.ErrStaleBase) {
			t.Errorf("old expectedActiveID: err = %v, want ErrStaleBase", err)
		}
	})
}
