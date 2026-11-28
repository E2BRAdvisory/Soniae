// Package engine runs the scene pipeline: it packs the context of a scene
// into a prompt (FR-03.1), streams the Writer output, batches the deltas for
// the UI (NFR, 25 ms) and saves the result as a new, non-active revision
// (human-in-the-loop, ADR 0007).
//
// The engine only knows roles. Providers, drivers and models are resolved
// behind the Resolver interface; the store and the event layer are reached
// through the small interfaces below, so the package imports neither
// internal/store nor internal/services.
package engine

import (
	"context"
	"time"

	"github.com/efremropelato/soniae/internal/domain"
	"github.com/efremropelato/soniae/internal/llm"
)

// SceneSource loads everything the context packer needs about a scene.
type SceneSource interface {
	LoadSceneContext(ctx context.Context, sceneID string) (domain.SceneContext, error)
}

// RevisionSink persists the results of a job. The signatures match
// *store.Store.
type RevisionSink interface {
	// SnapshotScene saves the human draft as a revision (ADR 0004).
	SnapshotScene(ctx context.Context, sceneID string) (domain.Revision, error)
	// CreateRevision appends an immutable revision; the engine always passes
	// makeActive=false: only the author activates a revision.
	CreateRevision(ctx context.Context, sceneID string, author domain.AuthorType, model, content string, makeActive bool) (domain.Revision, error)
	// RecordUsage accounts one LLM call in llm_usage.
	RecordUsage(ctx context.Context, u domain.UsageRecord) error
}

// Resolver turns a role into a connected provider and its profile. It is
// satisfied by *llm.Registry.
type Resolver interface {
	Resolve(role domain.Role) (llm.Provider, domain.RoleProfile, error)
}

// Stage is a step of the pipeline state machine.
type Stage string

// Pipeline stages, in order (FR-03.3).
const (
	StageAssembling Stage = "assembling"
	StageWriting    Stage = "writing"
	StageReviewing  Stage = "reviewing"
	StageRefining   Stage = "refining"
	StageCompleted  Stage = "completed"
)

// Listener receives the progress of the jobs. The service layer translates
// the calls into the TR-04 events and error codes; the engine does not know
// the event names. Implementations must be safe for concurrent use and must
// not block: Chunk is called from a timer goroutine as well as from the job.
type Listener interface {
	// Stage is called at every stage change.
	Stage(jobID, sceneID string, stage Stage, iteration int)
	// Chunk delivers a batch of streamed text (at most one every 25 ms).
	Chunk(jobID, sceneID, delta, reasoningDelta string)
	// Error is called at most once per job, when it fails or is canceled
	// (err then matches context.Canceled).
	Error(jobID, sceneID string, err error)
}

// Timer is a pending AfterFunc.
type Timer interface {
	Stop() bool
}

// Clock abstracts time so the tests can drive the batching.
type Clock interface {
	Now() time.Time
	AfterFunc(d time.Duration, f func()) Timer
}

type realClock struct{}

func (realClock) Now() time.Time { return time.Now() }

func (realClock) AfterFunc(d time.Duration, f func()) Timer { return time.AfterFunc(d, f) }

type nopListener struct{}

func (nopListener) Stage(string, string, Stage, int)     {}
func (nopListener) Chunk(string, string, string, string) {}
func (nopListener) Error(string, string, error)          {}
