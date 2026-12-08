/**
 * Dashboard statistics (004-admin, research R5/R6). Pure functions, no I/O.
 *
 *   window({ days, timeZone, nowMs })   → { days, timeZone, start, end, dayStarts }
 *   previousWindow(w)                    → the `days` days just before w
 *   figures(w, previous, rows, { recordingSince }) → 12 figures in contract order
 *
 * Days start at local midnight in `timeZone` (a day may be 23 or 25 hours long around
 * daylight-saving changes). `rows` = { access, usage, calls } as returned by
 * store.admin.eventTimes, covering both windows; events are bucketed by binary search.
 */

const HOUR = 3600000;

const formatters = new Map();
function formatter(timeZone) {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
      hourCycle: "h23",
    });
    formatters.set(timeZone, f);
  }
  return f;
}

/** The local wall-clock fields of instant `ms` in `timeZone`. */
function localParts(ms, timeZone) {
  const out = {};
  for (const p of formatter(timeZone).formatToParts(new Date(ms))) if (p.type !== "literal") out[p.type] = Number(p.value);
  return out;
}

/** Offset of `timeZone` from UTC at instant `ms`, in ms (Paris in winter: +1 h). */
function offsetAt(ms, timeZone) {
  const p = localParts(ms, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(ms / 1000) * 1000;
}

/** The UTC instant of local midnight starting calendar day (y, m, d) in `timeZone`. */
function localMidnight(y, m, d, timeZone) {
  const wall = Date.UTC(y, m - 1, d); // Date.UTC normalises day overflow (d = 0, 32, …)
  let guess = wall - offsetAt(wall, timeZone);
  // Re-check with the offset at the guess itself (it differs near a change).
  const second = wall - offsetAt(guess, timeZone);
  if (second !== guess) guess = second;
  return guess;
}

/** `days` local days ending with the day that is `back` days before today. */
function build({ days, timeZone, nowMs, back = 0 }) {
  const today = localParts(nowMs, timeZone);
  const startsMs = [];
  for (let k = days - 1 + back; k >= back; k--) startsMs.push(localMidnight(today.year, today.month, today.day - k, timeZone));
  const endMs = localMidnight(today.year, today.month, today.day - back + 1, timeZone);
  return {
    days,
    timeZone,
    start: new Date(startsMs[0]).toISOString(),
    end: new Date(endMs).toISOString(),
    dayStarts: startsMs.map((t) => new Date(t).toISOString()),
    _nowMs: nowMs,
    _back: back,
  };
}

function window({ days, timeZone, nowMs }) {
  return strip(build({ days, timeZone, nowMs }));
}

function previousWindow(w) {
  // Rebuild from the window's own first day so it works for a plain (stripped) window too.
  const startMs = Date.parse(w.start);
  return strip(build({ days: w.days, timeZone: w.timeZone, nowMs: startMs - HOUR }));
}

function strip(w) {
  const { _nowMs, _back, ...rest } = w;
  return rest;
}

/** Index of the day holding instant `t` (ms), or -1 when outside [start, end). */
function dayIndex(t, startsMs, endMs) {
  if (t < startsMs[0] || t >= endMs) return -1;
  let lo = 0;
  let hi = startsMs.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (startsMs[mid] <= t) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

const AI_KINDS = new Set(["deck", "slide", "edit", "interview"]);
const CREATED = new Set(["deck_created", "deck_imported", "deck_duplicated"]);
const RESTORED = new Set(["deck_restored", "version_restored"]);

/** Per-day counters for one window. */
function tally(w, rows, recordingSinceMs) {
  const startsMs = w.dayStarts.map(Date.parse);
  const endMs = Date.parse(w.end);
  const n = startsMs.length;
  const zeros = () => new Array(n).fill(0);
  const c = {
    signIns: zeros(), refused: zeros(), denied: zeros(),
    created: zeros(), deleted: zeros(), restored: zeros(), legacyGenerated: zeros(),
    deckOk: zeros(), deckFailed: zeros(), aiFailed: zeros(), exported: zeros(),
    activeDay: Array.from({ length: n }, () => new Set()), active: new Set(),
  };
  // A day is "before recording" when it ends at or before the moment recording began.
  const legacy = startsMs.map((s, i) => recordingSinceMs !== null && (i + 1 < n ? startsMs[i + 1] : endMs) <= recordingSinceMs);
  const seen = (i, userId) => {
    if (!userId) return;
    c.activeDay[i].add(userId);
    c.active.add(userId);
  };

  for (const e of rows.access || []) {
    const i = dayIndex(Date.parse(e.at), startsMs, endMs);
    if (i < 0) continue;
    if (e.type === "sign_in" && e.outcome === "ok") {
      c.signIns[i]++;
      seen(i, e.userId);
    } else if (e.type === "sign_in_refused") c.refused[i]++;
    else if (e.type === "access_denied") c.denied[i]++;
  }
  for (const e of rows.usage || []) {
    const i = dayIndex(Date.parse(e.at), startsMs, endMs);
    if (i < 0) continue;
    seen(i, e.userId);
    if (CREATED.has(e.type)) c.created[i]++;
    else if (e.type === "deck_deleted") c.deleted[i]++;
    else if (RESTORED.has(e.type)) c.restored[i]++;
    else if (e.type === "deck_generated") c.legacyGenerated[i]++;
  }
  for (const e of rows.calls || []) {
    const i = dayIndex(Date.parse(e.at), startsMs, endMs);
    if (i < 0) continue;
    seen(i, e.userId);
    if (legacy[i]) continue; // before recording: call-based figures are 0 (R5 cut-over)
    if (e.kind === "deck" && e.outcome === "succeeded") c.deckOk[i]++;
    if (e.kind === "deck" && e.outcome === "failed") c.deckFailed[i]++;
    if (AI_KINDS.has(e.kind) && e.outcome === "failed") c.aiFailed[i]++;
    if (e.kind === "export" && e.outcome === "succeeded") c.exported[i]++;
  }
  const generated = legacy.map((old, i) => (old ? c.legacyGenerated[i] : c.deckOk[i]));
  return { c, generated, n };
}

const sum = (a) => a.reduce((s, x) => s + x, 0);
const rate = (failed, ok) => (failed + ok > 0 ? failed / (failed + ok) : null);

function series(t) {
  const { c, generated, n } = t;
  const rateDaily = Array.from({ length: n }, (_, i) => rate(c.deckFailed[i], c.deckOk[i]));
  return [
    { key: "active_people", value: c.active.size, daily: c.activeDay.map((s) => s.size) },
    { key: "sign_ins", value: sum(c.signIns), daily: c.signIns },
    { key: "generated", value: sum(generated), daily: generated },
    { key: "generation_failures", value: sum(c.deckFailed), daily: c.deckFailed },
    { key: "failure_rate", value: rate(sum(c.deckFailed), sum(c.deckOk)), daily: rateDaily },
    { key: "ai_failures", value: sum(c.aiFailed), daily: c.aiFailed },
    { key: "created", value: sum(c.created), daily: c.created },
    { key: "exported", value: sum(c.exported), daily: c.exported },
    { key: "deleted", value: sum(c.deleted), daily: c.deleted },
    { key: "restored", value: sum(c.restored), daily: c.restored },
    { key: "sign_ins_refused", value: sum(c.refused), daily: c.refused },
    { key: "access_denied", value: sum(c.denied), daily: c.denied },
  ];
}

const FIGURE_KEYS = [
  "active_people", "sign_ins", "generated", "generation_failures", "failure_rate",
  "ai_failures", "created", "exported", "deleted", "restored", "sign_ins_refused", "access_denied",
];

function figures(current, previous, rows, { recordingSince = null } = {}) {
  const since = recordingSince ? Date.parse(recordingSince) : null;
  const now = series(tally(current, rows, since));
  const before = series(tally(previous, rows, since));
  return now.map((f, i) => ({ key: f.key, value: f.value, previous: before[i].value, daily: f.daily }));
}

/**
 * Where the "generated" source switches inside window `w`: the start of the first day that
 * does not end before recording began (same rule as figures()). Before it, deck_generated
 * usage events count; from it on, succeeded deck calls.
 */
function cutover(w, recordingSince) {
  if (!recordingSince) return w.start;
  const since = Date.parse(recordingSince);
  const starts = w.dayStarts.map(Date.parse);
  for (let i = 0; i < starts.length; i++) {
    const end = i + 1 < starts.length ? starts[i + 1] : Date.parse(w.end);
    if (end > since) return w.dayStarts[i];
  }
  return w.end;
}

module.exports = { window, previousWindow, figures, cutover, FIGURE_KEYS, localMidnight, dayIndex };
