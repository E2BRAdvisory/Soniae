package services

import (
	"context"
	"errors"
	"log/slog"
	"math"
	"regexp"
	"strconv"

	"github.com/efremropelato/soniae/internal/domain"
	"github.com/efremropelato/soniae/internal/engine"
	"github.com/efremropelato/soniae/internal/export"
	"github.com/efremropelato/soniae/internal/keyring"
	"github.com/efremropelato/soniae/internal/llm"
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

	// Provider and keyring errors (M2.3).
	CodeAuth                ErrorCode = "auth"
	CodeRateLimited         ErrorCode = "rate_limited"
	CodeContextLength       ErrorCode = "context_length"
	CodeProviderBadRequest  ErrorCode = "provider_bad_request"
	CodeProviderUnavailable ErrorCode = "provider_unavailable"
	CodeInvalidJSON         ErrorCode = "invalid_json"
	CodeReasoningExhausted  ErrorCode = "reasoning_exhausted"
	CodeRoleNotConfigured   ErrorCode = "role_not_configured"
	CodeUnsupportedKind     ErrorCode = "unsupported_kind"
	CodeKeyringUnavailable  ErrorCode = "keyring_unavailable"

	// Pipeline and merge errors (M3).
	CodeSceneBusy        ErrorCode = "scene_busy"
	CodeModeNotAvailable ErrorCode = "mode_not_available"
	CodeContextOverflow  ErrorCode = "context_overflow"
	CodeStaleBase        ErrorCode = "stale_base"
	CodeEmptyResponse    ErrorCode = "empty_response"
	CodeShuttingDown     ErrorCode = "shutting_down"

	// Reviewer and Summarizer errors (M5): the model answered, but not with
	// the structured output the schema requires, even after one retry.
	CodeReviewInvalidJSON  ErrorCode = "review_invalid_json"
	CodeSummaryInvalidJSON ErrorCode = "summary_invalid_json"

	// Export errors (M9).
	CodeNothingToExport ErrorCode = "nothing_to_export"
	CodeIOError         ErrorCode = "io_error"
	CodeFileExists      ErrorCode = "file_exists"
)

