import assert from "node:assert/strict";
import test from "node:test";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { T0, at, makeUser } from "./helpers/workspace-fixtures.ts";

const require = createRequire(import.meta.url);
const { openStore, quietSqliteWarning } = require("../../../server/store/index.cjs");
const { migrate, MIGRATIONS, TEMPLATE_ACTIONS } = require("../../../server/store/migrations.cjs");
const { Conflict } = require("../../../server/store/templates.cjs");
const { runPurge } = require("../../../server/decks/purge.cjs");
const log = require("../../../server/log.cjs");
log.setSilent(true);
quietSqliteWarning();

const count = (db: any, table: string) => (db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as any).n;
const sha = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

const LOOK = (name = "Acme", extra: Record<string, unknown> = {}) => ({
  name,
  description: "",
  context: "mixed",
  palette: { bg: "#ffffff", fg: "#111111", accent: "#0058ab", accent2: "#1db8f2" },
  fonts: { display: "Inter", body: "Inter", mono: "JetBrains Mono" },
  logo: null,
  previews: [],
  ...extra,
});
const ANALYSIS = { sourceKind: "pptx", guessed: [], candidates: { previews: [], logos: [] }, notes: [], slideCount: 2 };

// ---------------------------------------------------------------- part 1: migration 4 (T004)

/** A database holding 001–004 data, migrated only up to version 3. */
function databaseAtVersion3() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec("CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)");
  for (const m of MIGRATIONS.filter((m: any) => m.version <= 3)) {
    db.exec("BEGIN");
    m.up(db);
    db.prepare("INSERT INTO schema_migrations VALUES (?, ?)").run(m.version, T0);
    db.exec("COMMIT");
  }
  db.prepare("INSERT INTO users VALUES ('u1','local','local:x','x@t','X','user','active',?,?)").run(T0, T0);
  db.prepare("INSERT INTO sessions VALUES ('h1','u1',?,?,?,NULL)").run(T0, T0, at(600));
  db.prepare("INSERT INTO access_events (at, type, user_id, outcome) VALUES (?, 'sign_in', 'u1', 'ok')").run(T0);
  db.prepare(
    `INSERT INTO decks (id, owner_id, client_ref, title, content, content_size, slide_count, template_id, created_at, updated_at)
     VALUES ('d1','u1','r1','Deck', x'00', 1, 1, 'executive', ?, ?)`,
  ).run(T0, T0);
  db.prepare("INSERT INTO usage_events (at, type, user_id, deck_id) VALUES (?, 'deck_created', 'u1', 'd1')").run(T0);
  const call = db.prepare("INSERT INTO activity_calls (id, at, user_id, kind, outcome, duration_ms, slide_count) VALUES (?, ?, ?, ?, ?, ?, ?)");
  call.run(7, T0, "u1", "deck", "succeeded", 1200, 5);
  call.run(9, at(1), "u1", "export", "failed", 300, 0);
  call.run(12, at(2), null, "interview", "abandoned", 10, 0);
  return db;
}

