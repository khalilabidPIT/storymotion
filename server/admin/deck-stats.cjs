/**
 * Generated-deck statistics for the back-office Decks tab: what StoryMotion produced in a period
 * and an estimate of the time it saved. Pure functions, no I/O; windows and day buckets come
 * from ./stats.cjs (local days in the configured time zone).
 *
 *   deckStats(current, previous, rows, { minutesPerSlide, templateName, people })
 *     → { minutesPerSlide, figures: [{ key, value, previous, daily }], templates: [...], series: [...], people: [...] }
 *
 * `rows` is store.admin.deckRows() over both windows:
 *   generated: [{ at, userId, slideCount, keptCount, templateId }]   one per generated deck
 *   imported:  [{ at, userId }]                                      PowerPoints brought in
 *   deckCalls: [{ at, outcome, durationMs }]                         deck generation requests
 *   exports:   [{ at, mode }]                                        PowerPoint files made
 *
 * Definitions:
 * - A slide "generated" is one the AI made: a generated deck's slides minus the original slides
 *   it kept as they were (007, keep original slides).
 * - Time saved is an estimate: generated slides × the minutes it takes to make one slide by hand.
 *   The minutes are an assumption the admin sets (default 20); it is returned with the figures.
 * - Generation time is the median length of the deck requests that succeeded, in seconds.
 */
const { dayIndex } = require("./stats.cjs");

const DEFAULT_MINUTES_PER_SLIDE = 20;
const MINUTES_PER_SLIDE = { min: 1, max: 240 };
const TOP_TEMPLATES = 8;
const TOP_PEOPLE = 10;

const DECK_FIGURE_KEYS = [
  "hours_saved",
  "decks_generated",
  "slides_generated",
  "slides_per_deck",
  "generation_seconds",
  "people_generating",
  "slides_kept",
  "decks_imported",
  "pptx_exports",
];

const sum = (a) => a.reduce((s, x) => s + x, 0);
const round1 = (v) => Math.round(v * 10) / 10;
const aiSlides = (g) => Math.max(0, (g.slideCount || 0) - (g.keptCount || 0));
const hoursFor = (slides, minutesPerSlide) => round1((slides * minutesPerSlide) / 60);

