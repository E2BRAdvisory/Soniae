package services

import (
	"context"
	"errors"
	"log/slog"

	"github.com/efremropelato/soniae/internal/domain"
	"github.com/efremropelato/soniae/internal/store"
)

// ErrorCode is the stable, machine-readable code of an error returned to
// the frontend. The UI branches on the code, never on the message.
type ErrorCode string

// Error codes.
const (
	CodeNotFound         ErrorCode = "not_found"
	CodeInvalidInput     ErrorCode = "invalid_input"
	CodeInvalidHierarchy ErrorCode = "invalid_hierarchy"
	CodeDraftConflict    ErrorCode = "draft_conflict"
	CodeNoProjectOpen    ErrorCode = "no_project_open"
	CodeProjectLocked    ErrorCode = "project_locked"
	CodeNewerSchema      ErrorCode = "newer_schema"
	CodeCanceled         ErrorCode = "canceled"
	CodeInternal         ErrorCode = "internal"
)

// AppError is the error type returned by the binding methods.
//
// Wails v3 serializes the error returned by a binding with json.Marshal and
// hands it to the JS promise rejection as `cause` of a RuntimeError, so the
// frontend reads `err.cause.code` and `err.cause.message`.
type AppError struct {
	Code    ErrorCode `json:"code"`
	Message string    `json:"message"`

	// err keeps the original error for errors.Is/As in Go; it is never
	// serialized, so no SQL or path detail can leak to the UI.
	err error
}

// Error returns the user-facing message.
func (e *AppError) Error() string { return e.Message }

// Unwrap returns the original error.
func (e *AppError) Unwrap() error { return e.err }

const internalMessage = "internal error"

// toAppError maps any error to an *AppError (nil stays nil). Domain
// sentinels keep their message, which the store builds without SQL or full
// paths; everything else is logged and reduced to a generic "internal".
func toAppError(err error) error {
	if err == nil {
		return nil
	}
	var ae *AppError
	if errors.As(err, &ae) {
		return ae
	}
	code := CodeInternal
	switch {
	case errors.Is(err, context.Canceled), errors.Is(err, context.DeadlineExceeded):
		code = CodeCanceled
	case errors.Is(err, domain.ErrNoProjectOpen):
		code = CodeNoProjectOpen
	case errors.Is(err, domain.ErrProjectLocked):
		code = CodeProjectLocked
	case errors.Is(err, store.ErrNewerSchema):
		code = CodeNewerSchema
	case errors.Is(err, domain.ErrDraftConflict):
		code = CodeDraftConflict
	case errors.Is(err, domain.ErrInvalidHierarchy):
		code = CodeInvalidHierarchy
	case errors.Is(err, domain.ErrInvalidInput):
		code = CodeInvalidInput
	case errors.Is(err, domain.ErrNotFound):
		code = CodeNotFound
	}
	msg := err.Error()
	switch code {
	case CodeInternal:
		slog.Error("unexpected error in service call", "err", err)
		msg = internalMessage
	case CodeCanceled:
		msg = "operation canceled"
	}
	return &AppError{Code: code, Message: msg, err: err}
}
