# Implementation Plan: Admin-managed presentation templates

**Branch**: `005-admin-templates` | **Date**: 2026-11-12 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/005-admin-templates/spec.md`

## Summary

Admins upload a PowerPoint or an HTML presentation in the back-office. StoryMotion reads its
look without AI: palette and fonts from the theme or CSS, the logo, the cover image or slide
captures, and a layout digest. It then drafts a style guide with the existing LLM boundary.
The admin edits the draft with an instant sample, can try it with 3 AI sample slides, and
publishes it.

Published versions are immutable. The picker loads visible templates from the server.
Generation gets the guide by template id and version on the server. A deck stores a snapshot
of the look, so it never changes when the template does.

Edits to a published template stay a draft until "Publish changes". Built-ins can be hidden,
never edited, and at least one template always stays visible. Every change goes to the admin
trail (a new append-only `template_events`, merged into the 004 trail). No new dependencies.

## Technical Context

**Language/Version**: Node.js ≥ 22.13 (server, CommonJS `.cjs`); TypeScript 5.9 + React 19 (app, Vite 8)

**Primary Dependencies**: existing only: `adm-zip` (reading .pptx), `puppeteer-core` (HTML
reading, slide capture; already used for export and thumbnails), `node:sqlite`, the LLM
boundary (`runClaude` / `server/llm.cjs`). No new packages.

**Storage**: SQLite migration 4 (`templates`, `template_versions`, `template_drafts`,
`template_files`, `builtin_template_settings`, `template_events`; `activity_calls` rebuilt with
two new kinds). Pictures and source files go in the existing blob store. Deck content gains
optional `templateVersion` and `look`.

**Testing**: `node --test` with the auth harness (in-memory DB, injectable clock); readers
tested on small fixture files generated in the tests (a minimal .pptx ZIP built with adm-zip;
a StoryMotion export from `buildDeckHtml`); the AI is stubbed through the `aiRoutes` `impl`
pattern from 004.

**Target Platform**: developer machine (Windows 11), API `127.0.0.1:3019`, Vite `127.0.0.1:3018`

**Project Type**: web application (SPA + API server)

**Performance Goals**: draft (look, previews, no AI) in < 15 s for a 20 MB .pptx; guide drafted
in < 2 min (SC-001); `GET /api/templates` < 200 ms with 50 templates

**Constraints**:
- admin role enforced on the server for every change, with a re-check inside the write;
- record-or-refuse for template changes;
- uploaded HTML is untrusted (isolated page, network blocked);
- the guide and file contents are never sent to non-admins, logged or put in events;
- published versions are immutable;
- template blobs are never purged.

**Scale/Scope**: tens of templates; files ≤ 50 MB; 17 new or changed routes; 1 new back-office
tab; the 3 template pickers (wizard, PowerPoint import, PDF import) switch to the server list.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Check | Status |
|-----------|-------|--------|
| I. Secure by default | All template-changing routes are `access: "admin"`, covered by the every-admin-route test; the actor is re-checked inside the write; CSRF on all; uploaded HTML is opened in an isolated, network-blocked page (R5); the public list and file route expose only published logo and preview pictures; the source file is admin-only | PASS |
| II. Pluggable boundaries | SQL only in `server/store/templates.cjs` (+ `admin.cjs` for the merged trail); files through the blob store; the AI through the existing LLM boundary; no Azure or Entra dependency | PASS |
| III. Test-first | Tests per rule (draft vs published, conflict, name, last visible, forbidden), per reader, per denial; migration 4 on 001–004 data; deck look stability | PASS |
| IV. Lean stack | No new dependency. PowerPoint rendering (LibreOffice) explicitly rejected (R3) | PASS |
| V. User work never lost | Decks keep their look and guide (immutable versions + deck snapshot); migration 4 copies `activity_calls` rows with ids and is tested; templates are never deleted; template blobs are excluded from the purge | PASS |
| VI. Observability & audit | Every template change and refusal appends to `template_events` (record-or-refuse) and shows in the admin trail; both template AI calls append `activity_calls` rows | PASS |
| Tech constraints | API on 127.0.0.1; no new environment variables (limits are constants, as in 002) | PASS |

**Post-design re-check (after Phase 1)**: PASS. The one deviation from 004's stance (rebuilding
`activity_calls`) is justified in Complexity Tracking.

**Post-implementation re-check (2026-11-13)**: PASS. Reviewed `server/routes/templates.cjs`,
`server/templates/*.cjs` and `server/store/templates.cjs`:
- **I. Secure by default**: every template-changing route, the admin picture route and the
  sample stream are `access: "admin"` and covered by the every-admin-route test plus an
  explicit list in `templates-routes.test.ts`. Inside every write the service re-checks that
  the actor is still an active admin (`forbidden`, recorded); slow work (AI, browser) is
  preceded by the same check. Uploaded HTML opens in an incognito page that blocks every
  request except `data:` URLs; the sample-preview capture allows only `data:` / `blob:` and
  Google Fonts (`server/templates/capture.cjs`, analysis C1). Public routes return only
  published names, looks, logos and previews: never a guide, a source or a draft (tested).
- **II. Pluggable boundaries**: template SQL only in `server/store/templates.cjs` (the merged
  trail in `server/store/admin.cjs`); files through the blob store; the guide through the
  existing LLM boundary (`runClaudeText`).
- **III. Test-first**: store, readers, service, routes, generation, perf and privacy test files;
  denial tests for every rule (forbidden, conflict, name, last template).
- **IV. Lean stack**: no new dependency.
- **V. Work never lost**: migration 4 tested on 001–004 data (every `activity_calls` row and
  id kept); published versions are append-only; decks keep a look snapshot; template blobs
  are excluded from the purge; discard / replace source / unpublish ask first.
- **VI. Audit**: every change and recorded refusal appends a `template_events` row in the same
  transaction (record-or-refuse, tested); both template AI calls append `activity_calls`;
  neither the guide nor slide text is ever logged or put in an event (tested).

Deviation from tasks.md: preview pictures use a dedicated capture (`capture.cjs`) instead of
an option on `captureSlides`, because the export capture returns layered pictures, not one
PNG per slide; PowerPoint export is unchanged.

## Project Structure

### Documentation (this feature)

```text
specs/005-admin-templates/
├── plan.md, research.md (R1–R14), data-model.md, quickstart.md
├── contracts/http-api.md, contracts/storage.md
├── checklists/requirements.md
└── tasks.md            # /speckit-tasks
```

### Source Code (repository root)

```text
server/
├── app.cjs                     # + templateRoutes; store/blobs passed through
├── store/
│   ├── migrations.cjs          # + migration 4 (templates tables, template_events, activity_calls rebuild)
│   ├── templates.cjs           # NEW store.templates
│   ├── admin.cjs               # listActions merges template_events (string cursor)
│   └── index.cjs               # + store.templates
├── decks/purge.cjs             # keep template blobs
├── decks/content.cjs           # accept look / templateVersion
├── templates/
│   ├── service.cjs             # NEW rules, transactions, trail (the only writer)
│   ├── read-pptx.cjs           # NEW theme look, layout digest, logo, cover image
│   ├── read-html.cjs           # NEW StoryMotion export + isolated page reader
│   ├── fonts.cjs               # NEW pickFont over app/storymotion/fonts.json
│   └── guide.cjs               # NEW style-guide prompt + call (LLM boundary)
├── routes/
│   ├── templates.cjs           # NEW public + admin template routes
│   ├── admin.cjs               # trail: subject filter, string cursor
│   └── ai.cjs                  # guide by template version; template_* activity kinds
└── rich-deck.cjs               # styleBrief uses style.guide when given

app/storymotion/
├── fonts.json                  # NEW font catalogue + substitutes (shared)
├── builtin-templates.json      # NEW public data of the built-ins (shared, like fonts.json)
├── templates.ts                # built-ins + registry of server templates; getTemplate(id, version?)
├── templates/useTemplates.ts   # NEW load GET /api/templates once per session
├── rich/shell.ts               # resolveBrand: deck.look snapshot; logo placement; BRAND_FONTS from fonts.json
├── rich/client.ts              # styleFor sends templateVersion
├── HomeView.tsx, StoryMotionApp.tsx, wizard/StoryMotionWizard.tsx   # pickers use the registry
├── admin/AdminTabs.tsx, AdminConsole.tsx                            # + "Templates" tab
├── admin/templates/
│   ├── api.ts                  # NEW typed calls
│   ├── TemplatesList.tsx       # NEW uploaded + built-in lists, upload, hide/show
│   ├── TemplateEditor.tsx      # NEW draft form, guide editor, publish/discard
│   ├── SamplePreview.tsx       # NEW instant sample (buildDeckHtml in an iframe) + "Try it with AI"
│   └── PreviewPicker.tsx       # NEW choose up to 6 previews and the logo
└── admin/ActivityTrail.tsx     # template entries, subject filter, string cursor

app/storymotion/__tests__/
├── templates-store.test.ts     # migration 4, store, purge keeps template blobs
├── templates-readers.test.ts   # pptx / StoryMotion html / bad files / fonts
├── templates-service.test.ts   # draft vs published, conflict, names, last visible, forbidden, trail
├── templates-routes.test.ts    # HTTP contract, denial, privacy of the public list and files
├── templates-generation.test.ts # guide by version, deck look snapshot stability
└── smoke-harness / smoke.test  # Templates tab, editor, picker with an uploaded template
```

**Structure Decision**: the same layout as 001–004. Readers are pure modules testable
without HTTP. The service is the single writer. The client gets a template registry so
existing `getTemplate()` callers keep working.

## Complexity Tracking

| Item | Why | Simpler alternative rejected because |
|------|-----|--------------------------------------|
| Rebuilding `activity_calls` (append-only) in migration 4 | Constitution VI: template AI calls must be recorded, and `kind` has a CHECK list | Recording them as `deck`/`slide` would corrupt the dashboard figures; a second calls table splits the statistics. The table is one day old and the rebuild is tested |
| A separate `template_events` trail merged into the 004 trail | One admin trail (FR-013) without rewriting the security audit table | Rebuilding `access_events` to add types is the riskiest migration in the product |
| Look snapshot stored in each deck | Decks must not change when a template does (FR-009), render offline and export identically | Resolving the look by version on every render needs the server and breaks exported files |
| PowerPoint previews = cover image + samples drawn in the template | No safe way to draw PowerPoint slides without a heavy new dependency | LibreOffice violates Principle IV and isn't available on the planned hosts |
