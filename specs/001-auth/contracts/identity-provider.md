# Contract: Identity provider interface (001-auth)

Location: `server/auth/providers/<id>.cjs`. Exactly one provider is active, chosen by
`STORYMOTION_AUTH_PROVIDER` (default `local`). Feature code never imports a provider
directly; it goes through `server/auth/index.cjs`.

## Normalized identity (what every provider returns)

```js
/** @typedef {{ subject: string, displayName: string, email: string, isAdmin?: boolean }} Identity */
```

- `subject`: stable and unique within the provider (local: `local:<accountId>`; Entra later:
  the user's object id `oid`). Never the email.
- `isAdmin`: applied only when the profile is first created.

## Provider module shape

```js
module.exports = {
  id: "local",                 // stored in users.provider
  kind: "picker",              // "picker" (choose an account) | "redirect" (OIDC, later)
  /** Fail fast at startup; receives the resolved config. Throws on invalid setup. */
  validate(config) {},
  /** Public, non-secret description for GET /api/auth/providers. */
  describe() { return { id, kind, label, accounts? }; },
  // picker providers:
  /** Resolve the request body to an Identity, or throw AuthError(reason). */
  async signIn({ body, origin }) {},
  // redirect providers (later, e.g. Entra):
  // async beginSignIn({ returnTo }) -> { redirectUrl, state }
  // async handleCallback({ query, state }) -> Identity
};
```

## Rules

1. A provider MUST NOT create sessions, profiles or events; `server/auth/index.cjs` does
   that after it returns an `Identity` (so behaviour is identical across providers).
2. A provider MUST NOT store passwords (FR-010).
3. `validate(config)` for `local` throws when `config.isProduction` (FR-009); the server
   exits non-zero.
4. `local.signIn` throws `AuthError("unknown_account")` for an id not in the configured
   accounts and `AuthError("forbidden_origin")` when `origin` is not loopback (research R5).
5. Errors are `AuthError` with a `reason` from the data-model reason list.

## Entra (later) — expected fit

`id: "entra"`, `kind: "redirect"`, single-tenant authority for the Capgemini tenant,
`subject = oid`, `isAdmin` from the app role `StoryMotion.Admin`. Adds two public routes
(start, callback) and a "Sign in with Microsoft" button; no other code changes (SC-009).
