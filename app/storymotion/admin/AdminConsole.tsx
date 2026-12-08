"use client";
import { useCallback, useState } from "react";
import { LogoMark, Wordmark } from "../Logo.tsx";
import { UserMenu } from "../auth/UserMenu.tsx";
import { AdminApiError, remember } from "./api.ts";

export type AdminTab = "overview" | "decks" | "people" | "templates" | "trail";

const TABS: { id: AdminTab; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "decks", label: "Decks" },
  { id: "people", label: "People" },
  { id: "templates", label: "Templates" },
  { id: "trail", label: "Activity trail" },
];

/** Children report errors here: losing the admin role (403) or the session (401) leaves the console. */
export type OnAdminError = (e: unknown) => void;

/**
 * The admin back-office (004-admin): Overview, People and Activity trail. Shown only to
 * admins; the server refuses every admin route to anyone else (FR-001).
 */
export function AdminConsole({
  onExit,
  initialTab,
  renderTab,
}: {
  onExit: () => void;
  initialTab?: AdminTab;
  /** The content of each tab (lets the app and the smoke test supply it). */
  renderTab?: (tab: AdminTab, ctx: { onError: OnAdminError; openTrailFor: (personId: string) => void; trailTarget: string | null }) => React.ReactNode;
}) {
  const [tab, setTabState] = useState<AdminTab>(() => {
    if (initialTab) return initialTab;
    const saved = remember("sm-admin-tab");
    return saved === "decks" || saved === "people" || saved === "templates" || saved === "trail" ? saved : "overview";
  });
  const [trailTarget, setTrailTarget] = useState<string | null>(null);
  const setTab = (t: AdminTab) => {
    setTabState(t);
    remember("sm-admin-tab", t);
  };
  const onError = useCallback<OnAdminError>(
    (e) => {
      if (e instanceof AdminApiError && (e.status === 401 || e.status === 403) && e.code !== "csrf") onExit();
    },
    [onExit],
  );
  const openTrailFor = (personId: string) => {
    setTrailTarget(personId);
    setTab("trail");
  };

  return (
    <div className="sl-home sm-dash sm-admin">
      <div className="sl-home-ambient" aria-hidden>
        <i /><i /><i />
      </div>
      <header className="sl-home-top">
        <button className="sl-home-brand sm-dash-brand" onClick={onExit} title="Back to my dashboard">
          <LogoMark size={34} />
          <Wordmark />
        </button>
        <nav className="sl-home-top-right" aria-label="Main">
          <button className="sm-nav-link" onClick={onExit}>My dashboard</button>
          <span className="sm-nav-link on" aria-current="page">Back-office</span>
          <UserMenu />
        </nav>
      </header>

      <main className="sm-dash-main">
        <div className="sm-dash-head">
          <div>
            <p className="sl-home-eyebrow"><span className="sl-home-pulse" aria-hidden /> ADMIN</p>
            <h1 className="sm-dash-title">Back-office</h1>
            <p className="sm-dash-sub">How StoryMotion is used, what it produced, who can use it, the templates people pick, and every change admins make.</p>
          </div>
        </div>

        <div className="sm-seg sm-admin-tabs" role="tablist" aria-label="Back-office sections">
          {TABS.map((t) => (
            <button
              key={t.id}
              role="tab"
              id={`sm-admin-tab-${t.id}`}
              aria-selected={tab === t.id}
              aria-controls={`sm-admin-panel-${t.id}`}
              className={tab === t.id ? "on" : ""}
              onClick={() => setTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>

        <section className="sm-admin-panel" role="tabpanel" id={`sm-admin-panel-${tab}`} aria-labelledby={`sm-admin-tab-${tab}`}>
          {renderTab ? renderTab(tab, { onError, openTrailFor, trailTarget }) : <p className="sm-decks-note">Loading…</p>}
        </section>
      </main>
    </div>
  );
}
