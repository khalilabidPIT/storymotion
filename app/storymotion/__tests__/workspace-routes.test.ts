import assert from "node:assert/strict";
import crypto from "node:crypto";
import test, { after, before } from "node:test";
import { startApp, type Harness } from "./helpers/auth-harness.ts";
import { deckContent, picture } from "./helpers/workspace-fixtures.ts";

let h: Harness;
let dana: string;

before(async () => {
  h = await startApp();
  dana = (await h.signInAs("dev-user")).cookie!;
});
after(() => h.close());

let refs = 0;
const ref = () => `client-ref-${++refs}-${Date.now()}`;

async function createDeck(c: any = deckContent(), cookie = dana, clientRef = ref()) {
  const r = await h.request("POST", "/api/decks", { cookie, body: { clientRef, title: c.title, content: c, cause: "created" } });
  return r;
}

const upload = (id: string, p: ReturnType<typeof picture>, opts: { cookie?: string; type?: string; bytes?: Buffer } = {}) =>
  h.request("PUT", `/api/decks/${id}/assets/${p.sha256}`, {
    cookie: opts.cookie ?? dana,
    rawBody: opts.bytes ?? p.bytes,
    headers: { "content-type": opts.type ?? p.mediaType },
  });

test("POST /api/decks creates (201), repeats idempotently (200) and lists missing pictures", async () => {
  const p = picture("route-create");
  const c = deckContent("Launch plan", 2, [p]);
  const clientRef = ref();
  const a = await createDeck(c, dana, clientRef);
  assert.equal(a.status, 201, a.text);
  assert.equal(a.json.deck.title, "Launch plan");
  assert.equal(a.json.deck.revision, 1);
  assert.deepEqual(a.json.missing, [p.sha256]);
  const b = await createDeck(c, dana, clientRef);
  assert.equal(b.status, 200);
  assert.equal(b.json.deck.id, a.json.deck.id);
});

test("POST /api/decks rejects bad input", async () => {
  const bad = await h.request("POST", "/api/decks", { cookie: dana, body: { clientRef: ref(), content: { title: "x" } } });
  assert.equal(bad.status, 400);
  assert.equal(bad.json.error, "invalid");
  const noRef = await h.request("POST", "/api/decks", { cookie: dana, body: { content: deckContent() } });
  assert.equal(noRef.status, 400);
  const tooMany = await createDeck(deckContent("Big", 201));
  assert.equal(tooMany.status, 413);
  assert.deepEqual([tooMany.json.error, tooMany.json.what], ["too_large", "deck"]);
});

test("GET /api/decks/:id returns the summary and the content", async () => {
  const c = deckContent("Readback", 3);
  const id = (await createDeck(c)).json.deck.id;
  const r = await h.request("GET", `/api/decks/${id}`, { cookie: dana });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.content, c);
  assert.equal(r.json.deck.slideCount, 3);
  assert.equal((await h.request("GET", "/api/decks/does-not-exist", { cookie: dana })).status, 404);
});

test("PUT /api/decks/:id saves with revision checks and refuses unknown pictures", async () => {
  const id = (await createDeck()).json.deck.id;
  const ok = await h.request("PUT", `/api/decks/${id}`, { cookie: dana, body: { baseRevision: 1, content: deckContent("Renamed in editor") } });
  assert.equal(ok.status, 200, ok.text);
  assert.equal(ok.json.deck.revision, 2);
  assert.equal(ok.json.deck.title, "Renamed in editor");

  const stale = await h.request("PUT", `/api/decks/${id}`, { cookie: dana, body: { baseRevision: 1, content: deckContent() } });
  assert.equal(stale.status, 409);
  assert.deepEqual(stale.json, { error: "conflict", revision: 2 });

  const p = picture("route-missing");
  const missing = await h.request("PUT", `/api/decks/${id}`, { cookie: dana, body: { baseRevision: 2, content: deckContent("T", 1, [p]) } });
  assert.equal(missing.status, 400);
  assert.deepEqual(missing.json, { error: "missing_assets", missing: [p.sha256] });

  assert.equal((await upload(id, p)).status, 201);
  const after = await h.request("PUT", `/api/decks/${id}`, { cookie: dana, body: { baseRevision: 2, content: deckContent("T", 1, [p]) } });
  assert.equal(after.status, 200, after.text);

  const noBase = await h.request("PUT", `/api/decks/${id}`, { cookie: dana, body: { content: deckContent() } });
  assert.equal(noBase.status, 400);
});

