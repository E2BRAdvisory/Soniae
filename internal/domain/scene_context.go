package domain

// SceneContext is everything the Writer context packer needs about a scene
// (FR-03.1). The store loads it in one read; the engine never queries the
// database directly.
type SceneContext struct {
	Meta     ProjectMeta     `json:"meta"`
	Settings ProjectSettings `json:"settings"`
	// Scene is the target scene node (title, beat prompt, status).
	Scene Node `json:"scene"`
	// Draft is the current working copy of the scene.
	Draft Draft `json:"draft"`
	// Bible holds only the entries linked to the scene, ordered by category
	// (character, location, lore, timeline) and then by name.
	Bible []BibleEntry `json:"bible"`
	// PreviousScene is the scene before this one in reading order (across
	// chapters and acts); nil for the first scene of the manuscript.
	PreviousScene *PreviousScene `json:"previousScene"`
	// ChapterSummaries are the rolling summaries of the chapters before the
	// scene's chapter, in reading order; chapters without a summary are
	// skipped (summaries are produced by the Summarizer from M5).
	ChapterSummaries []ChapterSummary `json:"chapterSummaries"`
	// ChapterTitle is the title of the scene's chapter.
	ChapterTitle string `json:"chapterTitle"`
	// SceneSummaries are the summaries of the approved scenes that come
	// before the scene in its own chapter, in reading order; scenes without a
	// summary are skipped (ADR 0008).
	SceneSummaries []SceneSummary `json:"sceneSummaries"`
}

// SceneSummary is the summary of an approved scene, written by the Summarizer.
type SceneSummary struct {
	ID      string `json:"id"`
	Title   string `json:"title"`
	Summary string `json:"summary"`
}

// PreviousScene is the text the Writer continues from.
type PreviousScene struct {
	ID    string `json:"id"`
	Title string `json:"title"`
	// ContentMD is the previous scene's current draft.
	ContentMD string `json:"contentMd"`
}

// ChapterSummary is the rolling summary of a chapter.
type ChapterSummary struct {
	ID      string `json:"id"`
	Title   string `json:"title"`
	Summary string `json:"summary"`
}

// UsageRecord is one LLM call accounted in llm_usage (TR-05).
type UsageRecord struct {
	JobID        string `json:"jobId"`
	SceneID      string `json:"sceneId"`
	Role         Role   `json:"role"`
	Model        string `json:"model"`
	TokensIn     int    `json:"tokensIn"`
	TokensOut    int    `json:"tokensOut"`
	TokensCached int    `json:"tokensCached"`
	TTFTMs       int64  `json:"ttftMs"`
}
