import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const stats = require("../../../server/admin/stats.cjs");

const PARIS = "Europe/Paris";
const ms = (iso: string) => Date.parse(iso);
const KEYS = [
  "active_people", "sign_ins", "generated", "generation_failures", "failure_rate",
  "ai_failures", "created", "exported", "deleted", "restored", "sign_ins_refused", "access_denied",
];

const empty = () => ({ access: [] as any[], usage: [] as any[], calls: [] as any[] });
const fig = (list: any[], key: string) => list.find((f) => f.key === key);

test("windows of 7, 30 and 90 days start at local midnight; the previous window is adjacent", () => {
  for (const days of [7, 30, 90]) {
    const w = stats.window({ days, timeZone: PARIS, nowMs: ms("2026-11-12T10:00:00Z") });
    assert.equal(w.days, days);
    assert.equal(w.timeZone, PARIS);
    assert.equal(w.dayStarts.length, days);
    assert.equal(w.end, "2026-11-12T23:00:00.000Z", "next Paris midnight (CET, UTC+1)");
    assert.equal(w.dayStarts[days - 1], "2026-11-11T23:00:00.000Z", "today");
    assert.equal(w.start, w.dayStarts[0]);
    const p = stats.previousWindow(w);
    assert.equal(p.end, w.start);
    assert.equal(p.dayStarts.length, days);
  }
  const w7 = stats.window({ days: 7, timeZone: PARIS, nowMs: ms("2026-11-12T10:00:00Z") });
  assert.equal(w7.start, "2026-11-05T23:00:00.000Z");
});

test("daylight saving: the 25-hour day (2026-10-25) and the 23-hour day (2026-03-29) bucket correctly", () => {
  const oct = stats.window({ days: 7, timeZone: PARIS, nowMs: ms("2026-10-26T10:00:00Z") });
  assert.equal(oct.dayStarts[5], "2026-10-24T22:00:00.000Z", "25 Oct starts at 00:00 CEST");
  assert.equal(oct.dayStarts[6], "2026-10-25T23:00:00.000Z", "26 Oct starts at 00:00 CET");
  const rows = empty();
  for (const at of ["2026-10-24T21:30:00Z", "2026-10-24T22:30:00Z", "2026-10-25T22:30:00Z", "2026-10-25T23:30:00Z"]) {
    rows.access.push({ at, type: "sign_in", outcome: "ok", userId: "u1" });
  }
  // 23:30 on the 24th, 00:30 and 23:30 on the 25th, 00:30 on the 26th (local).
  assert.deepEqual(fig(stats.figures(oct, stats.previousWindow(oct), rows, {}), "sign_ins").daily, [0, 0, 0, 0, 1, 2, 1]);

  const mar = stats.window({ days: 7, timeZone: PARIS, nowMs: ms("2026-03-30T10:00:00Z") });
  assert.equal(mar.dayStarts[5], "2026-03-28T23:00:00.000Z");
  assert.equal(mar.dayStarts[6], "2026-03-29T22:00:00.000Z", "a 23-hour day");
  const r2 = empty();
  for (const at of ["2026-03-28T22:30:00Z", "2026-03-29T21:30:00Z", "2026-03-29T22:30:00Z"]) r2.access.push({ at, type: "sign_in", outcome: "ok", userId: "u1" });
  assert.deepEqual(fig(stats.figures(mar, stats.previousWindow(mar), r2, {}), "sign_ins").daily, [0, 0, 0, 0, 1, 1, 1]);
});

test("the time zone decides the day: 02:00 UTC is today in Paris and yesterday in New York", () => {
  const rows = empty();
  rows.access.push({ at: "2026-11-10T02:00:00Z", type: "sign_in", outcome: "ok", userId: "u1" });
  const now = ms("2026-11-12T15:00:00Z");
  const paris = stats.window({ days: 7, timeZone: PARIS, nowMs: now });
  const ny = stats.window({ days: 7, timeZone: "America/New_York", nowMs: now });
  assert.deepEqual(fig(stats.figures(paris, stats.previousWindow(paris), rows, {}), "sign_ins").daily, [0, 0, 0, 0, 1, 0, 0]);
  assert.deepEqual(fig(stats.figures(ny, stats.previousWindow(ny), rows, {}), "sign_ins").daily, [0, 0, 0, 1, 0, 0, 0]);
});

