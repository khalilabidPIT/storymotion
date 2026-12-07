# Research: Sign-in and Access Control (001-auth)

All Technical Context unknowns are resolved below. Format: Decision / Rationale /
Alternatives considered.

## R1. Local database

- **Decision**: `node:sqlite` (`DatabaseSync`), one file at `data/storymotion.db`
  (`STORYMOTION_DATA_DIR`, default `data/`, gitignored). Tests use `:memory:`. WAL journal
  mode and a 5 s busy timeout let the maintenance CLI and the server share the file. Schema
  versioned with a `schema_migrations` table and ordered, idempotent migration functions.
- **Rationale**: Built into Node ≥ 22.13 (unflagged), zero dependencies (Principle IV),
  synchronous API keeps the auth path simple, and the file survives restarts. Verified
  locally: Node 24.13.0 ships SQLite 3.50.4.
- **Caveats**: Node prints an `ExperimentalWarning` for `node:sqlite`; accepted for local
  dev (filtered to a single line at startup). The machine default Node is 20.19, which lacks
  `node:sqlite`; the server fails fast with a clear message if the module is missing.
- **Alternatives**: `better-sqlite3` (native build, new dependency); JSON files (no
  transactions, races); Postgres now (needs a running server; planned for Azure behind the
  same storage interface).

## R2. Sessions

- **Decision**: Opaque server-side sessions. Token = 32 random bytes (`crypto.randomBytes`,
  base64url) sent once in a cookie; only its SHA-256 hash is stored. Cookie
  `sm_session`: `HttpOnly; SameSite=Lax; Path=/`, plus `Secure` when served over HTTPS.
  Idle timeout 8 h, absolute 7 d (`STORYMOTION_SESSION_IDLE_MINUTES`,
  `STORYMOTION_SESSION_MAX_HOURS`); `last_seen_at` updated at most once per minute.
- **Rationale**: Server-side sessions can be revoked instantly (sign-out, disable: FR-019,
  FR-022) which stateless tokens cannot; hashing means a database leak does not leak live
  sessions; `HttpOnly` keeps the credential away from page scripts (FR-020).
- **Alternatives**: JWT in cookie (no instant revocation); JWT in localStorage (readable by
  scripts, violates FR-020); signed cookie containing user id (no revocation, key mgmt).

## R3. CSRF and origin protection

- **Decision**: Three layers for every non-GET request: (1) `SameSite=Lax` cookie;
  (2) required header `X-StoryMotion-Request: 1` (a cross-site page cannot set a custom
  header without a CORS preflight, which the server no longer answers permissively);
  (3) `Origin` must be present and in `STORYMOTION_ALLOWED_ORIGINS` (default
  `http://127.0.0.1:3018,http://localhost:3018,http://127.0.0.1:3016,http://localhost:3016`).
  The existing `Access-Control-Allow-Origin: *` and the `OPTIONS` handler are removed.
- **Rationale**: Vite's dev proxy (`changeOrigin: true`) rewrites `Host` but forwards the
  browser's `Origin`, so `Origin` is the reliable signal. Custom-header + origin check is the
  standard pattern for cookie-authenticated JSON APIs without a token round-trip.
- **Alternatives**: Synchronizer CSRF token (extra state and round-trip, no added value with
  a same-origin SPA); `SameSite=Strict` (breaks the later Microsoft redirect sign-in).

## R4. Identity provider boundary (Principle II)

- **Decision**: An identity provider is a module exporting
  `{ id, kind: "picker" | "redirect", describe(), signIn(ctx) / beginSignIn + handleCallback }`
  that returns a normalized identity `{ subject, displayName, email, isAdmin }`. Exactly one
  provider is active, chosen by `STORYMOTION_AUTH_PROVIDER` (default `local`). Everything
  after "identity obtained" (profile upsert, session, events) is provider-independent.
  Contract: [contracts/identity-provider.md](contracts/identity-provider.md).
- **Rationale**: Entra OIDC (later) is a redirect flow; the local provider is a picker.
  Supporting both shapes now means Entra adds one module plus its callback route and a
  sign-in button variant (SC-009).
- **Alternatives**: Passport.js (dependency + framework coupling); building OIDC now
  (out of scope for this phase).

## R5. Local provider safety (FR-009)

- **Decision**: Environment is `STORYMOTION_ENV` (`development` default | `production`).
  It is also treated as production when Azure hosting markers are present
  (`WEBSITE_SITE_NAME` for App Service, `CONTAINER_APP_NAME` for Container Apps). Startup
  exits non-zero if production && provider is `local`, or production && no provider.
  In addition, the local provider refuses sign-in unless the request `Origin` is a loopback
  origin, even if other origins are allowed.
