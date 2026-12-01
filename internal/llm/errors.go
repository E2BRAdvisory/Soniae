package llm

import (
	"encoding/json"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

// maxErrMessage bounds the provider text kept in an error.
const maxErrMessage = 512

var (
	bearerRe = regexp.MustCompile(`(?i)bearer\s+[A-Za-z0-9._~+/=-]+`)
	// keyHeaderRe catches an echoed x-api-key / x-goog-api-key header and
	// keyQueryRe a key in a URL query string.
	keyHeaderRe = regexp.MustCompile(`(?i)(x-api-key|x-goog-api-key)["']?\s*[:=]\s*["']?[^\s"',;&]+`)
	keyQueryRe  = regexp.MustCompile(`(?i)([?&](?:key|api_key|apikey)=)[^&\s"']+`)
	ctxLenRe    = regexp.MustCompile(`(?i)context[ _]length|context[ _]window|maximum context|too many tokens|reduce the length|context_length_exceeded|exceeds? the (?:model|maximum)|prompt is too long|n_ctx`)
)

// sanitize removes the key (and any bearer token) from s, drops control
// characters, collapses whitespace and truncates to maxErrMessage bytes.
// Redaction runs before truncation so a key cut in half cannot slip through.
func sanitize(s, key string) string {
	if key != "" {
		s = strings.ReplaceAll(s, key, "[redacted]")
	}
	s = bearerRe.ReplaceAllString(s, "Bearer [redacted]")
	s = keyHeaderRe.ReplaceAllString(s, "$1: [redacted]")
	s = keyQueryRe.ReplaceAllString(s, "${1}[redacted]")
	s = strings.Map(func(r rune) rune {
		if r == utf8.RuneError {
			return -1
		}
		if unicode.IsSpace(r) {
			return ' '
		}
		if unicode.IsControl(r) {
			return -1
		}
		return r
	}, s)
	s = strings.Join(strings.Fields(s), " ")
	if len(s) > maxErrMessage {
		s = s[:maxErrMessage]
		for !utf8.ValidString(s) {
			s = s[:len(s)-1]
		}
		s += "..."
	}
	return s
}

// errorMessage extracts the human message from an OpenAI-style error body,
// falling back to the raw text.
func errorMessage(body []byte) (msg, code string) {
	var wrapped struct {
		Error   json.RawMessage `json:"error"`
		Message string          `json:"message"`
	}
	if json.Unmarshal(body, &wrapped) == nil {
		if m, c, ok := parseErrorField(wrapped.Error); ok {
			return m, c
		}
		if wrapped.Message != "" {
			return wrapped.Message, ""
		}
	}
	return string(body), ""
}

// parseErrorField reads {"message","type","code"} or a bare string.
func parseErrorField(raw json.RawMessage) (msg, code string, ok bool) {
	if len(raw) == 0 || string(raw) == "null" {
		return "", "", false
	}
	var obj struct {
		Message string          `json:"message"`
		Type    string          `json:"type"`
		Status  string          `json:"status"` // Gemini: RESOURCE_EXHAUSTED...
		Code    json.RawMessage `json:"code"`
	}
	if json.Unmarshal(raw, &obj) == nil {
		code = obj.Type
		if obj.Status != "" {
			code += " " + obj.Status
		}
		if c := strings.Trim(string(obj.Code), `"`); c != "" && c != "null" {
			code += " " + c
		}
		return obj.Message, strings.TrimSpace(code), true
	}
	var s string
	if json.Unmarshal(raw, &s) == nil {
		return s, "", true
	}
	return string(raw), "", true
}

// classify maps an HTTP status (0 for in-stream errors), message and error
// code to a typed error.
func classify(status int, msg, code, key string, retryAfter time.Duration) *APIError {
	e := &APIError{Status: status, Message: sanitize(msg, key), Code: sanitize(code, key)}
	lc := strings.ToLower(code)
	switch {
	case status == http.StatusUnauthorized || status == http.StatusForbidden || strings.Contains(lc, "auth") || strings.Contains(lc, "invalid_api_key") || strings.Contains(lc, "permission_denied") || strings.Contains(lc, "permission_error"):
		e.Kind = ErrAuth
	case status == http.StatusTooManyRequests || strings.Contains(lc, "rate_limit") || strings.Contains(lc, "resource_exhausted") || strings.Contains(lc, "insufficient_quota"):
		e.Kind = ErrRateLimited
		e.RetryAfter = retryAfter
	case ctxLenRe.MatchString(msg) || ctxLenRe.MatchString(code):
		e.Kind = ErrContextLength
	case status >= 500 || strings.Contains(lc, "overloaded") || strings.Contains(lc, "unavailable"):
		e.Kind = ErrUnavailable
	case status >= 400:
		e.Kind = ErrBadRequest
	case strings.Contains(lc, "invalid_request") || strings.Contains(lc, "invalid_argument") || strings.Contains(lc, "not_found"):
		e.Kind = ErrBadRequest
	default:
		e.Kind = ErrUnavailable
	}
	return e
}

// parseRetryAfter reads a Retry-After header (seconds or HTTP date).
func parseRetryAfter(h string) time.Duration {
	h = strings.TrimSpace(h)
	if h == "" {
		return 0
	}
	if n, err := strconv.Atoi(h); err == nil && n >= 0 {
		return time.Duration(n) * time.Second
	}
	if t, err := http.ParseTime(h); err == nil {
		if d := time.Until(t); d > 0 {
			return d
		}
	}
	return 0
}
