package services

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/efremropelato/soniae/internal/domain"
)

type fakeDialogs struct {
	open, save string
	err        error
	gotName    string
	gotExt     string
}

func (f *fakeDialogs) ChooseOpenPath() (string, error) { return f.open, f.err }
func (f *fakeDialogs) ChooseSavePath(name string) (string, error) {
	f.gotName = name
	return f.save, f.err
}

func (f *fakeDialogs) ChooseExportPath(name, ext, _ string) (string, error) {
	f.gotName, f.gotExt = name, ext
	return f.save, f.err
}

func newTestProject(t *testing.T) (*ProjectService, string) {
	t.Helper()
	cfg := t.TempDir()
	s := NewProjectService(WithConfigDir(cfg), WithDialogs(&fakeDialogs{}))
	t.Cleanup(func() { _ = s.closeProject() })
	return s, cfg
}

func codeOf(t *testing.T, err error) ErrorCode {
	t.Helper()
	var ae *AppError
	if !errors.As(err, &ae) {
		t.Fatalf("err = %v (%T), want *AppError", err, err)
	}
	return ae.Code
}

func wantCode(t *testing.T, err error, want ErrorCode) {
	t.Helper()
	if err == nil {
		t.Fatalf("err = nil, want code %q", want)
	}
	if got := codeOf(t, err); got != want {
		t.Fatalf("code = %q (%v), want %q", got, err, want)
	}
}

func mustNode(t *testing.T, s *ProjectService, parent *string, typ domain.NodeType, title string) domain.Node {
	t.Helper()
	n, err := s.CreateNode(context.Background(), domain.CreateNodeInput{ParentID: parent, Type: typ, Title: title})
	if err != nil {
		t.Fatalf("CreateNode(%s): %v", title, err)
	}
	return n
}

func TestNoProjectOpen(t *testing.T) {
	s, _ := newTestProject(t)
	ctx := context.Background()
	id := "x"
	calls := map[string]error{}
	_, calls["meta"] = s.GetProjectMeta(ctx)
	_, calls["updateMeta"] = s.UpdateProjectMeta(ctx, domain.ProjectMeta{})
	_, calls["settings"] = s.GetProjectSettings(ctx)
	_, calls["updateSettings"] = s.UpdateProjectSettings(ctx, domain.DefaultProjectSettings())
	_, calls["tree"] = s.GetTree(ctx)
	_, calls["createNode"] = s.CreateNode(ctx, domain.CreateNodeInput{})
	_, calls["updateNode"] = s.UpdateNode(ctx, domain.UpdateNodeInput{ID: id})
	calls["moveNode"] = s.MoveNode(ctx, domain.MoveNodeInput{ID: id})
	calls["deleteNode"] = s.DeleteNode(ctx, id)
	_, calls["scene"] = s.GetScene(ctx, id)
	_, calls["saveDraft"] = s.SaveDraft(ctx, domain.SaveDraftInput{})
	_, calls["snapshot"] = s.SnapshotScene(ctx, id)
	_, calls["listRevisions"] = s.ListRevisions(ctx, id)
	_, calls["getRevision"] = s.GetRevision(ctx, id)
	_, calls["listBible"] = s.ListBible(ctx, "")
	_, calls["saveBible"] = s.SaveBibleEntry(ctx, domain.BibleEntryInput{})
	calls["deleteBible"] = s.DeleteBibleEntry(ctx, id)
	calls["link"] = s.LinkBible(ctx, id, id, true)
	_, calls["search"] = s.Search(ctx, "q", 5)
	calls["copy"] = s.SaveProjectCopy(ctx, filepath.Join(t.TempDir(), "c.soniae"))
	for name, err := range calls {
		if err == nil {
			t.Errorf("%s: err = nil", name)
			continue
		}
		if got := codeOf(t, err); got != CodeNoProjectOpen {
			t.Errorf("%s: code = %q, want %q", name, got, CodeNoProjectOpen)
		}
		if !errors.Is(err, domain.ErrNoProjectOpen) {
			t.Errorf("%s: errors.Is(ErrNoProjectOpen) lost", name)
		}
	}
	// Closing nothing is fine, any number of times.
	for i := 0; i < 2; i++ {
		if err := s.CloseProject(ctx); err != nil {
			t.Errorf("CloseProject without project: %v", err)
		}
	}
	if err := s.ServiceShutdown(); err != nil {
		t.Errorf("ServiceShutdown without project: %v", err)
	}
}