// AppError is the error type returned by the binding methods.
//
// Wails v3 serializes the error returned by a binding with json.Marshal and
// hands it to the JS promise rejection as `cause` of a RuntimeError, so the
// frontend reads `err.cause.code` and `err.cause.message`.
type AppError struct {
	Code    ErrorCode `json:"code"`
	Message string    `json:"message"`
	// RetryAfterSeconds is set on rate_limited when the provider said how
	// long to wait.
	RetryAfterSeconds int `json:"retryAfterSeconds,omitempty"`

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
	retryAfter := 0
	var apiErr *llm.APIError
	switch {
	case errors.Is(err, context.Canceled), errors.Is(err, context.DeadlineExceeded):
		code = CodeCanceled
	case errors.Is(err, keyring.ErrUnavailable):
		code = CodeKeyringUnavailable
	case errors.Is(err, llm.ErrAuth):
		code = CodeAuth
	case errors.Is(err, llm.ErrRateLimited):
		code = CodeRateLimited
		if errors.As(err, &apiErr) && apiErr.RetryAfter > 0 {
			retryAfter = int(math.Ceil(apiErr.RetryAfter.Seconds()))
		}
	case errors.Is(err, llm.ErrContextLength):
		code = CodeContextLength
	case errors.Is(err, llm.ErrBadRequest):
		code = CodeProviderBadRequest
	case errors.Is(err, llm.ErrUnavailable):
		code = CodeProviderUnavailable
	case errors.Is(err, engine.ErrReviewInvalidJSON):
		code = CodeReviewInvalidJSON
	case errors.Is(err, engine.ErrSummaryInvalidJSON):
		code = CodeSummaryInvalidJSON
	case errors.Is(err, llm.ErrInvalidJSON):
		code = CodeInvalidJSON
	case errors.Is(err, llm.ErrReasoningExhausted):
		code = CodeReasoningExhausted
	case errors.Is(err, llm.ErrRoleNotConfigured):
		code = CodeRoleNotConfigured
	case errors.Is(err, llm.ErrUnsupportedKind):
		code = CodeUnsupportedKind
	case errors.Is(err, llm.ErrEmptyResponse):
		code = CodeEmptyResponse
	case errors.Is(err, llm.ErrProviderNotFound):
		code = CodeNotFound
	case errors.Is(err, engine.ErrShutdown):
		code = CodeShuttingDown
	case errors.Is(err, domain.ErrNothingToExport):
		code = CodeNothingToExport
	case errors.Is(err, domain.ErrFileExists):
		code = CodeFileExists
	case errors.Is(err, export.ErrIO):
		code = CodeIOError
	case errors.Is(err, domain.ErrSceneBusy):
		code = CodeSceneBusy
	case errors.Is(err, domain.ErrModeNotAvailable):
		code = CodeModeNotAvailable
	case errors.Is(err, domain.ErrContextOverflow):
		code = CodeContextOverflow
	case errors.Is(err, domain.ErrStaleBase):
		code = CodeStaleBase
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
	case CodeSceneBusy:
		msg = "a pipeline is already running on this scene"
	case CodeModeNotAvailable:
		msg = "this pipeline mode is not available yet"
	case CodeContextOverflow:
		msg = "the prompt does not fit the model context window: raise the context window or trim the scene context"
	case CodeStaleBase:
		msg = "the active revision changed: review the diff again"
	case CodeEmptyResponse:
		msg = "the model returned an empty response"
	case CodeReviewInvalidJSON:
		msg = "the Reviewer did not return a valid report, even after a retry: try a more capable model or a lower temperature"
	case CodeSummaryInvalidJSON:
		msg = "the Summarizer did not return a valid summary, even after a retry: try a more capable model"
	case CodeNothingToExport:
		msg = "no scene with text matches the selected states: nothing to export"
	case CodeFileExists:
		msg = "the destination file already exists: confirm to overwrite it or choose another name"
	case CodeIOError:
		msg = "could not write the file: check the destination folder and its permissions"
	case CodeShuttingDown:
		msg = "the application is shutting down"
	case CodeAuth, CodeRateLimited, CodeContextLength, CodeProviderBadRequest, CodeProviderUnavailable,
		CodeInvalidJSON, CodeReasoningExhausted, CodeRoleNotConfigured, CodeUnsupportedKind, CodeKeyringUnavailable:
		msg = providerMessage(code, err, apiErr)
	}
	return &AppError{Code: code, Message: msg, RetryAfterSeconds: retryAfter, err: err}
}

// errorCode returns the stable code of err ("" for nil). It is the coder the
// pipeline engine uses to fill JobInfo.ErrorCode.
func errorCode(err error) string {
	var ae *AppError
	if errors.As(toAppError(err), &ae) {
		return string(ae.Code)
	}
	return ""
}

var urlRe = regexp.MustCompile(`https?://\S+`)

// providerMessage builds the user-facing text of a provider or keyring error.
// The text is fixed per code, plus the HTTP status and, for rejected
// requests, the provider's own (already sanitized) message. Full URLs are
// dropped because they may carry a query string, and the API key never gets
// here: llm and keyring redact it at the source.
func providerMessage(code ErrorCode, err error, apiErr *llm.APIError) string {
	var base string
	switch code {
	case CodeAuth:
		base = "authentication failed: check the API key"
	case CodeRateLimited:
		base = "the provider is rate limiting requests"
	case CodeContextLength:
		base = "the prompt exceeds the model context window"
	case CodeProviderBadRequest:
		base = "the provider rejected the request"
	case CodeProviderUnavailable:
		base = "the provider is unavailable"
	case CodeInvalidJSON:
		base = "the provider returned invalid JSON"
	case CodeReasoningExhausted:
		base = "the model's reasoning used up all the output tokens: raise the maximum output tokens or set the reasoning effort to none"
	case CodeRoleNotConfigured:
		base = "role not configured: assign a provider and a model"
	case CodeUnsupportedKind:
		base = "this provider kind is not supported"
	case CodeKeyringUnavailable:
		return "the system keyring is unavailable"
	}
	if apiErr == nil {
		errors.As(err, &apiErr)
	}
	if apiErr != nil {
		if apiErr.Status > 0 {
			base += " (HTTP " + strconv.Itoa(apiErr.Status) + ")"
		}
		if code == CodeProviderBadRequest && apiErr.Message != "" {
			base += ": " + urlRe.ReplaceAllString(apiErr.Message, "[url]")
		}
	}
	return base
}
