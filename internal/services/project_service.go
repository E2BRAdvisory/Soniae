package services

import (
	"context"

	"github.com/efremropelato/soniae/internal/domain"
)

// ProjectService exposes the open project: metadata, manuscript tree,
// scenes, revisions, Story Bible and search. Every method needs an open
// project (ErrNoProjectOpen otherwise).
//
// M1.1: signatures are final, bodies are stubs until the store is wired in.
type ProjectService struct{}

// NewProjectService returns a ProjectService with no project open.
func NewProjectService() *ProjectService { return &ProjectService{} }

// CreateProject creates a new .soniae file at path and opens it.
func (s *ProjectService) CreateProject(_ context.Context, _, _ string) (domain.ProjectMeta, error) {
	return domain.ProjectMeta{}, domain.ErrNoProjectOpen
}

// OpenProject opens an existing .soniae file.
func (s *ProjectService) OpenProject(_ context.Context, _ string) (domain.ProjectMeta, error) {
	return domain.ProjectMeta{}, domain.ErrNoProjectOpen
}

// CloseProject checkpoints and closes the open project.
func (s *ProjectService) CloseProject(_ context.Context) error {
	return domain.ErrNoProjectOpen
}

// SaveProjectCopy writes a consistent copy of the open project to path.
func (s *ProjectService) SaveProjectCopy(_ context.Context, _ string) error {
	return domain.ErrNoProjectOpen
}

// GetProjectMeta returns the project metadata.
func (s *ProjectService) GetProjectMeta(_ context.Context) (domain.ProjectMeta, error) {
	return domain.ProjectMeta{}, domain.ErrNoProjectOpen
}

// UpdateProjectMeta replaces the editable project metadata.
func (s *ProjectService) UpdateProjectMeta(_ context.Context, _ domain.ProjectMeta) (domain.ProjectMeta, error) {
	return domain.ProjectMeta{}, domain.ErrNoProjectOpen
}

// GetProjectSettings returns the per-project pipeline settings.
func (s *ProjectService) GetProjectSettings(_ context.Context) (domain.ProjectSettings, error) {
	return domain.ProjectSettings{}, domain.ErrNoProjectOpen
}

// UpdateProjectSettings validates and stores the pipeline settings.
func (s *ProjectService) UpdateProjectSettings(_ context.Context, _ domain.ProjectSettings) (domain.ProjectSettings, error) {
	return domain.ProjectSettings{}, domain.ErrNoProjectOpen
}

// GetTree returns the manuscript tree (acts, chapters, scenes).
func (s *ProjectService) GetTree(_ context.Context) ([]domain.TreeNode, error) {
	return nil, domain.ErrNoProjectOpen
}

// CreateNode adds a node at the end of its siblings.
func (s *ProjectService) CreateNode(_ context.Context, _ domain.CreateNodeInput) (domain.Node, error) {
	return domain.Node{}, domain.ErrNoProjectOpen
}

// UpdateNode patches title, beat prompt or status of a node.
func (s *ProjectService) UpdateNode(_ context.Context, _ domain.UpdateNodeInput) (domain.Node, error) {
	return domain.Node{}, domain.ErrNoProjectOpen
}

// MoveNode reparents and/or reorders a node.
func (s *ProjectService) MoveNode(_ context.Context, _ domain.MoveNodeInput) error {
	return domain.ErrNoProjectOpen
}

// DeleteNode deletes a node and its subtree.
func (s *ProjectService) DeleteNode(_ context.Context, _ string) error {
	return domain.ErrNoProjectOpen
}

// GetScene returns the editor view of a scene.
func (s *ProjectService) GetScene(_ context.Context, _ string) (domain.Scene, error) {
	return domain.Scene{}, domain.ErrNoProjectOpen
}

// SaveDraft stores the autosaved working copy of a scene, with optimistic
// concurrency on ExpectedVersion.
func (s *ProjectService) SaveDraft(_ context.Context, _ domain.SaveDraftInput) (domain.Draft, error) {
	return domain.Draft{}, domain.ErrNoProjectOpen
}

// SnapshotScene saves the current draft as a new immutable human revision.
func (s *ProjectService) SnapshotScene(_ context.Context, _ string) (domain.Revision, error) {
	return domain.Revision{}, domain.ErrNoProjectOpen
}

// ListRevisions lists the revisions of a scene, newest first, without content.
func (s *ProjectService) ListRevisions(_ context.Context, _ string) ([]domain.RevisionSummary, error) {
	return nil, domain.ErrNoProjectOpen
}

// GetRevision returns one revision with its content.
func (s *ProjectService) GetRevision(_ context.Context, _ string) (domain.Revision, error) {
	return domain.Revision{}, domain.ErrNoProjectOpen
}

// ListBible lists Story Bible entries; an empty category means all.
func (s *ProjectService) ListBible(_ context.Context, _ string) ([]domain.BibleEntry, error) {
	return nil, domain.ErrNoProjectOpen
}

// SaveBibleEntry creates (empty ID) or updates a Story Bible entry.
func (s *ProjectService) SaveBibleEntry(_ context.Context, _ domain.BibleEntryInput) (domain.BibleEntry, error) {
	return domain.BibleEntry{}, domain.ErrNoProjectOpen
}

// DeleteBibleEntry deletes a Story Bible entry and its scene links.
func (s *ProjectService) DeleteBibleEntry(_ context.Context, _ string) error {
	return domain.ErrNoProjectOpen
}

// LinkBible links or unlinks a Bible entry to a scene (context packing).
func (s *ProjectService) LinkBible(_ context.Context, _, _ string, _ bool) error {
	return domain.ErrNoProjectOpen
}

// Search runs a full-text search over titles and scene text.
func (s *ProjectService) Search(_ context.Context, _ string, _ int) ([]domain.SearchHit, error) {
	return nil, domain.ErrNoProjectOpen
}
