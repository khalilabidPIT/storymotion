"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { adminApi, type Figure, type FigureKey, type Stats } from "./api.ts";
import type { OnAdminError } from "./AdminConsole.tsx";
import { Sparkline } from "./Sparkline.tsx";

export const PERIODS = [7, 30, 90] as const;

const LABELS: Record<FigureKey, string> = {
  active_people: "Active people",
  sign_ins: "Sign-ins",
  generated: "Presentations generated",
  created: "Presentations created",
  exported: "Exported to PowerPoint",
  deleted: "Presentations deleted",
  restored: "Presentations restored",
  generation_failures: "Generations failed",
  failure_rate: "Generation failure rate",
  ai_failures: "AI requests failed",
  sign_ins_refused: "Refused sign-ins",
  access_denied: "Denied-access attempts",
};

const HINTS: Partial<Record<FigureKey, string>> = {
  created: "New, imported or duplicated",
  ai_failures: "Decks, slides, edits and interviews",
  failure_rate: "Failed ÷ finished deck generations",
};

const GROUPS: { title: string; keys: FigureKey[] }[] = [
  { title: "People", keys: ["active_people", "sign_ins"] },
  { title: "Presentations", keys: ["generated", "created", "exported", "deleted", "restored"] },
  { title: "Problems", keys: ["generation_failures", "failure_rate", "ai_failures", "sign_ins_refused", "access_denied"] },
];

const percent = (v: number) => `${Math.round(v * 1000) / 10}%`;
const formatValue = (f: Figure) => (f.value === null ? "—" : f.key === "failure_rate" ? percent(f.value) : f.value.toLocaleString());

/** "+3", "−2", "±0"; for the failure rate a change in percentage points. */
function change(f: Figure): string | null {
  if (f.value === null || f.previous === null) return null;
  if (f.key === "failure_rate") {
    const pp = Math.round((f.value - f.previous) * 1000) / 10;
    return pp === 0 ? "±0 pts" : `${pp > 0 ? "+" : "−"}${Math.abs(pp)} pts`;
  }
  const d = f.value - f.previous;
  return d === 0 ? "±0" : `${d > 0 ? "+" : "−"}${Math.abs(d).toLocaleString()}`;
}

/** The dashboard of key figures (US2, FR-012): one period for every card. */
export function Overview({
  onError,
  days: daysProp,
  onDaysChange,
  initial,
}: {
  onError: OnAdminError;
  days: number;
  onDaysChange: (d: number) => void;
  initial?: Stats;
}) {
  const [data, setData] = useState<Stats | null>(initial ?? null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(!initial);
  const skipFirst = useRef(Boolean(initial));

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    adminApi
      .stats(daysProp)
      .then(setData)
      .catch((e) => {
        onError(e);
        setError("Could not load the figures. Try again in a moment.");
      })
      .finally(() => setLoading(false));
  }, [daysProp, onError]);
  useEffect(() => {
    if (skipFirst.current) {
      skipFirst.current = false;
      return;
    }
    load();
  }, [load]);

  const byKey = new Map(data?.figures.map((f) => [f.key, f]) ?? []);

  return (
    <div className="sm-admin-overview">
      <div className="sm-admin-filters">
        <div className="sm-seg sm-admin-period" role="group" aria-label="Period">
          {PERIODS.map((d) => (
            <button key={d} className={daysProp === d ? "on" : ""} aria-pressed={daysProp === d} onClick={() => onDaysChange(d)}>
              Last {d} days
            </button>
          ))}
        </div>
        {data ? <span className="sm-log-sub">Days in {data.timeZone} · compared with the {data.days} days before</span> : null}
        <button className="sm-btn" onClick={load} disabled={loading}>{loading ? "Loading…" : "Refresh"}</button>
      </div>

      {error ? <p className="sm-field-error" role="alert">{error}</p> : null}

      {GROUPS.map((g) => (
        <section key={g.title} className="sm-admin-group" aria-labelledby={`sm-group-${g.title}`}>
          <h2 id={`sm-group-${g.title}`} className="sm-admin-group-title">{g.title}</h2>
          <div className="sm-admin-figures">
            {g.keys.map((key) => {
              const f = byKey.get(key);
              if (!f) {
                return (
                  <div key={key} className="sm-admin-figure sm-admin-skeleton" aria-hidden>
                    <span className="sm-admin-figure-label">{LABELS[key]}</span>
                    <b className="sm-admin-figure-value">&nbsp;</b>
                  </div>
                );
              }
              const delta = change(f);
              return (
                <div key={key} className="sm-admin-figure" data-figure={key}>
                  <span className="sm-admin-figure-label">{LABELS[key]}</span>
                  <b className="sm-admin-figure-value">{formatValue(f)}</b>
                  <span className="sm-admin-figure-change" title="Change from the previous period">
                    {delta ? `${delta} vs previous` : "no previous data"}
                  </span>
                  {HINTS[key] ? <span className="sm-admin-figure-hint">{HINTS[key]}</span> : null}
                  <Sparkline
                    daily={f.daily}
                    dayStarts={data?.dayStarts}
                    timeZone={data?.timeZone}
                    label={LABELS[key]}
                    format={key === "failure_rate" ? percent : (v) => v.toLocaleString()}
                  />
                </div>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
