/**
 * Session tokens and the session cookie (research R2).
 * The browser holds a random token; the database holds only its SHA-256 hash.
 */
const crypto = require("node:crypto");

const COOKIE_NAME = "sm_session";
const TOUCH_EVERY_MS = 60000;

const newToken = () => crypto.randomBytes(32).toString("base64url");
const hashToken = (token) => crypto.createHash("sha256").update(String(token)).digest("hex");

function parseCookies(header) {
  const out = {};
  for (const part of String(header || "").split(";")) {
    const i = part.indexOf("=");
    if (i < 1) continue;
    const name = part.slice(0, i).trim();
    if (!(name in out)) out[name] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

/** The session token sent by the browser, or null. */
const readToken = (req) => parseCookies(req.headers.cookie)[COOKIE_NAME] || null;

/** HTTPS directly or behind a TLS-terminating proxy (hosting later). */
const isSecure = (req) => Boolean(req.socket && req.socket.encrypted) || req.headers["x-forwarded-proto"] === "https";

function sessionCookie(token, { secure, maxAgeMs }) {
  const parts = [`${COOKIE_NAME}=${token}`, "HttpOnly", "SameSite=Lax", "Path=/", `Max-Age=${Math.floor(maxAgeMs / 1000)}`];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

function clearedCookie({ secure }) {
  const parts = [`${COOKIE_NAME}=`, "HttpOnly", "SameSite=Lax", "Path=/", "Max-Age=0"];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

/** "ok" or "expired" for a stored session at time `nowMs` (absolute and idle limits). */
function sessionState(session, nowMs, { idleMs }) {
  if (nowMs >= Date.parse(session.expiresAt)) return "expired";
  if (nowMs - Date.parse(session.lastSeenAt) >= idleMs) return "expired";
  return "ok";
}

const shouldTouch = (session, nowMs) => nowMs - Date.parse(session.lastSeenAt) >= TOUCH_EVERY_MS;

module.exports = {
  COOKIE_NAME,
  newToken,
  hashToken,
  parseCookies,
  readToken,
  isSecure,
  sessionCookie,
  clearedCookie,
  sessionState,
  shouldTouch,
};
