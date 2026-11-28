package services

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/efremropelato/soniae/internal/appconfig"
	"github.com/efremropelato/soniae/internal/domain"
	"github.com/efremropelato/soniae/internal/store"
)

// RecentProject is an entry of the recent projects list. Exists is false
// when the file is gone, so the UI can offer to remove the entry.
type RecentProject struct {
	Path     string    `json:"path"`
	Title    string    `json:"title"`
	OpenedAt time.Time `json:"openedAt"`
	Exists   bool      `json:"exists"`
}

// ProjectService exposes the open project: metadata, manuscript tree,
// scenes, revisions, Story Bible and search. It is a thin layer over
// internal/store; every method except the project lifecycle and the
// recent-projects list needs an open project (code no_project_open
// otherwise). Errors are *AppError values with a stable code.
type ProjectService struct {
	// mu guards st: calls hold the read lock for their whole duration, so
	// closing or replacing the project waits for the calls in flight.
	mu sync.RWMutex
	st *store.Store

	recents *appconfig.Recents
	dialogs dialogs
	events  Emitter

	// obs is told about the project lifecycle (set once by StudioService).
	// Its hooks run under mu, so they must never call back into the service.
	obs projectObserver
}

// projectObserver follows the open project. It is an unexported interface
// with unexported methods on purpose: exported methods of a service become
// TypeScript bindings. The hooks run while ProjectService holds its lock.
type projectObserver interface {
	// projectOpened is called after a project became the open one.
	projectOpened(st *store.Store)
	// projectClosing is called before the open project file is closed: the
	// observer must stop everything that still writes to it.
	projectClosing()
	// nodeDeleting is called before a node (and its subtree) is deleted.
	nodeDeleting(ctx context.Context, st *store.Store, nodeID string)
}

// setObserver registers the lifecycle observer; when a project is already
// open the observer hears about it at once.
func (s *ProjectService) setObserver(o projectObserver) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.obs = o
	if o != nil && s.st != nil {
		o.projectOpened(s.st)
	}
}

// ProjectOption configures a ProjectService.
type ProjectOption func(*ProjectService)

// WithConfigDir stores the application config (recent projects) in dir
// instead of os.UserConfigDir()/Soniae.
func WithConfigDir(dir string) ProjectOption {
	return func(s *ProjectService) { s.recents = appconfig.NewRecents(dir) }
}

// WithDialogs sets the native dialogs implementation.
func WithDialogs(d dialogs) ProjectOption {
	return func(s *ProjectService) { s.dialogs = d }
}

// WithEmitter sets the emitter of soniae:project:changed. It is called
// outside the service lock; a nil emitter drops the events.
func WithEmitter(e Emitter) ProjectOption {
	return func(s *ProjectService) { s.events = e }
}

// projectChanged tells the windows that the open project changed.
func (s *ProjectService) projectChanged(ev ProjectChangedEvent) {
	if s.events != nil {
		s.events.Emit(EventProjectChanged, ev)
	}
}

// isOpen reports whether a project is open (unexported: not a binding).
func (s *ProjectService) isOpen() bool {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.st != nil
}

// NewProjectService returns a ProjectService with no project open.
func NewProjectService(opts ...ProjectOption) *ProjectService {
	s := &ProjectService{}
	for _, o := range opts {
		o(s)
	}
	if s.recents == nil {
		dir, err := appconfig.DefaultDir()
		if err != nil {
			// Without a config dir the recent list stays empty and writes
			// fail softly; the app keeps working.
			slog.Warn("recent projects disabled", "err", err)
			dir = ""
		}
		s.recents = appconfig.NewRecents(dir)
	}
	if s.dialogs == nil {
		s.dialogs = NewLazyDialogs()
	}
	return s
}

// ServiceShutdown is called by Wails on exit: it checkpoints and closes the
// open project so no -wal/-shm file is left next to it (ADR 0002).
func (s *ProjectService) ServiceShutdown() error {
	return s.closeProject()
}

func (s *ProjectService) closeProject() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.closeLocked()
}

func (s *ProjectService) closeLocked() error {
	if s.st == nil {
		return nil
	}
	st := s.st
	s.st = nil
	// No job may write to the file once it is closed.
	if s.obs != nil {
		s.obs.projectClosing()
	}
	if err := st.Close(); err != nil {
		return fmt.Errorf("close project: %w", err)
	}
	return nil
}

// withStore runs fn with the open store under the read lock.
func withStore[T any](s *ProjectService, fn func(st *store.Store) (T, error)) (T, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if s.st == nil {
		var zero T
		return zero, toAppError(domain.ErrNoProjectOpen)
	}
	v, err := fn(s.st)
	return v, toAppError(err)
}

