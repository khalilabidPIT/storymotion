import { useMemo, useState } from "react";
import { getTemplate } from "../templates.ts";
import { decksApi, type DeckSummary } from "./api.ts";

/** "just now", "5 min ago", "yesterday", "3 Nov" — for "Edited …". */
export function relativeTime(iso: string, now = Date.now()): string {
  const t = Date.parse(iso);
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  if (d === 1) return "yesterday";
  if (d < 7) return `${d} days ago`;
  return new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short", ...(new Date(t).getFullYear() !== new Date(now).getFullYear() ? { year: "numeric" } : {}) });
}

function Placeholder({ deck }: { deck: DeckSummary }) {
  let palette = { bg: "#04121f", fg: "#eaf6ff", accent: "#28b7ff", accent2: "#9d7dff" };
  try {
    palette = { ...palette, ...getTemplate(deck.templateId).theme.palette };
  } catch {
    /* unknown template: default colours */
  }
  return (
    <span
      className="sm-deck-placeholder"
      style={{ background: `radial-gradient(120% 90% at 85% 0%, ${palette.accent}55, transparent 60%), ${palette.bg}`, color: palette.fg }}
      aria-hidden
    >
      <b style={{ borderColor: palette.accent }}>{deck.title}</b>
    </span>
  );
}

function Thumb({ deck }: { deck: DeckSummary }) {
  const [failed, setFailed] = useState(false);
  if (!deck.thumbnail || failed) return <Placeholder deck={deck} />;
  return <img className="sm-deck-thumb" src={decksApi.thumbnailUrl(deck.id, deck.updatedAt)} alt="" loading="lazy" onError={() => setFailed(true)} />;
}

/**
 * "My presentations" (002-workspace US2): every deck of the signed-in person, newest
 * first, with a thumbnail (or placeholder), title and "Edited …"; search narrows as you type.
 */
export function MyPresentations({
  decks,
  error,
  openDeckId,
  onOpen,
  onNewStory,
  onImport,
  actions,
  onOpenTrash,
  now,
}: {
  decks: DeckSummary[] | null;
  error?: string | null;
  /** The deck currently open in the editor (marked "Open"). */
  openDeckId?: string | null;
  onOpen: (deck: DeckSummary) => void;
  onNewStory: () => void;
  onImport: () => void;
  /** Card menu (US4), rendered inside each card. */
  actions?: (deck: DeckSummary) => React.ReactNode;
  /** Opens "Recently deleted" (US4). */
  onOpenTrash?: () => void;
  now?: number;
}) {
  const [query, setQuery] = useState("");
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (decks ?? []).filter((d) => !q || d.title.toLowerCase().includes(q));
  }, [decks, query]);

  return (
    <section className="sm-decks" aria-labelledby="sm-decks-title">
      <header className="sm-decks-head">
        <h2 id="sm-decks-title">My presentations{decks?.length ? <span className="sm-decks-count">{decks.length}</span> : null}</h2>
        <div className="sm-decks-tools">
          {onOpenTrash ? <button className="sm-decks-trash" onClick={onOpenTrash}>Recently deleted</button> : null}
          {decks && decks.length > 1 ? (
            <input
              className="sm-decks-search"
              type="search"
              placeholder="Search by title"
              aria-label="Search presentations by title"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          ) : null}
        </div>
      </header>

      {error ? <p className="sm-decks-note" role="alert">{error}</p> : null}
      {!decks && !error ? <p className="sm-decks-note">Loading your presentations…</p> : null}

      {decks && decks.length === 0 ? (
        <div className="sm-decks-empty">
          <p>Your presentations will appear here, saved automatically as you work.</p>
          <div>
            <button className="sl-primary" onClick={onNewStory}>✨ Start from an idea</button>
            <button onClick={onImport}>📥 Import a PowerPoint or PDF</button>
          </div>
        </div>
      ) : null}

      {decks && decks.length > 0 && shown.length === 0 ? <p className="sm-decks-note">No presentation matches “{query}”.</p> : null}

      {shown.length ? (
        <ul className="sm-decks-grid">
          {shown.map((d) => (
            <li key={d.id} className="sm-deck-card">
              <button className="sm-deck-open" onClick={() => onOpen(d)} aria-label={`Open ${d.title}`}>
                <span className="sm-deck-frame">
                  <Thumb deck={d} />
                  {d.id === openDeckId ? <span className="sm-deck-badge">Open</span> : null}
                </span>
                <span className="sm-deck-title">{d.title}</span>
                <span className="sm-deck-meta">
                  Edited {relativeTime(d.updatedAt, now)} · {d.slideCount} {d.slideCount === 1 ? "slide" : "slides"}
                </span>
              </button>
              {actions ? <div className="sm-deck-actions">{actions(d)}</div> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
