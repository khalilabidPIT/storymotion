import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { T0, at, deckContent, makeUser, picture, stored } from "./helpers/workspace-fixtures.ts";
import { startApp } from "./helpers/auth-harness.ts";

const require = createRequire(import.meta.url);
const { openStore, quietSqliteWarning } = require("../../../server/store/index.cjs");
const content = require("../../../server/decks/content.cjs");
const log = require("../../../server/log.cjs");
log.setSilent(true);
quietSqliteWarning();

/** Version history (002-workspace US5, research R6/R7, FR-014–018). */
function setup(limits = {}) {
  const store = openStore({ memory: true, deckLimits: limits });
  const dana = makeUser(store, "dana");
  const { summary } = store.decks.create(dana.id, { clientRef: "v-ref", cause: "created", at: T0, ...stored(deckContent("V1", 1)) });
  return { store, dana, id: summary.id };
}

test("checkpoint snapshots the stored content only when it is not already a version", () => {
  const { store, dana, id } = setup();
  assert.deepEqual(store.decks.checkpoint(dana.id, id, "edits", at(1)), { version: null }, "fresh deck is already versioned");
  store.decks.save(dana.id, id, { baseRevision: 1, at: at(2), ...stored(deckContent("V2", 2)) }); // < 10 min: no version
  const r = store.decks.checkpoint(dana.id, id, "edits", at(3));
  assert.equal(r.version.cause, "edits");
  assert.equal(r.version.revision, 2);
  assert.deepEqual(store.decks.checkpoint(dana.id, id, "edits", at(4)), { version: null });
  store.close();
});

test("restore makes an earlier version current, keeps the replaced state, removes nothing", () => {
  const { store, dana, id } = setup();
  const created = store.decks.versions(dana.id, id)[0];
  store.decks.save(dana.id, id, { baseRevision: 1, at: at(1), checkpoint: "generated", ...stored(deckContent("Regenerated", 5)) });
  store.decks.save(dana.id, id, { baseRevision: 2, at: at(2), ...stored(deckContent("Regenerated + edits", 5)) }); // unversioned edits
  const before = store.decks.versions(dana.id, id).length;
  const r = store.decks.restoreVersion(dana.id, id, created.id, { baseRevision: 3, at: at(3) });
  assert.equal(r.summary.title, "V1");
  assert.equal(r.summary.slideCount, 1);
  assert.equal(r.summary.revision, 4);
  assert.equal(r.content.title, "V1");
  const v = store.decks.versions(dana.id, id);
  assert.equal(v.length, before + 2, "before_restore + restored added, nothing removed");
  assert.deepEqual(v.slice(0, 2).map((x: any) => x.cause), ["restored", "before_restore"]);
  assert.equal(v[0].detail.fromVersionId, created.id);
  assert.equal(v[0].current, true);
  assert.equal(v[1].title, "Regenerated + edits", "the replaced state can be restored too");
  assert.ok(v.some((x: any) => x.cause === "generated"), "the regenerated version is still listed");
  assert.equal(content.decompress(store.decks.get(dana.id, id).content).title, "V1");
  store.close();
});

test("restore conflicts on a stale revision and is not found for another deck's version", () => {
  const { store, dana, id } = setup();
  const vid = store.decks.versions(dana.id, id)[0].id;
  store.decks.save(dana.id, id, { baseRevision: 1, at: at(1), ...stored(deckContent("V2")) });
  assert.deepEqual(store.decks.restoreVersion(dana.id, id, vid, { baseRevision: 1, at: at(2) }), { conflict: 2 });
  const other = store.decks.create(dana.id, { clientRef: "other-ref", cause: "created", at: T0, ...stored(deckContent("Other")) }).summary.id;
  assert.equal(store.decks.restoreVersion(dana.id, other, vid, { baseRevision: 1, at: at(3) }), null);
  assert.equal(store.decks.version(dana.id, other, vid), null);
  store.close();
});

test("pruning keeps the newest N and everything recent; unlinks pictures nobody uses any more", () => {
  const { store, dana, id } = setup({ versionKeep: 3, versionKeepDays: 1 });
  const old = picture("old-only");
  store.decks.linkAsset(dana.id, id, { ...old, at: T0 });
  // Version 2 uses the picture; later versions do not.
  let rev = 1;
  const save = (c: any, minutes: number) => store.decks.save(dana.id, id, { baseRevision: rev++, at: at(minutes), checkpoint: "edits", ...stored(c) });
  save(deckContent("with picture", 1, [old]), 1);
  for (let i = 0; i < 4; i++) save(deckContent(`plain ${i}`), 2 + i);
  assert.equal(store.decks.versions(dana.id, id).length, 6, "all recent: nothing pruned yet");
  assert.ok(store.decks.assetLinked(dana.id, id, old.sha256));
  // Two days later: only the newest 3 survive.
  save(deckContent("much later"), 2 * 24 * 60);
  const v = store.decks.versions(dana.id, id);
  assert.equal(v.length, 3);
  assert.equal(v[0].title, "much later");
  assert.equal(store.decks.assetLinked(dana.id, id, old.sha256), null, "picture used only by pruned versions is unlinked");
  store.close();
});

test("HTTP: list versions, preview one, checkpoint, restore (200/409/404) and a usage event", async () => {
  const h = await startApp();
  try {
    const cookie = (await h.signInAs("dev-user")).cookie!;
    const id = (await h.request("POST", "/api/decks", { cookie, body: { clientRef: "http-v-ref-1", content: deckContent("First", 2) } })).json.deck.id;
    await h.request("PUT", `/api/decks/${id}`, { cookie, body: { baseRevision: 1, content: deckContent("Second", 3), checkpoint: "generated" } });
    const list = await h.request("GET", `/api/decks/${id}/versions`, { cookie });
    assert.equal(list.status, 200);
    assert.deepEqual(list.json.versions.map((v: any) => [v.cause, v.title, v.slideCount, v.current]), [
      ["generated", "Second", 3, true],
      ["created", "First", 2, false],
    ]);
    const first = list.json.versions[1];
    const preview = await h.request("GET", `/api/decks/${id}/versions/${first.id}`, { cookie });
    assert.equal(preview.json.content.title, "First");
    assert.equal((await h.request("GET", `/api/decks/${id}`, { cookie })).json.content.title, "Second", "preview changes nothing");

    const cp = await h.request("POST", `/api/decks/${id}/checkpoint`, { cookie, body: { cause: "edits" } });
    assert.deepEqual([cp.status, cp.json.version], [200, null], "already a version");

    const stale = await h.request("POST", `/api/decks/${id}/versions/${first.id}/restore`, { cookie, body: { baseRevision: 1 } });
    assert.deepEqual([stale.status, stale.json.error, stale.json.revision], [409, "conflict", 2]);
    const ok = await h.request("POST", `/api/decks/${id}/versions/${first.id}/restore`, { cookie, body: { baseRevision: 2 } });
    assert.equal(ok.status, 200);
    assert.equal(ok.json.content.title, "First");
    assert.equal(ok.json.deck.revision, 3);
    assert.equal((await h.request("POST", `/api/decks/${id}/versions/nope/restore`, { cookie, body: { baseRevision: 3 } })).status, 404);
    assert.ok(h.store.db.prepare("SELECT 1 FROM usage_events WHERE type = 'version_restored' AND deck_id = ?").get(id));
  } finally {
    await h.close();
  }
});
