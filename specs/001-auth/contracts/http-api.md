# Contract: HTTP API access rules (001-auth)

Base: `/api` on the StoryMotion API server (default `127.0.0.1:3019`, proxied by Vite at
`/api`). All responses are JSON unless noted.

## Common rules (every route)

| Rule | Behaviour |
|------|-----------|
| Session | Cookie `sm_session` (HttpOnly, SameSite=Lax, Path=/). Resolved before the body is read. |
| Access `public` | No session needed. |
| Access `user` | Valid session for an `active` person, else **401**. |
| Access `admin` | As `user`, and role `admin`, else **403**. |
| CSRF (non-GET) | Header `X-StoryMotion-Request: 1` **and** `Origin` in the allowed list, else **403** `{ "error": "csrf" }`. |
| Default | A route without an explicit access level is `user`. An unknown path returns 404 `{ "error": "not found" }` and reveals nothing else. |
| CORS | No `Access-Control-Allow-*` headers; cross-origin calls are not supported. |

Error bodies:

| Status | Body `error` | Meaning |
|--------|--------------|---------|
| 401 | `not_signed_in` | no or unknown session |
| 401 | `session_expired` | idle or absolute limit passed |
| 401 | `disabled` | person is disabled (session ended) |
| 403 | `forbidden` | role too low |
| 403 | `csrf` | missing header or bad origin |
| 403 | `disabled` | refused at sign-in: the person is disabled |
| 403 | `forbidden_origin` | local sign-in from a non-loopback origin |
| 429 | `rate_limited` | too many sign-in attempts (`Retry-After` header) |
| 503 | `audit_unavailable` | access event could not be recorded; action not performed |

Every 401/403/429 is recorded as an access event (FR-024).

## Route table

| Method | Path | Access | Notes |
|--------|------|--------|-------|
| GET | `/api/health` | public | `{ ok: true }` only; no longer reveals the Claude command. |
| GET | `/api/auth/providers` | public | `{ provider: { id, kind, label }, accounts?: [{ id, displayName, email, role }] }` — `accounts` only for the local provider. |
| POST | `/api/auth/local/sign-in` | public | Body `{ accountId }`. Only when the local provider is active and `Origin` is loopback. 200 `{ user }` + `Set-Cookie`; 400 `unknown_account`; 403 `disabled`, `csrf`, or `forbidden_origin` (non-loopback origin); 429. |
| POST | `/api/auth/sign-out` | public | Ends the session if any; always 204 and clears the cookie. |
| GET | `/api/auth/me` | user | `{ user: { id, displayName, email, role } }`. The app's gate calls this first. |
| GET | `/api/admin/access-events?limit=N` | admin | `{ events: [{ id, at, type, user?: { id, displayName, email }, actor, capability, outcome, reason }] }`, newest first, `limit` 1–500 (default 100). |
| POST | `/api/interview` | user | unchanged payload/response |
| POST | `/api/rich/generate` | user | unchanged (NDJSON stream) |
| POST | `/api/rich/slide` | user | unchanged |
| POST | `/api/rich/edit-slide` | user | unchanged |
| POST | `/api/rich/export-pptx` | user | unchanged (NDJSON stream) |
| POST | `/api/rich/open-pptx` | user | unchanged |

`user` object: `{ id, displayName, email, role: "user" | "admin" }`.

## Streaming routes and expiry

Access is checked when a request starts. A generation or export already streaming is not
interrupted if the session expires meanwhile (spec edge case); the next request gets 401.

## Future (not in this feature)

- `GET /api/auth/entra/start`, `GET /api/auth/entra/callback` (redirect provider) — added
  with Microsoft sign-in; the rest of this table is unchanged.
