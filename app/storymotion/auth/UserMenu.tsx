import { useCallback, useState } from "react";
import { createPortal } from "react-dom";
import { AccessLogDialog } from "./AccessLogDialog.tsx";
import { useUser } from "./AuthGate.tsx";

/**
 * Who is signed in (FR-005), sign-out, and — for admins only (FR-016; the server
 * enforces it, FR-014) — the access log and the back-office (004-admin). Renders nothing
 * outside the sign-in gate.
 */
export const OPEN_ADMIN_EVENT = "storymotion:open-admin";

export function UserMenu() {
  const ctx = useUser();
  const [logOpen, setLogOpen] = useState(false);
  const closeLog = useCallback(() => setLogOpen(false), []);
  if (!ctx) return null;
  const { user, signOut } = ctx;
  return (
    <div className="sm-user" title={user.email}>
      <span className="sm-user-avatar" aria-hidden>{user.displayName.slice(0, 1)}</span>
      <span className="sm-user-name">{user.displayName}</span>
      <span className={`sm-role sm-role-${user.role}`}>{user.role}</span>
      {user.role === "admin" ? (
        <>
          <button className="sm-btn sm-user-log" onClick={() => window.dispatchEvent(new CustomEvent(OPEN_ADMIN_EVENT))}>Back-office</button>
          <button className="sm-btn sm-user-log" onClick={() => setLogOpen(true)} aria-haspopup="dialog">Access log</button>
        </>
      ) : null}
      <button className="sm-btn sm-user-signout" onClick={() => void signOut()}>Sign out</button>
      {/* Portal: the header is its own stacking context, so the dialog must live at <body> level to sit above the page. */}
      {logOpen ? createPortal(<AccessLogDialog onClose={closeLog} />, document.body) : null}
    </div>
  );
}