- **Rationale**: `NODE_ENV` is unreliable here (this machine sets `NODE_ENV=production`
  globally; see `vite.config.ts`). The loopback-origin rule prevents the existing Cloudflare
  quick-tunnel sharing from exposing a password-less admin sign-in to the internet.
- **Consequence**: Sharing a dev instance through a tunnel no longer allows sign-in until
  Microsoft sign-in exists. Documented in quickstart.
- **Alternatives**: Relying on `127.0.0.1` binding alone (the tunnel and Vite proxy both
  connect from loopback, so it does not protect).

## R6. Route table and access enforcement (FR-001..003, FR-014, SC-001/002)

- **Decision**: Replace the `if` chain in `server/storymotion-api.cjs` with a declarative
  route table `{ method, path, access: "public" | "user" | "admin", bodyLimit, handler }`.
  The router resolves the session and enforces `access` and CSRF **before reading the
  request body**, so an anonymous upload is never buffered or parsed: it is discarded as it arrives and the
  refusal is sent once it ends (answering mid-upload lets the client lose the reply), and
  anything beyond the route's body limit is cut off. A contract test
  iterates the table and asserts every non-public route returns 401 without a session and
  every admin route returns 403 for a `user`.
- **Rationale**: Makes the protection structural (new routes default to `user`) and the
  coverage automatic.
- **Alternatives**: Per-handler checks (easy to forget); Express/Fastify (framework
  dependency, Principle IV).

## R7. Recording access events (FR-024..026)

- **Decision**: `access_events` table, append-only (no update/delete code path). Writes are
  synchronous in the same request; if the write throws, the request fails with 503 and the
  action is not performed. Events also go to the structured log (`server/log.cjs`, JSON
  lines). Unauthenticated-request refusals are recorded once per request.
- **Rationale**: Synchronous SQLite makes "record or refuse" trivial; the admin back-office
  (004) reads this table.
- **Alternatives**: Log file only (hard to query); async queue (could lose events).

## R8. Sign-in rate limiting (FR-027)

- **Decision**: In-memory fixed window per client address + provider: 10 sign-in attempts
  per minute, then 429 with `Retry-After`. Configurable via
  `STORYMOTION_SIGNIN_RATE_PER_MINUTE`.
- **Rationale**: Single process in local dev; no dependency. Hosted multi-instance rate
  limiting is revisited with Azure.

## R9. Per-person in-browser work (FR-028, FR-029)

- **Decision**: The auth gate sets the persistence owner (`setPersistenceOwner(userId)`)
  before the app mounts. localStorage keys become `storymotion.richdeck.v1:<userId>` /
  `storymotion.brief.v1:<userId>`; IndexedDB asset key becomes `current:<userId>`. On the
  first sign-in in a browser, unscoped keys (pre-auth `storymotion.*` and legacy
  `storyline.*`) are moved to the signed-in person (adopted once, then removed). Sign-out
  reloads the page so no in-memory deck survives.
- **Rationale**: Keeps today's autosave intact until 002-workspace moves work to the server.
- **Limitation**: This is separation, not secrecy: another person on the same browser could
  read the raw storage with developer tools. Acceptable for local dev; 002 replaces it with
  server-side, per-user storage.

## R10. Developer maintenance operation (FR-023)

- **Decision**: `npm run users -- <command>` (`server/cli/users.cjs`) using the same storage
  module: `list`, `disable <email|id>`, `enable <email|id>`, `role <email|id> <user|admin>`,
  `events [--limit N]`. Changes are recorded as access events with actor
  `cli:<os username>`. Contract: [contracts/cli.md](contracts/cli.md).
- **Rationale**: No UI exists until 004; a CLI keeps the operation scriptable and testable.

## R11. Frontend integration

- **Decision**: `app/storymotion/auth/` adds `AuthGate` (wraps `StoryMotionApp` in
  `app/main.tsx`), `SignInScreen`, `UserMenu`, `AccessLogDialog` (admin only) and
  `api.ts` (`apiFetch`: adds `X-StoryMotion-Request`, sends cookies, and on 401 dispatches a
  `storymotion:signed-out` event the gate listens to). Existing `fetch("/api/...")` calls in
  `rich/client.ts` and `ai/interview.ts` switch to `apiFetch`.
- **Rationale**: The app has no URL routes (modes are React state), so FR-004 is met by
  rendering the sign-in screen in place. When a session ends while the app is open, the
  gate keeps the app mounted and shows sign-in as an overlay, so the current screen and any
  running generation survive; signing in as a different person reloads the page.
  Central 401 handling covers expiry and sign-out in another tab.
