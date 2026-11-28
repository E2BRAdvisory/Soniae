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

// JobInfo describes a running pipeline job.
type JobInfo struct {
	JobID   string       `json:"jobId"`
	SceneID string       `json:"sceneId"`
	Mode    PipelineMode `json:"mode"`
	// Stage is the current pipeline stage (assembling, writing, ...).
	Stage     string    `json:"stage"`
	StartedAt time.Time `json:"startedAt"`
}
