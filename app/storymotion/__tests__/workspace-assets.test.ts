import assert from "node:assert/strict";
import test, { after } from "node:test";
import { createRequire } from "node:module";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { picture } from "./helpers/workspace-fixtures.ts";

const require = createRequire(import.meta.url);
const { createBlobStore, HashMismatch } = require("../../../server/store/blobs.cjs");

const dir = mkdtempSync(join(tmpdir(), "sm-blobs-"));
after(() => rmSync(dir, { recursive: true, force: true }));

for (const [kind, make] of [
  ["files", () => createBlobStore(join(dir, String(Math.random()).slice(2)))],
  ["memory", () => createBlobStore(null)],
] as const) {
  test(`blobs (${kind}): put verifies the hash, is idempotent, get/has/remove/list`, () => {
    const blobs = make();
    const p = picture("blob");
    assert.throws(() => blobs.put(p.sha256, Buffer.from("other bytes")), HashMismatch);
    assert.equal(blobs.has(p.sha256), false);
    assert.equal(blobs.put(p.sha256, p.bytes), true);
    assert.equal(blobs.put(p.sha256, p.bytes), false, "second put is a no-op");
    assert.deepEqual(blobs.get(p.sha256), p.bytes);
    assert.deepEqual(blobs.list(), [p.sha256]);
    blobs.remove(p.sha256);
    assert.equal(blobs.has(p.sha256), false);
    assert.equal(blobs.get(p.sha256), null);
    assert.throws(() => blobs.put("../evil", p.bytes), /SHA-256/);
    assert.equal(blobs.get("../../etc/passwd"), null);
  });
}

test("blobs (files): stored as <dir>/<aa>/<sha> with no temp files left behind", () => {
  const d = join(dir, "layout");
  const blobs = createBlobStore(d);
  const p = picture("layout");
  blobs.put(p.sha256, p.bytes);
  assert.ok(existsSync(join(d, p.sha256.slice(0, 2), p.sha256)));
  assert.deepEqual(readdirSync(join(d, p.sha256.slice(0, 2))), [p.sha256]);
});

test("purge job: removes decks past the trash period and unreferenced picture files, keeps shared ones (US4)", async () => {
  const { openStore } = require("../../../server/store/index.cjs");
  const { runPurge } = require("../../../server/decks/purge.cjs");
  const content = require("../../../server/decks/content.cjs");
  const { deckContent, T0 } = await import("./helpers/workspace-fixtures.ts");
  const store = openStore({ memory: true, blobDir: join(dir, "purge") });
  try {
    const owner = store.users.createFromIdentity({ provider: "local", identity: { subject: "local:p", displayName: "P", email: "p@t" }, role: "user", at: T0 });
    const shared = picture("shared");
    const only = picture("only-in-deleted");
    const thumb = picture("thumbnail");
    const mk = (ref: string, pics: any[]) => {
      const v = content.validateContent(deckContent(ref, 1, pics), { maxSlides: 200, contentMaxBytes: 1e8 });
      const id = store.decks.create(owner.id, {
        clientRef: ref, title: ref, content: content.compress(v.json), contentSize: v.size, slideCount: 1, templateId: "executive", at: T0,
      }).summary.id;
      for (const p of pics) {
        store.blobs.put(p.sha256, p.bytes);
        store.decks.linkAsset(owner.id, id, { ...p, at: T0 });
      }
      return id;
    };
    const keep = mk("keep-deck", [shared]);
    const gone = mk("gone-deck", [shared, only]);
    store.blobs.put(thumb.sha256, thumb.bytes);
    store.decks.setThumbnail(owner.id, keep, { sha256: thumb.sha256, sourceSha: "s" });
    store.decks.softDelete(owner.id, gone, "2026-01-01T00:00:00.000Z");
    const config = { now: () => Date.parse("2026-11-11T00:00:00Z"), decks: { trashDays: 30 } };
    assert.deepEqual(runPurge({ store, config, graceMs: 0 }), { decks: 1, blobs: 1 });
    assert.equal(store.decks.get(owner.id, gone), null);
    assert.ok(store.blobs.has(shared.sha256), "picture still used by another deck");
    assert.ok(store.blobs.has(thumb.sha256), "thumbnail kept");
    assert.equal(store.blobs.has(only.sha256), false);
    // A just-uploaded, not-yet-linked picture survives the grace period.
    const fresh = picture("fresh");
    store.blobs.put(fresh.sha256, fresh.bytes);
    runPurge({ store, config });
    assert.ok(store.blobs.has(fresh.sha256));
    // A deck deleted recently is kept.
    store.decks.softDelete(owner.id, keep, "2026-11-10T00:00:00.000Z");
    assert.equal(runPurge({ store, config, graceMs: 0 }).decks, 0);
    assert.ok(store.db.prepare("SELECT 1 FROM usage_events WHERE type = 'deck_purged'").get());
  } finally {
    store.close();
  }
});
