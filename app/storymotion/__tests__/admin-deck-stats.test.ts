import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { startApp } from "./helpers/auth-harness.ts";
import { deckContent, stored } from "./helpers/workspace-fixtures.ts";
import { changeText, formatDuration, formatHours, niceTicks, validMinutes } from "../admin/deck-format.ts";
import { OTHER_COLOR, SLOT_COLORS, donutDashes, donutGroups, percentages, slotAttr } from "../admin/deck-charts.ts";

// Back-office Decks tab: generated decks, slides, estimated time saved, by template and person.
const require = createRequire(import.meta.url);
const stats = require("../../../server/admin/stats.cjs");
const ds = require("../../../server/admin/deck-stats.cjs");

const PARIS = "Europe/Paris";
/** Noon (Paris, CET) `back` days before 2030-03-12. */
const day = (back: number, hour = 12) => new Date(Date.parse("2030-03-12T00:00:00Z") - back * 86400000 + (hour - 1) * 3600000).toISOString();
const NOW = Date.parse("2030-03-12T09:00:00Z");
const value = (r: any, key: string) => r.figures.find((f: any) => f.key === key);

test("deck stats: figures, previous period and daily values match hand counts", () => {
  const current = stats.window({ days: 7, timeZone: PARIS, nowMs: NOW });
  const previous = stats.previousWindow(current);
  const rows = {
    generated: [
      { at: day(0), userId: "u1", slideCount: 10, keptCount: 2, templateId: "executive" }, // 8 AI slides
      { at: day(0), userId: "u2", slideCount: 6, keptCount: 0, templateId: "executive" },
      { at: day(3), userId: "u1", slideCount: 4, keptCount: 0, templateId: "tpl_cap" },
      { at: day(9), userId: "u1", slideCount: 5, keptCount: 0, templateId: "executive" }, // previous window
      { at: day(30), userId: "u1", slideCount: 99, keptCount: 0, templateId: "executive" }, // outside both
    ],
    imported: [{ at: day(1), userId: "u1" }, { at: day(8), userId: "u2" }],
    deckCalls: [
      { at: day(0), outcome: "succeeded", durationMs: 60000 },
      { at: day(0), outcome: "succeeded", durationMs: 120000 },
      { at: day(3), outcome: "succeeded", durationMs: 300000 },
      { at: day(3), outcome: "failed", durationMs: 999000 },
    ],
    exports: [{ at: day(2), mode: "editable" }, { at: day(2), mode: "pixel" }],
  };
  const names = new Map([["executive", "Executive"], ["tpl_cap", "Capgemini"]]);
  const r = ds.deckStats(current, previous, rows, {
    minutesPerSlide: 30,
    templateName: (id: string) => names.get(id) || null,
    people: (ids: string[]) => new Map(ids.map((id) => [id, { id, displayName: id.toUpperCase(), email: `${id}@example.test` }])),
    colorOrder: ["tpl_cap", "executive"], // all-time order: tpl_cap keeps slot 0 though executive leads this week
  });
  assert.deepEqual(r.figures.map((f: any) => f.key), ds.DECK_FIGURE_KEYS);
  assert.equal(r.minutesPerSlide, 30);
  const v = Object.fromEntries(r.figures.map((f: any) => [f.key, f.value]));
  assert.deepEqual(v, {
    hours_saved: 9, // 18 slides × 30 min
    decks_generated: 3,
    slides_generated: 18, // the kept original slides do not count
    slides_per_deck: 6,
    generation_seconds: 120, // median of the succeeded requests
    people_generating: 2,
    slides_kept: 2,
    decks_imported: 1,
    pptx_exports: 2,
  });
  const p = Object.fromEntries(r.figures.map((f: any) => [f.key, f.previous]));
  assert.deepEqual([p.decks_generated, p.slides_generated, p.hours_saved, p.decks_imported, p.generation_seconds, p.slides_per_deck], [1, 5, 2.5, 1, null, 5]);
  assert.deepEqual(value(r, "slides_generated").daily, [0, 0, 0, 4, 0, 0, 14]);
  assert.deepEqual(value(r, "hours_saved").daily, [0, 0, 0, 2, 0, 0, 7]);
  assert.deepEqual(value(r, "slides_per_deck").daily, [null, null, null, 4, null, null, 7]);
  assert.deepEqual(value(r, "generation_seconds").daily, [null, null, null, 300, null, null, 90]);
  assert.deepEqual(value(r, "people_generating").daily, [0, 0, 0, 1, 0, 0, 2]);

  assert.deepEqual(r.templates, [
    { id: "executive", name: "Executive", decks: 2, slides: 14, previousDecks: 1, slot: 1 },
    { id: "tpl_cap", name: "Capgemini", decks: 1, slides: 4, previousDecks: 0, slot: 0 },
  ]);
  // Slides per day in each colour group, in slot order: the stacked columns.
  assert.deepEqual(r.series, [
    { key: "t0", slot: 0, templateId: "tpl_cap", name: "Capgemini", slides: 4, daily: [0, 0, 0, 4, 0, 0, 0] },
    { key: "t1", slot: 1, templateId: "executive", name: "Executive", slides: 14, daily: [0, 0, 0, 0, 0, 0, 14] },
  ]);
  assert.deepEqual(r.people.map((x: any) => [x.displayName, x.decks, x.slides, x.hoursSaved]), [["U1", 2, 12, 6], ["U2", 1, 6, 3]]);
  assert.deepEqual(r.people[0].byTemplate, [{ key: "t0", slot: 0, slides: 4 }, { key: "t1", slot: 1, slides: 8 }], "each person's slides per template, slot order");
});

