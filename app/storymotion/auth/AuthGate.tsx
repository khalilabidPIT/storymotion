import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { setPersistenceOwner } from "../persistence.ts";
import { getMe, signOut as apiSignOut, SIGNED_OUT_EVENT, type Providers, type SignedOutReason, type User } from "./api.ts";
import { SignInScreen } from "./SignInScreen.tsx";

interface UserContextValue {
  user: User;
  signOut: () => Promise<void>;
}

const UserContext = createContext<UserContextValue | null>(null);

/** The signed-in person (null outside the gate, e.g. in isolated component renders). */
export function useUser(): UserContextValue | null {
  return useContext(UserContext);
}

type GateState =
  | { status: "loading" }
  | { status: "signedOut"; reason?: SignedOutReason }
  | { status: "signedIn"; user: User; overlay?: SignedOutReason };

export type InitialGateState = "signedOut" | { user: User; expired?: boolean };

function stateFrom(initial?: InitialGateState): GateState {
  if (!initial) return { status: "loading" };
  if (initial === "signedOut") return { status: "signedOut" };
  setPersistenceOwner(initial.user.id);
  return { status: "signedIn", user: initial.user, overlay: initial.expired ? "session_expired" : undefined };
}

/**
 * Sign-in gate around the whole app (FR-001, FR-004).
 * Signed out: only the sign-in screen. Signed in: the app, with the person's storage.
 * When the session ends while the app is open (expiry, sign-out elsewhere, disabled),
 * the app stays mounted — current screen and running generations survive — and sign-in
 * appears as an overlay. Signing back in as someone else reloads the page (FR-029).
 */
export function AuthGate({
  children,
  initialState,
  initialProviders,
}: {
  children?: ReactNode;
  /** Static renders (smoke test) start in a known state instead of asking the server. */
  initialState?: InitialGateState;
  initialProviders?: Providers;
}) {
  const [state, setState] = useState<GateState>(() => stateFrom(initialState));

  useEffect(() => {
    if (initialState) return;
    getMe()
      .then((user) => {
        if (user) {
          setPersistenceOwner(user.id);
          setState({ status: "signedIn", user });
        } else setState({ status: "signedOut" });
      })
      .catch(() => setState({ status: "signedOut", reason: "unreachable" }));
  }, [initialState]);

  useEffect(() => {
    const onSignedOut = (e: Event) => {
      const reason = ((e as CustomEvent).detail?.reason as SignedOutReason) || "signed_out";
      setState((s) => (s.status === "signedIn" ? { ...s, overlay: reason } : { status: "signedOut", reason }));
    };
    window.addEventListener(SIGNED_OUT_EVENT, onSignedOut);
    return () => window.removeEventListener(SIGNED_OUT_EVENT, onSignedOut);
  }, []);

  const onSignedIn = useCallback(
    (user: User) => {
      if (state.status === "signedIn") {
        if (user.id === state.user.id) setState({ status: "signedIn", user });
        else window.location.reload(); // someone else: start clean with their own work
        return;
      }
      setPersistenceOwner(user.id);
      setState({ status: "signedIn", user });
    },
    [state],
  );

  const signOut = useCallback(async () => {
    try {
      await apiSignOut();
    } finally {
      window.location.reload(); // no in-memory deck survives sign-out
    }
  }, []);

  if (state.status === "loading") {
    return (
      <div className="sm-signin" aria-busy>
        <p className="sm-signin-muted">Loading StoryMotion…</p>
      </div>
    );
  }
  if (state.status === "signedOut") {
    return <SignInScreen reason={state.reason} onSignedIn={onSignedIn} initialProviders={initialProviders} />;
  }
  return (
    <UserContext.Provider value={{ user: state.user, signOut }}>
      {children}
      {state.overlay ? <SignInScreen overlay reason={state.overlay} onSignedIn={onSignedIn} initialProviders={initialProviders} /> : null}
    </UserContext.Provider>
  );
}
