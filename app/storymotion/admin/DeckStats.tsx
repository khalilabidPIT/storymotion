"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { adminApi, type DeckFigure, type DeckFigureKey, type DeckPersonRow, type DeckStats, type DeckTemplateRow } from "./api.ts";
import type { OnAdminError } from "./AdminConsole.tsx";
import { PERIODS } from "./Overview.tsx";
import { Sparkline } from "./Sparkline.tsx";
import { DEFAULT_MINUTES, changeText, formatDuration, formatHours, niceTicks, validMinutes } from "./deck-format.ts";

/**
 * The back-office Decks tab: what StoryMotion produced in the period (decks, slides) and an
 * estimate of the time it saved. The estimate's one assumption, the minutes it takes to make a
 * slide by hand, is set here and kept in this browser.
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

const TILES: DeckFigureKey[] = ["decks_generated", "slides_generated", "slides_per_deck", "generation_seconds", "people_generating", "slides_kept", "decks_imported", "pptx_exports"];

function formatValue(key: DeckFigureKey, v: number): string {
  if (key === "generation_seconds") return formatDuration(v);
  if (key === "hours_saved") return formatHours(v);
  if (key === "slides_per_deck") return v.toLocaleString(undefined, { maximumFractionDigits: 1 });
  return v.toLocaleString();
}

// Days are local days of the server's time zone: label them in that zone, not the browser's.
const shortDay = (iso: string, timeZone?: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", timeZone });
const longDay = (iso: string, timeZone?: string) => new Date(iso).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", timeZone });

/**
 * Slides generated per day: one column per day, one hue, value axis from 0, a tooltip per column
 * on hover and keyboard focus (arrow keys), and a table view with the same numbers.
 */
