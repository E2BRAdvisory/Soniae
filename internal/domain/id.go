package domain

import "github.com/google/uuid"

// NewID returns a new time-ordered UUIDv7 as a string. IDs are strings
// everywhere so that project files can be merged and shared (ADR 0005).
func NewID() string {
	// NewV7 only fails when the system random source fails, which is not
	// recoverable for an application that needs unique IDs.
	return uuid.Must(uuid.NewV7()).String()
}
