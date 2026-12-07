"use client";
import { LogoMark, Wordmark } from "../Logo.tsx";
import { UserMenu } from "../auth/UserMenu.tsx";
import { useUser } from "../auth/AuthGate.tsx";
import type { DeckSummary } from "./api.ts";
import { relativeTime } from "./MyPresentations.tsx";

/**
 * The person's dashboard: where their saved presentations live (002-workspace US2),
 * separate from the landing page. A greeting, a few quick actions, a summary of their
 * work, then "My presentations" (passed in as children, with its card menus and dialogs).
 */
export function Dashboard({
  decks,
  onHome,
  onNewStory,
  onImportPptx,
  onImportHtml,
  notice,
  children,
  now,
}: {
  decks: DeckSummary[] | null;
  onHome: () => void;
  onNewStory: () => void;
  onImportPptx: () => void;
  onImportHtml: () => void;
  /** A one-off notice above the list (the carried-over browser deck, US6). */
  notice?: React.ReactNode;
  children?: React.ReactNode;
  now?: number;
}) {
  const user = useUser()?.user;
  const firstName = user?.displayName.split(/\s+/)[0];
  const slides = decks?.reduce((n, d) => n + d.slideCount, 0) ?? 0;
  const latest = decks?.[0];

  return (
    <div className="sl-home sm-dash">
      <div className="sl-home-ambient" aria-hidden>
        <i /><i /><i />
      </div>

      <header className="sl-home-top">
        <button className="sl-home-brand sm-dash-brand" onClick={onHome} title="Back to home">
          <LogoMark size={34} />
          <Wordmark />
        </button>
        <nav className="sl-home-top-right" aria-label="Main">
          <button className="sm-nav-link" onClick={onHome}>Home</button>
          <span className="sm-nav-link on" aria-current="page">My dashboard</span>
          <UserMenu />
        </nav>
      </header>

      <main className="sm-dash-main">
        <div className="sm-dash-head">
          <div>
            <p className="sl-home-eyebrow"><span className="sl-home-pulse" aria-hidden /> DASHBOARD</p>
            <h1 className="sm-dash-title">{firstName ? `Welcome back, ${firstName}` : "Your workspace"}</h1>
            <p className="sm-dash-sub">Every presentation you create or import is saved here automatically.</p>
          </div>
          <div className="sm-dash-quick">
            <button className="sm-btn sm-btn-primary" onClick={onNewStory}>✨ New from an idea</button>
            <button className="sm-btn" onClick={onImportPptx}>📥 Import PowerPoint or PDF</button>
            <button className="sm-btn" onClick={onImportHtml}>✎ Open an exported deck</button>
          </div>
        </div>

        {decks && decks.length ? (
          <dl className="sm-dash-stats">
            <div>
              <dt>Presentations</dt>
              <dd>{decks.length}</dd>
            </div>
            <div>
              <dt>Slides</dt>
              <dd>{slides}</dd>
            </div>
            <div>
              <dt>Last edited</dt>
              <dd title={latest?.title}>{latest ? relativeTime(latest.updatedAt, now) : "—"}</dd>
            </div>
          </dl>
        ) : null}

        {notice}
        {children}
      </main>
    </div>
  );
}