func TestFullFlowAcrossReopen(t *testing.T) {
	s, _ := newTestProject(t)
	ctx := context.Background()
	dir := t.TempDir()
	// No extension: CreateProject adds .soniae.
	meta, err := s.CreateProject(ctx, filepath.Join(dir, "novel"), "My Novel")
	if err != nil {
		t.Fatal(err)
	}
	if meta.Title != "My Novel" {
		t.Errorf("meta = %+v", meta)
	}
	path := filepath.Join(dir, "novel.soniae")
	if _, err := os.Stat(path); err != nil {
		t.Fatalf("project file not at %s: %v", path, err)
	}

	act := mustNode(t, s, nil, domain.NodeAct, "Act One")
	ch := mustNode(t, s, &act.ID, domain.NodeChapter, "Chapter One")
	sc := mustNode(t, s, &ch.ID, domain.NodeScene, "The Lighthouse")

	d, err := s.SaveDraft(ctx, domain.SaveDraftInput{SceneID: sc.ID, ContentMD: "A zeppelin crossed the bay.", ExpectedVersion: 0})
	if err != nil {
		t.Fatal(err)
	}
	if d.DraftVersion != 1 {
		t.Errorf("draft version = %d, want 1", d.DraftVersion)
	}
	rev, err := s.SnapshotScene(ctx, sc.ID)
	if err != nil {
		t.Fatal(err)
	}
	if rev.VersionNum != 1 || rev.ContentMD != "A zeppelin crossed the bay." {
		t.Errorf("revision = %+v", rev)
	}
	revs, err := s.ListRevisions(ctx, sc.ID)
	if err != nil || len(revs) != 1 {
		t.Fatalf("ListRevisions = %v, %v", revs, err)
	}
	for _, q := range []string{"zeppelin", "lighthouse"} {
		hits, err := s.Search(ctx, q, 10)
		if err != nil || len(hits) != 1 || hits[0].SceneID != sc.ID {
			t.Errorf("Search(%q) = %v, %v", q, hits, err)
		}
	}

	if err := s.CloseProject(ctx); err != nil {
		t.Fatal(err)
	}
	// Closed: checkpointed, no WAL leftovers, service back to no project.
	for _, suf := range []string{"-wal", "-shm"} {
		if _, err := os.Stat(path + suf); err == nil {
			t.Errorf("%s left next to the project", suf)
		}
	}
	_, err = s.GetTree(ctx)
	wantCode(t, err, CodeNoProjectOpen)

	if _, err := s.OpenProject(ctx, path); err != nil {
		t.Fatal(err)
	}
	tree, err := s.GetTree(ctx)
	if err != nil || len(tree) != 1 || len(tree[0].Children) != 1 || len(tree[0].Children[0].Children) != 1 {
		t.Fatalf("tree after reopen = %+v, %v", tree, err)
	}
	scene, err := s.GetScene(ctx, sc.ID)
	if err != nil || scene.Draft.ContentMD != "A zeppelin crossed the bay." {
		t.Errorf("scene after reopen = %+v, %v", scene, err)
	}
	got, err := s.GetRevision(ctx, rev.ID)
	if err != nil || got.ContentMD != rev.ContentMD {
		t.Errorf("GetRevision after reopen = %+v, %v", got, err)
	}
	if hits, err := s.Search(ctx, "zeppelin", 10); err != nil || len(hits) != 1 {
		t.Errorf("Search after reopen = %v, %v", hits, err)
	}
}

