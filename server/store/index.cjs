/**
 * Storage interface (Constitution II). Today: a local SQLite file (node:sqlite).
 * Later: a hosted database behind the same repository shape.
 *
 *   const store = openStore({ dataDir })   // <dataDir>/storymotion.db
 *   const store = openStore({ memory: true })  // tests
 *   store.users / store.sessions / store.events, store.close()
 *   store.decks (owner-scoped), store.usage (best-effort), store.blobs (pictures; <dataDir>/blobs,
 *   in memory with memory: true unless blobDir is given) — 002-workspace
 *   store.admin (read-only admin queries), store.activity (AI requests and exports,
 *   best-effort) — 004-admin
 *   store.templates (uploaded templates: drafts, immutable versions, files, built-in
 *   visibility, the template trail; written only by server/templates/service.cjs) — 005
 */
const fs = require("node:fs");
const path = require("node:path");
const { migrate } = require("./migrations.cjs");
const { createRepositories } = require("./sqlite.cjs");
const { createDecks } = require("./decks.cjs");
const { createUsage } = require("./usage.cjs");
const { createBlobStore } = require("./blobs.cjs");
const { createAdmin } = require("./admin.cjs");
const { createActivity } = require("./activity.cjs");
const { createTemplates } = require("./templates.cjs");

let warningFiltered = false;

/**
 * node:sqlite prints an ExperimentalWarning on first use. Keep the server output to
 * JSON lines: drop that one warning (callers log their own single line instead).
 */
function quietSqliteWarning() {
  if (warningFiltered) return;
  warningFiltered = true;
  const original = process.emitWarning;
  process.emitWarning = function (warning, ...args) {
    const text = typeof warning === "string" ? warning : warning && warning.message;
    const type = typeof args[0] === "string" ? args[0] : args[0] && args[0].type;
    if ((type === "ExperimentalWarning" || (warning && warning.name === "ExperimentalWarning")) && /SQLite/i.test(String(text))) return;
    return original.call(process, warning, ...args);
  };
}

function loadSqlite() {
  try {
    return require("node:sqlite");
  } catch {
    throw new Error(
      `StoryMotion needs Node.js 22.13 or newer (node:sqlite); this is Node ${process.versions.node}. Run "nvm use 24.13.0" or install a newer Node.`,
    );
  }
}

function openStore({ dataDir, memory = false, blobDir, deckLimits } = {}) {
  const { DatabaseSync } = loadSqlite();
  let file = ":memory:";
  if (!memory) {
    if (!dataDir) throw new Error("openStore needs a dataDir (or memory: true)");
    fs.mkdirSync(dataDir, { recursive: true });
    file = path.join(dataDir, "storymotion.db");
  }
  const db = new DatabaseSync(file);
  db.exec("PRAGMA foreign_keys = ON");
  // The maintenance CLI and the running server share the file.
  if (!memory) db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA busy_timeout = 5000");
  migrate(db);
  return {
    ...createRepositories(db),
    decks: createDecks(db, deckLimits).decks,
    usage: createUsage(db),
    admin: createAdmin(db),
    activity: createActivity(db),
    templates: createTemplates(db),
    blobs: createBlobStore(blobDir || (memory ? null : path.join(dataDir, "blobs"))),
    db,
    file,
    /** Run `fn` in one transaction: all of its writes happen, or none do. */
    transaction(fn) {
      db.exec("BEGIN IMMEDIATE");
      try {
        const result = fn();
        db.exec("COMMIT");
        return result;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
    close() {
      db.close();
    },
  };
}

module.exports = { openStore, quietSqliteWarning };
