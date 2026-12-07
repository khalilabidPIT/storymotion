import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, apiFetch } from "./api.ts";

export interface AccessEvent {
  id: number;
  at: string;
  type: string;
  user: { id: string; displayName: string; email: string } | null;
  actor: string | null;
  capability: string | null;
  outcome: "ok" | "refused";
  reason: string | null;
}

export const LABELS: Record<string, string> = {
  sign_in: "Signed in",
  sign_in_refused: "Sign-in refused",
  sign_out: "Signed out",
  session_expired: "Session expired",
  access_denied: "Access denied",
  user_created: "Profile created",
  user_disabled: "Disabled",
  user_enabled: "Enabled",
  role_changed: "Role changed",
};

export const REASONS: Record<string, string> = {
  not_signed_in: "Not signed in",
  session_expired: "Session expired",
  disabled: "Account disabled",
  forbidden: "Admins only",
  csrf: "Blocked request",
  rate_limited: "Too many attempts",
  unknown_account: "Unknown account",
  forbidden_origin: "Blocked origin",
};

type Filter = "all" | "refused";

function formatWhen(iso: string) {
  const d = new Date(iso);
  const sameDay = d.toDateString() === new Date().toDateString();
  return {
    time: d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
    date: sameDay ? "Today" : d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }),
    full: d.toLocaleString(),
  };
}

function Person({ e }: { e: AccessEvent }) {
  if (e.user) {
    return (
      <>
        <span className="sm-log-strong">{e.user.displayName}</span>
        <span className="sm-log-sub">{e.user.email}</span>
      </>
    );
  }
  if (e.actor?.startsWith("cli:")) {
    return (
      <>
        <span className="sm-log-strong">Command line</span>
        <span className="sm-log-sub">{e.actor.slice(4)}</span>
      </>
    );
  }
  return <span className="sm-log-sub">Not signed in</span>;
}

/** Admin-only list of recent access events (FR-015). The server enforces the role. */
export function AccessLogDialog({ onClose, initialEvents }: { onClose: () => void; initialEvents?: AccessEvent[] }) {
  const [events, setEvents] = useState<AccessEvent[] | null>(initialEvents ?? null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(!initialEvents);
  const [filter, setFilter] = useState<Filter>("all");
  const closeRef = useRef<HTMLButtonElement>(null);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    apiFetch("/api/admin/access-events?limit=200")
      .then(async (res) => {
        if (!res.ok) throw new ApiError(((await res.json().catch(() => ({}))) as { error?: string }).error || "failed", res.status);
        setEvents(((await res.json()) as { events: AccessEvent[] }).events);
      })
      .catch((e) => setError(e instanceof ApiError && e.reason === "forbidden" ? "Only admins can see the access log." : "Could not load the access log."))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (!initialEvents) load();
  }, [initialEvents, load]);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      previous?.focus?.();
    };
  }, [onClose]);

  const refusedCount = events?.filter((e) => e.outcome === "refused").length ?? 0;
  const shown = events ? (filter === "refused" ? events.filter((e) => e.outcome === "refused") : events) : null;

  return (
    <div className="sm-dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sm-dialog" role="dialog" aria-modal="true" aria-labelledby="sm-log-title">
        <header className="sm-dialog-head">
          <div>
            <h2 id="sm-log-title">Access log</h2>
            <p className="sm-dialog-sub">Sign-ins, sign-outs and refused requests, newest first.</p>
          </div>
          <div className="sm-dialog-actions">
            {!initialEvents ? (
              <button className="sm-btn" onClick={load} disabled={loading}>{loading ? "Loading…" : "Refresh"}</button>
            ) : null}
            <button ref={closeRef} className="sm-btn sm-btn-icon" onClick={onClose} aria-label="Close">✕</button>
          </div>
        </header>

        {events ? (
          <div className="sm-seg" role="tablist" aria-label="Filter events">
            <button role="tab" aria-selected={filter === "all"} className={filter === "all" ? "on" : ""} onClick={() => setFilter("all")}>
              All <span className="sm-seg-count">{events.length}</span>
            </button>
            <button role="tab" aria-selected={filter === "refused"} className={filter === "refused" ? "on" : ""} onClick={() => setFilter("refused")}>
              Refused <span className="sm-seg-count">{refusedCount}</span>
            </button>
          </div>
        ) : null}

        {error ? <p className="sm-signin-message" role="alert">{error}</p> : null}
        {!events && !error ? <p className="sm-signin-muted">Loading…</p> : null}

        {shown ? (
          <div className="sm-log-scroll">
            <table className="sm-log">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Person</th>
                  <th>Event</th>
                  <th>Request</th>
                  <th>Result</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((e) => {
                  const when = formatWhen(e.at);
                  const reason = e.reason ? REASONS[e.reason] || e.reason : null;
                  return (
                    <tr key={e.id}>
                      <td title={when.full}>
                        <span className="sm-log-strong sm-log-num">{when.time}</span>
                        <span className="sm-log-sub">{when.date}</span>
                      </td>
                      <td><Person e={e} /></td>
                      <td>{LABELS[e.type] || e.type}</td>
                      <td className="sm-log-mono">{e.capability || <span className="sm-log-sub">—</span>}</td>
                      <td>
                        {e.outcome === "ok" ? (
                          <span className="sm-pill sm-pill-ok">OK</span>
                        ) : (
                          <>
                            <span className="sm-pill sm-pill-refused">Refused</span>
                            {reason ? <span className="sm-log-sub" data-reason={e.reason}>{reason}</span> : null}
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {!shown.length ? <p className="sm-log-empty">{filter === "refused" ? "No refused requests." : "No events yet."}</p> : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
