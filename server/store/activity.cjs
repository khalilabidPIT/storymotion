/**
 * Activity calls (004-admin, research R4): one row per AI request (deck, slide, edit,
 * interview) or PowerPoint export, with outcome, duration and slide count only. Never a
 * prompt, source material or content. Best-effort like usage events: a failure is logged
 * and never fails or undoes the person's request (Constitution V).
 */
const log = require("../log.cjs");

function createActivity(db) {
  const insert = db.prepare(
    "INSERT INTO activity_calls (at, user_id, kind, outcome, duration_ms, slide_count, export_mode, file_bytes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
  );
  const since = db.prepare("SELECT applied_at FROM schema_migrations WHERE version = 3");
  return {
    /** Append one call; returns false (and logs a warning) when it could not be written. */
    record({ userId = null, kind, outcome, durationMs, slideCount = 0, at = new Date().toISOString(), exportMode = null, fileBytes = null }) {
      try {
        // Exports only (008): the mode, and the file size when it was sent.
        const mode = kind === "export" && (exportMode === "editable" || exportMode === "pixel") ? exportMode : null;
        const bytes = kind === "export" && Number.isFinite(fileBytes) && fileBytes >= 0 ? Math.round(fileBytes) : null;
        insert.run(at, userId, kind, outcome, Math.max(0, Math.round(durationMs)), Math.max(0, Math.round(slideCount)), mode, bytes);
        return true;
      } catch (e) {
        log.warn("activity_call_failed", { kind, outcome, error: e });
        return false;
      }
    },
    /** When recording began (migration 3 applied); figures before it use older events (R5). */
    recordingSince() {
      const row = since.get();
      return row ? row.applied_at : null;
    },
  };
}

module.exports = { createActivity };
