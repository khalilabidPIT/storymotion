"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Toast } from "../workspace/DeckActions.tsx";
import { AdminApiError, adminApi, relativeWhen, type PersonDetail, type PersonRow } from "./api.ts";
import type { OnAdminError } from "./AdminConsole.tsx";
import { PersonActivity } from "./PersonActivity.tsx";

export type ChangeKind = "disable" | "enable" | "promote" | "demote";

const NOTE_MAX = 500;

const CHANGES: Record<ChangeKind, { title: string; button: string; text: (name: string) => string; required: boolean; danger: boolean }> = {
  disable: {
    title: "Disable this person?",
    button: "Disable",
    text: (n) => `${n} is signed out at their next request and cannot sign in until enabled again. Their presentations are kept.`,
    required: true,
    danger: true,
  },
  enable: { title: "Enable this person?", button: "Enable", text: (n) => `${n} can sign in again and finds their presentations as they left them.`, required: false, danger: false },
  promote: { title: "Make this person an admin?", button: "Make admin", text: (n) => `${n} gets the back-office and can manage everyone, including you.`, required: false, danger: false },
  demote: { title: "Remove admin role?", button: "Remove admin role", text: (n) => `${n} keeps their account and presentations but loses the back-office.`, required: true, danger: true },
};

/** Keep Tab inside the dialog; Escape cancels. */
function useDialogKeys(ref: React.RefObject<HTMLElement | null>, onClose: () => void) {
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") return onClose();
      if (e.key !== "Tab" || !ref.current) return;
      const items = [...ref.current.querySelectorAll<HTMLElement>("button:not(:disabled), textarea, input, select, a[href]")];
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) (e.preventDefault(), last.focus());
      else if (!e.shiftKey && document.activeElement === last) (e.preventDefault(), first.focus());
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      previous?.focus?.();
    };
  }, [ref, onClose]);
}

/** Confirm one change with a written reason (required for disable and demote, FR-008). */
export function ConfirmChange({
  kind,
  person,
  onConfirm,
  onClose,
}: {
  kind: ChangeKind;
  person: PersonRow;
  onConfirm: (reason: string) => Promise<void>;
  onClose: () => void;
}) {
  const c = CHANGES[kind];
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useDialogKeys(box, onClose);
  const clean = reason.trim();
  const blocked = busy || (c.required && !clean) || reason.length > NOTE_MAX;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (blocked) return;
    setBusy(true);
    setError(null);
    try {
      await onConfirm(clean);
    } catch (err) {
      setError(err instanceof AdminApiError && err.message !== err.code ? err.message : "That didn't work. Try again in a moment.");
      setBusy(false);
    }
  };
  return (
    <div className="sm-dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={box} className="sm-dialog sm-dialog-small" role="dialog" aria-modal="true" aria-labelledby="sm-confirm-title">
        <header className="sm-dialog-head">
          <h2 id="sm-confirm-title">{c.title}</h2>
        </header>
        <form className="sm-dialog-body" onSubmit={submit}>
          <p className="sm-dialog-text">{c.text(person.displayName)}</p>
          <label className="sm-admin-label" htmlFor="sm-confirm-reason">
            Reason {c.required ? <b>(required)</b> : <span className="sm-log-sub">(optional)</span>}
          </label>
          <textarea
            id="sm-confirm-reason"
            className="sm-field sm-admin-reason"
            autoFocus
            rows={3}
            maxLength={NOTE_MAX + 50}
            value={reason}
            placeholder={c.required ? "Why? Other admins see this in the activity trail." : "Shown in the activity trail."}
            onChange={(e) => (setReason(e.target.value), setError(null))}
          />
          <p className={`sm-admin-counter${reason.length > NOTE_MAX ? " over" : ""}`}>{reason.length} / {NOTE_MAX}</p>
          {error ? <p className="sm-field-error" role="alert">{error}</p> : null}
          <div className="sm-dialog-buttons">
            <button type="button" className="sm-btn" onClick={onClose}>Cancel</button>
            <button type="submit" className={`sm-btn ${c.danger ? "sm-btn-danger" : "sm-btn-primary"}`} disabled={blocked} data-confirm={kind}>
              {busy ? "Saving…" : c.button}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

const longDate = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "never");

