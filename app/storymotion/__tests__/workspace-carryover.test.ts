import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import { startApp } from "./helpers/auth-harness.ts";
import { deckContent } from "./helpers/workspace-fixtures.ts";

/** US6 carry-over of a pre-002 browser deck. Separate file: persistence keeps the owner as module state. */
class MemoryStorage {
  map = new Map<string, string>();
  getItem(k: string) { return this.map.has(k) ? this.map.get(k)! : null; }
  setItem(k: string, v: string) { this.map.set(k, String(v)); }
  removeItem(k: string) { this.map.delete(k); }
  clear() { this.map.clear(); }
}
const storage = new MemoryStorage();
Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true, writable: true });

const p = await import("../persistence.ts");
const { planStart } = await import("../workspace/carryOver.ts");
let n = 0;
const newRef = () => `carry-ref-${++n}`;

beforeEach(() => {
  storage.clear();
  p.setPersistenceOwner("dana");
});

test("a browser deck with no bookkeeping is carried over; the key is stored before any request", () => {
  p.saveRichDeck({ title: "Old deck", templateId: "executive", slides: [] } as any);
  const plan = planStart(true, newRef);
  assert.equal(plan.kind, "carryOver");
  const stored = p.loadWorkingCopyMeta();
  assert.deepEqual(stored, { clientRef: (plan as any).meta.clientRef, cause: "imported", dirty: true, carryOver: true });
});

test("a reload before the server confirmed resumes with the SAME key (no second copy)", () => {
  const first = planStart(true, newRef);
  const again = planStart(true, newRef);
  assert.equal(again.kind, "resume");
  assert.equal((again as any).meta.clientRef, (first as any).meta.clientRef);
  assert.equal((again as any).meta.carryOver, true, "the notice is still shown once it completes");
});

test("once confirmed (deck id recorded) the deck is just resumed", () => {
  planStart(true, newRef);
  p.updateWorkingCopyMeta({ deckId: "d1", baseRevision: 2, dirty: false, carryOver: undefined });
  const plan = planStart(true, newRef);
  assert.equal(plan.kind, "resume");
  assert.equal((plan as any).meta.deckId, "d1");
});

test("nothing in the browser → nothing to do", () => {
  assert.equal(planStart(false, newRef).kind, "none");
  assert.equal(p.loadWorkingCopyMeta(), null);
});

test("another person's browser deck is never carried into this account", () => {
  p.saveRichDeck({ title: "Dana's", templateId: "executive", slides: [] } as any);
  p.setPersistenceOwner("alex");
  assert.equal(p.loadRichDeck(), null, "Alex does not see Dana's working copy");
  assert.equal(planStart(p.loadRichDeck() != null, newRef).kind, "none");
});

test("server side: repeating the create after a lost response yields one deck", async () => {
  const h = await startApp();
  try {
    const cookie = (await h.signInAs("dev-user")).cookie!;
    const body = { clientRef: "carry-ref-lost-1", title: "Old deck", content: deckContent("Old deck"), cause: "imported" };
    const a = await h.request("POST", "/api/decks", { cookie, body });
    const b = await h.request("POST", "/api/decks", { cookie, body });
    assert.deepEqual([a.status, b.status], [201, 200]);
    assert.equal(a.json.deck.id, b.json.deck.id);
    assert.equal((await h.request("GET", "/api/decks", { cookie })).json.decks.length, 1);
    const versions = h.store.decks.versions(h.store.users.list()[0].id, a.json.deck.id);
    assert.equal(versions[0].cause, "imported");
    assert.ok(h.store.db.prepare("SELECT 1 FROM usage_events WHERE type = 'deck_imported' AND deck_id = ?").get(a.json.deck.id));
  } finally {
    await h.close();
  }
});
