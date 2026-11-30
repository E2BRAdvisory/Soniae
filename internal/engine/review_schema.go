package engine

import (
	_ "embed"
	"encoding/json"

	"github.com/efremropelato/soniae/internal/llm"
)

//go:embed review_schema.json
var reviewSchemaJSON []byte

//go:embed summary_schema.json
var summarySchemaJSON []byte

// SummarySchema returns the JSON schema of the Summarizer output: the summary
// and the facts later chapters must respect (ADR 0016).
func SummarySchema() llm.JSONSchema {
	return llm.JSONSchema{Name: "scene_summary", Schema: json.RawMessage(summarySchemaJSON)}
}

// ReviewSchema returns the JSON schema the Reviewer output is constrained
// to. It mirrors domain.ReviewReport (ADR 0014): every field is required and
// no additional property is allowed.
func ReviewSchema() llm.JSONSchema {
	return llm.JSONSchema{Name: "review_report", Schema: json.RawMessage(reviewSchemaJSON)}
}