// withStoreErr is withStore for calls that return only an error.
func (s *ProjectService) withStoreErr(fn func(st *store.Store) error) error {
	_, err := withStore(s, func(st *store.Store) (struct{}, error) { return struct{}{}, fn(st) })
	return err
}

// --- Lifecycle ---------------------------------------------------------------

// CreateProject creates a new .soniae file at path (the extension is added
// when missing) and opens it, closing the previous project first.
func (s *ProjectService) CreateProject(ctx context.Context, path, title string) (domain.ProjectMeta, error) {
	if strings.TrimSpace(path) == "" {
		return domain.ProjectMeta{}, toAppError(fmt.Errorf("%w: project path is empty", domain.ErrInvalidInput))
	}
	if !strings.EqualFold(filepath.Ext(path), projectExt) {
		path += projectExt
	}
	if dir := filepath.Dir(path); dir != "" {
		if fi, err := os.Stat(dir); err != nil || !fi.IsDir() {
			return domain.ProjectMeta{}, toAppError(fmt.Errorf("%w: destination folder does not exist", domain.ErrInvalidInput))
		}
	}
	// Creating over the open project can only fail (the file exists): refuse
	// before swap closes it, so the project stays open.
	s.mu.RLock()
	same := s.st != nil && sameFile(s.st.Path(), path)
	s.mu.RUnlock()
	if same {
		return domain.ProjectMeta{}, toAppError(fmt.Errorf("%w: %q is the open project", domain.ErrInvalidInput, filepath.Base(path)))
	}
	return s.swapAndNotify(ctx, func() (*store.Store, error) { return store.Create(ctx, path, title) }, path)
}

// OpenProject opens an existing .soniae file, closing the previous project.
func (s *ProjectService) OpenProject(ctx context.Context, path string) (domain.ProjectMeta, error) {
	return s.swapAndNotify(ctx, func() (*store.Store, error) { return store.Open(ctx, path) }, path)
}

// swapAndNotify is swap followed by soniae:project:changed, emitted after
// the lock is released.
func (s *ProjectService) swapAndNotify(ctx context.Context, open func() (*store.Store, error), path string) (domain.ProjectMeta, error) {
	wasOpen := s.isOpen()
	meta, openedPath, err := s.swap(ctx, open, path)
	switch {
	case err == nil:
		s.projectChanged(ProjectChangedEvent{Open: true, Path: openedPath, Title: meta.Title})
	case wasOpen && !s.isOpen():
		// Reopening the open file closes it first; if that open then
		// fails, the project is gone and the UI must know.
		s.projectChanged(ProjectChangedEvent{})
	}
	return meta, err
}

// swap replaces the open project with the one produced by open. The new
// file is opened first, so a failure leaves the current project untouched;
// only when it is the same file (which the exclusive lock would refuse) is
// the current project closed beforehand.
func (s *ProjectService) swap(ctx context.Context, open func() (*store.Store, error), path string) (domain.ProjectMeta, string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if s.st != nil && sameFile(s.st.Path(), path) {
		if err := s.closeLocked(); err != nil {
			slog.Warn("closing project before reopen", "err", err)
		}
	}
	st, err := open()
	if err != nil {
		return domain.ProjectMeta{}, "", toAppError(err)
	}
	meta, err := st.GetMeta(ctx)
	if err != nil {
		_ = st.Close()
		return domain.ProjectMeta{}, "", toAppError(err)
	}
	if err := s.closeLocked(); err != nil {
		slog.Warn("closing previous project", "err", err)
	}
	s.st = st
	if s.obs != nil {
		s.obs.projectOpened(st)
	}
	if err := s.recents.Add(st.Path(), meta.Title, time.Now()); err != nil {
		slog.Warn("recording recent project", "err", err)
	}
	return meta, st.Path(), nil
}

func sameFile(a, b string) bool {
	aa, err1 := filepath.Abs(a)
	bb, err2 := filepath.Abs(b)
	return err1 == nil && err2 == nil && aa == bb
}

// CloseProject checkpoints and closes the open project. It is idempotent.
func (s *ProjectService) CloseProject(_ context.Context) error {
	s.mu.Lock()
	wasOpen := s.st != nil
	err := s.closeLocked()
	s.mu.Unlock()
	if wasOpen {
		// The project is gone even when the final checkpoint failed.
		s.projectChanged(ProjectChangedEvent{})
	}
	return toAppError(err)
}

// SaveProjectCopy writes a consistent copy of the open project to path.
func (s *ProjectService) SaveProjectCopy(ctx context.Context, path string) error {
	return s.withStoreErr(func(st *store.Store) error { return st.SaveCopy(ctx, path) })
}

