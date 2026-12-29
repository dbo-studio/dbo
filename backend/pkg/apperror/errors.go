package apperror

import (
	"context"
	"errors"
	"net/http"
	"strings"
)

var (
	ErrConnectionNotFound             = errors.New("connection not found")
	ErrWebConnectionSecretNotFound    = errors.New("web connection secret not found")
	ErrSavedQueryNotFound             = errors.New("query not found")
	ErrAiProviderNotFound             = errors.New("ai provider not found")
	ErrJobCannotCancel                = errors.New("job cannot cancel")
	ErrJobNotCompleted                = errors.New("job not completed")
	ErrJobNotFound                    = errors.New("job not found")
	ErrAiChatNotFound                 = errors.New("ai chat not found")
	ErrAiChangesetNotFound            = errors.New("ai changeset not found")
	ErrProviderNotConfigured          = errors.New("provider not configured")
	ErrAiNoSelectedModel              = errors.New("select a model first")
	ErrAiNotConfigured                = errors.New("ai is not configured")
	ErrAiMissingKey                   = errors.New("ai api key is required")
	ErrAiMissingURL                   = errors.New("ai provider url is required")
	ErrAiMissingModel                 = errors.New("ai model is required")
	ErrPasswordRequired               = errors.New("password_required")
	ErrSafeModeBlocked                = errors.New("safe_mode_blocked")
	ErrSafeModeProdLocked             = errors.New("safe_mode_prod_locked")
	ErrSafeModeConfirmRequired        = errors.New("safe_mode_confirm_required")
	ErrSafeModePasswordRequired       = errors.New("safe_mode_password_required")
	ErrSafeModePasswordInvalid        = errors.New("safe_mode_password_invalid")
	ErrSafeModePasswordNotFound       = errors.New("safe_mode_password_not_configured")
	ErrSafeModePasswordAlreadySet     = errors.New("safe_mode_password_already_set")
	ErrSafeModePasswordMismatch       = errors.New("safe_mode_password_mismatch")
	ErrInvalidEncryptionKey           = errors.New("invalid encryption key")
	ErrDecryptionFailed               = errors.New("decryption failed")
	ErrQueryCanceled                  = errors.New("query canceled")
	ErrUnauthenticated                = errors.New("authentication required")
	ErrAuthNotEnabled                 = errors.New("authentication is not enabled")
	ErrAuthSetupDone                  = errors.New("an admin account already exists")
	ErrAuthSetupTokenInvalid          = errors.New("setup token is not valid")
	ErrInvalidSavePath                = errors.New("invalid save path")
	ErrInvalidInlineQuery             = errors.New("invalid inline query")
	ErrExportQueryNotRead             = errors.New("export query must be a read-only statement")
	ErrBackupNotFound                 = errors.New("backup not found")
	ErrBackupNotCompleted             = errors.New("backup is not completed")
	ErrBackupStillRunning             = errors.New("backup is still running")
	ErrRestoreConfirmMismatch         = errors.New("typed name does not match the target database")
	ErrBackupFileType                 = errors.New("backup file must be .sql or .sqlite")
	ErrBackupFileTooLarge             = errors.New("backup file is too large")
	ErrSafetyBackupFailed             = errors.New("the safety backup did not complete, so nothing was restored")
	ErrCopyBackupFailed               = errors.New("the backup of the source did not complete, so nothing was copied")
	ErrAiActionNotFound               = errors.New("action not found")
	ErrAiActionNotPending             = errors.New("this action was already approved or rejected")
	ErrRestoreToolMissing             = errors.New("restore tool missing; download it from the backup tools list")
	ErrRestoreDriverMismatch          = errors.New("this backup was made for a different database type")
	ErrImportFileTooLarge             = errors.New("import file is too large")
	ErrInvalidProviderURL             = errors.New("provider URL must use http or https")
	ErrUserNotFound                   = errors.New("user not found")
	ErrUserDisabled                   = errors.New("user is disabled")
	ErrInvalidCredentials             = errors.New("invalid email or password")
	ErrInvalidTotpCode                = errors.New("invalid authentication code")
	ErrTotpChallengeNotFound          = errors.New("authentication challenge expired")
	ErrTotpAlreadyEnabled             = errors.New("two-factor authentication is already enabled")
	ErrTotpNotEnabled                 = errors.New("two-factor authentication is not enabled")
	ErrMustChangePassword             = errors.New("must_change_password")
	ErrAdminRequired                  = errors.New("admin role required")
	ErrPermissionDenied               = errors.New("permission denied")
	ErrCannotDisableSelf              = errors.New("cannot disable your own account")
	ErrCannotDemoteLastAdmin          = errors.New("cannot demote the last admin")
	ErrUserEmailTaken                 = errors.New("email already in use")
	ErrConnectionShareNotFound        = errors.New("connection share not found")
	ErrConnectionSharedSecretNotFound = errors.New("connection shared secret not found")
	ErrConnectionEditForbidden        = errors.New("not allowed to edit this connection")
	ErrConnectionDeleteForbidden      = errors.New("not allowed to delete this connection")
	ErrConnectionShareForbidden       = errors.New("not allowed to manage shares for this connection")
	ErrCannotShareWithOwner           = errors.New("cannot share a connection with its owner")
	ErrSharingUnavailable             = errors.New("connection sharing is not available")
	ErrSharedPasswordNotRemembered    = errors.New("remember the database password before sharing it")
)

type AppError struct {
	Code    int
	Err     error
	Message string
	Data    map[string]any
}

