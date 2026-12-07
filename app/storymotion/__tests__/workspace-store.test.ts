import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { T0, at, deckContent, makeUser, picture, stored } from "./helpers/workspace-fixtures.ts";

const require = createRequire(import.meta.url);
const { openStore, quietSqliteWarning } = require("../../../server/store/index.cjs");
const { migrate, MIGRATIONS } = require("../../../server/store/migrations.cjs");
const content = require("../../../server/decks/content.cjs");
const log = require("../../../server/log.cjs");
log.setSilent(true);
quietSqliteWarning();

function setup() {
  const store = openStore({ memory: true });
  const dana = makeUser(store, "dana");
  const alex = makeUser(store, "alex");
  return { store, dana, alex };
}

function create(store: any, ownerId: string, clientRef = "ref-1", c = deckContent(), cause = "created", when = T0) {
  return store.decks.create(ownerId, { clientRef, cause, at: when, ...stored(c) });
}

test("migration 2 applies on a database that already holds 001 data, and is idempotent", () => {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)");
  db.exec("BEGIN");
  MIGRATIONS[0].up(db);
  db.prepare("INSERT INTO schema_migrations VALUES (1, ?)").run(T0);
  db.exec("COMMIT");
  db.prepare("INSERT INTO users VALUES ('u1','local','local:x','x@t','X','user','active',?,?)").run(T0, T0);
  db.prepare("INSERT INTO access_events (at, type, outcome) VALUES (?, 'sign_in', 'ok')").run(T0);

  migrate(db);
  migrate(db);
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r: any) => r.name);
  for (const t of ["decks", "deck_versions", "deck_assets", "usage_events"]) assert.ok(tables.includes(t), `missing ${t}`);
  assert.equal((db.prepare("SELECT count(*) AS n FROM users").get() as any).n, 1, "001 users kept");
  assert.equal((db.prepare("SELECT count(*) AS n FROM access_events").get() as any).n, 1, "001 events kept");
  assert.deepEqual(db.prepare("SELECT version FROM schema_migrations ORDER BY version").all().map((r: any) => r.version), [1, 2, 3, 4, 5, 6, 7]);
  db.close();
});

test("usage events are append-only and recording never throws", () => {
  const { store, dana } = setup();
  assert.equal(store.usage.record({ type: "deck_created", userId: dana.id, deckId: "d1", detail: { slideCount: 3 }, at: T0 }), true);
  assert.throws(() => store.db.exec("UPDATE usage_events SET type = 'deck_deleted'"), /append-only/);
  assert.throws(() => store.db.exec("DELETE FROM usage_events"), /append-only/);
  assert.equal(store.usage.record({ type: "not_a_type", at: T0 }), false, "a failed insert returns false instead of throwing");
  store.close();
});

test("create, get and list; content round-trips through gzip", () => {
  const { store, dana } = setup();
  const r = create(store, dana.id);
  assert.equal(r.created, true);
  assert.equal(r.summary.title, "Quarterly review");
  assert.equal(r.summary.revision, 1);
  assert.equal(r.summary.slideCount, 3);
  const got = store.decks.get(dana.id, r.summary.id);
  assert.deepEqual(content.decompress(got.content), deckContent());
  assert.deepEqual(store.decks.list(dana.id).map((d: any) => d.id), [r.summary.id]);
  assert.equal(store.decks.versions(dana.id, r.summary.id)[0].cause, "created");
  store.close();
});

test("create with the same clientRef returns the existing deck", () => {
  const { store, dana } = setup();
  const a = create(store, dana.id, "same");
  const b = create(store, dana.id, "same", deckContent("Other title"));
  assert.equal(b.created, false);
  assert.equal(b.summary.id, a.summary.id);
  assert.equal(store.decks.list(dana.id).length, 1);
  store.close();
});

test("save checks the revision, bumps it and keeps versions readable", () => {
  const { store, dana } = setup();
  const { summary } = create(store, dana.id);
  const s1 = store.decks.save(dana.id, summary.id, { baseRevision: 1, at: at(1), ...stored(deckContent("Edited")) });
  assert.equal(s1.revision, 2);
  assert.equal(s1.title, "Edited", "the deck title follows the content's title (rename in the editor is an edit)");
  assert.deepEqual(store.decks.save(dana.id, summary.id, { baseRevision: 1, at: at(2), ...stored(deckContent()) }), { conflict: 2 });
  // Within 10 minutes of the last version: no new version unless asked.
  assert.equal(store.decks.versions(dana.id, summary.id).length, 1);
  store.decks.save(dana.id, summary.id, { baseRevision: 2, at: at(3), checkpoint: "generated", ...stored(deckContent()) });
  assert.equal(store.decks.versions(dana.id, summary.id)[0].cause, "generated");
  // 10 minutes after the last version: an "edits" version.
  store.decks.save(dana.id, summary.id, { baseRevision: 3, at: at(13), ...stored(deckContent()) });
  const v = store.decks.versions(dana.id, summary.id);
  assert.deepEqual(v.map((x: any) => x.cause), ["edits", "generated", "created"]);
  assert.equal(v[0].current, true);
  store.close();
});

test("pictures are linked per deck and missing ones are listed", () => {
  const { store, dana } = setup();
  const p = picture("x");
  const q = picture("y");
  const { summary } = create(store, dana.id);
  assert.equal(store.decks.linkAsset(dana.id, summary.id, { ...p, at: T0 }), "linked");
  assert.equal(store.decks.linkAsset(dana.id, summary.id, { ...p, at: T0 }), "exists");
  assert.deepEqual(store.decks.missingAssets(dana.id, summary.id, [p.sha256, q.sha256]), [q.sha256]);
  assert.equal(store.decks.linkedBytes(dana.id, summary.id, [p.sha256]), p.size);
  store.close();
});

