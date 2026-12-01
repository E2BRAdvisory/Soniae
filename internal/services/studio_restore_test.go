package services

import (
	"context"
	"errors"
	"testing"

	"github.com/efremropelato/soniae/internal/domain"
)

func TestStudioRestoreRevision(t *testing.T) {
	ctx := context.Background()
	env := newStudioEnv(t, nil)
	env.saveDraft(t, env.scene.ID, "primo testo")
	v1, err := env.project.SnapshotScene(ctx, env.scene.ID)
	if err != nil {
		t.Fatal(err)
	}
	env.saveDraft(t, env.scene.ID, "secondo testo")
	v2, err := env.project.SnapshotScene(ctx, env.scene.ID)
	if err != nil {
		t.Fatal(err)
	}

	_, err = env.studio.RestoreRevision(ctx, env.scene.ID, v1.ID, v1.ID)
	wantCode(t, err, CodeStaleBase)
	if !errors.Is(err, domain.ErrStaleBase) {
		t.Errorf("stale_base must wrap domain.ErrStaleBase: %v", err)
	}
	_, err = env.studio.RestoreRevision(ctx, env.scene.ID, "nope", v2.ID)
	wantCode(t, err, CodeNotFound)

	res, err := env.studio.RestoreRevision(ctx, env.scene.ID, v1.ID, v2.ID)
	if err != nil {
		t.Fatal(err)
	}
	if res.Revision.ContentMD != "primo testo" || res.Revision.ID == v1.ID || res.Draft.ContentMD != "primo testo" ||
		res.Draft.BaseRevisionID == nil || *res.Draft.BaseRevisionID != res.Revision.ID {
		t.Errorf("RestoreRevision = %+v", res)
	}
	// Autosaved typing not saved as a version is kept in history and the restore succeeds.
	env.saveDraft(t, env.scene.ID, "testo digitato")
	back, err := env.studio.RestoreRevision(ctx, env.scene.ID, v2.ID, res.Revision.ID)
	if err != nil || back.Revision.ContentMD != "secondo testo" || back.Draft.ContentMD != "secondo testo" {
		t.Fatalf("restore over unsaved draft = %+v, %v", back, err)
	}
	revs, err := env.project.ListRevisions(ctx, env.scene.ID)
	if err != nil || len(revs) != 5 {
		t.Fatalf("revisions = %d, %v (want 5: v1, v2, restore, typed draft, restore)", len(revs), err)
	}
	res = back
	// Restoring what is already active adds no revision.
	same, err := env.studio.RestoreRevision(ctx, env.scene.ID, res.Revision.ID, res.Revision.ID)
	if err != nil || same.Revision.ID != res.Revision.ID {
		t.Errorf("identical restore = %+v, %v", same, err)
	}
}

func TestStudioRestoreRevisionSceneBusy(t *testing.T) {
	ctx := context.Background()
	srv := newStreamServer(t, "uno ", "due")
	srv.hang = true
	env := newStudioEnv(t, srv)
	env.saveDraft(t, env.scene.ID, "testo umano")
	v1, err := env.project.SnapshotScene(ctx, env.scene.ID)
	if err != nil {
		t.Fatal(err)
	}
	id := env.run(t)
	env.em.waitStage(t, id, StageWriting)
	_, err = env.studio.RestoreRevision(ctx, env.scene.ID, v1.ID, v1.ID)
	wantCode(t, err, CodeSceneBusy)
	if err := env.studio.CancelJob(ctx, id); err != nil {
		t.Fatal(err)
	}
}