test("deck stats: an empty period, unknown templates and people, many templates folded", () => {
  const current = stats.window({ days: 30, timeZone: PARIS, nowMs: NOW });
  const empty = ds.deckStats(current, stats.previousWindow(current), { generated: [], imported: [], deckCalls: [], exports: [] });
  assert.equal(value(empty, "decks_generated").value, 0);
  assert.equal(value(empty, "hours_saved").value, 0);
  assert.equal(value(empty, "slides_per_deck").value, null, "no decks: no average");
  assert.equal(value(empty, "generation_seconds").value, null);
  assert.deepEqual([empty.templates, empty.people, empty.minutesPerSlide], [[], [], 20]);

  const generated = Array.from({ length: 10 }, (_, i) => ({ at: day(1), userId: i < 9 ? "gone" : null, slideCount: 10 - i, keptCount: 0, templateId: i === 9 ? null : `t${i}` }));
  const r = ds.deckStats(current, stats.previousWindow(current), { generated });
  assert.equal(r.templates.length, 8, "seven templates and one row for the rest");
  assert.deepEqual(r.templates[7], { id: null, name: "3 other templates", decks: 3, slides: 6, previousDecks: 0, slot: null, other: true });
  assert.equal(r.templates[0].name, "t0", "no name known: the id");
  assert.deepEqual(r.people, [{ id: "gone", displayName: "Unknown person", email: null, decks: 9, slides: 54, hoursSaved: 18, byTemplate: [{ key: "other", slot: null, slides: 54 }] }]);
  assert.deepEqual(r.series.map((x: any) => [x.key, x.name, x.slides]), [["other", "Other templates", 55]], "no colour order: every template is other");
  // Only the five most used templates have a colour; the sixth is "other".
  const six = ds.deckStats(current, stats.previousWindow(current), { generated }, { colorOrder: ["t0", "t1", "t2", "t3", "t4", "t5"] });
  assert.deepEqual(six.series.map((x: any) => x.key), ["t0", "t1", "t2", "t3", "t4", "other"]);
  assert.equal(ds.COLOR_SLOTS, 5);
  // A template with a colour keeps its own row even when it ranks low in the period.
  const late = ds.deckStats(current, stats.previousWindow(current), { generated }, { colorOrder: ["t8"] });
  assert.deepEqual(late.templates.map((x: any) => [x.name, x.slot]), [["t0", null], ["t1", null], ["t2", null], ["t3", null], ["t4", null], ["t5", null], ["t8", 0], ["3 other templates", null]]);
  const unknown = ds.deckStats(current, stats.previousWindow(current), { generated: [{ at: day(1), userId: null, slideCount: 3, keptCount: 0, templateId: null }] });
  assert.equal(unknown.templates[0].name, "Unknown template");
});

