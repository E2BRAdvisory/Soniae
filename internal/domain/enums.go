package domain

// NodeType is the kind of a manuscript tree node.
type NodeType string

// Node types, from the outermost to the innermost.
const (
	NodeAct     NodeType = "act"
	NodeChapter NodeType = "chapter"
	NodeScene   NodeType = "scene"
)

// Valid reports whether t is a known node type.
func (t NodeType) Valid() bool {
	switch t {
	case NodeAct, NodeChapter, NodeScene:
		return true
	}
	return false
}

// ValidParent reports whether a node of type t may sit under the given
// parent: acts are roots, chapters live in acts, scenes in chapters.
// hasParent is false for a root-level node (parent is then ignored).
func (t NodeType) ValidParent(parent NodeType, hasParent bool) bool {
	switch t {
	case NodeAct:
		return !hasParent
	case NodeChapter:
		return hasParent && parent == NodeAct
	case NodeScene:
		return hasParent && parent == NodeChapter
	}
	return false
}

// SceneStatus is the editorial state of a scene. Acts and chapters have no
// status (empty string).
type SceneStatus string

// Scene statuses (UI: Bozza, In Revisione, Da Rivedere, Approvata).
const (
	StatusDraft         SceneStatus = "draft"
	StatusInReview      SceneStatus = "in_review"
	StatusNeedsRevision SceneStatus = "needs_revision"
	StatusApproved      SceneStatus = "approved"
)

// Valid reports whether s is a known scene status.
func (s SceneStatus) Valid() bool {
	switch s {
	case StatusDraft, StatusInReview, StatusNeedsRevision, StatusApproved:
		return true
	}
	return false
}

// AuthorType tells who produced a revision.
type AuthorType string

// Author types.
const (
	AuthorHuman    AuthorType = "human"
	AuthorWriterAI AuthorType = "writer_ai"
	AuthorRefineAI AuthorType = "refine_ai"
)

// Valid reports whether a is a known author type.
func (a AuthorType) Valid() bool {
	switch a {
	case AuthorHuman, AuthorWriterAI, AuthorRefineAI:
		return true
	}
	return false
}

// BibleCategory is the category of a Story Bible entry.
type BibleCategory string

// Bible categories.
const (
	BibleCharacter BibleCategory = "character"
	BibleLocation  BibleCategory = "location"
	BibleLore      BibleCategory = "lore"
	BibleTimeline  BibleCategory = "timeline"
)

// Valid reports whether c is a known bible category.
func (c BibleCategory) Valid() bool {
	switch c {
	case BibleCharacter, BibleLocation, BibleLore, BibleTimeline:
		return true
	}
	return false
}
