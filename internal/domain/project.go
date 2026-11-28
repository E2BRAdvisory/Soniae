package domain

import (
	"fmt"
	"math"
	"strings"
	"time"
)

// ProjectMeta is the single row of project_meta (FR-01.2).
type ProjectMeta struct {
	ID         string    `json:"id"`
	Title      string    `json:"title"`
	Genre      string    `json:"genre"`
	Logline    string    `json:"logline"`
	Tone       string    `json:"tone"`
	POV        string    `json:"pov"`
	Tense      string    `json:"tense"`
	StyleGuide string    `json:"styleGuide"`
	CreatedAt  time.Time `json:"createdAt"`
	UpdatedAt  time.Time `json:"updatedAt"`
}

// ReviewCriterion is a weighted criterion the Reviewer scores.
type ReviewCriterion struct {
	Name   string  `json:"name"`
	Weight float64 `json:"weight"`
}

// ProjectSettings are the per-project pipeline settings (ADR 0005).
type ProjectSettings struct {
	// RefineThreshold is the score (0-10) under which Auto-Refine loops.
	RefineThreshold float64 `json:"refineThreshold"`
	// RefineMaxLoops caps Auto-Refine iterations (0-3).
	RefineMaxLoops int `json:"refineMaxLoops"`
	// ReviewCriteria is never nil.
	ReviewCriteria []ReviewCriterion `json:"reviewCriteria"`
	// ContextParagraphs is how many trailing paragraphs of the previous
	// scene go into the prompt.
	ContextParagraphs int `json:"contextParagraphs"`
}

// Settings limits.
const (
	MaxRefineLoops         = 3
	MaxContextParagraphs   = 50
	maxScore               = 10.0
	defaultRefineThreshold = 8.0
	defaultContextParagrph = 3
)

// DefaultProjectSettings returns the settings of a new project.
func DefaultProjectSettings() ProjectSettings {
	return ProjectSettings{
		RefineThreshold:   defaultRefineThreshold,
		RefineMaxLoops:    MaxRefineLoops,
		ReviewCriteria:    []ReviewCriterion{},
		ContextParagraphs: defaultContextParagrph,
	}
}

// Validate checks ranges. Errors wrap ErrInvalidInput.
func (s ProjectSettings) Validate() error {
	if math.IsNaN(s.RefineThreshold) || s.RefineThreshold < 0 || s.RefineThreshold > maxScore {
		return fmt.Errorf("%w: refine threshold %v out of range 0..10", ErrInvalidInput, s.RefineThreshold)
	}
	if s.RefineMaxLoops < 0 || s.RefineMaxLoops > MaxRefineLoops {
		return fmt.Errorf("%w: refine max loops %d out of range 0..%d", ErrInvalidInput, s.RefineMaxLoops, MaxRefineLoops)
	}
	if s.ContextParagraphs < 0 || s.ContextParagraphs > MaxContextParagraphs {
		return fmt.Errorf("%w: context paragraphs %d out of range 0..%d", ErrInvalidInput, s.ContextParagraphs, MaxContextParagraphs)
	}
	seen := make(map[string]struct{}, len(s.ReviewCriteria))
	for _, c := range s.ReviewCriteria {
		name := strings.TrimSpace(c.Name)
		if name == "" {
			return fmt.Errorf("%w: review criterion with empty name", ErrInvalidInput)
		}
		if math.IsNaN(c.Weight) || math.IsInf(c.Weight, 0) || c.Weight < 0 {
			return fmt.Errorf("%w: review criterion %q has invalid weight", ErrInvalidInput, name)
		}
		key := strings.ToLower(name)
		if _, dup := seen[key]; dup {
			return fmt.Errorf("%w: duplicate review criterion %q", ErrInvalidInput, name)
		}
		seen[key] = struct{}{}
	}
	return nil
}
