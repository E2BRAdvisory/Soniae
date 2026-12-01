package services

import (
	"archive/zip"
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/efremropelato/soniae/internal/domain"
)

func exportFixture(t *testing.T) *ProjectService {
	t.Helper()
	s, _ := newTestProject(t)
	ctx := context.Background()
	if _, err := s.CreateProject(ctx, filepath.Join(t.TempDir(), "libro.soniae"), "Il libro"); err != nil {
		t.Fatal(err)
	}
	act := mustNode(t, s, nil, domain.NodeAct, "Atto I")
	ch := mustNode(t, s, &act.ID, domain.NodeChapter, "Primo")
	draft := mustNode(t, s, &ch.ID, domain.NodeScene, "Uno")
	appr := mustNode(t, s, &ch.ID, domain.NodeScene, "Due")
	for _, sc := range []domain.Node{draft, appr} {
		text := "Testo della scena " + sc.Title + "."
		if _, err := s.SaveDraft(ctx, domain.SaveDraftInput{SceneID: sc.ID, ContentMD: text, ExpectedVersion: 0}); err != nil {
			t.Fatal(err)
		}
	}
	st := domain.StatusApproved
	if _, err := s.UpdateNode(ctx, domain.UpdateNodeInput{ID: appr.ID, Status: &st}); err != nil {
		t.Fatal(err)
	}
	return s
}

func TestExportManuscript(t *testing.T) {
	s := exportFixture(t)
	ctx := context.Background()
	dir := t.TempDir()

	res, err := s.ExportManuscript(ctx, ExportInput{Format: "md", Path: filepath.Join(dir, "out"), IncludeActTitles: true})
	if err != nil {
		t.Fatal(err)
	}
	if res.Path != filepath.Join(dir, "out.md") || res.Scenes != 2 || res.Chapters != 1 || res.Words == 0 || res.Bytes == 0 {
		t.Fatalf("result = %+v", res)
	}
	b, err := os.ReadFile(res.Path)
	if err != nil || !strings.Contains(string(b), "Testo della scena Due.") || !strings.Contains(string(b), "## Atto I") {
		t.Fatalf("file = %q, err = %v", b, err)
	}

	res, err = s.ExportManuscript(ctx, ExportInput{Format: "epub", Path: filepath.Join(dir, "o.epub"), Statuses: []string{"approved"}})
	if err != nil || res.Scenes != 1 {
		t.Fatalf("epub: %+v, %v", res, err)
	}
	zr, err := zip.OpenReader(res.Path)
	if err != nil {
		t.Fatal(err)
	}
	defer zr.Close()
	if zr.File[0].Name != "mimetype" {
		t.Fatalf("first entry = %q", zr.File[0].Name)
	}

	res, err = s.ExportManuscript(ctx, ExportInput{Format: "docx", Path: filepath.Join(dir, "o.DOCX")})
	if err != nil || filepath.Base(res.Path) != "o.DOCX" {
		t.Fatalf("docx: %+v, %v", res, err)
	}
}

func TestExportManuscriptErrors(t *testing.T) {
	ctx := context.Background()
	dir := t.TempDir()

	empty, _ := newTestProject(t)
	_, err := empty.ExportManuscript(ctx, ExportInput{Format: "md", Path: filepath.Join(dir, "a.md")})
	wantCode(t, err, CodeNoProjectOpen)

	s := exportFixture(t)
	_, err = s.ExportManuscript(ctx, ExportInput{Format: "pdf", Path: filepath.Join(dir, "a.pdf")})
	wantCode(t, err, CodeInvalidInput)
	_, err = s.ExportManuscript(ctx, ExportInput{Format: "md", Path: filepath.Join(dir, "a.md"), Statuses: []string{"nope"}})
	wantCode(t, err, CodeInvalidInput)
	_, err = s.ExportManuscript(ctx, ExportInput{Format: "md", Path: ""})
	wantCode(t, err, CodeInvalidInput)
	_, err = s.ExportManuscript(ctx, ExportInput{Format: "md", Path: "relative.md"})
	wantCode(t, err, CodeInvalidInput)
	_, err = s.ExportManuscript(ctx, ExportInput{Format: "md", Path: filepath.Join(dir, "missing", "a.md")})
	wantCode(t, err, CodeInvalidInput)
	_, err = s.ExportManuscript(ctx, ExportInput{Format: "md", Path: filepath.Join(dir, "a.md"), Statuses: []string{"needs_revision"}})
	wantCode(t, err, CodeNothingToExport)
	if _, statErr := os.Stat(filepath.Join(dir, "a.md")); statErr == nil {
		t.Fatal("a file was written although there was nothing to export")
	}
}

func TestChooseExportPath(t *testing.T) {
	fd := &fakeDialogs{save: "/x/book"}
	s := NewProjectService(WithConfigDir(t.TempDir()), WithDialogs(fd))
	p, err := s.ChooseExportPath("epub", "../Il libro")
	if err != nil {
		t.Fatal(err)
	}
	if p != "/x/book.epub" || fd.gotName != "Il libro.epub" || fd.gotExt != ".epub" {
		t.Fatalf("path=%q name=%q ext=%q", p, fd.gotName, fd.gotExt)
	}
	if _, err := s.ChooseExportPath("pdf", "x"); err == nil {
		t.Fatal("pdf accepted")
	}
	fd.save = ""
	if p, err := s.ChooseExportPath("md", ""); err != nil || p != "" || fd.gotName != "Manoscritto.md" {
		t.Fatalf("cancel: %q %v %q", p, err, fd.gotName)
	}
}

func TestExportManuscriptOverwrite(t *testing.T) {
	s := exportFixture(t)
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "libro.md")
	if err := os.WriteFile(path, []byte("originale"), 0o600); err != nil {
		t.Fatal(err)
	}
	_, err := s.ExportManuscript(ctx, ExportInput{Format: "md", Path: filepath.Join(filepath.Dir(path), "libro")})
	wantCode(t, err, CodeFileExists)
	if b, _ := os.ReadFile(path); string(b) != "originale" {
		t.Fatalf("existing file touched: %q", b)
	}
	if _, err := s.ExportManuscript(ctx, ExportInput{Format: "md", Path: path, Overwrite: true}); err != nil {
		t.Fatal(err)
	}
	b, _ := os.ReadFile(path)
	if !strings.Contains(string(b), "Testo della scena") {
		t.Fatalf("file not replaced: %q", b)
	}
	if fi, _ := os.Stat(path); fi.Mode().Perm() != 0o600 && os.PathSeparator == '/' {
		t.Fatalf("mode = %v, want 0600", fi.Mode().Perm())
	}
}