test("migration 4 applies on 001–004 data, keeps every row and activity call id, and is idempotent", () => {
  const db = databaseAtVersion3();
  const tables = ["users", "sessions", "access_events", "decks", "usage_events", "activity_calls"];
  const before = Object.fromEntries(tables.map((t) => [t, count(db, t)]));
  const callsBefore = db.prepare("SELECT * FROM activity_calls ORDER BY id").all();
  migrate(db, "2026-11-13T08:00:00.000Z");
  migrate(db, "2030-01-01T00:00:00.000Z");
  for (const [t, n] of Object.entries(before)) assert.equal(count(db, t), n, `${t} rows kept`);
  const v4Columns = "id, at, user_id, kind, outcome, duration_ms, slide_count"; // migration 5 (008) adds two nullable columns
  assert.deepEqual(db.prepare(`SELECT ${v4Columns} FROM activity_calls ORDER BY id`).all(), callsBefore, "every call kept with its id");
  const versions = db.prepare("SELECT version, applied_at FROM schema_migrations ORDER BY version").all() as any[];
  assert.deepEqual(versions.map((r) => r.version), [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(versions[3].applied_at, "2026-11-13T08:00:00.000Z", "not re-applied");

  // The rebuilt table: new kinds allowed, unknown ones refused, still append-only, indexes back.
  const insert = db.prepare("INSERT INTO activity_calls (at, user_id, kind, outcome, duration_ms, slide_count) VALUES (?, ?, ?, ?, ?, ?)");
  insert.run(T0, "u1", "template_guide", "succeeded", 40000, 0);
  insert.run(T0, "u1", "template_sample", "failed", 1000, 0);
  assert.throws(() => insert.run(T0, "u1", "poem", "succeeded", 1, 0), /CHECK/);
  assert.equal((db.prepare("SELECT max(id) AS m FROM activity_calls").get() as any).m, 14, "ids continue after the copied ones");
  assert.throws(() => db.exec("UPDATE activity_calls SET outcome = 'failed'"), /append-only/);
  assert.throws(() => db.exec("DELETE FROM activity_calls"), /append-only/);
  const indexes = db.prepare("PRAGMA index_list(activity_calls)").all().map((r: any) => r.name);
  for (const name of ["activity_calls_kind_at", "activity_calls_user_at"]) assert.ok(indexes.includes(name), `index ${name}`);
  // Earlier append-only triggers survive.
  assert.throws(() => db.exec("DELETE FROM access_events"), /append-only/);
  assert.throws(() => db.exec("UPDATE usage_events SET type = 'deck_deleted'"), /append-only/);
  db.close();
});

test("migration 4: template tables check their values; versions and events are append-only", () => {
  const store = openStore({ memory: true });
  try {
    const db = store.db;
    assert.equal(TEMPLATE_ACTIONS.length, 14, "005 (10), 009 guide actions (2), 012 layout actions (2)");
    db.prepare("INSERT INTO templates (id, status, created_by, created_at, updated_at) VALUES ('t-1', 'draft', 'u', ?, ?)").run(T0, T0);
    assert.throws(() => db.prepare("INSERT INTO templates (id, status, created_by, created_at, updated_at) VALUES ('t-2', 'gone', 'u', ?, ?)").run(T0, T0), /CHECK/);
    assert.throws(
      () => db.prepare("INSERT INTO template_drafts (template_id, revision, look, guide_status, source_sha, analysis, updated_at, updated_by) VALUES ('t-1', 1, '{}', 'maybe', 's', '{}', ?, 'u')").run(T0),
      /CHECK/,
    );
    assert.throws(() => db.prepare("INSERT INTO template_files (template_id, sha256, role, media_type, size, created_at) VALUES ('t-1', 's', 'font', 'x', 1, ?)").run(T0), /CHECK/);
    const event = db.prepare("INSERT INTO template_events (at, action, template_id, actor, outcome) VALUES (?, ?, 't-1', 'user:u', ?)");
    event.run(T0, "template_create", "ok");
    assert.throws(() => event.run(T0, "template_delete", "ok"), /CHECK/);
    assert.throws(() => event.run(T0, "template_save", "maybe"), /CHECK/);
    assert.throws(() => db.exec("UPDATE template_events SET outcome = 'refused'"), /append-only/);
    assert.throws(() => db.exec("DELETE FROM template_events"), /append-only/);
    db.prepare("INSERT INTO template_versions (template_id, version, look, guide, published_at, published_by) VALUES ('t-1', 1, '{}', '', ?, 'u')").run(T0);
    assert.throws(() => db.exec("UPDATE template_versions SET guide = 'x'"), /append-only/);
    assert.throws(() => db.exec("DELETE FROM template_versions"), /append-only/);
  } finally {
    store.close();
  }
});

test("migration 6 keeps every built-in setting and template event, adds a NULL guide and the guide actions", () => {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec("CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)");
  for (const m of MIGRATIONS.filter((m: any) => m.version <= 5)) {
    db.exec("BEGIN");
    m.up(db);
    db.prepare("INSERT INTO schema_migrations VALUES (?, ?)").run(m.version, T0);
    db.exec("COMMIT");
  }
  db.prepare("INSERT INTO builtin_template_settings (id, hidden, updated_at, updated_by) VALUES ('executive', 1, ?, 'u1')").run(T0);
  const event = db.prepare("INSERT INTO template_events (id, at, action, template_id, actor, outcome, reason, detail) VALUES (?, ?, ?, ?, 'user:u1', ?, ?, ?)");
  event.run(3, T0, "builtin_hide", "executive", "ok", null, '{"name":"Executive"}');
  event.run(8, at(1), "template_publish", "t-1", "refused", "conflict", null);
  assert.throws(() => event.run(9, at(2), "builtin_guide_edit", "executive", "ok", null, null), /CHECK/, "not allowed before migration 6");
  const events = () => db.prepare("SELECT * FROM template_events ORDER BY id").all().map((r: any) => ({ ...r }));
  const eventsBefore = events();

  migrate(db, "2026-11-20T08:00:00.000Z");
  migrate(db, "2030-01-01T00:00:00.000Z");

  assert.deepEqual(db.prepare("SELECT version FROM schema_migrations ORDER BY version").all().map((r: any) => r.version), [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(db.prepare("SELECT * FROM builtin_template_settings").all().map((r: any) => ({ ...r })), [
    { id: "executive", hidden: 1, updated_at: T0, updated_by: "u1", guide: null },
  ]);
  assert.deepEqual(events(), eventsBefore, "every event kept with its id");

  const insert = db.prepare("INSERT INTO template_events (at, action, template_id, actor, outcome) VALUES (?, ?, 'capgemini-group', 'user:u1', 'ok')");
  insert.run(at(3), "builtin_guide_edit");
  insert.run(at(4), "builtin_guide_reset");
  assert.throws(() => insert.run(at(5), "template_delete"), /CHECK/);
  assert.equal((db.prepare("SELECT max(id) AS m FROM template_events").get() as any).m, 10, "ids continue after the copied ones");
  assert.throws(() => db.exec("UPDATE template_events SET outcome = 'refused'"), /append-only/);
  assert.throws(() => db.exec("DELETE FROM template_events"), /append-only/);
  const indexes = db.prepare("PRAGMA index_list(template_events)").all().map((r: any) => r.name);
  for (const name of ["template_events_at", "template_events_template"]) assert.ok(indexes.includes(name), `index ${name}`);
  db.close();
});

test("012 migration 7 keeps every row and trigger, adds layout columns, file roles, actions, kind and type", () => {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec("CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)");
  for (const m of MIGRATIONS.filter((m: any) => m.version <= 6)) {
    db.exec("BEGIN");
    m.up(db);
    db.prepare("INSERT INTO schema_migrations VALUES (?, ?)").run(m.version, T0);
    db.exec("COMMIT");
  }
  // One row in every table migration 7 touches.
  db.prepare("INSERT INTO users (id, provider, subject, email, display_name, role, status, created_at) VALUES ('u1', 'local', 's1', 'a@x', 'A', 'admin', 'active', ?)").run(T0);
  db.prepare("INSERT INTO templates (id, status, published_version, created_by, created_at, updated_at) VALUES ('t-1', 'published', 1, 'u1', ?, ?)").run(T0, T0);
  db.prepare("INSERT INTO template_versions (template_id, version, look, guide, published_at, published_by) VALUES ('t-1', 1, '{}', 'g', ?, 'u1')").run(T0);
  db.prepare("INSERT INTO template_drafts (template_id, revision, look, guide, guide_status, source_sha, analysis, updated_at, updated_by) VALUES ('t-1', 3, '{}', '', 'none', 'abc', '{}', ?, 'u1')").run(T0);
  db.prepare("INSERT INTO template_files (template_id, sha256, role, media_type, size, file_name, created_at) VALUES ('t-1', 'abc', 'source', 'x/pptx', 10, 'a.pptx', ?)").run(T0);
  db.prepare("INSERT INTO template_events (id, at, action, template_id, actor, outcome) VALUES (5, ?, 'template_publish', 't-1', 'user:u1', 'ok')").run(T0);
  db.prepare("INSERT INTO activity_calls (id, at, user_id, kind, outcome, duration_ms, slide_count, export_mode, file_bytes) VALUES (7, ?, 'u1', 'export', 'succeeded', 10, 3, 'editable', 999)").run(T0);
  db.prepare("INSERT INTO usage_events (id, at, type, user_id, deck_id, detail) VALUES (4, ?, 'deck_generated', 'u1', 'd1', '{\"slideCount\":3}')").run(T0);
  assert.throws(() => db.prepare("INSERT INTO template_files (template_id, sha256, role, media_type, size, created_at) VALUES ('t-1', 'p1', 'layout-plain', 'image/jpeg', 1, ?)").run(T0), /CHECK/, "not before migration 7");
  const rows = (table: string) => db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all().map((r: any) => ({ ...r }));
  const before = Object.fromEntries(["template_files", "template_events", "activity_calls", "usage_events"].map((t) => [t, rows(t)]));

  migrate(db, "2026-11-23T08:00:00.000Z");
  migrate(db, "2030-01-01T00:00:00.000Z");

  assert.deepEqual(db.prepare("SELECT version FROM schema_migrations ORDER BY version").all().map((r: any) => r.version), [1, 2, 3, 4, 5, 6, 7]);
  for (const t of Object.keys(before)) assert.deepEqual(rows(t), before[t], `${t}: every row kept, ids and columns included`);
  const draft = db.prepare("SELECT layouts, layouts_status FROM template_drafts").get() as any;
  assert.deepEqual({ ...draft }, { layouts: null, layouts_status: "none" });
  assert.equal((db.prepare("SELECT layouts FROM template_versions").get() as any).layouts, null);
  assert.throws(() => db.exec("UPDATE template_drafts SET layouts_status = 'later'"), /CHECK/);

  // The new values are accepted, the old ones still are, and unknown ones are not.
  const file = db.prepare("INSERT INTO template_files (template_id, sha256, role, media_type, size, created_at) VALUES ('t-1', ?, ?, 'image/jpeg', 1, ?)");
  file.run("p1", "layout-plain", T0);
  file.run("f1", "layout-full", T0);
  file.run("l1", "logo", T0);
  assert.throws(() => file.run("z1", "layout-other", T0), /CHECK/);
  const ev = db.prepare("INSERT INTO template_events (at, action, template_id, actor, outcome) VALUES (?, ?, 't-1', 'user:u1', 'ok')");
  ev.run(at(1), "layouts_build");
  ev.run(at(2), "layouts_edit");
  ev.run(at(3), "builtin_guide_edit");
  assert.throws(() => ev.run(at(4), "layouts_delete"), /CHECK/);
  const call = db.prepare("INSERT INTO activity_calls (at, user_id, kind, outcome, duration_ms) VALUES (?, 'u1', ?, 'succeeded', 5)");
  call.run(at(5), "outline");
  call.run(at(6), "template_sample");
  assert.throws(() => call.run(at(7), "nothing"), /CHECK/);
  const use = db.prepare("INSERT INTO usage_events (at, type, user_id) VALUES (?, ?, 'u1')");
  use.run(at(8), "layout_changed");
  use.run(at(9), "deck_created");
  assert.throws(() => use.run(at(10), "layout_deleted"), /CHECK/);

  // Ids continue; append-only tables stay append-only; indexes are back.
  assert.equal((db.prepare("SELECT max(id) AS m FROM template_events").get() as any).m, 8);
  for (const t of ["template_events", "activity_calls", "usage_events", "template_versions"]) {
    assert.throws(() => db.exec(`UPDATE ${t} SET at = at` .replace("SET at = at", t === "template_versions" ? "SET guide = guide" : "SET at = at")), /append-only/, `${t} no update`);
    assert.throws(() => db.exec(`DELETE FROM ${t}`), /append-only/, `${t} no delete`);
  }
  const indexes = (t: string) => db.prepare(`PRAGMA index_list(${t})`).all().map((r: any) => r.name);
  for (const name of ["template_events_at", "template_events_template"]) assert.ok(indexes("template_events").includes(name), name);
  for (const name of ["activity_calls_kind_at", "activity_calls_user_at"]) assert.ok(indexes("activity_calls").includes(name), name);
  for (const name of ["usage_events_at", "usage_events_type_at", "usage_events_user_at"]) assert.ok(indexes("usage_events").includes(name), name);
  db.close();
});

// ---------------------------------------------------------------- part 2: the repository (T005)

test("store.templates: create, save with revisions, conflict, publish versions, discard", () => {
  const store = openStore({ memory: true });
  try {
    const t = store.templates;
    const created = t.create({ id: "t-a", look: LOOK(), analysis: ANALYSIS, sourceSha: sha("src"), by: "u1", at: T0 });
    assert.equal(created.status, "draft");
    assert.equal(created.draft.revision, 1);
    assert.equal(created.publishedVersion, null);

    assert.equal(t.saveDraft("t-a", { baseRevision: 1, look: LOOK("Acme 2"), guide: "g1", guideStatus: "ready", by: "u1", at: at(1) }), 2);
    assert.throws(
      () => t.saveDraft("t-a", { baseRevision: 1, look: LOOK("Stale"), guide: "", by: "u2", at: at(2) }),
      (e: any) => e instanceof Conflict && e.latest.revision === 2 && e.latest.look.name === "Acme 2",
    );

    assert.equal(t.publish("t-a", { baseRevision: 2, by: "u1", at: at(3) }), 1);
    let row = t.get("t-a");
    assert.equal(row.status, "published");
    assert.equal(row.publishedVersion, 1);
    assert.equal(row.firstPublishedAt, at(3));
    assert.equal(row.draft, null, "the draft becomes the version");
    assert.equal(row.published.guide, "g1");

    // A new draft from the published version needs baseRevision 0.
    assert.throws(() => t.saveDraft("t-a", { baseRevision: 3, look: LOOK("X"), guide: "", by: "u1", at: at(4) }), Conflict);
    assert.equal(t.saveDraft("t-a", { baseRevision: 0, look: LOOK("Acme v2"), guide: "g2", guideStatus: "ready", analysis: ANALYSIS, sourceSha: sha("src"), by: "u1", at: at(4) }), 1);
    assert.equal(t.publish("t-a", { baseRevision: 1, by: "u1", at: at(5) }), 2);
    row = t.get("t-a");
    assert.equal(row.firstPublishedAt, at(3), "first publish time kept");
    assert.equal(t.version("t-a", 1).look.name, "Acme 2", "old versions stay");
    assert.equal(t.version("t-a", 2).guide, "g2");
    assert.deepEqual(t.latestVersion("t-a").version, 2);

    t.saveDraft("t-a", { baseRevision: 0, look: LOOK("Draft name"), guide: "", analysis: ANALYSIS, sourceSha: sha("src"), by: "u1", at: at(6) });
    assert.throws(() => t.discardDraft("t-a", { baseRevision: 9 }), Conflict);
    assert.equal(t.discardDraft("t-a", { baseRevision: 1 }), true);
    assert.equal(t.get("t-a").draft, null);
    assert.equal(t.get("t-a").published.look.name, "Acme v2", "the live version is untouched");
  } finally {
    store.close();
  }
});

test("store.templates: names in use, public files, referenced blobs, built-in settings, events, visible", () => {
  const store = openStore({ memory: true });
  try {
    const t = store.templates;
    const logo = sha("logo");
    const preview = sha("preview");
    const draftOnly = sha("draft-only");
    t.create({ id: "t-a", look: LOOK("Acme", { logo: { sha256: logo, mediaType: "image/png", placement: "corner" }, previews: [preview] }), analysis: ANALYSIS, sourceSha: sha("src"), by: "u1", at: T0 });
    t.create({ id: "t-b", look: LOOK("Beta"), analysis: ANALYSIS, sourceSha: sha("src-b"), by: "u1", at: T0 });
    for (const [s, role] of [[sha("src"), "source"], [logo, "logo"], [preview, "preview"], [draftOnly, "preview"]] as const) {
      t.linkFile("t-a", { sha256: s, role, mediaType: role === "source" ? "application/zip" : "image/png", size: 3, fileName: role === "source" ? "acme.pptx" : null, at: T0 });
    }
    assert.deepEqual([...t.namesInUse({})].sort(), ["acme", "beta"]);
    assert.deepEqual([...t.namesInUse({ exceptId: "t-a" })], ["beta"]);

    assert.equal(t.isPublicFile("t-a", logo), false, "not public before publishing");
    t.publish("t-a", { baseRevision: 1, by: "u1", at: at(1) });
    assert.equal(t.isPublicFile("t-a", logo), true);
    assert.equal(t.isPublicFile("t-a", preview), true);
    assert.equal(t.isPublicFile("t-a", sha("src")), false, "the source is never public");
    assert.equal(t.isPublicFile("t-a", draftOnly), false, "a draft-only picture is not public");
    assert.equal(t.fileOf("t-a", sha("src")).fileName, "acme.pptx");
    assert.equal(t.sourceFile("t-a").sha256, sha("src"));

    const shas = t.allReferencedShas();
    for (const s of [sha("src"), logo, preview, draftOnly]) assert.ok(shas.has(s));

    assert.equal(t.builtinSettings().size, 0);
    t.setBuiltinHidden("executive", true, { by: "u1", at: T0 });
    t.setBuiltinHidden("executive", false, { by: "u2", at: at(1) });
    t.setBuiltinHidden("neutral", true, { by: "u1", at: T0 });
    const settings = t.builtinSettings();
    assert.deepEqual(settings.get("executive"), { hidden: false, guide: null, updatedAt: at(1), updatedBy: "u2" });

    // A built-in guide (009): a new row is visible; hiding keeps the guide; null restores the file.
    t.setBuiltinGuide("capgemini-group", "My guide", { by: "u1", at: at(2) });
    assert.deepEqual(t.builtinSettings().get("capgemini-group"), { hidden: false, guide: "My guide", updatedAt: at(2), updatedBy: "u1" });
    t.setBuiltinGuide("neutral", "Neutral guide", { by: "u2", at: at(3) });
    assert.deepEqual(t.builtinSettings().get("neutral"), { hidden: true, guide: "Neutral guide", updatedAt: at(3), updatedBy: "u2" });
    t.setBuiltinHidden("capgemini-group", true, { by: "u1", at: at(4) });
    t.setBuiltinHidden("capgemini-group", false, { by: "u1", at: at(5) });
    assert.equal(t.builtinSettings().get("capgemini-group").guide, "My guide");
    t.setBuiltinGuide("capgemini-group", null, { by: "u1", at: at(6) });
    assert.equal(t.builtinSettings().get("capgemini-group").guide, null);

    const v = t.visible();
    assert.deepEqual([...v.builtinHidden], ["neutral"]);
    assert.deepEqual(v.published.map((p: any) => [p.id, p.version]), [["t-a", 1]]);

    t.appendEvent({ at: T0, action: "template_publish", templateId: "t-a", actor: "user:u1", outcome: "ok", detail: { name: "Acme", version: 1 } });
    const ev = store.db.prepare("SELECT * FROM template_events").get() as any;
    assert.deepEqual(JSON.parse(ev.detail), { name: "Acme", version: 1 });
  } finally {
    store.close();
  }
});

// ---------------------------------------------------------------- part 3: purge keeps template blobs (T006)

test("the orphan purge keeps every blob a template uses and still removes true orphans", () => {
  const store = openStore({ memory: true });
  try {
    makeUser(store, "alex");
    const put = (s: string) => {
      const bytes = Buffer.from(s);
      const h = crypto.createHash("sha256").update(bytes).digest("hex");
      store.blobs.put(h, bytes);
      return h;
    };
    const src = put("source file");
    const logo = put("logo file");
    const prev = put("preview file");
    const orphan = put("nobody uses me");
    store.templates.create({ id: "t-a", look: LOOK(), analysis: ANALYSIS, sourceSha: src, by: "u1", at: T0 });
    store.templates.linkFile("t-a", { sha256: src, role: "source", mediaType: "application/zip", size: 1, at: T0 });
    store.templates.linkFile("t-a", { sha256: logo, role: "logo", mediaType: "image/png", size: 1, at: T0 });
    store.templates.linkFile("t-a", { sha256: prev, role: "preview", mediaType: "image/png", size: 1, at: T0 });
    const config = { now: () => Date.now(), decks: { trashDays: 30 } };
    const r = runPurge({ store, config, graceMs: 0 });
    assert.equal(r.blobs, 1);
    for (const h of [src, logo, prev]) assert.ok(store.blobs.has(h), "template blob kept");
    assert.equal(store.blobs.has(orphan), false, "orphan removed");
  } finally {
    store.close();
  }
});

// ---------------------------------------------------------------- 012: layout libraries (T005)

const LIBRARY = (plain: string, full: string) => ({
  source: { sha256: "src", slides: 2, layouts: 1 },
  built: { at: T0, renderer: true, ai: true, leftOut: 0 },
  entries: [{ id: "L00000001", name: "Cover", purpose: "Opens the deck", kinds: ["opening"], visible: true, from: { slide: 1 }, areas: [], arrangement: "title centre", preview: { full, plain } }],
});

test("012 store.templates: a draft's library and status; publish copies it; plain previews are public", () => {
  const store = openStore({ memory: true });
  try {
    const t = store.templates;
    t.create({ id: "t-l", look: LOOK("Lib"), analysis: ANALYSIS, sourceSha: sha("src"), by: "u1", at: T0 });
    assert.equal(t.get("t-l")!.draft.layouts, null);
    assert.equal(t.get("t-l")!.draft.layoutsStatus, "none");
    // The background build: building, then ready with the library; each bumps the revision.
    const r1 = t.setLayouts("t-l", { status: "building", by: "u1", at: at(1) });
    assert.equal(r1, 2);
    assert.equal(t.get("t-l")!.draft.layoutsStatus, "building");
    const plain = sha("plain"), full = sha("full");
    const r2 = t.setLayouts("t-l", { status: "ready", layouts: LIBRARY(plain, full), by: "u1", at: at(2) });
    assert.equal(r2, 3);
    assert.deepEqual(t.get("t-l")!.draft.layouts.entries[0].name, "Cover");
    // A save that does not mention the library keeps it.
    t.saveDraft("t-l", { baseRevision: 3, look: LOOK("Lib 2"), by: "u1", at: at(3) });
    assert.equal(t.get("t-l")!.draft.layouts.entries.length, 1);
    // An edit of the library through saveDraft.
    const edited = LIBRARY(plain, full);
    edited.entries[0].name = "Cover – dark";
    t.saveDraft("t-l", { baseRevision: 4, layouts: edited, by: "u1", at: at(4) });
    assert.equal(t.get("t-l")!.draft.layouts.entries[0].name, "Cover – dark");
    t.linkFile("t-l", { sha256: plain, role: "layout-plain", mediaType: "image/jpeg", size: 3, at: at(4) });
    t.linkFile("t-l", { sha256: full, role: "layout-full", mediaType: "image/jpeg", size: 3, at: at(4) });
    assert.equal(t.isPublicFile("t-l", plain), false, "not before publishing");
    const v = t.publish("t-l", { baseRevision: 5, by: "u1", at: at(5) });
    assert.equal(t.version("t-l", v)!.layouts.entries[0].name, "Cover – dark");
    assert.equal(t.get("t-l")!.published!.layouts.entries.length, 1);
    assert.equal(t.isPublicFile("t-l", plain), true, "a published plain preview");
    assert.equal(t.isPublicFile("t-l", full), false, "full previews are for admins only");
    t.setStatus("t-l", "unpublished", at(6));
    assert.equal(t.isPublicFile("t-l", plain), true, "old decks keep their previews after an unpublish");
    assert.ok(t.allReferencedShas().has(plain) && t.allReferencedShas().has(full), "kept by the orphan purge");
    // A new draft from the published version carries its library.
    t.saveDraft("t-l", { baseRevision: 0, look: LOOK("Lib 3"), sourceSha: sha("src"), analysis: ANALYSIS, layouts: t.version("t-l", v)!.layouts, layoutsStatus: "ready", by: "u1", at: at(7) });
    assert.equal(t.get("t-l")!.draft.layoutsStatus, "ready");
    assert.equal(t.get("t-l")!.draft.layouts.entries.length, 1);
    assert.throws(() => t.setLayouts("t-l", { status: "later", by: "u1", at: at(8) }), /CHECK|status/);
  } finally {
    store.close();
  }
});