test("a deck whose pictures exceed the deck limit is too_large", async () => {
  const small = await startApp({ STORYMOTION_DECK_MAX_MB: "0.001" });
  try {
    const cookie = (await small.signInAs("dev-user")).cookie!;
    const p = { ...picture("huge"), size: 5000 };
    const r = await small.request("POST", "/api/decks", { cookie, body: { clientRef: ref(), content: deckContent("T", 1, [p]) } });
    assert.equal(r.status, 413);
    assert.equal(r.json.what, "deck");
  } finally {
    await small.close();
  }
});

test("picture upload: 201 then 200, hash checked, type checked, size limited", async () => {
  const id = (await createDeck()).json.deck.id;
  const p = picture("route-upload");
  assert.equal((await upload(id, p)).status, 201);
  assert.equal((await upload(id, p)).status, 200, "same picture again");
  const mismatch = await upload(id, p, { bytes: Buffer.from("tampered") });
  assert.deepEqual([mismatch.status, mismatch.json.error], [400, "hash_mismatch"]);
  const html = await upload(id, picture("route-html"), { type: "text/html" });
  assert.deepEqual([html.status, html.json.error], [415, "unsupported_type"]);

  const tiny = await startApp({ STORYMOTION_ASSET_MAX_MB: "0.0001" });
  try {
    const cookie = (await tiny.signInAs("dev-user")).cookie!;
    const deckId = (await tiny.request("POST", "/api/decks", { cookie, body: { clientRef: ref(), content: deckContent() } })).json.deck.id;
    const bytes = Buffer.alloc(500, 1);
    const big = { ...picture("big"), bytes, sha256: crypto.createHash("sha256").update(bytes).digest("hex") };
    const r = await tiny.request("PUT", `/api/decks/${deckId}/assets/${big.sha256}`, { cookie, rawBody: bytes, headers: { "content-type": "image/png" } });
    assert.equal(r.status, 413);
  } finally {
    await tiny.close();
  }
});

test("picture download: bytes, type, long private cache; SVG sandboxed; unlinked → 404", async () => {
  const id = (await createDeck()).json.deck.id;
  const p = picture("route-download");
  await upload(id, p);
  const r = await h.request("GET", `/api/decks/${id}/assets/${p.sha256}`, { cookie: dana });
  assert.equal(r.status, 200);
  assert.equal(r.text, p.bytes.toString("utf8"));
  assert.equal(r.headers["content-type"], "image/png");
  assert.match(String(r.headers["cache-control"]), /private.*immutable/);
  assert.equal(r.headers["x-content-type-options"], "nosniff");

  const svg = { ...picture("svg"), mediaType: "image/svg+xml" };
  await upload(id, svg);
  const s = await h.request("GET", `/api/decks/${id}/assets/${svg.sha256}`, { cookie: dana });
  assert.equal(s.headers["content-security-policy"], "sandbox");

  // Stored for one deck does not make it readable through another.
  const other = (await createDeck()).json.deck.id;
  assert.equal((await h.request("GET", `/api/decks/${other}/assets/${p.sha256}`, { cookie: dana })).status, 404);
});

test("usage events are recorded without content; a failing usage insert does not fail the create", async () => {
  const c = deckContent("Usage check", 2);
  const id = (await createDeck(c)).json.deck.id;
  const row = h.store.db.prepare("SELECT * FROM usage_events WHERE deck_id = ?").get(id) as any;
  assert.equal(row.type, "deck_created");
  assert.doesNotMatch(String(row.detail), /<section|Usage check/);

  await h.request("PUT", `/api/decks/${id}`, { cookie: dana, body: { baseRevision: 1, content: c, checkpoint: "generated" } });
  assert.ok(h.store.db.prepare("SELECT 1 FROM usage_events WHERE deck_id = ? AND type = 'deck_generated'").get(id));

  const original = h.store.usage.record;
  h.store.usage.record = () => false;
  try {
    assert.equal((await createDeck()).status, 201);
  } finally {
    h.store.usage.record = original;
  }
});

