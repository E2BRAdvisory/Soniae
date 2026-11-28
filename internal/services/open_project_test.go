package services

import (
	"context"
	"path/filepath"
	"testing"
)

func TestGetOpenProject(t *testing.T) {
	ctx := context.Background()
	s, _ := newTestProject(t)

	got, err := s.GetOpenProject(ctx)
	if err != nil || got != nil {
		t.Fatalf("no project: got %+v err %v, want nil nil", got, err)
	}

	path := filepath.Join(t.TempDir(), "libro.soniae")
	if _, err := s.CreateProject(ctx, path, "Il libro"); err != nil {
		t.Fatal(err)
	}
	got, err = s.GetOpenProject(ctx)
	if err != nil || got == nil {
		t.Fatalf("open project: got %+v err %v", got, err)
	}
	if got.Title != "Il libro" || filepath.Base(got.Path) != "libro.soniae" {
		t.Errorf("got %+v", got)
	}

	if err := s.CloseProject(ctx); err != nil {
		t.Fatal(err)
	}
	if got, _ := s.GetOpenProject(ctx); got != nil {
		t.Errorf("after close: got %+v, want nil", got)
	}
}
