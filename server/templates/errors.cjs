/**
 * Errors of the templates service (005-admin-templates, contracts/storage.md), mapped to
 * HTTP replies by server/routes/templates.cjs. AuditUnavailable (503) is the auth one.
 */

/** Bad input or an unreadable file: 400 (413 for too_large); never recorded. */
class TemplateInvalid extends Error {
  constructor(code, message) {
    super(message || code);
    this.name = "TemplateInvalid";
    this.code = code;
    this.status = code === "too_large" ? 413 : 400;
  }
}

/**
 * A rule refused the change: last_template, conflict (with `latest`), name_taken,
 * forbidden, incomplete, nothing_to_fall_back_to, not_published, not_unpublished.
 */
class TemplateRefused extends Error {
  /** `detail` (012) adds fields to the reply: { field } for invalid_layouts, { missing } for layouts_incomplete. */
  constructor(code, latest, detail) {
    super(code);
    this.name = "TemplateRefused";
    this.code = code;
    if (latest !== undefined) this.latest = latest;
    if (detail) this.detail = detail;
  }
}

/** No such template (`not_found`) or no pending draft (`no_draft`): 404. */
class TemplateNotFound extends Error {
  constructor(code = "not_found") {
    super(code);
    this.name = "TemplateNotFound";
    this.code = code;
  }
}

/** The AI or the headless browser failed: 502 (ai_unavailable, capture_failed). */
class TemplateUnavailable extends Error {
  constructor(code, message) {
    super(message || code);
    this.name = "TemplateUnavailable";
    this.code = code;
  }
}

module.exports = { TemplateInvalid, TemplateRefused, TemplateNotFound, TemplateUnavailable };
