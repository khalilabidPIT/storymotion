import { useEffect, useState } from "react";
import { LogoMark, Wordmark } from "../Logo.tsx";
import { ApiError, getProviders, signInLocal, type Providers, type SignedOutReason, type User } from "./api.ts";

const MESSAGES: Record<string, string> = {
  session_expired: "Your session expired. Sign in again to continue where you were.",
  disabled: "Your access to StoryMotion is disabled. Contact an administrator.",
  signed_out: "You were signed out. Sign in again to continue.",
  rate_limited: "Too many sign-in attempts. Wait a minute and try again.",
  unknown_account: "That test account no longer exists.",
  forbidden_origin: "Local sign-in only works from this computer (http://127.0.0.1 or localhost).",
  unreachable: "The StoryMotion server is not reachable. Is `npm run api` running?",
};

const messageFor = (reason?: SignedOutReason | null) => (reason && reason !== "not_signed_in" ? MESSAGES[reason] || "Sign in to continue." : null);

/**
 * The sign-in screen. Provider-driven: today the local development picker (one button
 * per test account); Microsoft sign-in later adds a "redirect" variant here only.
 */
export function SignInScreen({
  reason,
  onSignedIn,
  initialProviders,
  overlay = false,
}: {
  reason?: SignedOutReason | null;
  onSignedIn: (user: User) => void;
  /** Static renders (smoke test) pass the providers instead of fetching them. */
  initialProviders?: Providers;
  overlay?: boolean;
}) {
  const [providers, setProviders] = useState<Providers | null>(initialProviders ?? null);
  const [message, setMessage] = useState<string | null>(messageFor(reason));
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => setMessage(messageFor(reason)), [reason]);

  useEffect(() => {
    if (initialProviders) return;
    getProviders()
      .then(setProviders)
      .catch(() => setMessage(MESSAGES.unreachable));
  }, [initialProviders]);

  const pick = async (accountId: string) => {
    setBusy(accountId);
    setMessage(null);
    try {
      onSignedIn(await signInLocal(accountId));
    } catch (e) {
      setMessage(e instanceof ApiError ? MESSAGES[e.reason] || e.message : MESSAGES.unreachable);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className={overlay ? "sm-signin sm-signin-overlay" : "sm-signin"} role={overlay ? "dialog" : undefined} aria-modal={overlay || undefined}>
      <div className="sm-signin-card">
        <div className="sm-signin-brand">
          <LogoMark size={34} />
          <Wordmark />
        </div>
        <h1 className="sm-signin-title">Sign in to StoryMotion</h1>
        {message ? <p className="sm-signin-message" role="alert">{message}</p> : null}
        {!providers ? (
          <p className="sm-signin-muted">Loading sign-in options…</p>
        ) : providers.provider.kind === "picker" ? (
          <>
            <p className="sm-signin-muted">
              <span className="sm-signin-badge">{providers.provider.label}</span> Choose a test account. No password: this works only on a
              development machine.
            </p>
            <ul className="sm-signin-accounts">
              {(providers.accounts || []).map((a) => (
                <li key={a.id}>
                  <button className="sm-signin-account" onClick={() => pick(a.id)} disabled={busy !== null} aria-busy={busy === a.id}>
                    <span className="sm-signin-avatar" aria-hidden>{a.displayName.slice(0, 1)}</span>
                    <span className="sm-signin-who">
                      <span className="sm-signin-name">{a.displayName}</span>
                      <span className="sm-signin-email">{a.email}</span>
                    </span>
                    <span className={`sm-role sm-role-${a.role}`}>{a.role}</span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="sm-signin-muted">This sign-in method is not supported yet.</p>
        )}
      </div>
    </div>
  );
}
