import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";

/** Minimal in-memory localStorage so persistence.ts runs under node --test. */
class MemoryStorage {
  map = new Map<string, string>();
  getItem(k: string) { return this.map.has(k) ? this.map.get(k)! : null; }
  setItem(k: string, v: string) { this.map.set(k, String(v)); }
  removeItem(k: string) { this.map.delete(k); }
  clear() { this.map.clear(); }
}
const store = new MemoryStorage();
Object.defineProperty(globalThis, "localStorage", { value: store, configurable: true, writable: true });

const { loadRichDeck, saveRichDeck, loadSavedBrief, saveBrief, DECK_KEY, BRIEF_KEY, LEGACY_KEYS } = await import("../persistence.ts");

const deck = (title: string) => ({ templateId: "executive", title, slides: [{ id: "s1", status: "done" }] });
const brief = (idea: string) => ({ context: "c", idea, story: "s" });

beforeEach(() => store.clear());

test("storage keys use the StoryMotion name", () => {
  assert.equal(DECK_KEY, "storymotion.richdeck.v1");
  assert.equal(BRIEF_KEY, "storymotion.brief.v1");
});

test("a deck saved before the rename is migrated on first load", () => {
  store.setItem(LEGACY_KEYS[DECK_KEY], JSON.stringify(deck("old")));
  assert.equal((loadRichDeck() as any)?.title, "old");
  assert.ok(store.getItem(DECK_KEY), "copied to the new key");
  assert.equal(store.getItem(LEGACY_KEYS[DECK_KEY]), null, "legacy key removed");
  assert.equal((loadRichDeck() as any)?.title, "old", "still loads after migration");
});

test("the new key wins over a leftover legacy key", () => {
  store.setItem(DECK_KEY, JSON.stringify(deck("new")));
  store.setItem(LEGACY_KEYS[DECK_KEY], JSON.stringify(deck("old")));
  assert.equal((loadRichDeck() as any)?.title, "new");
});

test("clearing the deck also clears the legacy copy, so it cannot come back", () => {
  store.setItem(LEGACY_KEYS[DECK_KEY], JSON.stringify(deck("old")));
  saveRichDeck(null);
  assert.equal(loadRichDeck(), null);
});

test("a brief saved before the rename is migrated; saving drops the legacy copy", () => {
  store.setItem(LEGACY_KEYS[BRIEF_KEY], JSON.stringify(brief("old idea")));
  assert.equal(loadSavedBrief()?.idea, "old idea");
  assert.equal(store.getItem(LEGACY_KEYS[BRIEF_KEY]), null);
  store.setItem(LEGACY_KEYS[BRIEF_KEY], JSON.stringify(brief("stale")));
  saveBrief(brief("new idea"));
  assert.equal(store.getItem(LEGACY_KEYS[BRIEF_KEY]), null);
  assert.equal(loadSavedBrief()?.idea, "new idea");
});
