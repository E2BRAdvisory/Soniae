package domain

import (
	"encoding/json"
	"time"
)

// Node is a row of the manuscript tree (act, chapter or scene).
type Node struct {
	ID       string   `json:"id"`
	ParentID *string  `json:"parentId"`
	Type     NodeType `json:"type"`
	// SortOrder is spaced by 1024 within siblings (ADR 0005).
	SortOrder  int64  `json:"sortOrder"`
	Title      string `json:"title"`
	BeatPrompt string `json:"beatPrompt"`
	Summary    string `json:"summary"`
	// Status is meaningful for scenes only; acts and chapters have "".
	Status SceneStatus `json:"status"`
	// ActiveRevisionID has no FK in SQLite: the store checks it.
	ActiveRevisionID *string `json:"activeRevisionId"`
	WordCount        int     `json:"wordCount"`
}

// TreeNode is a Node with its ordered children. Children is never nil.
type TreeNode struct {
	Node
	Children []TreeNode `json:"children"`
}

// NewTreeNode wraps n in a TreeNode with an empty, non-nil Children slice.
func NewTreeNode(n Node) TreeNode {
	return TreeNode{Node: n, Children: []TreeNode{}}
}

// BibleEntry is a Story Bible card.
type BibleEntry struct {
	ID       string        `json:"id"`
	Category BibleCategory `json:"category"`
	Name     string        `json:"name"`
	Summary  string        `json:"summary"`
	// Details is a free-form JSON object, "{}" by default.
	Details   json.RawMessage `json:"details"`
	UpdatedAt time.Time       `json:"updatedAt"`
}

// Revision is an immutable version of a scene text.
type Revision struct {
	ID         string     `json:"id"`
	SceneID    string     `json:"sceneId"`
	VersionNum int        `json:"versionNum"`
	AuthorType AuthorType `json:"authorType"`
	ModelUsed  string     `json:"modelUsed"`
	ContentMD  string     `json:"contentMd"`
	WordCount  int        `json:"wordCount"`
	CreatedAt  time.Time  `json:"createdAt"`
}

// Summary returns r without its content.
func (r Revision) Summary() RevisionSummary {
	return RevisionSummary{
		ID: r.ID, SceneID: r.SceneID, VersionNum: r.VersionNum, AuthorType: r.AuthorType,
		ModelUsed: r.ModelUsed, WordCount: r.WordCount, CreatedAt: r.CreatedAt,
	}
}

// RevisionSummary is a Revision without ContentMD, for history lists.
type RevisionSummary struct {
	ID         string     `json:"id"`
	SceneID    string     `json:"sceneId"`
	VersionNum int        `json:"versionNum"`
	AuthorType AuthorType `json:"authorType"`
	ModelUsed  string     `json:"modelUsed"`
	WordCount  int        `json:"wordCount"`
	CreatedAt  time.Time  `json:"createdAt"`
	// Score is the score of the latest Reviewer report of this revision, nil
	// when it was never reviewed.
	Score *float64 `json:"score"`
}

// Draft is the working copy of a scene (ADR 0004). Autosave writes here.
type Draft struct {
	SceneID        string  `json:"sceneId"`
	ContentMD      string  `json:"contentMd"`
	BaseRevisionID *string `json:"baseRevisionId"`
	// DraftVersion is the optimistic-concurrency counter.
	DraftVersion int64     `json:"draftVersion"`
	UpdatedAt    time.Time `json:"updatedAt"`
}

// Scene is the full editor view of a scene.
type Scene struct {
	Node     Node     `json:"node"`
	Draft    Draft    `json:"draft"`
	BibleIDs []string `json:"bibleIds"`
}

// SearchHit is a full-text search result (FR-01.4).
type SearchHit struct {
	SceneID string `json:"sceneId"`
	Title   string `json:"title"`
	Snippet string `json:"snippet"`
}

// CreateNodeInput creates a node. ParentID is nil for acts.
type CreateNodeInput struct {
	ParentID   *string  `json:"parentId"`
	Type       NodeType `json:"type"`
	Title      string   `json:"title"`
	BeatPrompt string   `json:"beatPrompt"`
}

// UpdateNodeInput patches a node; nil fields are left unchanged.
type UpdateNodeInput struct {
	ID         string       `json:"id"`
	Title      *string      `json:"title"`
	BeatPrompt *string      `json:"beatPrompt"`
	Status     *SceneStatus `json:"status"`
}

// MoveNodeInput moves a node under NewParentID (nil = root) at position Index
// among its new siblings.
type MoveNodeInput struct {
	ID          string  `json:"id"`
	NewParentID *string `json:"newParentId"`
	Index       int     `json:"index"`
}

// SaveDraftInput is the autosave payload. ExpectedVersion is the
// DraftVersion the editor loaded; a mismatch yields ErrDraftConflict.
type SaveDraftInput struct {
	SceneID         string `json:"sceneId"`
	ContentMD       string `json:"contentMd"`
	ExpectedVersion int64  `json:"expectedVersion"`
}

// BibleEntryInput creates (empty ID) or updates a Story Bible entry.
type BibleEntryInput struct {
	ID       string          `json:"id"`
	Category BibleCategory   `json:"category"`
	Name     string          `json:"name"`
	Summary  string          `json:"summary"`
	Details  json.RawMessage `json:"details"`
}
