"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { adminApi, type DeckFigureKey, type DeckPersonRow, type DeckSeries, type DeckStats, type DeckTemplateRow } from "./api.ts";
import type { OnAdminError } from "./AdminConsole.tsx";
import { PERIODS } from "./Overview.tsx";
import { Sparkline } from "./Sparkline.tsx";
import { DEFAULT_MINUTES, changeText, formatDuration, formatHours, niceTicks, validMinutes } from "./deck-format.ts";
import { donutDashes, donutGroups, percentages, slotAttr } from "./deck-charts.ts";

/**
 * The back-office Decks tab: what StoryMotion produced in the period (decks, slides) and an
 * estimate of the time it saved. The estimate's one assumption, the minutes it takes to make a
 * slide by hand, is set here and kept in this browser.
 *
 * The chart forms follow the Capgemini 2026 template's data slides: big figures over a rule
 * (slide 50), columns side by side with their values on top (51), a donut with its total in the
 * middle (52–53) and thin labelled bars (55). Colour always means a template, the same one in
 * every chart and period (see deck-charts.ts); the colours themselves live in the CSS.
 */

const MINUTES_KEY = "sm-admin-minutes-per-slide";

function savedMinutes(): number {
  try {
    const n = Number(localStorage.getItem(MINUTES_KEY));
    return validMinutes(n) ? n : DEFAULT_MINUTES;
  } catch {
    return DEFAULT_MINUTES;
  }
}
function saveMinutes(n: number) {
  try {
    localStorage.setItem(MINUTES_KEY, String(n));
  } catch {
    /* private mode or blocked storage */
  }
}

const LABELS: Record<DeckFigureKey, string> = {
  hours_saved: "Estimated time saved",
  decks_generated: "Decks generated",
  slides_generated: "Slides generated",
  slides_per_deck: "Slides per deck",
  generation_seconds: "Time to generate a deck",
  people_generating: "People generating",
  slides_kept: "Original slides kept",
  decks_imported: "PowerPoints imported",
  pptx_exports: "PowerPoint exports",
};

const HINTS: Partial<Record<DeckFigureKey, string>> = {
  slides_generated: "Made by the AI; kept originals not counted",
  slides_per_deck: "Average, slides made by the AI",
  generation_seconds: "Median of the generations that succeeded",
  slides_kept: "Slides of an import kept as they were",
};

/** The three headline figures, then the tiles. */
const HEADLINE: DeckFigureKey[] = ["hours_saved", "slides_generated", "decks_generated"];
const TILES: DeckFigureKey[] = ["slides_per_deck", "generation_seconds", "people_generating", "slides_kept", "decks_imported", "pptx_exports"];

function formatValue(key: DeckFigureKey, v: number): string {
  if (key === "generation_seconds") return formatDuration(v);
  if (key === "hours_saved") return formatHours(v);
  if (key === "slides_per_deck") return v.toLocaleString(undefined, { maximumFractionDigits: 1 });
  return v.toLocaleString();
}

const plural = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