export function DailyColumns({ slides, decks, dayStarts, timeZone }: { slides: number[]; decks: number[]; dayStarts: string[]; timeZone?: string }) {
  const [active, setActive] = useState<number | null>(null);
  const [asTable, setAsTable] = useState(false);
  const n = slides.length;
  const max = Math.max(0, ...slides);
  const ticks = niceTicks(max);
  const top = ticks[ticks.length - 1];
  const peak = max > 0 ? slides.lastIndexOf(max) : -1;
  const labelEvery = Math.max(1, Math.ceil(n / 7));
  const total = slides.reduce((s, v) => s + v, 0);
  const summary = total
    ? `Slides generated per day, ${n} days: ${total.toLocaleString()} in total, most on ${longDay(dayStarts[peak], timeZone)} (${max.toLocaleString()})`
    : `Slides generated per day, ${n} days: none`;

  const onKey = (e: React.KeyboardEvent) => {
    const last = n - 1;
    const at = active ?? last;
    const next = e.key === "ArrowLeft" ? Math.max(0, at - 1) : e.key === "ArrowRight" ? Math.min(last, at + 1) : e.key === "Home" ? 0 : e.key === "End" ? last : null;
    if (e.key === "Escape") setActive(null);
    if (next === null) return;
    e.preventDefault();
    setActive(next);
  };

  return (
    <figure className="sm-cols">
      <figcaption className="sm-cols-head">
        <h3 className="sm-cols-title">Slides generated per day</h3>
        <button className="sm-btn sm-btn-small" onClick={() => setAsTable(!asTable)} aria-pressed={asTable}>
          {asTable ? "Show chart" : "Show table"}
        </button>
      </figcaption>
      {asTable ? (
        <div className="sm-log-scroll sm-cols-table">
          <table className="sm-log sm-admin-table">
            <thead>
              <tr><th>Day</th><th className="sm-log-num">Slides</th><th className="sm-log-num">Decks</th></tr>
            </thead>
            <tbody>
              {slides.map((v, i) => (
                <tr key={dayStarts[i] ?? i}>
                  <td>{dayStarts[i] ? longDay(dayStarts[i], timeZone) : `Day ${i + 1}`}</td>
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
              {slides.map((v, i) => (
                <div key={i} className={`sm-cols-slot${active === i ? " on" : ""}`} onPointerEnter={() => setActive(i)} aria-hidden>
                  {v > 0 ? <span className="sm-cols-bar" style={{ height: `${(v / top) * 100}%` }} /> : null}
                  {i === peak && active === null ? (
                    <span className="sm-cols-peak" style={{ bottom: `${(v / top) * 100}%` }}>{v.toLocaleString()}</span>
                  ) : null}
                </div>
              ))}
            </div>
            {active !== null ? (
              <div
                className={`sm-cols-tip${active / n < 0.15 ? " start" : active / n > 0.85 ? " end" : ""}`}
                role="status"
                style={{ left: `${((active + 0.5) / n) * 100}%`, bottom: `${(Math.max(slides[active], 0) / top) * 100}%` }}
              >
                <b>{slides[active].toLocaleString()} slides</b>
                <span>{(decks[active] ?? 0).toLocaleString()} {decks[active] === 1 ? "deck" : "decks"} · {dayStarts[active] ? longDay(dayStarts[active], timeZone) : `Day ${active + 1}`}</span>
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

/** Generated decks per template: ranked bars, one hue, the deck count at the tip. */
export function TemplateBars({ rows }: { rows: DeckTemplateRow[] }) {
  const max = Math.max(1, ...rows.map((r) => r.decks));
  if (!rows.length) return <p className="sm-log-empty">No decks were generated in this period.</p>;
  return (
    <ol className="sm-rank">
      {rows.map((r) => (
        <li key={r.id ?? `other-${r.name}`} className={r.other ? "other" : ""} title={`${r.name}: ${r.decks} ${r.decks === 1 ? "deck" : "decks"}, ${r.slides} slides`}>
          <span className="sm-rank-name">
            <span className="sm-log-strong">{r.name}</span>
            <span className="sm-log-sub">{r.slides.toLocaleString()} slides</span>
          </span>
          <span className="sm-rank-track">
            <span className="sm-rank-bar" style={{ width: `calc((100% - 3.5rem) * ${r.decks / max})` }} />
            <b className="sm-rank-value">{r.decks.toLocaleString()}</b>
          </span>
        </li>
      ))}
    </ol>
  );
}

/** The people who generated the most slides. */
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
          <section className="sm-admin-card sm-deckstats-hero" aria-labelledby="sm-deckstats-hero-label" data-figure="hours_saved">
            <div>
              <h2 id="sm-deckstats-hero-label" className="sm-admin-group-title">{LABELS.hours_saved} · last {data.days} days</h2>
              <p className="sm-deckstats-hero-value">{formatHours(hours.value ?? 0)}</p>
              <p className="sm-deckstats-hero-how">
                {(slides?.value ?? 0).toLocaleString()} slides generated × {data.minutesPerSlide} min to make one slide by hand
              </p>
              <p className="sm-admin-figure-change">{changeText(hours)} · days in {data.timeZone}, compared with the {data.days} days before</p>
            </div>
            <dl className="sm-deckstats-alltime">
              <dt>Since the first generated deck{data.allTime.since ? ` (${new Date(data.allTime.since).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric", timeZone: data.timeZone })})` : ""}</dt>
              <dd>
                <span><b>{data.allTime.decks.toLocaleString()}</b> decks</span>
                <span><b>{data.allTime.slides.toLocaleString()}</b> slides</span>
                <span><b>{formatHours(data.allTime.hoursSaved)}</b> saved</span>
              </dd>
            </dl>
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
              <DailyColumns slides={(slides?.daily ?? []).map((v) => v ?? 0)} decks={(decks?.daily ?? []).map((v) => v ?? 0)} dayStarts={data.dayStarts} timeZone={data.timeZone} />
            </div>
          </section>

          <div className="sm-deckstats-split">
            <section className="sm-admin-card sm-deckstats-card" aria-labelledby="sm-deckstats-templates">
              <h3 id="sm-deckstats-templates" className="sm-cols-title">Decks by template</h3>
              <TemplateBars rows={data.templates} />
            </section>
            <section className="sm-admin-card sm-deckstats-card" aria-labelledby="sm-deckstats-people">
              <h3 id="sm-deckstats-people" className="sm-cols-title">Who generated the most slides</h3>
              <PeopleTable rows={data.people} />
            </section>
          </div>
        </>
      ) : null}
    </div>
  );
}