func TestErrorCodeMapping(t *testing.T) {
	s, _ := newTestProject(t)
	ctx := context.Background()
	dir := t.TempDir()
	path := filepath.Join(dir, "p.soniae")
	if _, err := s.CreateProject(ctx, path, "P"); err != nil {
		t.Fatal(err)
	}
	act := mustNode(t, s, nil, domain.NodeAct, "A")
	ch := mustNode(t, s, &act.ID, domain.NodeChapter, "C")
	sc := mustNode(t, s, &ch.ID, domain.NodeScene, "S")

	// not_found
	_, err := s.GetScene(ctx, "does-not-exist")
	wantCode(t, err, CodeNotFound)
	// invalid_input
	_, err = s.CreateNode(ctx, domain.CreateNodeInput{Type: domain.NodeAct, Title: "  "})
	wantCode(t, err, CodeInvalidInput)
	// invalid_hierarchy: a scene directly under an act.
	_, err = s.CreateNode(ctx, domain.CreateNodeInput{ParentID: &act.ID, Type: domain.NodeScene, Title: "bad"})
	wantCode(t, err, CodeInvalidHierarchy)
	// draft_conflict: stale expected version.
	if _, err := s.SaveDraft(ctx, domain.SaveDraftInput{SceneID: sc.ID, ContentMD: "one", ExpectedVersion: 0}); err != nil {
		t.Fatal(err)
	}
	_, err = s.SaveDraft(ctx, domain.SaveDraftInput{SceneID: sc.ID, ContentMD: "two", ExpectedVersion: 0})
	wantCode(t, err, CodeDraftConflict)
	if !errors.Is(err, domain.ErrDraftConflict) {
		t.Error("errors.Is(ErrDraftConflict) lost through AppError")
	}

	// project_locked: a second service on the same file.
	other := NewProjectService(WithConfigDir(t.TempDir()))
	_, err = other.OpenProject(ctx, path)
	wantCode(t, err, CodeProjectLocked)

	// not_found on a missing file; invalid_input on a non-project file.
	_, err = other.OpenProject(ctx, filepath.Join(dir, "missing.soniae"))
	wantCode(t, err, CodeNotFound)
	junk := filepath.Join(dir, "junk.soniae")
	if err := os.WriteFile(junk, []byte("this is not sqlite at all, just text padding"), 0o600); err != nil {
		t.Fatal(err)
	}
	_, err = other.OpenProject(ctx, junk)
	wantCode(t, err, CodeInvalidInput)

	// A failed open must leave the current project usable.
	if _, err := s.OpenProject(ctx, junk); err == nil {
		t.Fatal("opening junk succeeded")
	}
	if _, err := s.GetTree(ctx); err != nil {
		t.Errorf("project lost after failed open: %v", err)
	}
	// Creating over an existing file and in a missing folder.
	_, err = s.CreateProject(ctx, path, "again")
	wantCode(t, err, CodeInvalidInput)
	_, err = s.CreateProject(ctx, filepath.Join(dir, "nope", "x.soniae"), "x")
	wantCode(t, err, CodeInvalidInput)
	_, err = s.CreateProject(ctx, "", "x")
	wantCode(t, err, CodeInvalidInput)
}

func TestToAppErrorMapping(t *testing.T) {
	if toAppError(nil) != nil {
		t.Error("nil must stay nil")
	}
	wantCode(t, toAppError(context.Canceled), CodeCanceled)
	// Anything unknown becomes "internal" with a generic message: no SQL,
	// no path.
	raw := errors.New("SELECT * FROM scenes: open /Users/someone/secret.soniae: disk I/O error")
	err := toAppError(raw)
	wantCode(t, err, CodeInternal)
	if msg := err.Error(); strings.Contains(msg, "SELECT") || strings.Contains(msg, "/Users") {
		t.Errorf("internal message leaks detail: %q", msg)
	}
	// Idempotent.
	if again := toAppError(err); !errors.Is(again, err) || codeOf(t, again) != CodeInternal {
		t.Error("toAppError must not re-wrap an AppError")
	}
}

// TestAppErrorWireShape pins what Wails v3.1.0 sends to JS: its default
// marshaler is json.Marshal(&err), delivered as the "cause" of the rejection.
func TestAppErrorWireShape(t *testing.T) {
	err := toAppError(domain.ErrNotFound)
	raw, jerr := json.Marshal(&err)
	if jerr != nil {
		t.Fatal(jerr)
	}
	if got, want := string(raw), `{"code":"not_found","message":"not found"}`; got != want {
		t.Errorf("wire = %s, want %s", got, want)
	}
}