test("the 12 figures, in contract order, from their sources (research R5)", () => {
  const w = stats.window({ days: 7, timeZone: PARIS, nowMs: ms("2026-11-12T10:00:00Z") });
  const prev = stats.previousWindow(w);
  const day = (i: number, h = 10) => new Date(ms(w.dayStarts[i]) + h * 3600000).toISOString();
  const rows = empty();
  const A = (at: string, type: string, outcome = "ok", userId: string | null = "u1") => rows.access.push({ at, type, outcome, userId });
  const U = (at: string, type: string, userId = "u1") => rows.usage.push({ at, type, userId });
  const C = (at: string, kind: string, outcome: string, userId = "u1") => rows.calls.push({ at, kind, outcome, userId });

  A(day(0), "sign_in");
  A(day(1), "sign_in", "ok", "u2");
  A(day(1), "sign_in_refused", "refused", "u3"); // refused sign-in: not active
  A(day(2), "access_denied", "refused", null);
  A(day(2), "access_denied", "refused", "u1");
  U(day(3), "deck_created");
  U(day(3), "deck_imported", "u4");
  U(day(3), "deck_duplicated");
  U(day(4), "deck_deleted");
  U(day(4), "deck_restored");
  U(day(4), "version_restored");
  U(day(4), "deck_purged"); // not on the dashboard
  U(day(5), "deck_generated"); // after the cut-over: calls count instead
  C(day(5), "deck", "succeeded");
  C(day(5), "deck", "succeeded", "u5");
  C(day(5), "deck", "failed");
  C(day(5), "deck", "abandoned"); // not in the failure rate
  C(day(6), "slide", "failed");
  C(day(6), "edit", "failed");
  C(day(6), "interview", "failed");
  C(day(6), "export", "failed"); // an export failure is not an AI failure
  C(day(6), "export", "succeeded");
  // previous window: one sign-in
  A(new Date(ms(prev.dayStarts[3]) + 3600000).toISOString(), "sign_in");
  // outside both windows
  A("2020-01-01T00:00:00Z", "sign_in");

  const f = stats.figures(w, prev, rows, { recordingSince: "2020-01-01T00:00:00Z" });
  assert.deepEqual(f.map((x: any) => x.key), KEYS);
  const v = Object.fromEntries(f.map((x: any) => [x.key, x.value]));
  assert.deepEqual(v, {
    active_people: 4, // u1, u2, u4, u5
    sign_ins: 2,
    generated: 2,
    generation_failures: 1,
    failure_rate: 1 / 3,
    ai_failures: 4,
    created: 3,
    exported: 1,
    deleted: 1,
    restored: 2,
    sign_ins_refused: 1,
    access_denied: 2,
  });
  assert.equal(fig(f, "sign_ins").previous, 1);
  assert.equal(fig(f, "generated").previous, 0);
  assert.deepEqual(fig(f, "sign_ins").daily, [1, 1, 0, 0, 0, 0, 0]);
  assert.deepEqual(fig(f, "failure_rate").daily, [null, null, null, null, null, 1 / 3, null]);
  assert.equal(fig(f, "failure_rate").previous, null, "no deck calls in the previous window");
  assert.deepEqual(fig(f, "active_people").daily, [1, 1, 0, 2, 1, 2, 1]);
  for (const x of f) assert.equal(x.daily.length, 7);
});

test("cut-over: days before recording began count deck_generated; from that day on, succeeded deck calls", () => {
  const w = stats.window({ days: 7, timeZone: PARIS, nowMs: ms("2026-11-12T10:00:00Z") });
  const day = (i: number, h = 10) => new Date(ms(w.dayStarts[i]) + h * 3600000).toISOString();
  const rows = empty();
  for (let i = 0; i < 7; i++) {
    rows.usage.push({ at: day(i), type: "deck_generated", userId: "u1" });
    rows.calls.push({ at: day(i), kind: "deck", outcome: "succeeded", userId: "u1" });
    rows.calls.push({ at: day(i), kind: "deck", outcome: "succeeded", userId: "u1" });
    rows.calls.push({ at: day(i), kind: "export", outcome: "succeeded", userId: "u1" });
    rows.calls.push({ at: day(i), kind: "slide", outcome: "failed", userId: "u1" });
  }
  // Recording began at noon on day 3: days 0–2 are before it; day 3 onwards uses calls.
  const f = stats.figures(w, stats.previousWindow(w), rows, { recordingSince: day(3, 12) });
  assert.deepEqual(fig(f, "generated").daily, [1, 1, 1, 2, 2, 2, 2]);
  assert.equal(fig(f, "generated").value, 11);
  assert.deepEqual(fig(f, "exported").daily, [0, 0, 0, 1, 1, 1, 1]);
  assert.deepEqual(fig(f, "ai_failures").daily, [0, 0, 0, 1, 1, 1, 1]);
  assert.deepEqual(fig(f, "generation_failures").daily, [0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(fig(f, "failure_rate").daily.slice(0, 3), [null, null, null]);
  assert.equal(fig(f, "failure_rate").value, 0);
});

test("no events: every figure is 0 and the failure rate is null", () => {
  const w = stats.window({ days: 30, timeZone: PARIS, nowMs: ms("2026-11-12T10:00:00Z") });
  const f = stats.figures(w, stats.previousWindow(w), empty(), { recordingSince: null });
  for (const x of f) {
    if (x.key === "failure_rate") {
      assert.equal(x.value, null);
      assert.ok(x.daily.every((d: any) => d === null));
    } else {
      assert.equal(x.value, 0, x.key);
      assert.equal(x.previous, 0);
      assert.ok(x.daily.every((d: any) => d === 0));
    }
  }
});