// --- Dialogs and recent projects --------------------------------------------

// ChooseProjectToOpen shows the native open dialog filtered on *.soniae. It
// returns "" when the user cancels.
func (s *ProjectService) ChooseProjectToOpen() (string, error) {
	p, err := s.dialogs.ChooseOpenPath()
	return p, toAppError(err)
}

// ChooseProjectToCreate shows the native save dialog, pre-filled with
// suggestedName. It returns "" when the user cancels.
func (s *ProjectService) ChooseProjectToCreate(suggestedName string) (string, error) {
	name := filepath.Base(strings.TrimSpace(suggestedName))
	if name == "." || name == string(filepath.Separator) {
		name = ""
	}
	if name == "" {
		name = "Untitled"
	}
	if !strings.EqualFold(filepath.Ext(name), projectExt) {
		name += projectExt
	}
	p, err := s.dialogs.ChooseSavePath(name)
	return p, toAppError(err)
}

// ListRecentProjects returns up to 10 recent projects, most recent first.
func (s *ProjectService) ListRecentProjects() ([]RecentProject, error) {
	list := s.recents.List()
	out := make([]RecentProject, 0, len(list))
	for _, r := range list {
		_, err := os.Stat(r.Path)
		out = append(out, RecentProject{
			Path: r.Path, Title: r.Title, OpenedAt: r.OpenedAt,
			Exists: err == nil || !errors.Is(err, fs.ErrNotExist),
		})
	}
	return out, nil
}

// RemoveRecentProject drops path from the recent projects list.
func (s *ProjectService) RemoveRecentProject(path string) error {
	return toAppError(s.recents.Remove(path))
}

// --- Metadata and settings ---------------------------------------------------

// GetProjectMeta returns the project metadata.
func (s *ProjectService) GetProjectMeta(ctx context.Context) (domain.ProjectMeta, error) {
	return withStore(s, func(st *store.Store) (domain.ProjectMeta, error) { return st.GetMeta(ctx) })
}

// OpenProjectInfo identifies the open project.
type OpenProjectInfo struct {
	Path  string `json:"path"`
	Title string `json:"title"`
}

// GetOpenProject returns the open project, or nil when none is open. Unlike
// GetProjectMeta it is not an error to call it without a project, so the
// frontend can restore its state after a WebView reload.
func (s *ProjectService) GetOpenProject(ctx context.Context) (*OpenProjectInfo, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if s.st == nil {
		return nil, nil //nolint:nilnil // nil means "no project open", by contract
	}
	meta, err := s.st.GetMeta(ctx)
	if err != nil {
		return nil, toAppError(err)
	}
	return &OpenProjectInfo{Path: s.st.Path(), Title: meta.Title}, nil
}

// UpdateProjectMeta replaces the editable project metadata.
func (s *ProjectService) UpdateProjectMeta(ctx context.Context, in domain.ProjectMeta) (domain.ProjectMeta, error) {
	var path string
	meta, err := withStore(s, func(st *store.Store) (domain.ProjectMeta, error) {
		meta, err := st.UpdateMeta(ctx, in)
		if err == nil {
			path = st.Path()
			if rerr := s.recents.UpdateTitle(path, meta.Title); rerr != nil {
				slog.Warn("updating recent project title", "err", rerr)
			}
		}
		return meta, err
	})
	if err == nil {
		s.projectChanged(ProjectChangedEvent{Open: true, Path: path, Title: meta.Title})
	}
	return meta, err
}

// GetProjectSettings returns the per-project pipeline settings.
func (s *ProjectService) GetProjectSettings(ctx context.Context) (domain.ProjectSettings, error) {
	return withStore(s, func(st *store.Store) (domain.ProjectSettings, error) { return st.GetSettings(ctx) })
}

// UpdateProjectSettings validates and stores the pipeline settings.
func (s *ProjectService) UpdateProjectSettings(ctx context.Context, in domain.ProjectSettings) (domain.ProjectSettings, error) {
	return withStore(s, func(st *store.Store) (domain.ProjectSettings, error) { return st.UpdateSettings(ctx, in) })
}

// --- Manuscript tree ---------------------------------------------------------

// GetTree returns the manuscript tree (acts, chapters, scenes).
func (s *ProjectService) GetTree(ctx context.Context) ([]domain.TreeNode, error) {
	return withStore(s, func(st *store.Store) ([]domain.TreeNode, error) { return st.GetTree(ctx) })
}

// CreateNode adds a node at the end of its siblings.
func (s *ProjectService) CreateNode(ctx context.Context, in domain.CreateNodeInput) (domain.Node, error) {
	return withStore(s, func(st *store.Store) (domain.Node, error) { return st.CreateNode(ctx, in) })
}

