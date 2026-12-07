/** Errors shared by the auth core, providers and routes. */

/** A refusal with an HTTP status and a reason from the data-model reason list. */
class AuthError extends Error {
  constructor(reason, status = 403, message = reason) {
    super(message);
    this.name = "AuthError";
    this.reason = reason;
    this.status = status;
  }
}

/** An access event could not be recorded: the action must not happen (FR-026). */
class AuditUnavailable extends Error {
  constructor(cause) {
    super("access event could not be recorded");
    this.name = "AuditUnavailable";
    this.cause = cause;
  }
}

module.exports = { AuthError, AuditUnavailable };
