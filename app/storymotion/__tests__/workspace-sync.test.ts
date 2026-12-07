import assert from "node:assert/strict";
import test from "node:test";
import { createSyncer, type Checkpoint, type SyncState } from "../workspace/sync.ts";

/** Fake clock + timers; `advance(ms)` runs due timers in order. */
function harness(persistImpl?: (cp: Checkpoint | undefined, n: number) => Promise<any>) {
  let now = 0;
  let nextId = 1;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const calls: (Checkpoint | undefined)[] = [];
  const states: SyncState[] = [];
  const pending: { resolve: (v?: any) => void; reject: (e: any) => void }[] = [];
  const syncer = createSyncer({
    now: () => now,
    setTimer: (fn, ms) => {
      const id = nextId++;
      timers.set(id, { at: now + ms, fn });
      return id;
    },
    clearTimer: (id) => void timers.delete(id as number),
    persist: (cp) => {
      calls.push(cp);
      if (persistImpl) return persistImpl(cp, calls.length);
      return new Promise((resolve, reject) => pending.push({ resolve, reject }));
    },
    onChange: (s) => states.push(s),
  });
  const tick = () => new Promise((r) => setImmediate(r));
  async function advance(ms: number) {
    const end = now + ms;
    for (;;) {
      const due = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      timers.delete(due[0]);
      now = due[1].at;
      due[1].fn();
      await tick();
    }
    now = end;
    await tick();
  }
  return { syncer, calls, states, pending, advance, tick, timers, get now() { return now; } };
}

const ok = async () => ({});
const fail = (status: number, extra = {}) => Object.assign(new Error(`http ${status}`), { status, ...extra });

test("saves 1.5 s after the last change", async () => {
  const h = harness(ok);
  h.syncer.change();
  await h.advance(1000);
  h.syncer.change();
  await h.advance(1400);
  assert.equal(h.calls.length, 0, "still debouncing");
  await h.advance(100);
  assert.equal(h.calls.length, 1);
  assert.equal(h.syncer.state.status, "saved");
  assert.equal(h.syncer.state.dirty, false);
  assert.equal(h.syncer.state.savedAt, 2500);
});

test("continuous changes still save at most 5 s after the first unsaved change", async () => {
  const h = harness(ok);
  for (let i = 0; i < 10; i++) {
    h.syncer.change();
    await h.advance(1000);
  }
  assert.ok(h.calls.length >= 2, `expected periodic saves during a stream, got ${h.calls.length}`);
  assert.equal(h.calls.length <= 3, true);
});

test("one save in flight; a change during the save triggers another", async () => {
  const h = harness();
  h.syncer.change();
  await h.advance(1500);
  assert.equal(h.calls.length, 1);
  assert.equal(h.syncer.state.status, "saving");
  h.syncer.change();
  await h.advance(5000);
  assert.equal(h.calls.length, 1, "no second save while the first is running");
  h.pending[0].resolve();
  await h.tick();
  assert.equal(h.syncer.state.dirty, true, "the change during the save is not saved yet");
  await h.advance(1500);
  assert.equal(h.calls.length, 2);
  h.pending[1].resolve();
  await h.tick();
  assert.equal(h.syncer.state.dirty, false);
  assert.equal(h.syncer.state.status, "saved");
});

test("network/server failures retry with backoff and stay dirty", async () => {
  let n = 0;
  const h = harness(async () => {
    n++;
    if (n <= 2) throw fail(n === 1 ? 0 : 502);
    return {};
  });
  h.syncer.change();
  await h.advance(1500);
  assert.equal(h.syncer.state.status, "retrying");
  assert.equal(h.syncer.state.dirty, true);
  await h.advance(2000);
  assert.equal(h.calls.length, 2);
  assert.equal(h.syncer.state.status, "retrying");
  await h.advance(4000);
  assert.equal(h.calls.length, 3);
  assert.equal(h.syncer.state.status, "saved");
  assert.equal(h.syncer.state.dirty, false);
});

test("409 → conflict: no automatic overwrite until resumed", async () => {
  const h = harness(async (_cp, n) => {
    if (n === 1) throw fail(409, { revision: 7 });
    return {};
  });
  h.syncer.change();
  await h.advance(1500);
  assert.equal(h.syncer.state.status, "conflict");
  assert.equal(h.syncer.state.conflictRevision, 7);
  h.syncer.change();
  await h.advance(60000);
  assert.equal(h.calls.length, 1, "kept retrying a refused save");
  h.syncer.resume();
  await h.advance(1500);
  assert.equal(h.calls.length, 2);
  assert.equal(h.syncer.state.status, "saved");
});

test("410 → deleted and 404 → unavailable stop saving (never create a deck)", async () => {
  for (const [status, expected] of [
    [410, "deleted"],
    [404, "unavailable"],
  ] as const) {
    const h = harness(async () => {
      throw fail(status);
    });
    h.syncer.change();
    await h.advance(1500);
    assert.equal(h.syncer.state.status, expected);
    await h.advance(60000);
    assert.equal(h.calls.length, 1);
    assert.equal(h.syncer.state.dirty, true, "changes are kept (working copy) for the person to decide");
  }
});

test("a picture too large is a warning; the rest of the deck is saved", async () => {
  const h = harness(async () => ({ warning: "A picture is too large to save." }));
  h.syncer.change();
  await h.advance(1500);
  assert.equal(h.syncer.state.status, "saved");
  assert.equal(h.syncer.state.warning, "A picture is too large to save.");
});

test("flush saves now with the checkpoint; the checkpoint survives a failed attempt", async () => {
  let n = 0;
  const h = harness(async () => {
    if (++n === 1) throw fail(502);
    return {};
  });
  h.syncer.change();
  await h.syncer.flush("generated");
  assert.deepEqual(h.calls, ["generated"]);
  await h.advance(2000);
  assert.deepEqual(h.calls, ["generated", "generated"]);
  assert.equal(h.syncer.state.status, "saved");
  // Nothing dirty and no checkpoint: flush does nothing.
  await h.syncer.flush();
  assert.equal(h.calls.length, 2);
});

test("markDirty saves a restored working copy; dispose stops everything", async () => {
  const h = harness(ok);
  h.syncer.markDirty();
  await h.advance(1500);
  assert.equal(h.calls.length, 1);
  h.syncer.dispose();
  h.syncer.change();
  await h.advance(10000);
  assert.equal(h.calls.length, 1);
});
