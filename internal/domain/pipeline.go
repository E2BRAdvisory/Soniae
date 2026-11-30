package domain

import "time"

// PipelineMode selects how far the scene pipeline goes (FR-03).
type PipelineMode string

// Pipeline modes.
const (
	ModeWriter       PipelineMode = "writer"
	ModeWriterReview PipelineMode = "writer_review"
	ModeAutoRefine   PipelineMode = "auto_refine"
	// ModeSummarize is the mode of the Summarizer job started by ApproveScene
	// (ADR 0016). It is not valid input of RunScenePipeline.
	ModeSummarize PipelineMode = "summarize"
)

// Valid reports whether m is a pipeline mode a client can start (ModeSummarize
// only exists as the mode of the job ApproveScene starts).
func (m PipelineMode) Valid() bool {
	switch m {
	case ModeWriter, ModeWriterReview, ModeAutoRefine:
		return true
	}
	return false
}

// JobStatus is the lifecycle state of a pipeline job.
type JobStatus string

// Job statuses.
const (
	JobRunning   JobStatus = "running"
	JobCompleted JobStatus = "completed"
	JobFailed    JobStatus = "failed"
	JobCanceled  JobStatus = "canceled"
)

// JobInfo describes a pipeline job, running or recently finished.
type JobInfo struct {
	JobID   string       `json:"jobId"`
	SceneID string       `json:"sceneId"`
	Mode    PipelineMode `json:"mode"`
	// Stage is the current pipeline stage (assembling, writing, ...).
	Stage     string    `json:"stage"`
	Status    JobStatus `json:"status"`
	StartedAt time.Time `json:"startedAt"`
	// FinishedAt is nil while the job runs.
	FinishedAt *time.Time `json:"finishedAt"`
	// SnapshotRevisionID is the human snapshot taken before generation: the
	// base of the diff (ADR 0007).
	SnapshotRevisionID string `json:"snapshotRevisionId"`
	// RevisionID is the AI revision produced by the job (not active).
	RevisionID string `json:"revisionId"`
	// Partial is true when RevisionID holds the incomplete text of a job that
	// was canceled or failed mid-stream (ADR 0015).
	Partial bool `json:"partial"`
	// Model is the model that generated the revision.
	Model string `json:"model"`
	// Truncated is true when the model stopped for the output-token limit.
	Truncated bool `json:"truncated"`
	// ErrorCode is the AppError code of a failed job ("" otherwise).
	ErrorCode string `json:"errorCode"`
	// Iteration is the Auto-Refine iteration the job has reached (0 for the
	// first draft, up to RefineMaxLoops).
	Iteration int `json:"iteration"`
	// Facts are the facts the Summarizer extracted from the approved scene
	// (ADR 0016). They are shown to the author and never written to the
	// Story Bible. Never nil.
	Facts []string `json:"facts"`
}