test("every method returns null for another person's deck", () => {
  const { store, dana, alex } = setup();
  const { summary } = create(store, dana.id);
  const p = picture();
  store.decks.linkAsset(dana.id, summary.id, { ...p, at: T0 });
  assert.equal(store.decks.get(alex.id, summary.id), null);
  assert.equal(store.decks.save(alex.id, summary.id, { baseRevision: 1, at: at(1), ...stored(deckContent()) }), null);
  assert.equal(store.decks.checkpoint(alex.id, summary.id, "edits", at(1)), null);
  assert.equal(store.decks.linkAsset(alex.id, summary.id, { ...picture("z"), at: T0 }), null);
  assert.equal(store.decks.assetLinked(alex.id, summary.id, p.sha256), null);
  assert.equal(store.decks.versions(alex.id, summary.id), null);
  assert.deepEqual(store.decks.list(alex.id), []);
  assert.equal(store.decks.get(dana.id, summary.id).summary.revision, 1, "Dana's deck unchanged");
  store.close();
});

test("list searches titles case-insensitively, newest first, and treats % and _ literally", () => {
  const { store, dana } = setup();
  create(store, dana.id, "a", deckContent("Budget 2027"), "created", at(1));
  create(store, dana.id, "b", deckContent("Team offsite"), "created", at(2));
  create(store, dana.id, "c", deckContent("100% growth_plan"), "created", at(3));
  assert.deepEqual(store.decks.list(dana.id).map((d: any) => d.title), ["100% growth_plan", "Team offsite", "Budget 2027"]);
  assert.deepEqual(store.decks.list(dana.id, { q: "BUDGET" }).map((d: any) => d.title), ["Budget 2027"]);
  assert.deepEqual(store.decks.list(dana.id, { q: "%" }).map((d: any) => d.title), ["100% growth_plan"]);
  assert.deepEqual(store.decks.list(dana.id, { q: "h_p" }).map((d: any) => d.title), ["100% growth_plan"]);
  store.close();
});

test("rename changes the title in the list and in the content, and moves the revision on (US4)", () => {
  const { store, dana } = setup();
  const { summary } = create(store, dana.id);
  const r = store.decks.rename(dana.id, summary.id, "New name", at(1));
  assert.equal(r.title, "New name");
  assert.equal(r.revision, 2);
  assert.equal(content.decompress(store.decks.get(dana.id, summary.id).content).title, "New name");
  assert.equal(store.decks.rename(dana.id, summary.id, "New name", at(2)).revision, 2, "same title: no new revision");
  store.close();
});

test("duplicate is independent: own id, '(copy)', copied picture links, own history; idempotent (US4)", () => {
  const { store, dana } = setup();
  const p = picture("dup");
  const { summary } = create(store, dana.id, "orig-ref", deckContent("Pitch", 2, [p]));
  store.decks.linkAsset(dana.id, summary.id, { ...p, at: T0 });
  store.decks.save(dana.id, summary.id, { baseRevision: 1, at: at(20), ...stored(deckContent("Pitch", 3, [p])) });
  const d = store.decks.duplicate(dana.id, summary.id, { clientRef: "dup-ref", at: at(30) });
  assert.equal(d.created, true);
  assert.notEqual(d.summary.id, summary.id);
  assert.equal(d.summary.title, "Pitch (copy)");
  assert.equal(d.summary.slideCount, 3);
  assert.ok(store.decks.assetLinked(dana.id, d.summary.id, p.sha256), "picture links copied");
  assert.deepEqual(store.decks.versions(dana.id, d.summary.id).map((v: any) => v.cause), ["created"]);
  // Editing the copy leaves the original untouched.
  store.decks.save(dana.id, d.summary.id, { baseRevision: 1, at: at(31), ...stored(deckContent("Copy edited", 1)) });
  assert.equal(content.decompress(store.decks.get(dana.id, summary.id).content).slides.length, 3);
  assert.equal(store.decks.duplicate(dana.id, summary.id, { clientRef: "dup-ref", at: at(32) }).created, false);
  store.close();
});

test("soft delete / restore are idempotent; a deleted deck refuses saves; purge removes old ones (US4)", () => {
  const { store, dana } = setup();
  const p = picture("purge");
  const { summary } = create(store, dana.id, "del-ref", deckContent("Old", 1, [p]));
  store.decks.linkAsset(dana.id, summary.id, { ...p, at: T0 });
  assert.equal(store.decks.softDelete(dana.id, summary.id, at(1)).changed, true);
  assert.equal(store.decks.softDelete(dana.id, summary.id, at(2)).changed, false);
  assert.deepEqual(store.decks.save(dana.id, summary.id, { baseRevision: 1, at: at(3), ...stored(deckContent()) }), { deleted: true });
  assert.deepEqual(store.decks.list(dana.id), []);
  assert.deepEqual(store.decks.list(dana.id, { deleted: true }).map((d: any) => d.id), [summary.id]);
  assert.equal(store.decks.restore(dana.id, summary.id).changed, true);
  assert.equal(store.decks.restore(dana.id, summary.id).changed, false);
  store.decks.softDelete(dana.id, summary.id, at(4));
  assert.deepEqual(store.decks.purgeDeleted(at(4)), [], "not older than the cut-off yet");
  assert.ok(store.decks.allReferencedShas().has(p.sha256));
  assert.deepEqual(store.decks.purgeDeleted(at(5)).map((d: any) => d.id), [summary.id]);
  assert.equal(store.decks.get(dana.id, summary.id), null);
  assert.equal(store.db.prepare("SELECT count(*) AS n FROM deck_versions WHERE deck_id = ?").get(summary.id).n, 0);
  assert.equal(store.decks.allReferencedShas().has(p.sha256), false);
  store.close();
});
