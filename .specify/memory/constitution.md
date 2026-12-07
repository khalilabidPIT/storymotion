<!--
Sync Impact Report
- Version change: template (unversioned) → 1.0.0
- Principles defined (initial ratification):
  - I. Secure by Default
  - II. Pluggable Boundaries
  - III. Test-First Server Logic
  - IV. Lean Stack
  - V. User Work Is Never Lost
  - VI. Observability & Audit
- Added sections: Technology & Environment Constraints; Development Workflow; Governance
- Removed sections: none
- Templates: plan/spec/tasks templates read this file at runtime; no template edits required
  (.specify/templates/plan-template.md "Constitution Check" gate applies these principles).
- Deferred TODOs: none
-->

# StoryMotion Constitution

## Core Principles

### I. Secure by Default

- Every `/api/*` route MUST require an authenticated session, except an explicit, reviewed
  allow-list (health check, sign-in/sign-out callbacks).
- Authorization MUST be enforced on the server. The UI hiding a control is never a security
  boundary. Roles are `user` and `admin`; a user MUST only read or change their own work unless
  they are an admin acting through an audited admin route.
- Secrets (API keys, client secrets, session keys) MUST NOT reach the browser or git. Local
  secrets live in a gitignored `.env`; deployed secrets live in a secret store.
- Session cookies MUST be `HttpOnly` and `SameSite`, and state-changing requests MUST be
  protected against CSRF.
- Any development-only bypass (e.g. the local identity provider) MUST refuse to start when
  the environment is production.

Rationale: StoryMotion will hold company presentations and be opened to an organisation;
retrofitting security after the fact is the costliest path.

### II. Pluggable Boundaries

Three concerns MUST sit behind a small, documented interface chosen by configuration, never
by `if (prod)` branches scattered through feature code:

- **Identity provider**: a local development provider now; Microsoft Entra ID (OIDC,
  Capgemini tenant only) later.
- **LLM provider**: the local Claude CLI in development; the Claude API with a server-held
  key when hosted.
- **Storage**: a local database and the filesystem now; managed database and blob storage
  when hosted.

Feature code MUST depend only on these interfaces. Adding the hosted implementation of any
boundary MUST NOT require changes to feature code beyond configuration.

Rationale: the current phase is local-dev only; Azure hosting and Microsoft sign-in are
planned and must plug in without rewrites.

### III. Test-First Server Logic

- Server logic (auth, permissions, persistence, providers, exports) MUST have `node --test`
  tests, written before or alongside the implementation and failing first where practical.
- Every authorization rule MUST have a test that proves access is denied to the wrong user
  or role.
- `npm test` MUST pass before a branch is merged.
- Each user story in a spec MUST be independently testable and deliverable.

Rationale: permissions and data persistence fail silently; tests are the only reliable guard.

### IV. Lean Stack

- No framework rewrite: the app stays React + Vite in `app/`, with a Node API server in
  `server/`.
- New dependencies MUST be justified in the feature's plan (why built-ins or existing
  packages are insufficient) and pinned to an exact version.
- Prefer Node built-ins (e.g. `node:crypto`, `node:sqlite`, `node:test`) where they suffice.

Rationale: a small dependency surface keeps the tool auditable, secure and easy to host.

### V. User Work Is Never Lost

- Editor changes MUST be saved automatically; a crash, reload or failed generation MUST NOT
  discard a user's deck.
- Changes to stored data formats (database schema, file layout, browser storage keys) MUST
  ship with a migration that preserves existing data, and that migration MUST be tested.
- Destructive user actions (delete deck, delete version) MUST be confirmed and SHOULD be
  recoverable for a retention period.

Rationale: losing a presentation hours before a meeting is the worst failure this product
can have.

### VI. Observability & Audit

- Server logs MUST be structured (JSON lines) and MUST NOT contain secrets, tokens or full
  deck content.
- Significant user actions (sign-in, deck create/generate/export/share, LLM usage and
  failures) MUST emit usage events that the admin back-office can aggregate.
- Every admin action that changes users, roles or data MUST be written to an append-only
  audit log recording who, what, target and when.

Rationale: the admin dashboard and statistics are built from these events; adding them later
loses history.

## Technology & Environment Constraints

- Runtime: Node.js ≥ 22.13 (see `package.json` `engines`); TypeScript for the app; CommonJS
  (`.cjs`) for the server unless a plan justifies a change.
- Current phase: **local development only**. The API server binds to `127.0.0.1`. Hosting
  (Azure) and Microsoft Entra ID sign-in are later phases and MUST be planned through the
  boundaries in Principle II.
- Configuration comes from environment variables with documented defaults; an
  `.env.example` MUST list every variable without real values.
- Product name is **StoryMotion** in all user-facing text, docs and new identifiers.

## Development Workflow

- Large features go through Spec Kit, in order: `/speckit-specify` → `/speckit-clarify` →
  `/speckit-plan` → `/speckit-tasks` → `/speckit-analyze` → `/speckit-implement`, each on its
  own feature branch with artifacts under `specs/NNN-<name>/`.
- Small changes (renames, fixes, copy edits) MAY skip Spec Kit but MUST still follow these
  principles.
- `docs/ROADMAP.md` is the backlog and records cross-feature decisions; update it when a
  feature's status or a decision changes.
- Every plan MUST pass the Constitution Check gate; any deviation MUST be recorded in the
  plan's Complexity Tracking table with its justification.

## Governance

- This constitution supersedes other practices and conventions in this repository. Where a
  spec, plan or task conflicts with it, the constitution wins until it is amended.
- Amendments are made through `/speckit-constitution`, MUST include a Sync Impact Report, and
  MUST be committed on their own (`docs: amend constitution to vX.Y.Z ...`).
- Versioning follows semantic versioning: MAJOR for removing or redefining a principle, MINOR
  for adding a principle or materially expanding guidance, PATCH for clarifications.
- Reviews of every feature branch MUST check compliance with these principles, with
  particular attention to Principles I and II.

**Version**: 1.0.0 | **Ratified**: 2026-11-11 | **Last Amended**: 2026-11-11
