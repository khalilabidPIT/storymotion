"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { adminApi, isPerson, type AdminAction, type PersonAction, type PersonRef, type PersonRow, type TemplateAction } from "./api.ts";
import type { OnAdminError } from "./AdminConsole.tsx";

const VERBS: Record<PersonAction, string> = {
  disable: "disabled",
  enable: "enabled",
  promote: "made an admin:",
  demote: "removed the admin role from",
};
const TRIED: Record<PersonAction, string> = {
  disable: "tried to disable",
  enable: "tried to enable",
  promote: "tried to make an admin:",
  demote: "tried to remove the admin role from",
};
const REFUSALS: Record<string, string> = {
  self: "Refused: admins can't disable or demote themselves",
  last_admin: "Refused: StoryMotion needs at least one active admin",
  forbidden: "Refused: no longer an admin",
  last_template: "Refused: at least one template must stay available",
  conflict: "Refused: changed by someone else",
};

/** Template changes (005-admin-templates): what each action reads as. */
export const TEMPLATE_LABELS: Record<TemplateAction, string> = {
  template_create: "Created template",
  template_save: "Saved draft",
  template_guide: "Drafted style guide",
  template_publish: "Published changes",
  template_discard: "Discarded draft",
  template_unpublish: "Unpublished",
  template_republish: "Republished",
  template_replace_source: "Replaced source file",
  builtin_hide: "Hid built-in template",
  builtin_show: "Showed built-in template",
  builtin_guide_edit: "Changed the style guide",
  builtin_guide_reset: "Restored the default style guide",
};

const name = (x: AdminAction["admin"]) => (isPerson(x) ? x.displayName : x.label);
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

/** A refused template change: "Alex Admin tried to unpublish — Acme". */
const TEMPLATE_TRIED: Record<TemplateAction, string> = {
  template_create: "create a template",
  template_save: "save a draft of",
  template_guide: "draft the style guide of",
  template_publish: "publish",
  template_discard: "discard the draft of",
  template_unpublish: "unpublish",
  template_republish: "republish",
  template_replace_source: "replace the source file of",
  builtin_hide: "hide",
  builtin_show: "show",
  builtin_guide_edit: "change the style guide of",
  builtin_guide_reset: "restore the default style guide of",
};

/** "Alex Admin disabled Dana Developer";"Alex Admin: Published changes — Acme (version 2)". */
export function sentence(a: AdminAction): string {
  if (a.subject === "template") {
    if (a.outcome === "refused") return `${name(a.admin)} tried to ${TEMPLATE_TRIED[a.action]} — ${a.target.name}`;
    const what = a.action === "template_publish" && a.version === 1 ? "Published" : TEMPLATE_LABELS[a.action];
    return `${name(a.admin)}: ${what} — ${a.target.name}${a.version && a.action.includes("publish") ? ` (version ${a.version})` : ""}`;
  }
  return `${name(a.admin)} ${(a.outcome === "refused" ? TRIED : VERBS)[a.action]} ${name(a.target)}`;
}

