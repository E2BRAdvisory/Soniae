package store

import (
	"context"
	"path/filepath"
	"testing"

	"github.com/efremropelato/soniae/internal/domain"
)

func TestListDraftTexts(t *testing.T) {
	ctx := context.Background()
	st, err := Create(ctx, filepath.Join(t.TempDir(), "p.soniae"), "P")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	act, _ := st.CreateNode(ctx, domain.CreateNodeInput{Type: domain.NodeAct, Title: "A"})
	ch, _ := st.CreateNode(ctx, domain.CreateNodeInput{ParentID: &act.ID, Type: domain.NodeChapter, Title: "C"})
	sc, err := st.CreateNode(ctx, domain.CreateNodeInput{ParentID: &ch.ID, Type: domain.NodeScene, Title: "S"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := st.SaveDraft(ctx, domain.SaveDraftInput{SceneID: sc.ID, ContentMD: "ciao", ExpectedVersion: 0}); err != nil {
		t.Fatal(err)
	}
	got, err := st.ListDraftTexts(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 1 || got[sc.ID] != "ciao" {
		t.Fatalf("texts = %v", got)
	}
}
