/**
 * Silent usage events (002-workspace, research R12, FR-027): statistics for the admin
 * back-office (004). Best-effort by design: a failure is logged and never fails or undoes
 * the person's action (Constitution V outranks statistics). Never pass deck content.
 */
const log = require("../log.cjs");

function createUsage(db) {
  const insert = db.prepare("INSERT INTO usage_events (at, type, user_id, deck_id, detail) VALUES (?, ?, ?, ?, ?)");
  return {
    /** Append one event; returns false (and logs a warning) when it could not be written. */
    record({ type, userId = null, deckId = null, detail = null, at = new Date().toISOString() }) {
      try {
        insert.run(at, type, userId, deckId, detail == null ? null : JSON.stringify(detail));
        return true;
      } catch (e) {
        log.warn("usage_event_failed", { type, error: e });
        return false;
      }
    },
  };
}

module.exports = { createUsage };
