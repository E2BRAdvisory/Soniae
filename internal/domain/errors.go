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
	// ErrStaleBase reports an AcceptMerge whose base revision is no longer
	// the active one of the scene (ADR 0007): the author must review the
	// diff again.
	ErrStaleBase = errors.New("base revision is no longer active")
	// ErrSceneBusy reports a pipeline already running on the scene.
	ErrSceneBusy = errors.New("a pipeline is already running on this scene")
	// ErrModeNotAvailable reports a pipeline mode that cannot be started.
	// Since M5 every valid mode runs: the error is kept for the stable
	// mode_not_available code.
	ErrModeNotAvailable = errors.New("pipeline mode not available yet")
	// ErrContextOverflow reports a prompt that does not fit the model
	// context window even after trimming the optional parts.
	ErrContextOverflow = errors.New("prompt does not fit the model context window")
	// ErrNothingToExport reports an export whose status filter leaves no
	// scene with text.
	ErrNothingToExport = errors.New("nothing to export")
	// ErrFileExists reports an export whose destination already exists and
	// the caller did not ask to overwrite it.
	ErrFileExists = errors.New("destination file already exists")
)