test("minutes per slide: whole minutes from 1 to 240, 20 by default", () => {
  assert.equal(ds.parseMinutesPerSlide(null), 20);
  assert.equal(ds.parseMinutesPerSlide(""), 20);
  assert.equal(ds.parseMinutesPerSlide("45"), 45);
  for (const bad of ["0", "241", "12.5", "-3", "abc"]) assert.equal(ds.parseMinutesPerSlide(bad), null, bad);
});

test("GET /api/admin/deck-stats: figures, templates, people and all-time totals; admins only", async () => {
  const h = await startApp({ STORYMOTION_TIME_ZONE: PARIS });
  try {
    h.clock.now = NOW;
    const user = await h.signInAs("dev-user");
    const admin = await h.signInAs("dev-admin");
    const userId = user.json.user.id;
    // A deck saved before 012 put the template in the event: the deck's own template is used.
    const { summary } = h.store.decks.create(userId, { clientRef: "r1", cause: "created", at: day(2), ...stored(deckContent("Q1", 6)) });
    h.store.usage.record({ type: "deck_generated", userId, deckId: summary.id, detail: { slideCount: 6, keptCount: 0, bytes: 10 }, at: day(2) });
    h.store.usage.record({ type: "deck_generated", userId, deckId: null, detail: { slideCount: 9, keptCount: 3, bytes: 10, templateId: "technical" }, at: day(1) });
    h.store.usage.record({ type: "deck_generated", userId, deckId: null, detail: { slideCount: 4, keptCount: 0, bytes: 10, templateId: "executive" }, at: day(60) });
    h.store.usage.record({ type: "deck_imported", userId, detail: { slideCount: 12 }, at: day(1) });
    h.store.activity.record({ userId, kind: "deck", outcome: "succeeded", durationMs: 90000, slideCount: 6, at: day(2) });
    h.store.activity.record({ userId, kind: "export", outcome: "succeeded", durationMs: 5, slideCount: 6, exportMode: "editable", at: day(1) });

    const get = (q: string, cookie = admin.cookie) => h.request("GET", `/api/admin/deck-stats${q}`, { cookie });
    const r = await get("?days=7&minutesPerSlide=30");
    assert.equal(r.status, 200);
    assert.deepEqual([r.json.days, r.json.timeZone, r.json.dayStarts.length, r.json.minutesPerSlide], [7, PARIS, 7, 30]);
    const v = Object.fromEntries(r.json.figures.map((f: any) => [f.key, f.value]));
    assert.deepEqual(
      [v.decks_generated, v.slides_generated, v.slides_kept, v.hours_saved, v.generation_seconds, v.decks_imported, v.pptx_exports, v.people_generating],
      [2, 12, 3, 6, 90, 1, 1, 1],
    );
    assert.deepEqual(r.json.templates.map((t: any) => [t.name, t.decks, t.slides]), [["Executive", 1, 6], ["Technical", 1, 6]], "a tie: by name");
    // Colours follow all-time use: executive (2 decks so far) first, then technical.
    assert.deepEqual(r.json.templates.map((t: any) => [t.name, t.slot, t.previousDecks]), [["Executive", 0, 0], ["Technical", 1, 0]]);
    assert.deepEqual(r.json.series.map((x: any) => [x.key, x.name, x.slides]), [["t0", "Executive", 6], ["t1", "Technical", 6]]);
    assert.deepEqual(r.json.people.map((p: any) => [p.displayName, p.decks, p.slides, p.hoursSaved]), [["Dana Developer", 2, 12, 6]]);
    assert.equal(r.json.allTime.decks, 3);
    assert.equal(r.json.allTime.slides, 16);
    assert.equal(r.json.allTime.hoursSaved, 8);
    assert.equal(r.json.allTime.since, day(60));
    assert.ok(!JSON.stringify(r.json).includes(summary.id), "no deck id in the answer");
    assert.ok(!JSON.stringify(r.json).includes("Q1"), "no deck title in the answer");

    assert.equal((await get("")).json.minutesPerSlide, 20, "defaults: 30 days, 20 minutes");
    assert.equal((await get("")).json.days, 30);
    assert.deepEqual([(await get("?minutesPerSlide=0")).status, (await get("?minutesPerSlide=0")).json.error], [400, "invalid_minutes"]);
    assert.deepEqual([(await get("?days=14")).status, (await get("?days=14")).json.error], [400, "invalid_days"]);
    const again = await h.signInAs("dev-user");
    assert.equal((await get("", again.cookie)).status, 403);
  } finally {
    await h.close();
  }
});

