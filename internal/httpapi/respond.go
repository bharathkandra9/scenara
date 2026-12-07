package httpapi

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"mime"
	"net/http"
)

// Error codes are part of the API contract (api/openapi.yaml, ErrorCode).
const (
	codeInvalidRequest       = "invalid_request"
	codeInvalidScreenplay    = "invalid_screenplay"
	codeInvalidFountain      = "invalid_fountain"
	codeInvalidFDX           = "invalid_fdx"
	codeUnsupportedMediaType = "unsupported_media_type"
	codeBodyTooLarge         = "body_too_large"
	codeNotFound             = "not_found"
	codeMethodNotAllowed     = "method_not_allowed"
	codeConflict             = "conflict"
	codeCompactRequired      = "compact_required"
	codeUnsupportedVersion   = "unsupported_format_version"
	codeInternal             = "internal_error"

	// CodeUnauthorized and CodeForbidden are for platform adapters' access checks.
	CodeUnauthorized = "unauthorized"
	CodeForbidden    = "forbidden"
)

// errorCodes lists every code; contract_test.go checks it against the API spec.
var errorCodes = []string{
	codeInvalidRequest, codeInvalidScreenplay, codeInvalidFountain, codeInvalidFDX, codeUnsupportedVersion,
	codeUnsupportedMediaType, codeBodyTooLarge, codeNotFound, codeMethodNotAllowed,
	codeConflict, codeCompactRequired, CodeUnauthorized, CodeForbidden, codeInternal,
}

// errorBody is the single error shape every endpoint returns.
type errorBody struct {
	Error errorDetail `json:"error"`
}

type errorDetail struct {
	Code      string `json:"code"`
	Message   string `json:"message"`
	RequestID string `json:"requestId,omitempty"`
}

// apiError is an error with the status and public message a client may see.
// The wrapped cause is logged but never sent.
type apiError struct {
	status  int
	code    string
	message string
	cause   error
}

func (e *apiError) Error() string {
	if e.cause != nil {
		return fmt.Sprintf("%s: %v", e.message, e.cause)
	}
	return e.message
}

func (e *apiError) Unwrap() error { return e.cause }

func badRequest(code, message string, cause error) *apiError {
	return &apiError{status: http.StatusBadRequest, code: code, message: message, cause: cause}
}

func writeJSON(w http.ResponseWriter, r *http.Request, logger *slog.Logger, status int, body any) {
	data, err := json.Marshal(body)
	if err != nil {
		// Only possible for a programming error in a response type.
		logger.ErrorContext(r.Context(), "encode response", "error", err)
		status = http.StatusInternalServerError
		data = []byte(`{"error":{"code":"internal_error","message":"internal error"}}`)
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(status)
	if _, err := w.Write(append(data, '\n')); err != nil {
		logger.DebugContext(r.Context(), "write response", "error", err)
	}
}

// WriteError writes the API's error shape. It is exported for middleware in
// platform adapters, such as the desktop sidecar's local security checks.
func WriteError(w http.ResponseWriter, r *http.Request, logger *slog.Logger, status int, code, message string) {
	writeJSON(w, r, logger, status, errorBody{Error: errorDetail{
		Code: code, Message: message, RequestID: RequestID(r.Context()),
	}})
}

// writeFailure maps an error from a handler to a response, logging the cause once.
func writeFailure(w http.ResponseWriter, r *http.Request, logger *slog.Logger, err error) {
	var api *apiError
	if !errors.As(err, &api) {
		logger.ErrorContext(r.Context(), "request failed", "error", err)
		WriteError(w, r, logger, http.StatusInternalServerError, codeInternal, "internal error")
		return
	}
	level := slog.LevelInfo
	if api.status >= http.StatusInternalServerError {
		level = slog.LevelError
	}
	logger.Log(r.Context(), level, "request rejected", "status", api.status, "code", api.code, "error", err)
	WriteError(w, r, logger, api.status, api.code, api.message)
}

// decodeJSON reads exactly one JSON object from the body into dst, rejecting
// unknown fields, trailing data, the wrong media type and oversized bodies.
func decodeJSON(r *http.Request, dst any) error {
	mediaType, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || mediaType != "application/json" {
		return &apiError{
			status: http.StatusUnsupportedMediaType, code: codeUnsupportedMediaType,
			message: "Content-Type must be application/json", cause: err,
		}
	}
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(dst); err != nil {
		return decodeError(err)
	}
	if err := decoder.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		return badRequest(codeInvalidRequest, "request body must be a single JSON object", err)
	}
	return nil
}

func decodeError(err error) error {
	var tooLarge *http.MaxBytesError
	if errors.As(err, &tooLarge) {
		return &apiError{
			status: http.StatusRequestEntityTooLarge, code: codeBodyTooLarge,
			message: fmt.Sprintf("request body exceeds %d bytes", tooLarge.Limit), cause: err,
		}
	}
	var syntax *json.SyntaxError
	var typeErr *json.UnmarshalTypeError
	switch {
	case errors.Is(err, io.EOF):
		return badRequest(codeInvalidRequest, "request body is empty", err)
	case errors.As(err, &syntax), errors.Is(err, io.ErrUnexpectedEOF):
		return badRequest(codeInvalidRequest, "request body is not valid JSON", err)
	case errors.As(err, &typeErr):
		return badRequest(codeInvalidRequest, fmt.Sprintf("field %q has the wrong type", typeErr.Field), err)
	default:
		// Unknown fields and other decoder complaints. The decoder's message
		// names only the field, which the client sent, so it is safe to return.
		return badRequest(codeInvalidRequest, err.Error(), err)
	}
}