// Equals reports whether the sentinel expectedErr appears anywhere in err's
// chain (unwrapping AppError wrappers). String comparison is only the last
// resort for legacy callers.
func Equals(err error, expectedErr error) bool {
	if err == nil || expectedErr == nil {
		return false
	}

	if errors.Is(err, expectedErr) {
		return true
	}

	return strings.EqualFold(err.Error(), expectedErr.Error())
}

func (h *AppError) Error() string {
	return h.Err.Error()
}

func (h *AppError) Unwrap() error {
	return h.Err
}

func BadRequest(err error) error {
	return &AppError{
		Code:    http.StatusBadRequest,
		Message: "bad_request",
		Err:     err,
	}
}

func Validation(err error) error {
	return &AppError{
		Code:    http.StatusUnprocessableEntity,
		Message: "validation",
		Err:     err,
	}
}

func InternalServerError(err error) error {
	if err == nil {
		return nil
	}

	var appErr *AppError
	if errors.As(err, &appErr) {
		return err
	}

	return &AppError{
		Code:    http.StatusInternalServerError,
		Message: "internal_server_error",
		Err:     err,
	}
}

// Resolve returns the most specific AppError in err's chain.
// Client errors (4xx) are preferred over server errors (5xx).
func Resolve(err error) *AppError {
	var best *AppError

	for current := err; current != nil; current = errors.Unwrap(current) {
		best = collectAppErrors(current, best)
	}

	return best
}

func collectAppErrors(err error, best *AppError) *AppError {
	var appErr *AppError
	if !errors.As(err, &appErr) {
		return best
	}

	best = preferAppError(appErr, best)
	if appErr.Err != nil {
		best = collectAppErrors(appErr.Err, best)
	}

	return best
}

func preferAppError(candidate, current *AppError) *AppError {
	if current == nil {
		return candidate
	}

	candidateIsServer := candidate.Code >= http.StatusInternalServerError
	currentIsServer := current.Code >= http.StatusInternalServerError

	if candidateIsServer && !currentIsServer {
		return current
	}

	if !candidateIsServer && currentIsServer {
		return candidate
	}

	return candidate
}

func Unauthorized(connectionID uint) error {
	return &AppError{
		Code:    http.StatusUnauthorized,
		Message: "unauthorized",
		Err:     ErrPasswordRequired,
		Data:    map[string]any{"connectionId": connectionID},
	}
}

func Forbidden(err error) error {
	return &AppError{
		Code:    http.StatusForbidden,
		Message: "forbidden",
		Err:     err,
	}
}

func SafeModeBlocked(data map[string]any) error {
	return &AppError{
		Code:    http.StatusForbidden,
		Message: "safe_mode_blocked",
		Err:     ErrSafeModeBlocked,
		Data:    data,
	}
}

func SafeModeProdLocked(data map[string]any) error {
	return &AppError{
		Code:    http.StatusForbidden,
		Message: "safe_mode_prod_locked",
		Err:     ErrSafeModeProdLocked,
		Data:    data,
	}
}

func SafeModeConfirmRequired(data map[string]any) error {
	return &AppError{
		Code:    http.StatusForbidden,
		Message: "safe_mode_confirm_required",
		Err:     ErrSafeModeConfirmRequired,
		Data:    data,
	}
}

func SafeModePasswordRequired(data map[string]any) error {
	return &AppError{
		Code:    http.StatusForbidden,
		Message: "safe_mode_password_required",
		Err:     ErrSafeModePasswordRequired,
		Data:    data,
	}
}

func SafeModePasswordInvalid() error {
	return &AppError{
		Code:    http.StatusForbidden,
		Message: "safe_mode_password_invalid",
		Err:     ErrSafeModePasswordInvalid,
	}
}

func NotFound(err error) error {
	return &AppError{
		Code:    http.StatusNotFound,
		Message: "not_found",
		Err:     err,
	}
}

func Conflict(err error) error {
	return &AppError{
		Code:    http.StatusConflict,
		Message: "Conflict",
		Err:     err,
	}
}

func GatewayTimeout(err error) error {
	return &AppError{
		Code:    http.StatusGatewayTimeout,
		Message: "gateway_timeout",
		Err:     err,
	}
}

func DriverError(err error) error {
	return &AppError{
		Code:    http.StatusBadRequest,
		Message: "driver_error",
		Err:     err,
	}
}

func QueryCanceled() error {
	return &AppError{
		Code:    http.StatusBadRequest,
		Message: "query_canceled",
		Err:     ErrQueryCanceled,
	}
}

func IsCanceled(err error) bool {
	return Equals(err, ErrQueryCanceled) || errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded)
}

// Unauthenticated is returned when a request has no valid session and the
// deployment requires authentication.
func Unauthenticated() error {
	return &AppError{
		Code:    http.StatusUnauthorized,
		Message: "unauthenticated",
		Err:     ErrUnauthenticated,
	}
}

// MustChangePassword is returned when the session is valid but the user must
// change their password before accessing data APIs.
func MustChangePassword() error {
	return &AppError{
		Code:    http.StatusForbidden,
		Message: "must_change_password",
		Err:     ErrMustChangePassword,
	}
}

// AccountRejected is returned when the DBO website refuses an account request.
// The reason is a stable code the app maps to a message, e.g. "account_email_taken".
func AccountRejected(code int, reason string) error {
	return &AppError{
		Code:    code,
		Message: reason,
		Err:     errors.New(reason),
	}
}
