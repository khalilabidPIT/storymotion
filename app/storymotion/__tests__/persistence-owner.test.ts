import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";

/** Per-person in-browser work (FR-028, FR-029). Separate file: the owner is module state. */
class MemoryStorage {
  map = new Map<string, string>();
  getItem(k: string) { return this.map.has(k) ? this.map.get(k)! : null; }
  setItem(k: string, v: string) { this.map.set(k, String(v)); }
  removeItem(k: string) { this.map.delete(k); }
  clear() { this.map.clear(); }
}
const store = new MemoryStorage();
Object.defineProperty(globalThis, "localStorage", { value: store, configurable: true, writable: true });

const p = await import("../persistence.ts");
const deck = (title: string) => ({ templateId: "executive", title, slides: [{ id: "s1", status: "done" }] });
const brief = (idea: string) => ({ context: "c", idea, story: "s" });

beforeEach(() => {
  store.clear();
  p.setPersistenceOwner(null);
});

test("with an owner, keys are scoped to that person", () => {
  p.setPersistenceOwner("u1");
  p.saveRichDeck(deck("mine") as any);
  p.saveBrief(brief("idea"));
  assert.ok(store.getItem(`${p.DECK_KEY}:u1`));
  assert.ok(store.getItem(`${p.BRIEF_KEY}:u1`));
  assert.equal(store.getItem(p.DECK_KEY), null, "nothing written to the unscoped key");
});

test("a deck from before sign-in is adopted by the first person, then removed (FR-028)", () => {
  store.setItem(p.DECK_KEY, JSON.stringify(deck("pre-auth")));
  store.setItem(p.BRIEF_KEY, JSON.stringify(brief("pre-auth idea")));
  p.setPersistenceOwner("u1");
  assert.equal((p.loadRichDeck() as any)?.title, "pre-auth");
  assert.equal(p.loadSavedBrief()?.idea, "pre-auth idea");
  assert.equal(store.getItem(p.DECK_KEY), null);
  assert.equal(store.getItem(p.BRIEF_KEY), null);
});

test("a pre-rename storyline.* deck is adopted too", () => {
  store.setItem(p.LEGACY_KEYS[p.DECK_KEY], JSON.stringify(deck("very old")));
  p.setPersistenceOwner("u1");
  assert.equal((p.loadRichDeck() as any)?.title, "very old");
  assert.equal(store.getItem(p.LEGACY_KEYS[p.DECK_KEY]), null);
});

test("another person on the same browser does not see it; the first sees it again (FR-029)", () => {
  store.setItem(p.DECK_KEY, JSON.stringify(deck("dana's")));
  p.setPersistenceOwner("dana");
  assert.equal((p.loadRichDeck() as any)?.title, "dana's");
  p.setPersistenceOwner("alex");
  assert.equal(p.loadRichDeck(), null, "alex sees nothing");
  p.saveRichDeck(deck("alex's") as any);
  p.setPersistenceOwner("dana");
  assert.equal((p.loadRichDeck() as any)?.title, "dana's");
  p.setPersistenceOwner("alex");
  assert.equal((p.loadRichDeck() as any)?.title, "alex's");
});

test("adoption never overwrites a person's own deck", () => {
  store.setItem(`${p.DECK_KEY}:u1`, JSON.stringify(deck("own")));
  store.setItem(p.DECK_KEY, JSON.stringify(deck("stray")));
  p.setPersistenceOwner("u1");
  assert.equal((p.loadRichDeck() as any)?.title, "own");
});

test("working-copy meta is scoped per person and survives a reload (002-workspace)", async () => {
  p.setPersistenceOwner("u1");
  assert.equal(p.loadWorkingCopyMeta(), null);
  p.saveWorkingCopyMeta({ clientRef: "ref-12345678", cause: "created", dirty: true });
  p.updateWorkingCopyMeta({ deckId: "d1", baseRevision: 3 });
  assert.deepEqual(p.loadWorkingCopyMeta(), { clientRef: "ref-12345678", cause: "created", dirty: true, deckId: "d1", baseRevision: 3 });
  assert.ok(store.getItem(`${p.WORKING_KEY}:u1`));
  p.setPersistenceOwner("u2");
  assert.equal(p.loadWorkingCopyMeta(), null, "another person never sees u1's working copy");
  assert.equal(p.updateWorkingCopyMeta({ dirty: false }), null);
  p.setPersistenceOwner("u1");
  assert.equal(p.loadWorkingCopyMeta()?.deckId, "d1");
  p.saveWorkingCopyMeta(null);
  assert.equal(p.loadWorkingCopyMeta(), null);
});