// Days are local days of the server's time zone: label them in that zone, not the browser's.
const shortDay = (iso: string, timeZone?: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", timeZone });
const longDay = (iso: string, timeZone?: string) => new Date(iso).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", timeZone });

type LegendEntry = { key: string; slot: number | null; name: string };

/** Which template each colour stands for: one swatch and name per colour group. */
export function Legend({ entries, label = "Templates" }: { entries: LegendEntry[]; label?: string }) {
  if (!entries.length) return null;
  return (
    <ul className="sm-legend" aria-label={label}>
      {entries.map((e) => (
        <li key={e.key} data-slot={slotAttr(e.slot)}>
          <i className="sm-swatch" aria-hidden />
          {e.name}
        </li>
      ))}
    </ul>
  );
}

/**
 * Slides generated per day: one column per day, stacked by template (colour = template), value
 * axis from 0, a tooltip per column on hover and keyboard focus (arrow keys) with the day's split,
 * and a table view with the same numbers.
 */
export function DailyColumns({
  slides,
  decks,
  series = [],
  dayStarts,
  timeZone,
}: {
  slides: number[];
  decks: number[];
  series?: DeckSeries[];
  dayStarts: string[];
  timeZone?: string;
}) {
  const [active, setActive] = useState<number | null>(null);
  const [asTable, setAsTable] = useState(false);
  const n = slides.length;
  const max = Math.max(0, ...slides);
  const ticks = niceTicks(max);
  const top = ticks[ticks.length - 1];
  const peak = max > 0 ? slides.lastIndexOf(max) : -1;
  const labelEvery = Math.max(1, Math.ceil(n / 7));
  const total = slides.reduce((s, v) => s + v, 0);
  const split = series.length > 1 ? `. By template: ${series.map((s) => `${s.name} ${s.slides.toLocaleString()}`).join(", ")}` : "";
  const summary = total
    ? `Slides generated per day, ${n} days: ${total.toLocaleString()} in total, most on ${longDay(dayStarts[peak], timeZone)} (${max.toLocaleString()})${split}`
    : `Slides generated per day, ${n} days: none`;
  const dayLabel = (i: number) => (dayStarts[i] ? longDay(dayStarts[i], timeZone) : `Day ${i + 1}`);

  const onKey = (e: React.KeyboardEvent) => {
    const last = n - 1;
    const at = active ?? last;
    const next = e.key === "ArrowLeft" ? Math.max(0, at - 1) : e.key === "ArrowRight" ? Math.min(last, at + 1) : e.key === "Home" ? 0 : e.key === "End" ? last : null;
    if (e.key === "Escape") setActive(null);
    if (next === null) return;
    e.preventDefault();
    setActive(next);
  };

  // The active day's split, top of the stack first (as it is drawn).
  const mix = active === null ? [] : series.filter((s) => (s.daily[active] ?? 0) > 0).reverse();

  return (
    <figure className="sm-cols">
      <figcaption className="sm-cols-head">
        <h3 className="sm-cols-title">Slides generated per day</h3>
        <Legend entries={series} />
        <button className="sm-btn sm-btn-small" onClick={() => setAsTable(!asTable)} aria-pressed={asTable}>
          {asTable ? "Show chart" : "Show table"}
        </button>
      </figcaption>
      {asTable ? (
        <div className="sm-log-scroll sm-cols-table">
          <table className="sm-log sm-admin-table">
            <thead>
              <tr>
                <th>Day</th>
                {series.length > 1 ? series.map((s) => <th key={s.key} className="sm-log-num">{s.name}</th>) : null}
                <th className="sm-log-num">Slides</th>
                <th className="sm-log-num">Decks</th>
              </tr>
            </thead>
            <tbody>
              {slides.map((v, i) => (
                <tr key={dayStarts[i] ?? i}>
                  <td>{dayLabel(i)}</td>
                  {series.length > 1 ? series.map((s) => <td key={s.key} className="sm-log-num">{(s.daily[i] ?? 0).toLocaleString()}</td>) : null}
                  <td className="sm-log-num">{v.toLocaleString()}</td>
                  <td className="sm-log-num">{(decks[i] ?? 0).toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="sm-cols-chart">
          <div className="sm-cols-axis" aria-hidden>
            {ticks.map((t) => (
              <span key={t} style={{ bottom: `${(t / top) * 100}%` }}>{t.toLocaleString()}</span>
            ))}
          </div>
          <div
            className="sm-cols-plot"
            role="group"
            tabIndex={0}
            aria-label={`${summary}. Use the arrow keys to read each day.`}
            onKeyDown={onKey}
            onBlur={() => setActive(null)}
            onPointerLeave={() => setActive(null)}
          >
            {ticks.map((t) => (
              <i key={t} className="sm-cols-grid" style={{ bottom: `${(t / top) * 100}%` }} aria-hidden />
            ))}
            <div className="sm-cols-bars">
              {slides.map((v, i) => {
                const parts = series.filter((s) => (s.daily[i] ?? 0) > 0);
                return (
                  <div key={i} className={`sm-cols-slot${active === i ? " on" : ""}`} onPointerEnter={() => setActive(i)} aria-hidden>
                    {v > 0 ? (
                      <span className="sm-cols-stack" style={{ height: `${(v / top) * 100}%` }}>
                        {parts.length ? (
                          parts.map((s) => <span key={s.key} className="sm-cols-seg" data-slot={slotAttr(s.slot)} style={{ flexGrow: s.daily[i] }} />)
                        ) : (
                          <span className="sm-cols-seg" style={{ flexGrow: 1 }} />
                        )}
                      </span>
                    ) : null}
                    {i === peak && active === null ? (
                      <span className="sm-cols-peak" style={{ bottom: `${(v / top) * 100}%` }}>{v.toLocaleString()}</span>
                    ) : null}
                  </div>
                );
              })}
            </div>
            {active !== null ? (
              <div
                className={`sm-cols-tip${active / n < 0.15 ? " start" : active / n > 0.85 ? " end" : ""}`}
                role="status"
                style={{ left: `${((active + 0.5) / n) * 100}%`, bottom: `${(Math.max(slides[active], 0) / top) * 100}%` }}
              >
                <b>{plural(slides[active], "slide", "slides")}</b>
                <span>{plural(decks[active] ?? 0, "deck", "decks")} · {dayLabel(active)}</span>
                {mix.length ? (
                  <ul className="sm-tip-mix">
                    {mix.map((s) => (
                      <li key={s.key} data-slot={slotAttr(s.slot)}>
                        <i className="sm-swatch" aria-hidden />
                        <span>{s.name}</span>
                        <b>{(s.daily[active] ?? 0).toLocaleString()}</b>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : null}
          </div>
          <div className="sm-cols-x" aria-hidden>
            {dayStarts.map((d, i) =>
              (n - 1 - i) % labelEvery === 0 ? (
                <span key={d} style={{ left: `${((i + 0.5) / n) * 100}%` }}>{shortDay(d, timeZone)}</span>
              ) : null,
            )}
          </div>
        </div>
      )}
    </figure>
  );
}

const DONUT_R = 46;
const DONUT_C = 2 * Math.PI * DONUT_R;

/**
 * Share of the period's decks by template: a donut with the total in the middle, and a legend
 * that carries each template's decks and share. Pointing at a segment or a legend row (or
 * focusing the row) shows that template's figures in the middle instead.
 */
export function TemplateDonut({ rows }: { rows: DeckTemplateRow[] }) {
  const [hot, setHot] = useState<string | null>(null);
  const groups = donutGroups(rows);
  const total = groups.reduce((s, g) => s + g.decks, 0);
  if (!total) return <p className="sm-log-empty">No decks were generated in this period.</p>;
  const pct = percentages(groups.map((g) => g.decks));
  const dashes = donutDashes(groups.map((g) => g.decks), DONUT_C, 1.6);
  const h = groups.findIndex((g) => g.key === hot);
  const on = (key: string) => ({ onPointerEnter: () => setHot(key), onPointerLeave: () => setHot(null) });
  return (
    <div className="sm-donut">
      <div className="sm-donut-ring" role="img" aria-label={`${plural(total, "deck", "decks")} by template: ${groups.map((g, i) => `${g.name} ${g.decks} (${pct[i]}%)`).join(", ")}`}>
        <svg viewBox="0 0 120 120" aria-hidden>
          <g transform="rotate(-90 60 60)">
            {groups.map((g, i) => (
              <circle
                key={g.key}
                className={`sm-donut-seg${hot && hot !== g.key ? " dim" : ""}`}
                data-slot={slotAttr(g.slot)}
                cx="60"
                cy="60"
                r={DONUT_R}
                strokeDasharray={`${dashes[i].length} ${DONUT_C}`}
                strokeDashoffset={dashes[i].offset}
                {...on(g.key)}
              />
            ))}
          </g>
        </svg>
        <p className="sm-donut-centre" aria-hidden>
          <b>{(h >= 0 ? groups[h].decks : total).toLocaleString()}</b>
          <span>{h >= 0 ? `${pct[h]}% of decks` : total === 1 ? "deck" : "decks"}</span>
        </p>
      </div>
      <ul className="sm-donut-legend" aria-label="Decks by template">
        {groups.map((g, i) => (
          <li
            key={g.key}
            data-slot={slotAttr(g.slot)}
            className={hot === g.key ? "on" : ""}
            tabIndex={0}
            onFocus={() => setHot(g.key)}
            onBlur={() => setHot(null)}
            {...on(g.key)}
          >
            <i className="sm-swatch" aria-hidden />
            <span className="sm-donut-name">{g.name}</span>
            <b>{g.decks.toLocaleString()}</b>
            <span className="sm-donut-pct">{pct[i]}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Decks per template in this period beside the period before: two columns per template, solid
 * for now and outlined for before, in the template's colour, with the values on top.
 */
export function TemplateCompare({ rows, days }: { rows: DeckTemplateRow[]; days: number }) {
  if (!rows.length) return <p className="sm-log-empty">No decks were generated in this period.</p>;
  const max = Math.max(1, ...rows.flatMap((r) => [r.decks, r.previousDecks]));
  const summary = rows.map((r) => `${r.name}: ${r.decks} now, ${r.previousDecks} before`).join("; ");
  const bar = (v: number, kind: "now" | "before") => (
    <span className={`sm-pair-bar ${kind}${v ? "" : " zero"}`} style={{ height: `${(v / max) * 100}%` }}>
      <b>{v.toLocaleString()}</b>
    </span>
  );
  return (
    <figure className="sm-pair">
      <ul className="sm-legend sm-pair-legend">
        <li><i className="sm-swatch sm-swatch-now" aria-hidden />Last {days} days</li>
        <li><i className="sm-swatch sm-swatch-before" aria-hidden />The {days} days before</li>
      </ul>
      <div className="sm-pair-plot" role="img" aria-label={`Decks per template, last ${days} days and the ${days} days before. ${summary}`}>
        {rows.map((r) => (
          <div key={r.id ?? `other-${r.name}`} className="sm-pair-group" data-slot={slotAttr(r.slot)} title={`${r.name}: ${plural(r.decks, "deck", "decks")} (${plural(r.previousDecks, "deck", "decks")} before), ${plural(r.slides, "slide", "slides")}`}>
            <div className="sm-pair-bars" aria-hidden>
              {bar(r.decks, "now")}
              {bar(r.previousDecks, "before")}
            </div>
            <span className="sm-pair-name" aria-hidden>{r.name}</span>
          </div>
        ))}
      </div>
    </figure>
  );
}

/** The people who generated the most slides, as a table. */
export function PeopleTable({ rows }: { rows: DeckPersonRow[] }) {
  if (!rows.length) return <p className="sm-log-empty">No decks were generated in this period.</p>;
  return (
    <div className="sm-log-scroll">
      <table className="sm-log sm-admin-table">
        <thead>
          <tr>
            <th>Person</th>
            <th className="sm-log-num">Decks</th>
            <th className="sm-log-num">Slides</th>
            <th className="sm-log-num">Time saved</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => (
            <tr key={p.id}>
              <td>
                <span className="sm-log-strong">{p.displayName}</span>
                {p.email ? <span className="sm-log-sub">{p.email}</span> : null}
              </td>
              <td className="sm-log-num">{p.decks.toLocaleString()}</td>
              <td className="sm-log-num">{p.slides.toLocaleString()}</td>
              <td className="sm-log-num">{formatHours(p.hoursSaved)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * The people who generated the most slides: per person, the figures over one thin bar (slides,
 * against the top person) split by template colour; or the same people as a table.
 */
export function PeopleBars({ rows, names }: { rows: DeckPersonRow[]; names: Map<string, string> }) {
  const [asTable, setAsTable] = useState(false);
  const keys = [...new Set(rows.flatMap((p) => (p.byTemplate ?? []).map((m) => m.key)))];
  const slotOfKey = new Map(rows.flatMap((p) => (p.byTemplate ?? []).map((m) => [m.key, m.slot] as const)));
  const legend = keys
    .map((key) => ({ key, slot: slotOfKey.get(key) ?? null, name: names.get(key) ?? "Other templates" }))
    .sort((a, b) => (a.slot ?? 99) - (b.slot ?? 99));
  const max = Math.max(1, ...rows.map((p) => p.slides));
  const nameOf = (key: string) => names.get(key) ?? "Other templates";
  return (
    <>
      <div className="sm-cols-head">
        <h3 id="sm-deckstats-people" className="sm-cols-title">Who generated the most slides</h3>
        {rows.length && !asTable ? <Legend entries={legend} /> : null}
        {rows.length ? (
          <button className="sm-btn sm-btn-small" onClick={() => setAsTable(!asTable)} aria-pressed={asTable}>
            {asTable ? "Show chart" : "Show table"}
          </button>
        ) : null}
      </div>
      {!rows.length || asTable ? (
        <PeopleTable rows={rows} />
      ) : (
        <ol className="sm-people">
          {rows.map((p) => {
            const mix = p.byTemplate ?? [];
            return (
              <li key={p.id}>
                <span className="sm-people-who">
                  <span className="sm-log-strong">{p.displayName}</span>
                  {p.email ? <span className="sm-log-sub">{p.email}</span> : null}
                </span>
                <span className="sm-people-chart">
                  <span className="sm-people-head">
                    <b>{plural(p.slides, "slide", "slides")}</b>
                    <span>{plural(p.decks, "deck", "decks")} · {formatHours(p.hoursSaved)} saved</span>
                  </span>
                  <span
                    className="sm-people-bar"
                    role="img"
                    aria-label={mix.length > 1 ? `By template: ${mix.map((m) => `${nameOf(m.key)} ${m.slides}`).join(", ")}` : `${nameOf(mix[0]?.key ?? "other")}`}
                    style={{ width: `${(p.slides / max) * 100}%` }}
                  >
                    {mix.length ? (
                      mix.map((m) => <span key={m.key} data-slot={slotAttr(m.slot)} style={{ flexGrow: m.slides }} title={`${nameOf(m.key)}: ${plural(m.slides, "slide", "slides")}`} />)
                    ) : (
                      <span style={{ flexGrow: 1 }} />
                    )}
                  </span>
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </>
  );
}

/** Template names by colour group key ("t0"–"t4", "other"). */
function groupNames(data: DeckStats): Map<string, string> {
  const names = new Map<string, string>();
  for (const s of data.series ?? []) names.set(s.key, s.name);
  for (const t of data.templates) if (t.slot !== null && t.slot !== undefined) names.set(`t${t.slot}`, t.name);
  if (!names.has("other")) names.set("other", "Other templates");
  return names;
}

export function DeckStatsView({
  onError,
  days,
  onDaysChange,
  initial,
}: {
  onError: OnAdminError;
  days: number;
  onDaysChange: (d: number) => void;
  initial?: DeckStats;
}) {
  const [minutes, setMinutes] = useState<number>(() => initial?.minutesPerSlide ?? savedMinutes());
  const [draft, setDraft] = useState<string>(String(minutes));
  const [data, setData] = useState<DeckStats | null>(initial ?? null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(!initial);
  const skipFirst = useRef(Boolean(initial));

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    adminApi
      .deckStats(days, minutes)
      .then(setData)
      .catch((e) => {
        onError(e);
        setError("Could not load the figures. Try again in a moment.");
      })
      .finally(() => setLoading(false));
  }, [days, minutes, onError]);
  useEffect(() => {
    if (skipFirst.current) {
      skipFirst.current = false;
      return;
    }
    load();
  }, [load]);

  // Apply a new number of minutes once typing pauses.
  const draftValue = Number(draft);
  const draftOk = draft.trim() !== "" && validMinutes(draftValue);
  useEffect(() => {
    if (!draftOk || draftValue === minutes) return;
    const t = setTimeout(() => {
      setMinutes(draftValue);
      saveMinutes(draftValue);
    }, 450);
    return () => clearTimeout(t);
  }, [draftOk, draftValue, minutes]);

  const byKey = new Map(data?.figures.map((f) => [f.key, f]) ?? []);
  const hours = byKey.get("hours_saved");
  const slides = byKey.get("slides_generated");
  const decks = byKey.get("decks_generated");
  const notes: Partial<Record<DeckFigureKey, string>> = {
    hours_saved: data ? `${(slides?.value ?? 0).toLocaleString()} slides generated × ${data.minutesPerSlide} min to make one slide by hand` : "",
    slides_generated: HINTS.slides_generated,
  };

  return (
    <div className={`sm-admin-overview sm-deckstats${loading && data ? " sm-deckstats-loading" : ""}`} aria-busy={loading}>
      <div className="sm-admin-filters">
        <div className="sm-seg sm-admin-period" role="group" aria-label="Period">
          {PERIODS.map((d) => (
            <button key={d} className={days === d ? "on" : ""} aria-pressed={days === d} onClick={() => onDaysChange(d)}>
              Last {d} days
            </button>
          ))}
        </div>
        <label className="sm-deckstats-minutes">
          <span>Minutes to make one slide by hand</span>
          <input
            className="sm-field"
            type="number"
            inputMode="numeric"
            min={1}
            max={240}
            step={1}
            value={draft}
            aria-invalid={!draftOk}
            aria-describedby={draftOk ? undefined : "sm-deckstats-minutes-error"}
            onChange={(e) => setDraft(e.target.value)}
          />
        </label>
        <button className="sm-btn" onClick={load} disabled={loading}>{loading ? "Loading…" : "Refresh"}</button>
      </div>
      {!draftOk ? <p id="sm-deckstats-minutes-error" className="sm-field-error" role="alert">Enter a whole number of minutes from 1 to 240.</p> : null}
      {error ? <p className="sm-field-error" role="alert">{error}</p> : null}
      {!data && loading ? <p className="sm-decks-note">Loading the figures…</p> : null}

      {data && hours ? (
        <>
          <section className="sm-admin-card sm-deckstats-hero" aria-labelledby="sm-deckstats-hero-label">
            <h2 id="sm-deckstats-hero-label" className="sm-admin-group-title">Last {data.days} days</h2>
            <div className="sm-kpis">
              {HEADLINE.map((key) => {
                const f = byKey.get(key);
                if (!f) return null;
                return (
                  <div key={key} className="sm-kpi" data-figure={key}>
                    <h3 className="sm-kpi-label">{LABELS[key]}</h3>
                    <p className="sm-kpi-value">{f.value === null ? "—" : formatValue(key, f.value)}</p>
                    <p className="sm-admin-figure-change" title="Change from the previous period">{changeText(f)}</p>
                    {notes[key] ? <p className="sm-kpi-note">{notes[key]}</p> : null}
                  </div>
                );
              })}
            </div>
            <p className="sm-deckstats-alltime">
              <span>
                Since the first generated deck
                {data.allTime.since ? ` (${new Date(data.allTime.since).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric", timeZone: data.timeZone })})` : ""}:
              </span>
              <span><b>{data.allTime.decks.toLocaleString()}</b> decks</span>
              <span><b>{data.allTime.slides.toLocaleString()}</b> slides</span>
              <span><b>{formatHours(data.allTime.hoursSaved)}</b> saved</span>
              <span className="sm-deckstats-basis">Changes compare with the {data.days} days before · days in {data.timeZone}</span>
            </p>
          </section>

          <section className="sm-admin-group" aria-labelledby="sm-deckstats-figures">
            <h2 id="sm-deckstats-figures" className="sm-admin-group-title">Generated decks</h2>
            <div className="sm-admin-figures">
              {TILES.map((key) => {
                const f = byKey.get(key);
                if (!f) return null;
                const format = (v: number) => formatValue(key, v);
                return (
                  <div key={key} className="sm-admin-figure" data-figure={key}>
                    <span className="sm-admin-figure-label">{LABELS[key]}</span>
                    <b className="sm-admin-figure-value">{f.value === null ? "—" : format(f.value)}</b>
                    <span className="sm-admin-figure-change" title="Change from the previous period">{changeText(f)}</span>
                    {HINTS[key] ? <span className="sm-admin-figure-hint">{HINTS[key]}</span> : null}
                    <Sparkline daily={f.daily} dayStarts={data.dayStarts} timeZone={data.timeZone} label={LABELS[key]} format={format} />
                  </div>
                );
              })}
            </div>
          </section>

          <section className="sm-admin-group">
            <div className="sm-admin-card sm-deckstats-card">
              <DailyColumns
                slides={(slides?.daily ?? []).map((v) => v ?? 0)}
                decks={(decks?.daily ?? []).map((v) => v ?? 0)}
                series={data.series ?? []}
                dayStarts={data.dayStarts}
                timeZone={data.timeZone}
              />
            </div>
          </section>

          <div className="sm-deckstats-split">
            <section className="sm-admin-card sm-deckstats-card" aria-labelledby="sm-deckstats-share">
              <h3 id="sm-deckstats-share" className="sm-cols-title">Share of decks by template</h3>
              <TemplateDonut rows={data.templates} />
            </section>
            <section className="sm-admin-card sm-deckstats-card" aria-labelledby="sm-deckstats-templates">
              <h3 id="sm-deckstats-templates" className="sm-cols-title">Decks per template, compared</h3>
              <TemplateCompare rows={data.templates} days={data.days} />
            </section>
          </div>

          <section className="sm-admin-card sm-deckstats-card sm-deckstats-people" aria-labelledby="sm-deckstats-people">
            <PeopleBars rows={data.people} names={groupNames(data)} />
          </section>
        </>
      ) : null}
    </div>
  );
}