function median(values) {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** The day of `at` in window `w` (-1 outside). */
function bucketer(w) {
  const starts = w.dayStarts.map(Date.parse);
  const end = Date.parse(w.end);
  return (at) => dayIndex(Date.parse(at), starts, end);
}

/** The nine figures of one window, in DECK_FIGURE_KEYS order. */
function tally(w, rows, minutesPerSlide) {
  const day = bucketer(w);
  const n = w.dayStarts.length;
  const zeros = () => new Array(n).fill(0);
  const decks = zeros();
  const slides = zeros();
  const kept = zeros();
  const imported = zeros();
  const exported = zeros();
  const peopleDay = Array.from({ length: n }, () => new Set());
  const people = new Set();
  const timesDay = Array.from({ length: n }, () => []);
  const times = [];

  for (const g of rows.generated || []) {
    const i = day(g.at);
    if (i < 0) continue;
    decks[i]++;
    slides[i] += aiSlides(g);
    kept[i] += g.keptCount || 0;
    if (g.userId) {
      peopleDay[i].add(g.userId);
      people.add(g.userId);
    }
  }
  for (const e of rows.imported || []) {
    const i = day(e.at);
    if (i >= 0) imported[i]++;
  }
  for (const c of rows.deckCalls || []) {
    if (c.outcome !== "succeeded") continue;
    const i = day(c.at);
    if (i < 0) continue;
    timesDay[i].push(c.durationMs);
    times.push(c.durationMs);
  }
  for (const x of rows.exports || []) {
    const i = day(x.at);
    if (i >= 0) exported[i]++;
  }

  const seconds = (list) => (list.length ? Math.round(median(list) / 1000) : null);
  const perDeck = (s, d) => (d > 0 ? round1(s / d) : null);
  const totalDecks = sum(decks);
  const totalSlides = sum(slides);
  return [
    { key: "hours_saved", value: hoursFor(totalSlides, minutesPerSlide), daily: slides.map((s) => hoursFor(s, minutesPerSlide)) },
    { key: "decks_generated", value: totalDecks, daily: decks },
    { key: "slides_generated", value: totalSlides, daily: slides },
    { key: "slides_per_deck", value: perDeck(totalSlides, totalDecks), daily: slides.map((s, i) => perDeck(s, decks[i])) },
    { key: "generation_seconds", value: seconds(times), daily: timesDay.map(seconds) },
    { key: "people_generating", value: people.size, daily: peopleDay.map((s) => s.size) },
    { key: "slides_kept", value: sum(kept), daily: kept },
    { key: "decks_imported", value: sum(imported), daily: imported },
    { key: "pptx_exports", value: sum(exported), daily: exported },
  ];
}

/**
 * Template colours: the five templates most used so far (all time, not this period) each keep one
 * colour slot (0–4) in every chart and every period, so a template never changes colour when the
 * period does; any other template is drawn as "other". → id → slot
 */
const COLOR_SLOTS = 5;
function slotsOf(colorOrder) {
  const slots = new Map();
  (colorOrder || []).slice(0, COLOR_SLOTS).forEach((id, i) => slots.set(id, i));
  return slots;
}
const slotOf = (slots, id) => (slots.has(id) ? slots.get(id) : null);
/** Colour groups in drawing order: the slots, then "other". */
const groupOrder = (a, b) => (a.slot ?? COLOR_SLOTS) - (b.slot ?? COLOR_SLOTS);

/**
 * Generated decks per template, most decks first, with the decks of the previous period; past
 * `limit`, the rest as one "other" row.
 */
function byTemplate(generated, previousGenerated, templateName, slots, limit = TOP_TEMPLATES) {
  const groups = new Map();
  const row = (id) => groups.get(id) || groups.set(id, { id, decks: 0, slides: 0, previousDecks: 0 }).get(id);
  for (const g of generated) {
    const r = row(g.templateId || null);
    r.decks++;
    r.slides += aiSlides(g);
  }
  for (const g of previousGenerated) {
    const id = g.templateId || null;
    if (groups.has(id)) groups.get(id).previousDecks++;
  }
  const rows = [...groups.values()]
    .map((r) => ({ ...r, name: r.id ? templateName(r.id) || r.id : "Unknown template", slot: slotOf(slots, r.id) }))
    .sort((a, b) => b.decks - a.decks || b.slides - a.slides || a.name.localeCompare(b.name));
  if (rows.length <= limit) return rows;
  // A template with a colour keeps its own row (its colour is in the other charts); the most-used
  // of the rest fill the remaining rows, and the others are folded into one.
  const keep = new Set(rows.filter((r) => r.slot !== null));
  for (const r of rows) if (keep.size < limit - 1) keep.add(r);
  const rest = rows.filter((r) => !keep.has(r));
  return [
    ...rows.filter((r) => keep.has(r)),
    {
      id: null,
      name: `${rest.length} other templates`,
      decks: sum(rest.map((r) => r.decks)),
      slides: sum(rest.map((r) => r.slides)),
      previousDecks: sum(rest.map((r) => r.previousDecks)),
      slot: null,
      other: true,
    },
  ];
}

/** Slides generated per day in each colour group (a slotted template, or "other"), drawing order. */
function seriesByTemplate(w, generated, templateName, slots) {
  const day = bucketer(w);
  const n = w.dayStarts.length;
  const groups = new Map();
  for (const g of generated) {
    const i = day(g.at);
    if (i < 0) continue;
    const slot = slotOf(slots, g.templateId || null);
    const key = slot === null ? "other" : `t${slot}`;
    if (!groups.has(key)) {
      const id = slot === null ? null : g.templateId;
      groups.set(key, { key, slot, templateId: id, name: id ? templateName(id) || id : "Other templates", slides: 0, daily: new Array(n).fill(0) });
    }
    const s = groups.get(key);
    s.slides += aiSlides(g);
    s.daily[i] += aiSlides(g);
  }
  return [...groups.values()].filter((s) => s.slides > 0).sort(groupOrder);
}

/** The people who generated the most slides, with their decks, time saved and slides per colour group. */
function byPerson(generated, people, minutesPerSlide, slots, limit = TOP_PEOPLE) {
  const groups = new Map();
  for (const g of generated) {
    if (!g.userId) continue;
    const row = groups.get(g.userId) || { decks: 0, slides: 0, mix: new Map() };
    row.decks++;
    row.slides += aiSlides(g);
    const slot = slotOf(slots, g.templateId || null);
    const key = slot === null ? "other" : `t${slot}`;
    const part = row.mix.get(key) || { key, slot, slides: 0 };
    part.slides += aiSlides(g);
    row.mix.set(key, part);
    groups.set(g.userId, row);
  }
  const top = [...groups].sort((a, b) => b[1].slides - a[1].slides || b[1].decks - a[1].decks || (a[0] < b[0] ? -1 : 1)).slice(0, limit);
  const refs = people(top.map(([id]) => id));
  return top.map(([id, r]) => {
    const ref = refs.get(id);
    return {
      id,
      displayName: ref ? ref.displayName : "Unknown person",
      email: ref ? ref.email : null,
      decks: r.decks,
      slides: r.slides,
      hoursSaved: hoursFor(r.slides, minutesPerSlide),
      byTemplate: [...r.mix.values()].filter((m) => m.slides > 0).sort(groupOrder),
    };
  });
}

function deckStats(current, previous, rows, { minutesPerSlide = DEFAULT_MINUTES_PER_SLIDE, templateName = () => null, people = () => new Map(), colorOrder = [] } = {}) {
  const now = tally(current, rows, minutesPerSlide);
  const before = tally(previous, rows, minutesPerSlide);
  const inCurrent = bucketer(current);
  const inPrevious = bucketer(previous);
  const generated = rows.generated || [];
  const thisPeriod = generated.filter((g) => inCurrent(g.at) >= 0);
  const lastPeriod = generated.filter((g) => inPrevious(g.at) >= 0);
  const slots = slotsOf(colorOrder);
  return {
    minutesPerSlide,
    figures: now.map((f, i) => ({ key: f.key, value: f.value, previous: before[i].value, daily: f.daily })),
    templates: byTemplate(thisPeriod, lastPeriod, templateName, slots),
    series: seriesByTemplate(current, thisPeriod, templateName, slots),
    people: byPerson(thisPeriod, people, minutesPerSlide, slots),
  };
}

/** `minutesPerSlide` query value: a whole number of minutes, 1–240 (default 20); null when invalid. */
function parseMinutesPerSlide(raw) {
  if (raw === null || raw === undefined || raw === "") return DEFAULT_MINUTES_PER_SLIDE;
  const n = Number(raw);
  return Number.isInteger(n) && n >= MINUTES_PER_SLIDE.min && n <= MINUTES_PER_SLIDE.max ? n : null;
}

module.exports = { deckStats, parseMinutesPerSlide, hoursFor, DECK_FIGURE_KEYS, DEFAULT_MINUTES_PER_SLIDE, MINUTES_PER_SLIDE, COLOR_SLOTS };
