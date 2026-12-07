"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { adminApi, relativeWhen, type PeoplePage } from "./api.ts";
import type { OnAdminError } from "./AdminConsole.tsx";
import { PersonPanel } from "./PersonPanel.tsx";

const SORTS = [
  { id: "name", label: "Name" },
  { id: "last_seen", label: "Last seen" },
  { id: "presentations", label: "Presentations" },
];

const shortDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

/** People: search, filters, sort and paging; a row opens the person's panel (US1, FR-004). */
export function People({
  onError,
  openTrailFor,
  days,
  initial,
  now,
}: {
  onError: OnAdminError;
  openTrailFor?: (personId: string) => void;
  /** The Overview period, used for "generated in the last N days". */
  days?: number;
  initial?: PeoplePage;
  now?: number;
}) {
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  const [role, setRole] = useState("");
  const [status, setStatus] = useState("");
  const [sort, setSort] = useState("name");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<PeoplePage | null>(initial ?? null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(!initial);
  const [selected, setSelected] = useState<string | null>(null);

  // Debounce the search box (300 ms); a new search starts at page 1.
  useEffect(() => {
    const t = setTimeout(() => {
      setQ(text.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [text]);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    adminApi
      .people({ q, role, status, sort, page })
      .then(setData)
      .catch((e) => {
        onError(e);
        setError("Could not load people. Try again in a moment.");
      })
      .finally(() => setLoading(false));
  }, [q, role, status, sort, page, onError]);

  // With initial data (smoke test), the first load is skipped.
  const skipFirst = useRef(Boolean(initial));
  useEffect(() => {
    if (skipFirst.current) {
      skipFirst.current = false;
      return;
    }
    load();
  }, [load]);

  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <div className="sm-admin-people">
      <div className="sm-admin-filters">
        <input
          className="sm-decks-search"
          type="search"
          placeholder="Search name or email"
          aria-label="Search people"
          value={text}
          maxLength={100}
          onChange={(e) => setText(e.target.value)}
        />
        <select className="sm-field sm-admin-select" aria-label="Role" value={role} onChange={(e) => (setRole(e.target.value), setPage(1))}>
          <option value="">All roles</option>
          <option value="user">Users</option>
          <option value="admin">Admins</option>
        </select>
        <select className="sm-field sm-admin-select" aria-label="Status" value={status} onChange={(e) => (setStatus(e.target.value), setPage(1))}>
          <option value="">Any status</option>
          <option value="active">Active</option>
          <option value="disabled">Disabled</option>
        </select>
        <label className="sm-admin-sort">
          <span>Sort by</span>
          <select className="sm-field sm-admin-select" value={sort} onChange={(e) => (setSort(e.target.value), setPage(1))}>
            {SORTS.map((s) => (
              <option key={s.id} value={s.id}>{s.label}</option>
            ))}
          </select>
        </label>
        {data ? <span className="sm-decks-count" aria-live="polite">{data.total} {data.total === 1 ? "person" : "people"}</span> : null}
      </div>

      {error ? <p className="sm-field-error" role="alert">{error}</p> : null}
      {!data && loading ? <p className="sm-decks-note">Loading people…</p> : null}

      {data ? (
        <div className="sm-admin-card sm-log-scroll" aria-busy={loading}>
          <table className="sm-log sm-admin-table">
            <thead>
              <tr>
                <th>Person</th>
                <th>Role</th>
                <th>Status</th>
                <th>First sign-in</th>
                <th>Last seen</th>
                <th className="sm-log-num">Presentations</th>
              </tr>
            </thead>
            <tbody>
              {data.people.map((p) => (
                <tr key={p.id} className="sm-admin-row" tabIndex={0} onClick={() => setSelected(p.id)} onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), setSelected(p.id))}>
                  <td>
                    <span className="sm-log-strong">{p.displayName}</span>
                    <span className="sm-log-sub">{p.email}</span>
                  </td>
                  <td><span className={`sm-role sm-role-${p.role}`}>{p.role}</span></td>
                  <td><span className={`sm-pill ${p.status === "active" ? "sm-pill-ok" : "sm-pill-refused"}`}>{p.status === "active" ? "Active" : "Disabled"}</span></td>
                  <td>{shortDate(p.firstSignInAt)}</td>
                  <td title={p.lastSeenAt ?? undefined}>{relativeWhen(p.lastSeenAt, now)}</td>
                  <td className="sm-log-num">{p.presentations}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!data.people.length ? <p className="sm-log-empty">Nobody matches.</p> : null}
        </div>
      ) : null}

      {data && pages > 1 ? (
        <nav className="sm-admin-pager" aria-label="Pages">
          <button className="sm-btn" disabled={page <= 1 || loading} onClick={() => setPage(page - 1)}>← Previous</button>
          <span>Page {page} of {pages}</span>
          <button className="sm-btn" disabled={page >= pages || loading} onClick={() => setPage(page + 1)}>Next →</button>
        </nav>
      ) : null}

      {selected ? (
        <PersonPanel
          personId={selected}
          days={days}
          onClose={() => setSelected(null)}
          onChanged={load}
          onError={onError}
          openTrailFor={openTrailFor}
          now={now}
        />
      ) : null}
    </div>
  );
}