/** A person's profile, the admin actions on it (US1) and their activity (US3). */
export function PersonPanel({
  personId,
  days,
  onClose,
  onChanged,
  onError,
  openTrailFor,
  initial,
  now,
}: {
  personId: string;
  days?: number;
  onClose: () => void;
  onChanged?: () => void;
  onError: OnAdminError;
  openTrailFor?: (personId: string) => void;
  initial?: PersonDetail;
  now?: number;
}) {
  const [detail, setDetail] = useState<PersonDetail | null>(initial ?? null);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<ChangeKind | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const closeConfirm = useCallback(() => setConfirm(null), []);
  const closeSelf = useCallback(() => {
    if (!confirm) onClose();
  }, [confirm, onClose]);
  useDialogKeys(box, closeSelf);

  const load = useCallback(() => {
    adminApi
      .person(personId, days)
      .then((d) => {
        setDetail(d);
        setError(null);
      })
      .catch((e) => {
        onError(e);
        setError(e instanceof AdminApiError && e.status === 404 ? "This person no longer exists." : "Could not load this person.");
      });
  }, [personId, days, onError]);
  useEffect(() => {
    if (!initial) load();
  }, [initial, load]);

  const run = async (kind: ChangeKind, reason: string) => {
    const id = personId;
    try {
      const r =
        kind === "disable" || kind === "enable"
          ? await adminApi.setStatus(id, kind === "disable" ? "disabled" : "active", reason || undefined)
          : await adminApi.setRole(id, kind === "promote" ? "admin" : "user", reason || undefined);
      setConfirm(null);
      setToast(
        r.unchanged
          ? "Nothing to change."
          : { disable: "Disabled.", enable: "Enabled.", promote: "Now an admin.", demote: "Admin role removed." }[kind] + ` ${r.person.displayName}`,
      );
      load();
      onChanged?.();
    } catch (e) {
      onError(e);
      throw e;
    }
  };

  const p = detail?.person;
  const blockedReason = (kind: ChangeKind): string | null => {
    if (!detail || (kind !== "disable" && kind !== "demote")) return null;
    if (detail.isSelf) return "You can't disable or demote yourself.";
    if (detail.isLastActiveAdmin) return "StoryMotion needs at least one active admin.";
    return null;
  };
  const actions: ChangeKind[] = p ? [p.status === "active" ? "disable" : "enable", p.role === "admin" ? "demote" : "promote"] : [];

  return createPortal(
    <div className="sm-dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && closeSelf()}>
      <div ref={box} className="sm-dialog sm-dialog-medium sm-person" role="dialog" aria-modal="true" aria-labelledby="sm-person-title">
        <header className="sm-dialog-head">
          <div>
            <h2 id="sm-person-title">{p ? p.displayName : "Person"}</h2>
            {p ? <p className="sm-dialog-sub">{p.email}</p> : null}
          </div>
          <div className="sm-dialog-actions">
            <button className="sm-btn sm-btn-icon" onClick={onClose} aria-label="Close">✕</button>
          </div>
        </header>
        <div className="sm-dialog-body">
          {error ? <p className="sm-field-error" role="alert">{error}</p> : null}
          {!p && !error ? <p className="sm-decks-note">Loading…</p> : null}
          {p && detail ? (
            <>
              <dl className="sm-person-facts">
                <div><dt>Role</dt><dd><span className={`sm-role sm-role-${p.role}`}>{p.role}</span></dd></div>
                <div><dt>Status</dt><dd><span className={`sm-pill ${p.status === "active" ? "sm-pill-ok" : "sm-pill-refused"}`}>{p.status === "active" ? "Active" : "Disabled"}</span></dd></div>
                <div><dt>First sign-in</dt><dd>{longDate(p.firstSignInAt)}</dd></div>
                <div><dt>Last sign-in</dt><dd>{longDate(p.lastSignInAt)}</dd></div>
              </dl>

              <div className="sm-person-actions">
                {actions.map((kind) => {
                  const why = blockedReason(kind);
                  return (
                    <button
                      key={kind}
                      className={`sm-btn ${kind === "disable" || kind === "demote" ? "sm-btn-danger-outline" : ""}`}
                      disabled={Boolean(why)}
                      title={why ?? undefined}
                      onClick={() => setConfirm(kind)}
                    >
                      {CHANGES[kind].button}
                    </button>
                  );
                })}
                {openTrailFor ? (
                  <button className="sm-decks-trash" onClick={() => (onClose(), openTrailFor(p.id))}>See in activity trail</button>
                ) : null}
              </div>
              {actions.some((k) => blockedReason(k)) ? <p className="sm-log-sub sm-person-why">{actions.map(blockedReason).find(Boolean)}</p> : null}

              <PersonActivity detail={detail} now={now} />
            </>
          ) : null}
        </div>
      </div>
      {confirm && p ? <ConfirmChange kind={confirm} person={p} onConfirm={(reason) => run(confirm, reason)} onClose={closeConfirm} /> : null}
      {toast ? <Toast text={toast} onDone={() => setToast(null)} /> : null}
    </div>,
    document.body,
  );
}
