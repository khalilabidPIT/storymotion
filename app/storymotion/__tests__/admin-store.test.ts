import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { T0, at, deckContent, makeUser, stored } from "./helpers/workspace-fixtures.ts";

const require = createRequire(import.meta.url);
const { openStore, quietSqliteWarning } = require("../../../server/store/index.cjs");
const { migrate, MIGRATIONS, CALL_KINDS, CALL_OUTCOMES } = require("../../../server/store/migrations.cjs");
const log = require("../../../server/log.cjs");
log.setSilent(true);
quietSqliteWarning();

const count = (db: any, table: string) => (db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as any).n;

/** A database holding 001 and 002 data, migrated only up to version 2. */
function databaseAtVersion2() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec("CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)");
  for (const m of MIGRATIONS.filter((m: any) => m.version <= 2)) {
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
  return db;
}

test("migration 3 applies on a database holding 001 and 002 data, keeps every row and trigger, and is idempotent", () => {
  const db = databaseAtVersion2();
  const before = Object.fromEntries(["users", "sessions", "access_events", "decks", "usage_events"].map((t) => [t, count(db, t)]));
  const MIGRATED = "2026-11-12T08:00:00.000Z";
  migrate(db, MIGRATED);
  migrate(db, "2030-01-01T00:00:00.000Z");
  for (const [t, n] of Object.entries(before)) assert.equal(count(db, t), n, `${t} rows kept`);
  assert.throws(() => db.exec("UPDATE access_events SET type = 'sign_out'"), /append-only/);
  assert.throws(() => db.exec("DELETE FROM usage_events"), /append-only/);
  const versions = db.prepare("SELECT version, applied_at FROM schema_migrations ORDER BY version").all() as any[];
  assert.deepEqual(versions.map((r) => r.version), [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(versions[2].applied_at, MIGRATED, "the second run did not re-apply it");
  db.close();
});

test("activity_calls checks its values and is append-only", () => {
  const store = openStore({ memory: true });
  try {
    assert.deepEqual(CALL_KINDS, ["deck", "slide", "edit", "interview", "export", "template_guide", "template_sample", "outline"]);
    assert.deepEqual(CALL_OUTCOMES, ["succeeded", "failed", "abandoned"]);
    const insert = store.db.prepare("INSERT INTO activity_calls (at, user_id, kind, outcome, duration_ms, slide_count) VALUES (?, ?, ?, ?, ?, ?)");
    insert.run(T0, "u1", "deck", "succeeded", 1200, 5);
    assert.throws(() => insert.run(T0, "u1", "poem", "succeeded", 1, 0), /CHECK/);
    assert.throws(() => insert.run(T0, "u1", "deck", "maybe", 1, 0), /CHECK/);
    assert.throws(() => insert.run(T0, "u1", "deck", "failed", -1, 0), /CHECK/);
    assert.throws(() => store.db.exec("UPDATE activity_calls SET outcome = 'failed'"), /append-only/);
    assert.throws(() => store.db.exec("DELETE FROM activity_calls"), /append-only/);
    const columns = store.db.prepare("PRAGMA table_info(activity_calls)").all().map((c: any) => c.name);
    assert.deepEqual(columns, ["id", "at", "user_id", "kind", "outcome", "duration_ms", "slide_count", "export_mode", "file_bytes"], "no prompt or content column (008 adds export mode and size)");
  } finally {
    store.close();
  }
});

test("migration 3 adds the statistics indexes", () => {
  const store = openStore({ memory: true });
  try {
    const indexes = (table: string) => store.db.prepare(`PRAGMA index_list(${table})`).all().map((r: any) => r.name);
    assert.ok(indexes("access_events").includes("access_events_type_at"));
    assert.ok(indexes("usage_events").includes("usage_events_user_at"));
    assert.ok(indexes("activity_calls").includes("activity_calls_kind_at"));
    assert.ok(indexes("activity_calls").includes("activity_calls_user_at"));
  } finally {
    store.close();
  }
});

test("store.admin.getPerson derives the admin view of a person, without deck content", () => {
  const store = openStore({ memory: true });
  try {
    const dana = makeUser(store, "dana");
    store.decks.create(dana.id, { clientRef: "r1", cause: "created", at: T0, ...stored(deckContent("Secret plan")) });
    const d2 = store.decks.create(dana.id, { clientRef: "r2", cause: "created", at: T0, ...stored(deckContent("Other")) });
    store.decks.softDelete(dana.id, d2.summary.id, at(1));
    const p = store.admin.getPerson(dana.id);
    assert.deepEqual(Object.keys(p).sort(), ["displayName", "email", "firstSignInAt", "id", "lastSeenAt", "lastSignInAt", "presentations", "role", "status"]);
    assert.equal(p.presentations, 1, "decks in Recently deleted are not counted");
    assert.equal(p.firstSignInAt, T0);
    assert.equal(p.lastSeenAt, T0);
    assert.ok(!JSON.stringify(p).includes("Secret plan"));
    assert.equal(store.admin.getPerson("nobody"), null);
    assert.equal(store.admin.countActiveAdmins({}), 0);
  } finally {
    store.close();
  }
});

// ---------------------------------------------------------------- part 2: per-person activity (US3)

test("generatedCount counts only the person's succeeded deck calls, and deck_generated before the cut-over", () => {
  const store = openStore({ memory: true });
  try {
    const dana = makeUser(store, "dana");
    const sam = makeUser(store, "sam");
    const call = (userId: string, kind: string, outcome: string, when: string) => store.activity.record({ userId, kind, outcome, durationMs: 1, at: when });
    call(dana.id, "deck", "succeeded", at(10));
    call(dana.id, "deck", "succeeded", at(70));
    call(dana.id, "deck", "failed", at(20));
    call(dana.id, "slide", "succeeded", at(30));
    call(sam.id, "deck", "succeeded", at(40));
    call(dana.id, "deck", "succeeded", at(-10)); // outside the range
    store.usage.record({ type: "deck_generated", userId: dana.id, at: at(5) });
    store.usage.record({ type: "deck_generated", userId: dana.id, at: at(65) });
    const range = { from: at(0), to: at(100) };
    assert.equal(store.admin.generatedCount(dana.id, range), 2, "no cut-over: calls only");
    assert.equal(store.admin.generatedCount(dana.id, { ...range, cutover: at(60) }), 2, "legacy at 5 + call at 70");
    assert.equal(store.admin.generatedCount(dana.id, { ...range, cutover: at(100) }), 2, "legacy only: 5 and 65");
    assert.equal(store.admin.generatedCount(sam.id, range), 1);
  } finally {
    store.close();
  }
});

test("recentActivity merges access, usage and activity calls, newest first, at most 20, type/time/outcome only", () => {
  const store = openStore({ memory: true });
  try {
    const dana = makeUser(store, "dana");
    store.events.append({ at: at(1), type: "sign_in", userId: dana.id, outcome: "ok" });
    store.events.append({ at: at(2), type: "access_denied", userId: dana.id, outcome: "refused", reason: "forbidden", capability: "GET /api/admin/people" });
    store.usage.record({ type: "deck_created", userId: dana.id, deckId: "d-secret", detail: { title: "Secret" }, at: at(3) });
    store.activity.record({ userId: dana.id, kind: "deck", outcome: "failed", durationMs: 9, at: at(4) });
    store.activity.record({ userId: dana.id, kind: "export", outcome: "succeeded", durationMs: 9, slideCount: 3, at: at(5) });
    const items = store.admin.recentActivity(dana.id, 20);
    assert.deepEqual(items.map((i: any) => i.type), ["export_succeeded", "deck_failed", "deck_created", "access_denied", "sign_in"]);
    assert.deepEqual(items[3], { at: at(2), type: "access_denied", outcome: "refused", reason: "forbidden" });
    for (const i of items) assert.ok(["at", "type", "outcome", "reason"].includes(Object.keys(i).at(-1)!) && Object.keys(i).length <= 4);
    assert.ok(!JSON.stringify(items).includes("secret") && !JSON.stringify(items).includes("Secret"));
    for (let k = 0; k < 30; k++) store.usage.record({ type: "deck_deleted", userId: dana.id, at: at(10 + k) });
    const capped = store.admin.recentActivity(dana.id, 20);
    assert.equal(capped.length, 20);
    assert.equal(capped[0].at, at(39));
  } finally {
    store.close();
  }
});

test("lastSeenAt is the latest of sign-in, usage and activity calls; null for a person never seen", () => {
  const store = openStore({ memory: true });
  try {
    const dana = makeUser(store, "dana");
    assert.equal(store.admin.getPerson(dana.id).lastSeenAt, T0);
    store.usage.record({ type: "deck_created", userId: dana.id, at: at(5) });
    assert.equal(store.admin.getPerson(dana.id).lastSeenAt, at(5));
    store.activity.record({ userId: dana.id, kind: "slide", outcome: "succeeded", durationMs: 1, at: at(9) });
    assert.equal(store.admin.getPerson(dana.id).lastSeenAt, at(9));
    const ghost = makeUser(store, "ghost");
    store.db.prepare("UPDATE users SET last_sign_in_at = NULL WHERE id = ?").run(ghost.id);
    assert.equal(store.admin.getPerson(ghost.id).lastSeenAt, null);
  } finally {
    store.close();
  }
});