test("GET /api/decks lists the person's decks newest first, searchable, without deleted ones (US2)", async () => {
  const fresh = await startApp();
  try {
    const cookie = (await fresh.signInAs("dev-user")).cookie!;
    const make = async (title: string, minutes: number) => {
      fresh.clock.now = Date.parse("2026-11-11T10:00:00Z") + minutes * 60000;
      return (await fresh.request("POST", "/api/decks", { cookie, body: { clientRef: ref(), content: deckContent(title) } })).json.deck.id;
    };
    await make("Budget 2027", 1);
    const offsite = await make("Team offsite", 2);
    await make("Customer pitch", 3);
    const list = await fresh.request("GET", "/api/decks", { cookie });
    assert.deepEqual(list.json.decks.map((d: any) => d.title), ["Customer pitch", "Team offsite", "Budget 2027"]);
    assert.deepEqual(Object.keys(list.json.decks[0]).sort(), ["createdAt", "deletedAt", "id", "revision", "slideCount", "templateId", "thumbnail", "title", "updatedAt"]);
    assert.equal(list.json.decks[0].thumbnail, false);
    const search = await fresh.request("GET", "/api/decks?q=OFFSITE", { cookie });
    assert.deepEqual(search.json.decks.map((d: any) => d.id), [offsite]);
    // Deleted decks are not listed (soft delete itself is US4; set it directly here).
    fresh.store.db.prepare("UPDATE decks SET deleted_at = ? WHERE id = ?").run("2026-11-11T11:00:00Z", offsite);
    assert.equal((await fresh.request("GET", "/api/decks", { cookie })).json.decks.length, 2);
    assert.deepEqual((await fresh.request("GET", "/api/decks?deleted=1", { cookie })).json.decks.map((d: any) => d.id), [offsite]);
  } finally {
    await fresh.close();
  }
});

test("listing 100 decks answers in under 500 ms (SC-004 server bound)", async () => {
  const many = await startApp();
  try {
    const cookie = (await many.signInAs("dev-user")).cookie!;
    const user = many.store.users.list()[0];
    const { stored } = await import("./helpers/workspace-fixtures.ts");
    for (let i = 0; i < 100; i++) {
      many.store.decks.create(user.id, { clientRef: `bulk-ref-${i}`, cause: "created", at: new Date(Date.UTC(2026, 10, 11, 10, i)).toISOString(), ...stored(deckContent(`Deck ${i}`, 20)) });
    }
    const t0 = performance.now();
    const r = await many.request("GET", "/api/decks", { cookie });
    const ms = performance.now() - t0;
    assert.equal(r.json.decks.length, 100);
    assert.ok(ms < 500, `took ${ms.toFixed(0)} ms`);
  } finally {
    await many.close();
  }
});

test("rename, duplicate, delete, restore over HTTP; deleted decks refuse saves with 410 (US4)", async () => {
  const id = (await createDeck(deckContent("Manage me"))).json.deck.id;
  assert.equal((await h.request("PATCH", `/api/decks/${id}`, { cookie: dana, body: { title: "   " } })).status, 400);
  const renamed = await h.request("PATCH", `/api/decks/${id}`, { cookie: dana, body: { title: "  Managed  " } });
  assert.deepEqual([renamed.status, renamed.json.deck.title], [200, "Managed"]);

  const dup = await h.request("POST", `/api/decks/${id}/duplicate`, { cookie: dana, body: { clientRef: ref() } });
  assert.equal(dup.status, 201);
  assert.equal(dup.json.deck.title, "Managed (copy)");

  const del = await h.request("DELETE", `/api/decks/${id}`, { cookie: dana });
  assert.equal(del.status, 200);
  assert.ok(del.json.deck.deletedAt);
  assert.equal((await h.request("DELETE", `/api/decks/${id}`, { cookie: dana })).status, 200, "idempotent");
  const trash = await h.request("GET", "/api/decks?deleted=1", { cookie: dana });
  assert.ok(trash.json.decks.some((d: any) => d.id === id));
  assert.equal(trash.json.trashDays, 30);
  const save = await h.request("PUT", `/api/decks/${id}`, { cookie: dana, body: { baseRevision: 2, content: deckContent() } });
  assert.deepEqual([save.status, save.json.error], [410, "deleted"]);
  assert.equal((await h.request("PATCH", `/api/decks/${id}`, { cookie: dana, body: { title: "x" } })).status, 410);

  const restored = await h.request("POST", `/api/decks/${id}/restore`, { cookie: dana });
  assert.deepEqual([restored.status, restored.json.deck.deletedAt], [200, null]);
  const types = h.store.db
    .prepare("SELECT type FROM usage_events WHERE deck_id IN (?, ?) ORDER BY id")
    .all(id, dup.json.deck.id)
    .map((r: any) => r.type);
  assert.deepEqual(types, ["deck_created", "deck_duplicated", "deck_deleted", "deck_restored"]);
});
