/**
 * StoryMotion server configuration, resolved once from the environment.
 *
 * Production is decided by STORYMOTION_ENV=production or by Azure hosting markers
 * (App Service: WEBSITE_SITE_NAME, Container Apps: CONTAINER_APP_NAME). NODE_ENV is
 * deliberately ignored: developer machines sometimes set it globally (see vite.config.ts).
 */
const path = require("node:path");
const { env } = require("./env.cjs");

const ROOT = path.join(__dirname, "..");

const DEFAULT_ORIGINS = [
  "http://127.0.0.1:3018",
  "http://localhost:3018",
  "http://127.0.0.1:3016",
  "http://localhost:3016",
];

/** Obviously fake development identities (data-model "Local test account"). */
const DEFAULT_LOCAL_ACCOUNTS = [
  { id: "dev-user", displayName: "Dana Developer", email: "dana.user@storymotion.local", role: "user" },
  { id: "dev-admin", displayName: "Alex Admin", email: "alex.admin@storymotion.local", role: "admin" },
];

function positiveNumber(raw, fallback, name) {
  if (raw === undefined) return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) throw new Error(`${name} must be a positive number (got "${raw}")`);
  return n;
}

const MB = 1024 * 1024;

/** Like positiveNumber, but 0 is allowed (e.g. purge deleted decks immediately). */
function nonNegativeNumber(raw, fallback, name) {
  if (raw === undefined) return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) throw new Error(`${name} must be zero or a positive number (got "${raw}")`);
  return n;
}

function parseLocalAccounts(raw) {
  if (raw === undefined) return DEFAULT_LOCAL_ACCOUNTS.map((a) => ({ ...a }));
  let list;
  try {
    list = JSON.parse(raw);
  } catch {
    throw new Error("STORYMOTION_LOCAL_ACCOUNTS must be a JSON array of { id, displayName, email, role }");
  }
  if (!Array.isArray(list)) throw new Error("STORYMOTION_LOCAL_ACCOUNTS must be a JSON array");
  const seen = new Set();
  return list.map((a, i) => {
    const where = `STORYMOTION_LOCAL_ACCOUNTS[${i}]`;
    if (!a || typeof a.id !== "string" || !/^[a-z0-9-]{1,40}$/i.test(a.id)) throw new Error(`${where}.id must be 1-40 letters, digits or dashes`);
    if (seen.has(a.id)) throw new Error(`${where}: duplicate id "${a.id}"`);
    seen.add(a.id);
    if (typeof a.displayName !== "string" || !a.displayName.trim()) throw new Error(`${where}.displayName is required`);
    if (typeof a.email !== "string" || !a.email.includes("@")) throw new Error(`${where}.email is required`);
    if (a.role !== "user" && a.role !== "admin") throw new Error(`${where}.role must be "user" or "admin"`);
    return { id: a.id, displayName: a.displayName.trim(), email: a.email.trim().toLowerCase(), role: a.role };
  });
}

/** A valid IANA time zone name, or a start-up error (004-admin, research R6). */
function timeZoneName(raw, fallback) {
  const zone = raw === undefined || raw === "" ? fallback : raw;
  try {
    return new Intl.DateTimeFormat("en", { timeZone: zone }).resolvedOptions().timeZone;
  } catch {
    throw new Error(`STORYMOTION_TIME_ZONE must be an IANA time zone (got "${raw}")`);
  }
}

const SLIDE_RENDERERS = ["libreoffice", "none"];

function slideRenderer(raw) {
  if (raw === undefined || raw === "") return "libreoffice";
  if (!SLIDE_RENDERERS.includes(raw)) throw new Error(`STORYMOTION_SLIDE_RENDERER must be ${SLIDE_RENDERERS.join(" or ")} (got "${raw}")`);
  return raw;
}

/** Build the configuration from `source` (defaults to process.env). */
function loadConfig(source = process.env) {
  const get = (name) => env(name, source);
  const isProduction =
    get("ENV") === "production" || Boolean(source.WEBSITE_SITE_NAME) || Boolean(source.CONTAINER_APP_NAME);
  const port = get("API_PORT");
  const origins = get("ALLOWED_ORIGINS");
  return {
    env: isProduction ? "production" : get("ENV") || "development",
    isProduction,
    // No default in production: a sign-in method must be chosen explicitly (FR-009).
    authProvider: get("AUTH_PROVIDER") || (isProduction ? "" : "local"),
    apiPort: port === undefined ? 3019 : Number(port),
    dataDir: path.resolve(ROOT, get("DATA_DIR") || "data"),
    session: {
      idleMs: positiveNumber(get("SESSION_IDLE_MINUTES"), 480, "STORYMOTION_SESSION_IDLE_MINUTES") * 60000,
      maxMs: positiveNumber(get("SESSION_MAX_HOURS"), 168, "STORYMOTION_SESSION_MAX_HOURS") * 3600000,
    },
    allowedOrigins: origins ? origins.split(",").map((o) => o.trim()).filter(Boolean) : [...DEFAULT_ORIGINS],
    localAccounts: parseLocalAccounts(get("LOCAL_ACCOUNTS")),
    signInRatePerMinute: positiveNumber(get("SIGNIN_RATE_PER_MINUTE"), 10, "STORYMOTION_SIGNIN_RATE_PER_MINUTE"),
    /** Saved presentations (002-workspace, research R2/R6/R8). */
    decks: {
      assetMaxBytes: Math.round(positiveNumber(get("ASSET_MAX_MB"), 25, "STORYMOTION_ASSET_MAX_MB") * MB),
      deckMaxBytes: Math.round(positiveNumber(get("DECK_MAX_MB"), 200, "STORYMOTION_DECK_MAX_MB") * MB),
      contentMaxBytes: 20 * MB,
      maxSlides: 200,
      trashDays: nonNegativeNumber(get("TRASH_DAYS"), 30, "STORYMOTION_TRASH_DAYS"),
      versionKeep: 50,
      versionKeepDays: 30,
      versionEveryMs: 10 * 60000,
    },
    /** Days on the admin dashboard start at midnight in this zone (004-admin). */
    timeZone: timeZoneName(get("TIME_ZONE"), "Europe/Paris"),
    /** Pictures of PowerPoint slides for "keep original" (007-keep-original-slides, research R2). */
    slideRender: {
      renderer: slideRenderer(get("SLIDE_RENDERER")),
      soffice: get("SOFFICE") || "",
    },
    /** Clock (ms since epoch); tests replace it to exercise expiry. */
    now: () => Date.now(),
  };
}

module.exports = { loadConfig, DEFAULT_ORIGINS, DEFAULT_LOCAL_ACCOUNTS };
