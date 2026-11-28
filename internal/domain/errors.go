package domain

import "errors"

// Sentinel errors returned by the services and the store. Callers match
// them with errors.Is; the services wrap them with context.
var (
	// ErrNotFound reports a missing node, revision, bible entry, provider or job.
	ErrNotFound = errors.New("not found")
	// ErrInvalidHierarchy reports a node placed under an invalid parent
	// (acts at the root, chapters in acts, scenes in chapters) or a move
	// that would create a cycle.
	ErrInvalidHierarchy = errors.New("invalid hierarchy")
	// ErrInvalidInput reports a malformed or out-of-range argument.
	ErrInvalidInput = errors.New("invalid input")
	// ErrDraftConflict reports an optimistic-concurrency failure on
	// scene_drafts: the draft changed since the version the caller holds.
	ErrDraftConflict = errors.New("draft version conflict")
	// ErrNoProjectOpen reports a project operation without an open project.
	ErrNoProjectOpen = errors.New("no project open")
	// ErrProjectLocked reports a project file already opened by another process.
	ErrProjectLocked = errors.New("project file is locked by another process")
)
