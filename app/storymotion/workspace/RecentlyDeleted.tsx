import { useEffect, useState } from "react";
import { decksApi, type DeckSummary } from "./api.ts";
import { relativeTime } from "./MyPresentations.tsx";

const DAY = 86400000;

/** Days left before a deck deleted at `deletedAt` is removed for good. */
export function daysLeft(deletedAt: string, trashDays: number, now = Date.now()): number {
  return Math.max(0, Math.ceil((Date.parse(deletedAt) + trashDays * DAY - now) / DAY));
}

/** "Recently deleted" (002-workspace US4): restore within the retention period (FR-013). */
export function RecentlyDeleted({
  onClose,
  onRestored,
  initial,
  now,
}: {
  onClose: () => void;
  onRestored: (deck: DeckSummary) => void;
  /** Static renders (smoke test) pass the data instead of fetching. */
  initial?: { decks: DeckSummary[]; trashDays: number };
  now?: number;
}) {
  const [data, setData] = useState<{ decks: DeckSummary[]; trashDays: number } | null>(initial ?? null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    if (initial) return;
    decksApi
      .listDeleted()
      .then(setData)
      .catch(() => setError("Could not load recently deleted presentations."));
  }, [initial]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const restore = async (d: DeckSummary) => {
    setBusy(d.id);
    try {
      const restored = await decksApi.restore(d.id);
      setData((cur) => (cur ? { ...cur, decks: cur.decks.filter((x) => x.id !== d.id) } : cur));
      onRestored(restored);
    } catch {
      setError(`Could not restore “${d.title}”. Try again in a moment.`);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="sm-dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sm-dialog sm-dialog-medium" role="dialog" aria-modal="true" aria-labelledby="sm-trash-title">
        <header className="sm-dialog-head">
          <div>
            <h2 id="sm-trash-title">Recently deleted</h2>
            <p className="sm-dialog-sub">
              Deleted presentations are kept for {data?.trashDays ?? 30} days, then removed for good.
            </p>
          </div>
          <div className="sm-dialog-actions">
            <button className="sm-btn sm-btn-icon" onClick={onClose} aria-label="Close" autoFocus>✕</button>
          </div>
        </header>
        <div className="sm-dialog-body">
          {error ? <p className="sm-signin-message" role="alert">{error}</p> : null}
          {!data && !error ? <p className="sm-signin-muted">Loading…</p> : null}
          {data && !data.decks.length ? <p className="sm-log-empty">Nothing here. Deleted presentations appear here for {data.trashDays} days.</p> : null}
          {data?.decks.length ? (
            <ul className="sm-trash-list">
              {data.decks.map((d) => {
                const left = daysLeft(d.deletedAt!, data.trashDays, now);
                return (
                  <li key={d.id}>
                    <span className="sm-trash-who">
                      <span className="sm-log-strong">{d.title}</span>
                      <span className="sm-log-sub">
                        Deleted {relativeTime(d.deletedAt!, now)} · removed {left === 0 ? "soon" : `in ${left} ${left === 1 ? "day" : "days"}`}
                      </span>
                    </span>
                    <button className="sm-btn" onClick={() => void restore(d)} disabled={busy === d.id}>{busy === d.id ? "Restoring…" : "Restore"}</button>
                  </li>
                );
              })}
            </ul>
          ) : null}
        </div>
      </div>
    </div>
  );
}
