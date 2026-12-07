/**
 * Structured server logging: one JSON object per line (Constitution VI).
 *
 *   log.info("server_started", { port: 3019 })
 *   -> {"at":"2026-11-11T10:00:00.000Z","level":"info","event":"server_started","port":3019}
 *
 * Fields that could carry secrets or presentation content are dropped, whatever
 * the caller passes. Errors are reduced to their message.
 */
const REDACTED_KEYS = new Set(["token", "cookie", "authorization", "html", "pptxBase64", "fileBuffer", "body", "password", "secret"]);

let silent = false;

function clean(value) {
  if (value instanceof Error) return value.message;
  return value;
}

/** Build one log line (exported for tests). */
function line(level, event, fields = {}) {
  const out = { at: new Date().toISOString(), level, event };
  for (const [key, value] of Object.entries(fields || {})) {
    if (value === undefined || REDACTED_KEYS.has(key)) continue;
    out[key] = clean(value);
  }
  return JSON.stringify(out);
}

const write = (level, sink) => (event, fields) => {
  if (!silent) sink(line(level, event, fields));
};

module.exports = {
  info: write("info", (s) => console.log(s)),
  warn: write("warn", (s) => console.warn(s)),
  error: write("error", (s) => console.error(s)),
  line,
  /** Tests silence the logger; production code never calls this. */
  setSilent(value) {
    silent = Boolean(value);
  },
  REDACTED_KEYS,
};