test("Decks tab formatting: durations, hours, changes and axis ticks", () => {
  assert.deepEqual([formatDuration(45), formatDuration(120), formatDuration(150), formatDuration(-65)], ["45 s", "2 min", "2 min 30 s", "1 min 5 s"]);
  assert.deepEqual([formatHours(0), formatHours(0.5), formatHours(12.5), formatHours(1240)], ["≈ 0 h", "≈ 30 min", "≈ 12.5 h", "≈ 1,240 h"]);
  const f = (key: string, value: number | null, previous: number | null) => ({ key, value, previous, daily: [] }) as any;
  assert.equal(changeText(f("decks_generated", 8, 5)), "+3 vs previous");
  assert.equal(changeText(f("hours_saved", 10, 22.5)), "−12.5 h vs previous");
  assert.equal(changeText(f("generation_seconds", 150, 165)), "−15 s vs previous");
  assert.equal(changeText(f("hours_saved", 1280, 81.5)), "+1,199 h vs previous", "no decimals past 100 h");
  assert.equal(changeText(f("slides_per_deck", 6, 6)), "±0 vs previous");
  assert.equal(changeText(f("slides_per_deck", null, 6)), "no previous data");
  assert.deepEqual(niceTicks(0), [0, 1]);
  assert.deepEqual(niceTicks(3), [0, 1, 2, 3]);
  assert.deepEqual(niceTicks(7), [0, 2, 4, 6, 8]);
  assert.deepEqual(niceTicks(10), [0, 5, 10]);
  assert.deepEqual(niceTicks(30), [0, 10, 20, 30]);
  assert.deepEqual(niceTicks(130), [0, 50, 100, 150]);
  assert.deepEqual([validMinutes(20), validMinutes(0), validMinutes(241), validMinutes(2.5)], [true, false, false, false]);
});

test("Decks tab charts: colour slots, shares that add up to 100, donut segments and groups", () => {
  assert.equal(SLOT_COLORS.length, 5);
  assert.ok(!(SLOT_COLORS as readonly string[]).includes(OTHER_COLOR));
  assert.deepEqual([slotAttr(0), slotAttr(4), slotAttr(null), slotAttr(5), slotAttr(undefined)], ["0", "4", "x", "x", "x"]);

  assert.deepEqual(percentages([5, 3]), [63, 37]);
  assert.deepEqual(percentages([1, 1, 1]), [34, 33, 33], "remainders go to the first of equals");
  assert.deepEqual(percentages([0, 0]), [0, 0]);
  for (const v of [[7, 2, 1], [13, 13, 13, 1], [99, 1, 0]]) assert.equal(percentages(v).reduce((a, b) => a + b, 0), 100);

  const segs = donutDashes([3, 1], 100, 2);
  assert.deepEqual(segs, [{ length: 73, offset: -0 }, { length: 23, offset: -75 }], "each share less the gap, placed clockwise");
  assert.deepEqual(donutDashes([4, 0], 100, 2), [{ length: 100, offset: -0 }, { length: 0, offset: -100 }], "one segment closes the ring");
  assert.equal(donutDashes([1000, 1], 100, 2)[1].length, 0.6, "a sliver stays visible");

  const groups = donutGroups([
    { id: "a", name: "A", decks: 2, slot: 1 },
    { id: "b", name: "B", decks: 5, slot: 0 },
    { id: "c", name: "C", decks: 1, slot: null },
    { id: null, name: "2 other templates", decks: 3, slot: null, other: true },
  ]);
  assert.deepEqual(groups.map((g) => [g.key, g.name, g.decks]), [["t0", "B", 5], ["t1", "A", 2], ["other", "Other templates", 4]], "most first, the greys merged and last");
  assert.deepEqual(donutGroups([{ id: "c", name: "C", decks: 1, slot: null }]).map((g) => g.name), ["C"], "a lone grey template keeps its name");
});
