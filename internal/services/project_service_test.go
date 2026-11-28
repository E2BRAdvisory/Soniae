package services

import (
	"context"
	"errors"
	"testing"

	"github.com/efremropelato/soniae/internal/domain"
)

func TestProjectServiceStubsNeedAProject(t *testing.T) {
	s := NewProjectService()
	ctx := context.Background()
	calls := map[string]error{}
	_, calls["open"] = s.OpenProject(ctx, "x")
	_, calls["tree"] = s.GetTree(ctx)
	_, calls["scene"] = s.GetScene(ctx, "x")
	_, calls["save"] = s.SaveDraft(ctx, domain.SaveDraftInput{})
	_, calls["search"] = s.Search(ctx, "q", 10)
	calls["close"] = s.CloseProject(ctx)
	calls["link"] = s.LinkBible(ctx, "a", "b", true)
	for name, err := range calls {
		if !errors.Is(err, domain.ErrNoProjectOpen) {
			t.Errorf("%s: err = %v, want ErrNoProjectOpen", name, err)
		}
	}
}