// UpdateNode patches title, beat prompt or status of a node.
func (s *ProjectService) UpdateNode(ctx context.Context, in domain.UpdateNodeInput) (domain.Node, error) {
	return withStore(s, func(st *store.Store) (domain.Node, error) { return st.UpdateNode(ctx, in) })
}

// MoveNode reparents and/or reorders a node.
func (s *ProjectService) MoveNode(ctx context.Context, in domain.MoveNodeInput) error {
	return s.withStoreErr(func(st *store.Store) error {
		_, err := st.MoveNode(ctx, in)
		return err
	})
}

// DeleteNode deletes a node and its subtree. The pipeline jobs running on the
// scenes of the subtree are canceled first (waiting only briefly for them).
func (s *ProjectService) DeleteNode(ctx context.Context, id string) error {
	return s.withStoreErr(func(st *store.Store) error {
		if s.obs != nil {
			s.obs.nodeDeleting(ctx, st, id)
		}
		return st.DeleteNode(ctx, id)
	})
}

// --- Scenes and revisions ----------------------------------------------------

// GetScene returns the editor view of a scene.
func (s *ProjectService) GetScene(ctx context.Context, id string) (domain.Scene, error) {
	return withStore(s, func(st *store.Store) (domain.Scene, error) { return st.GetScene(ctx, id) })
}

// SaveDraft stores the autosaved working copy of a scene, with optimistic
// concurrency on ExpectedVersion.
//
// It stays allowed while a pipeline job runs on the scene: the human text must
// never be lost. The job works on the snapshot it took at the start, the
// frontend locks the editor during a job, and AcceptMerge rejects with
// stale_base a merge whose base is no longer the active revision or whose
// draft no longer equals that base: text typed after the snapshot is never
// overwritten, the frontend must recompute the diff on the current draft.
func (s *ProjectService) SaveDraft(ctx context.Context, in domain.SaveDraftInput) (domain.Draft, error) {
	return withStore(s, func(st *store.Store) (domain.Draft, error) { return st.SaveDraft(ctx, in) })
}

// SnapshotScene saves the current draft as a new immutable human revision.
func (s *ProjectService) SnapshotScene(ctx context.Context, sceneID string) (domain.Revision, error) {
	return withStore(s, func(st *store.Store) (domain.Revision, error) { return st.SnapshotScene(ctx, sceneID) })
}

// ListRevisions lists the revisions of a scene, newest first, without content.
func (s *ProjectService) ListRevisions(ctx context.Context, sceneID string) ([]domain.RevisionSummary, error) {
	return withStore(s, func(st *store.Store) ([]domain.RevisionSummary, error) { return st.ListRevisions(ctx, sceneID) })
}

// GetRevision returns one revision with its content.
func (s *ProjectService) GetRevision(ctx context.Context, id string) (domain.Revision, error) {
	return withStore(s, func(st *store.Store) (domain.Revision, error) { return st.GetRevision(ctx, id) })
}

// --- Story Bible -------------------------------------------------------------

// ListBible lists Story Bible entries; an empty category means all.
func (s *ProjectService) ListBible(ctx context.Context, category string) ([]domain.BibleEntry, error) {
	return withStore(s, func(st *store.Store) ([]domain.BibleEntry, error) {
		return st.ListBible(ctx, domain.BibleCategory(category))
	})
}

// SaveBibleEntry creates (empty ID) or updates a Story Bible entry.
func (s *ProjectService) SaveBibleEntry(ctx context.Context, in domain.BibleEntryInput) (domain.BibleEntry, error) {
	return withStore(s, func(st *store.Store) (domain.BibleEntry, error) { return st.SaveBibleEntry(ctx, in) })
}

// DeleteBibleEntry deletes a Story Bible entry and its scene links.
func (s *ProjectService) DeleteBibleEntry(ctx context.Context, id string) error {
	return s.withStoreErr(func(st *store.Store) error { return st.DeleteBibleEntry(ctx, id) })
}

// LinkBible links or unlinks a Bible entry to a scene (context packing).
func (s *ProjectService) LinkBible(ctx context.Context, sceneID, bibleID string, linked bool) error {
	return s.withStoreErr(func(st *store.Store) error { return st.LinkBible(ctx, sceneID, bibleID, linked) })
}

// --- Search ------------------------------------------------------------------

// Search runs a full-text search over titles and scene text.
func (s *ProjectService) Search(ctx context.Context, query string, limit int) ([]domain.SearchHit, error) {
	return withStore(s, func(st *store.Store) ([]domain.SearchHit, error) { return st.Search(ctx, query, limit) })
}