func TestOpenReplacesCurrentProject(t *testing.T) {
	s, _ := newTestProject(t)
	ctx := context.Background()
	dir := t.TempDir()
	a, b := filepath.Join(dir, "a.soniae"), filepath.Join(dir, "b.soniae")
	if _, err := s.CreateProject(ctx, a, "A"); err != nil {
		t.Fatal(err)
	}
	mustNode(t, s, nil, domain.NodeAct, "only in A")
	if _, err := s.CreateProject(ctx, b, "B"); err != nil {
		t.Fatal(err)
	}
	if tree, _ := s.GetTree(ctx); len(tree) != 0 {
		t.Errorf("B should be empty, got %v", tree)
	}
	// A was closed with a checkpoint, so it can be opened elsewhere.
	other := NewProjectService(WithConfigDir(t.TempDir()))
	defer func() { _ = other.closeProject() }()
	if _, err := other.OpenProject(ctx, a); err != nil {
		t.Errorf("A still locked after switching to B: %v", err)
	}
	// Reopening the current file works (closes it first).
	if _, err := s.OpenProject(ctx, b); err != nil {
		t.Errorf("reopen of the current file: %v", err)
	}
}

func TestRecentProjects(t *testing.T) {
	s, _ := newTestProject(t)
	ctx := context.Background()
	dir := t.TempDir()
	list, err := s.ListRecentProjects()
	if err != nil || len(list) != 0 {
		t.Fatalf("initial recents = %v, %v", list, err)
	}
	var paths []string
	for _, name := range []string{"one", "two", "three"} {
		p := filepath.Join(dir, name+".soniae")
		paths = append(paths, p)
		if _, err := s.CreateProject(ctx, p, "Title "+name); err != nil {
			t.Fatal(err)
		}
	}
	// Opening an older one moves it to the head, no duplicate.
	if _, err := s.OpenProject(ctx, paths[0]); err != nil {
		t.Fatal(err)
	}
	list, _ = s.ListRecentProjects()
	if len(list) != 3 || list[0].Path != paths[0] || list[0].Title != "Title one" || !list[0].Exists {
		t.Fatalf("recents = %+v", list)
	}
	if list[1].Path != paths[2] || list[2].Path != paths[1] {
		t.Errorf("order = %v", []string{list[1].Path, list[2].Path})
	}
	// Renaming the project updates the stored title.
	meta, _ := s.GetProjectMeta(ctx)
	meta.Title = "Renamed"
	if _, err := s.UpdateProjectMeta(ctx, meta); err != nil {
		t.Fatal(err)
	}
	if list, _ = s.ListRecentProjects(); list[0].Title != "Renamed" {
		t.Errorf("title not refreshed: %+v", list[0])
	}
	// Deleted file: listed with Exists=false until removed.
	if err := s.CloseProject(ctx); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(paths[1]); err != nil {
		t.Fatal(err)
	}
	list, _ = s.ListRecentProjects()
	for _, r := range list {
		if want := r.Path != paths[1]; r.Exists != want {
			t.Errorf("%s Exists = %v, want %v", r.Path, r.Exists, want)
		}
	}
	if err := s.RemoveRecentProject(paths[1]); err != nil {
		t.Fatal(err)
	}
	if list, _ = s.ListRecentProjects(); len(list) != 2 {
		t.Errorf("after remove: %+v", list)
	}
}

func TestRecentProjectsLimitAndCorruptFile(t *testing.T) {
	s, cfg := newTestProject(t)
	ctx := context.Background()
	dir := t.TempDir()
	for i := 0; i < 12; i++ {
		if _, err := s.CreateProject(ctx, filepath.Join(dir, string(rune('a'+i))+".soniae"), "T"); err != nil {
			t.Fatal(err)
		}
	}
	list, _ := s.ListRecentProjects()
	if len(list) != 10 {
		t.Errorf("len = %d, want 10", len(list))
	}
	if err := os.WriteFile(filepath.Join(cfg, "recent.json"), []byte("garbage"), 0o600); err != nil {
		t.Fatal(err)
	}
	list, err := s.ListRecentProjects()
	if err != nil || len(list) != 0 {
		t.Errorf("corrupt file: %v, %v", list, err)
	}
	// And the app keeps recording after a corrupt file.
	if _, err := s.CreateProject(ctx, filepath.Join(dir, "after.soniae"), "T"); err != nil {
		t.Fatal(err)
	}
	if list, _ = s.ListRecentProjects(); len(list) != 1 {
		t.Errorf("recents after recovery = %v", list)
	}
}