/** Every admin change and refused attempt, newest first, with filters (US4, FR-016/017). */
export function ActivityTrail({
  onError,
  initialTarget,
  initial,
}: {
  onError: OnAdminError;
  initialTarget?: string | null;
  initial?: { actions: AdminAction[]; next: string | null; admins?: PersonRow[] };
}) {
  const [admins, setAdmins] = useState<PersonRow[]>(initial?.admins ?? []);
  const [admin, setAdmin] = useState("");
  const [action, setAction] = useState("");
  const [subject, setSubject] = useState<"" | "person" | "template">("");
  const [target, setTarget] = useState<PersonRef | null>(null);
  const [targetText, setTargetText] = useState("");
  const [matches, setMatches] = useState<PersonRow[]>([]);
  const [items, setItems] = useState<AdminAction[] | null>(initial?.actions ?? null);
  const [next, setNext] = useState<string | null>(initial?.next ?? null);
  const [loading, setLoading] = useState(!initial);
  const [error, setError] = useState<string | null>(null);
  const [targetId, setTargetId] = useState<string | null>(initialTarget || null);

  // Who can be filtered on as "admin": current admins (past ones still show in the list).
  useEffect(() => {
    if (initial) return;
    adminApi.people({ role: "admin" }).then((p) => setAdmins(p.people), onError);
  }, [initial, onError]);

  // Opened from a person's panel: show that person's name in the target filter.
  useEffect(() => {
    if (!initialTarget || initial) return;
    adminApi.person(initialTarget).then((d) => setTarget({ id: d.person.id, displayName: d.person.displayName, email: d.person.email }), onError);
  }, [initialTarget, initial, onError]);

  // Target search reuses the people list.
  useEffect(() => {
    const text = targetText.trim();
    if (!text) return setMatches([]);
    const t = setTimeout(() => adminApi.people({ q: text }).then((p) => setMatches(p.people.slice(0, 6)), onError), 300);
    return () => clearTimeout(t);
  }, [targetText, onError]);

  const fetchPage = useCallback(
    (before: string | null) =>
      adminApi.actions({ subject: subject || undefined, admin: admin || undefined, target: targetId || undefined, action: action || undefined, before, limit: 50 }),
    [subject, admin, targetId, action],
  );

  const skipFirst = useRef(Boolean(initial));
  useEffect(() => {
    if (skipFirst.current) {
      skipFirst.current = false;
      return;
    }
    setLoading(true);
    setError(null);
    fetchPage(null)
      .then((r) => {
        setItems(r.actions);
        setNext(r.next);
      })
      .catch((e) => {
        onError(e);
        setError("Could not load the activity trail.");
      })
      .finally(() => setLoading(false));
  }, [fetchPage, onError]);

  const more = () => {
    if (next === null) return;
    setLoading(true);
    fetchPage(next)
      .then((r) => {
        setItems((old) => [...(old ?? []), ...r.actions]);
        setNext(r.next);
      })
      .catch((e) => {
        onError(e);
        setError("Could not load more entries.");
      })
      .finally(() => setLoading(false));
  };

  return (
    <div className="sm-admin-trail">
      <div className="sm-admin-filters">
        <select className="sm-field sm-admin-select" aria-label="Changes to" value={subject} onChange={(e) => (setSubject(e.target.value as typeof subject), setAction(""))}>
          <option value="">All changes</option>
          <option value="person">People</option>
          <option value="template">Templates</option>
        </select>
        <select className="sm-field sm-admin-select" aria-label="Admin" value={admin} onChange={(e) => setAdmin(e.target.value)}>
          <option value="">Any admin</option>
          {admins.map((a) => (
            <option key={a.id} value={a.id}>{a.displayName}</option>
          ))}
          <option value="cli">Command line (CLI)</option>
        </select>
        <select className="sm-field sm-admin-select" aria-label="Action" value={action} onChange={(e) => setAction(e.target.value)}>
          <option value="">Any action</option>
          {subject !== "template" ? (
            <>
              <option value="disable">Disable</option>
              <option value="enable">Enable</option>
              <option value="promote">Make admin</option>
              <option value="demote">Remove admin role</option>
            </>
          ) : null}
          {subject !== "person"
            ? (Object.keys(TEMPLATE_LABELS) as TemplateAction[]).map((k) => (
                <option key={k} value={k}>{TEMPLATE_LABELS[k]}</option>
              ))
            : null}
        </select>
        {targetId ? (
          <span className="sm-admin-chip">
            About: {target?.displayName ?? "…"}
            <button aria-label="Clear person filter" onClick={() => (setTarget(null), setTargetId(null), setTargetText(""))}>✕</button>
          </span>
        ) : (
          <div className="sm-admin-target">
            <input
              className="sm-decks-search"
              type="search"
              aria-label="Filter by person"
              placeholder="About a person…"
              value={targetText}
              onChange={(e) => setTargetText(e.target.value)}
            />
            {matches.length ? (
              <ul className="sm-menu-list sm-admin-matches">
                {matches.map((m) => (
                  <li key={m.id}>
                    <button onClick={() => (setTarget({ id: m.id, displayName: m.displayName, email: m.email }), setTargetId(m.id), setMatches([]), setTargetText(""))}>
                      {m.displayName} <span className="sm-log-sub">{m.email}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        )}
      </div>

      {error ? <p className="sm-field-error" role="alert">{error}</p> : null}
      {!items && loading ? <p className="sm-decks-note">Loading…</p> : null}

      {items ? (
        <div className="sm-admin-card">
          <ul className="sm-trail-list" aria-busy={loading}>
            {items.map((a) => (
              <li key={`${a.subject ?? "person"}-${a.id}`} className={a.outcome === "refused" ? "sm-trail-refused" : ""} data-action={a.action} data-subject={a.subject ?? "person"}>
                <time dateTime={a.at} className="sm-log-sub">{when(a.at)}</time>
                <div>
                  <span className="sm-log-strong">{sentence(a)}</span>
                  {a.subject !== "template" && a.note ? <q className="sm-trail-note">{a.note}</q> : null}
                  {a.outcome === "refused" ? (
                    <span className="sm-pill sm-pill-refused" data-reason={a.refusal}>{REFUSALS[a.refusal ?? ""] ?? "Refused"}</span>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
          {!items.length ? <p className="sm-log-empty">No admin actions match.</p> : null}
        </div>
      ) : null}
      {next !== null ? (
        <div className="sm-admin-pager">
          <button className="sm-btn" onClick={more} disabled={loading}>{loading ? "Loading…" : "Load more"}</button>
        </div>
      ) : null}
    </div>
  );
}
