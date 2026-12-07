/**
 * Calls to the StoryMotion API with the session cookie and the CSRF header.
 * Any 401 announces "signed out" to the sign-in gate (expiry, sign-out in another
 * tab, disabled access), which then asks the person to sign in again.
 */
export type Role = "user" | "admin";

export interface User {
  id: string;
  displayName: string;
  email: string;
  role: Role;
}

export interface LocalAccount {
  id: string;
  displayName: string;
  email: string;
  role: Role;
}

export interface Providers {
  provider: { id: string; kind: "picker" | "redirect"; label: string };
  accounts?: LocalAccount[];
}

/** Why the person is (no longer) signed in, as reported by the API. */
export type SignedOutReason = "not_signed_in" | "session_expired" | "disabled" | "signed_out" | string;

export const SIGNED_OUT_EVENT = "storymotion:signed-out";
const CSRF_HEADER = "X-StoryMotion-Request";

/** An API refusal with its reason code (e.g. "disabled", "rate_limited"). */
export class ApiError extends Error {
  // Plain fields (no constructor parameter properties): node --test strips types only.
  reason: string;
  status: number;
  constructor(reason: string, status: number, message?: string) {
    super(message || reason);
    this.name = "ApiError";
    this.reason = reason;
    this.status = status;
  }
}

function announceSignedOut(reason: SignedOutReason): void {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(SIGNED_OUT_EVENT, { detail: { reason } }));
}

/** fetch() for /api calls: same-origin cookie, CSRF header, 401 → signed-out event. */
export async function apiFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set(CSRF_HEADER, "1");
  const res = await fetch(input, { ...init, headers, credentials: "same-origin" });
  if (res.status === 401) {
    const reason = await res
      .clone()
      .json()
      .then((j: { error?: string }) => j.error || "not_signed_in")
      .catch(() => "not_signed_in");
    announceSignedOut(reason);
  }
  return res;
}

async function readError(res: Response): Promise<ApiError> {
  const body = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
  return new ApiError(body.error || `http_${res.status}`, res.status, body.message);
}

/** The signed-in person, or null when signed out. Does not announce anything. */
export async function getMe(): Promise<User | null> {
  const res = await fetch("/api/auth/me", { credentials: "same-origin" });
  if (res.status === 401) return null;
  if (!res.ok) throw await readError(res);
  return ((await res.json()) as { user: User }).user;
}

export async function getProviders(): Promise<Providers> {
  const res = await fetch("/api/auth/providers", { credentials: "same-origin" });
  if (!res.ok) throw await readError(res);
  return (await res.json()) as Providers;
}

/** Sign in with a local test account (development only). */
export async function signInLocal(accountId: string): Promise<User> {
  const res = await fetch("/api/auth/local/sign-in", {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json", [CSRF_HEADER]: "1" },
    body: JSON.stringify({ accountId }),
  });
  if (!res.ok) throw await readError(res);
  return ((await res.json()) as { user: User }).user;
}

export async function signOut(): Promise<void> {
  await fetch("/api/auth/sign-out", { method: "POST", credentials: "same-origin", headers: { [CSRF_HEADER]: "1" } });
}