func TestDialogs(t *testing.T) {
	fd := &fakeDialogs{open: "/x/a.soniae", save: "/x/b.soniae"}
	s := NewProjectService(WithConfigDir(t.TempDir()), WithDialogs(fd))
	if p, err := s.ChooseProjectToOpen(); err != nil || p != "/x/a.soniae" {
		t.Errorf("open = %q, %v", p, err)
	}
	if p, err := s.ChooseProjectToCreate("../../etc/My Book"); err != nil || p != "/x/b.soniae" {
		t.Errorf("create = %q, %v", p, err)
	}
	if fd.gotName != "My Book.soniae" {
		t.Errorf("suggested filename = %q, want path stripped and extension added", fd.gotName)
	}
	if _, _ = s.ChooseProjectToCreate("  "); fd.gotName != "Untitled.soniae" {
		t.Errorf("empty suggestion -> %q", fd.gotName)
	}
	// Cancel is "" without error.
	s2 := NewProjectService(WithConfigDir(t.TempDir()), WithDialogs(&fakeDialogs{}))
	if p, err := s2.ChooseProjectToOpen(); p != "" || err != nil {
		t.Errorf("cancel = %q, %v", p, err)
	}
	// A not-yet-wired LazyDialogs behaves as cancel.
	if p, err := NewLazyDialogs().ChooseOpenPath(); p != "" || err != nil {
		t.Errorf("lazy = %q, %v", p, err)
	}
	// Dialog failures are mapped.
	s3 := NewProjectService(WithConfigDir(t.TempDir()), WithDialogs(&fakeDialogs{err: errors.New("boom")}))
	_, err := s3.ChooseProjectToOpen()
	wantCode(t, err, CodeInternal)
}

func TestConcurrentReadsAndDraftSaves(t *testing.T) {
	s, _ := newTestProject(t)
	ctx := context.Background()
	if _, err := s.CreateProject(ctx, filepath.Join(t.TempDir(), "c.soniae"), "C"); err != nil {
		t.Fatal(err)
	}
	act := mustNode(t, s, nil, domain.NodeAct, "A")
	ch := mustNode(t, s, &act.ID, domain.NodeChapter, "C")
	sc := mustNode(t, s, &ch.ID, domain.NodeScene, "S")

	var wg sync.WaitGroup
	for i := 0; i < 4; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for j := 0; j < 40; j++ {
				if _, err := s.GetTree(ctx); err != nil {
					t.Errorf("GetTree: %v", err)
					return
				}
			}
		}()
	}
	wg.Add(1)
	go func() {
		defer wg.Done()
		var v int64
		for j := 0; j < 40; j++ {
			d, err := s.SaveDraft(ctx, domain.SaveDraftInput{SceneID: sc.ID, ContentMD: "text", ExpectedVersion: v})
			if err != nil {
				t.Errorf("SaveDraft: %v", err)
				return
			}
			v = d.DraftVersion
		}
	}()
	wg.Wait()

	// Closing while calls are in flight must neither race nor panic: late
	// calls just see no_project_open.
	var wg2 sync.WaitGroup
	for i := 0; i < 4; i++ {
		wg2.Add(1)
		go func() {
			defer wg2.Done()
			for j := 0; j < 40; j++ {
				if _, err := s.GetTree(ctx); err != nil && codeOf(t, err) != CodeNoProjectOpen {
					t.Errorf("GetTree during close: %v", err)
					return
				}
			}
		}()
	}
	if err := s.CloseProject(ctx); err != nil {
		t.Error(err)
	}
	wg2.Wait()
}

func TestCreateProjectOverOpenProjectKeepsItOpen(t *testing.T) {
	s, _ := newTestProject(t)
	ctx := context.Background()
	p := filepath.Join(t.TempDir(), "a.soniae")
	if _, err := s.CreateProject(ctx, p, "A"); err != nil {
		t.Fatal(err)
	}
	mustNode(t, s, nil, domain.NodeAct, "kept")
	_, err := s.CreateProject(ctx, p, "Again")
	wantCode(t, err, CodeInvalidInput)
	tree, err := s.GetTree(ctx)
	if err != nil || len(tree) != 1 || tree[0].Title != "kept" {
		t.Errorf("project must stay open and intact: tree %v, err %v", tree, err)
	}
}
