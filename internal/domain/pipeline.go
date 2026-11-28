package domain

import "time"

// PipelineMode selects how far the scene pipeline goes (FR-03).
type PipelineMode string

// Pipeline modes.
const (
	ModeWriter       PipelineMode = "writer"
	ModeWriterReview PipelineMode = "writer_review"
	ModeAutoRefine   PipelineMode = "auto_refine"
)

// Valid reports whether m is a known pipeline mode.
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
	// Model is the model that generated the revision.
	Model string `json:"model"`
	// Truncated is true when the model stopped for the output-token limit.
	Truncated bool `json:"truncated"`
	// ErrorCode is the AppError code of a failed job ("" otherwise).
	ErrorCode string `json:"errorCode"`
}
