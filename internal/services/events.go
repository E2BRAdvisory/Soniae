package services

import (
	"github.com/wailsapp/wails/v3/pkg/application"

	"github.com/efremropelato/soniae/internal/domain"
)

// Push events from Go to React (TR-04). Names and payloads are a contract
// with frontend/src/lib/events.ts: change both sides together.
const (
	EventPipelineStage  = "soniae:pipeline:stage"
	EventWriterChunk    = "soniae:writer:chunk"
	EventReviewerReport = "soniae:reviewer:report"
	EventPipelineError  = "soniae:pipeline:error"

	// App-level events (M4): window lifecycle, native menu and state shared
	// by the Main Studio and Model Matrix windows.
	EventAppFlush       = "soniae:app:flush"
	EventMenu           = "soniae:menu"
	EventConfigChanged  = "soniae:config:changed"
	EventProjectChanged = "soniae:project:changed"
)

// Menu actions carried by soniae:menu. The "Model Matrix" entry is handled
// by Go (AppService.OpenModelMatrix) and never reaches the frontend.
const (
	MenuNewProject   = "new_project"
	MenuOpenProject  = "open_project"
	MenuCloseProject = "close_project"
	MenuSaveVersion  = "save_version"
	MenuToggleFocus  = "toggle_focus"
)

// AppFlushEvent is the payload of soniae:app:flush. The frontend must save
// whatever is pending (editor draft) and answer with AppService.FlushDone
// carrying the same token and saved=true/false, within 3 seconds.
type AppFlushEvent struct {
	Token string `json:"token"`
}

// MenuEvent is the payload of soniae:menu: one of the Menu* actions.
type MenuEvent struct {
	Action string `json:"action"`
}

// ConfigChangedEvent is the payload of soniae:config:changed (empty): the
// providers, an API key or the role matrix changed. Windows reload them.
type ConfigChangedEvent struct{}

// ProjectChangedEvent is the payload of soniae:project:changed, emitted
// after a project is created, opened or closed and when its title changes.
// Path and Title are empty when Open is false.
type ProjectChangedEvent struct {
	Open  bool   `json:"open"`
	Path  string `json:"path"`
	Title string `json:"title"`
}

// PipelineStage is a state of the scene pipeline state machine.
type PipelineStage string

// Pipeline stages, in order.
const (
	StageAssembling PipelineStage = "assembling"
	StageWriting    PipelineStage = "writing"
	StageReviewing  PipelineStage = "reviewing"
	StageRefining   PipelineStage = "refining"
	StageCompleted  PipelineStage = "completed"
)

// PipelineStageEvent is the payload of soniae:pipeline:stage.
type PipelineStageEvent struct {
	JobID     string        `json:"jobId"`
	SceneID   string        `json:"sceneId"`
	Stage     PipelineStage `json:"stage"`
	Iteration int           `json:"iteration"`
}

// WriterChunkEvent is the payload of soniae:writer:chunk. Deltas are
// batched on the Go side every 25 ms (NFR), never one event per token.
type WriterChunkEvent struct {
	JobID          string `json:"jobId"`
	SceneID        string `json:"sceneId"`
	Delta          string `json:"delta"`
	ReasoningDelta string `json:"reasoningDelta"`
}

// ReviewerReportEvent is the payload of soniae:reviewer:report.
type ReviewerReportEvent struct {
	JobID      string              `json:"jobId"`
	SceneID    string              `json:"sceneId"`
	RevisionID string              `json:"revisionId"`
	Report     domain.ReviewReport `json:"report"`
}

// PipelineErrorEvent is the payload of soniae:pipeline:error. Message must
// never contain secrets (API keys, auth headers).
type PipelineErrorEvent struct {
	JobID   string `json:"jobId"`
	SceneID string `json:"sceneId"`
	Code    string `json:"code"`
	Message string `json:"message"`
}

func init() {
	// Registered events get strongly typed TypeScript declarations from the
	// binding generator.
	application.RegisterEvent[PipelineStageEvent](EventPipelineStage)
	application.RegisterEvent[WriterChunkEvent](EventWriterChunk)
	application.RegisterEvent[ReviewerReportEvent](EventReviewerReport)
	application.RegisterEvent[PipelineErrorEvent](EventPipelineError)
	application.RegisterEvent[AppFlushEvent](EventAppFlush)
	application.RegisterEvent[MenuEvent](EventMenu)
	application.RegisterEvent[ConfigChangedEvent](EventConfigChanged)
	application.RegisterEvent[ProjectChangedEvent](EventProjectChanged)
}
