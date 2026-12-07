---
description: "Task list for 005-admin-templates (Admin-managed presentation templates)"
---

# Tasks: Admin-managed presentation templates

**Input**: Design documents from `specs/005-admin-templates/`

**Prerequisites**: [plan.md](plan.md), [spec.md](spec.md), [research.md](research.md),
[data-model.md](data-model.md), [contracts/](contracts/), [quickstart.md](quickstart.md)

**Tests**: Included. Constitution Principle III requires test-first server logic and a
denial test for every authorization rule. SC-002, SC-003 and SC-004 call for automated
coverage (quickstart.md "Automated").

**Organization**: Tasks are grouped by user story so each story can be implemented and
tested independently.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies on incomplete tasks)
- **[Story]**: User story from spec.md (US1–US4)
- Paths are repository-relative. Server code is CommonJS in `server/`; app code is
  TypeScript/React in `app/storymotion/`; tests live in `app/storymotion/__tests__/` and run
  with Node ≥ 22.13 (`nvm use 24.13.0`). Server tests reuse
  `app/storymotion/__tests__/helpers/auth-harness.ts` (`startApp(env, overrides)` → `h.app`,
  `h.store`, `h.clock.now`, `h.request`, `h.signInAs("dev-user" | "dev-admin")`; CSRF headers
  are added automatically to non-GET requests). The AI is stubbed through the `impl` pattern
  of `aiRoutes` (`server/routes/ai.cjs`) and an injectable `ai` / `readers` / `browser` in the
  templates service.
- Node type stripping: no TypeScript constructor parameter properties in `.ts` files.
- No new npm dependencies (plan.md, Principle IV).
- Privacy rule for every task: the style guide and file contents are never logged, never put
  in `template_events.detail`, and never sent to non-admins except the guide to the generation
  code on the server (contracts/http-api.md "Common rules").
- Error codes, limits and shapes are exactly those in data-model.md "Validation rules" and
  contracts/http-api.md.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: The shared font catalogue and test fixtures used by readers, the editor and the deck shell

- [X] T001 Create `app/storymotion/fonts.json`: `{ "fonts": [{ "name", "category": "sans"|"serif"|"mono"|"display", "fallback", "system": boolean }], "substitutes": { "<office font lowercased>": "<catalogue name>" }, "defaults": { "sans", "serif", "mono" } }` with about 40 Google Fonts (`system: false`), plus Arial, Calibri and Georgia as `system: true` (kept for the Brand panel only, never a template font, FR-018); include every font currently in `BRAND_FONTS` (`app/storymotion/rich/shell.ts`), every font used by a built-in in `app/storymotion/templates.ts` (Geist, Geist Mono, Archivo, Hanken Grotesk, Ubuntu, Ubuntu Mono, …), and every substitute target in research.md R6 (Arimo, Inter, Carlito, Caladea, Open Sans, Hind, Roboto, Jost, Lato, Barlow, Source Sans 3, Nunito Sans, Montserrat, Questrial, Tinos, Gelasio, EB Garamond, PT Sans, Fira Sans, JetBrains Mono, Cousine); the substitute map is the R6 table (keys: `arial`, `helvetica`, `helvetica neue`, `calibri`, `cambria`, `segoe ui`, `frutiger`, `univers`, `futura`, `gill sans`, `din`, `myriad`, `myriad pro`, `avenir`, `proxima nova`, `century gothic`, `times new roman`, `georgia`, `garamond`, `verdana`, `tahoma`, `trebuchet ms`, `consolas`, `courier new`)
- [X] T002 [P] Create `app/storymotion/__tests__/helpers/template-fixtures.ts`: `makePptx({ themeColors?, majorFont?, minorFont?, slides?: string[][], masterPicture?: Buffer, repeatedPicture?: Buffer, thumbnail?: Buffer, title?: string })` building a minimal valid .pptx with `adm-zip` (`[Content_Types].xml`, `ppt/presentation.xml`, one slide master with `ppt/theme/theme1.xml`, one layout, N slides, optional `docProps/thumbnail.jpeg` and `docProps/core.xml` title); `oleFile()` (bytes starting `D0 CF 11 E0`); `zipWithoutPresentation()`; `tinyPng(color)` / `tinyJpeg()`; and `storyMotionExport(deck)` calling `buildDeckHtml` from `app/storymotion/rich/shell.ts` on a two-slide deck with a known palette and fonts
- [X] T003 [P] Create `server/templates/fonts.cjs`: `pickFont(name)` → `{ font, substitutedFrom? }` over `require("../../app/storymotion/fonts.json")` (entries with `system: true` are ignored throughout `pickFont`, `isCatalogueFont` and `fontsHref`, so Arial → Arimo, Calibri → Carlito, Georgia → Gelasio; an exact case-insensitive match on a non-system catalogue font is used as is; else the substitute map, matching on the lowercased name and on its first two words; else the category default by name words: `serif|times|garamond|georgia` → serif, `mono|code|courier|consol` → mono, otherwise sans), plus `isCatalogueFont(name)` and `fontsHref(fonts)` building the Google Fonts CSS URL for `{ display, body, mono }`

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Migration 4, `store.templates`, the templates service skeleton with
record-or-refuse, route wiring, the server copy of the built-ins, the deck shell's look
snapshot and logo placement, and the back-office Templates tab shell. Every story depends on these.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete

### Tests first

- [X] T004 [P] Write `app/storymotion/__tests__/templates-store.test.ts` (part 1, migration): migration 4 applies on a database already holding 001–004 rows (users, sessions, access_events, decks, usage_events, activity_calls: identical counts **and identical `activity_calls` ids**) and is idempotent; afterwards `activity_calls` accepts `kind` `template_guide` and `template_sample`, still rejects an unknown kind, and its append-only triggers still refuse UPDATE/DELETE; its indexes `activity_calls_kind_at` and `activity_calls_user_at` exist again (`PRAGMA index_list`); `template_versions` and `template_events` refuse UPDATE/DELETE; `template_drafts.guide_status`, `template_files.role`, `templates.status`, `template_events.action` and `template_events.outcome` CHECKs reject unknown values; `schema_migrations` holds version 4
- [X] T005 [P] Write `app/storymotion/__tests__/templates-store.test.ts` (part 2, repository): `create` → draft revision 1, status `draft`; `saveDraft` with a stale `baseRevision` throws `Conflict` carrying the latest draft; `publish` writes version 1 then 2, removes the draft, sets `published_version` and keeps `first_published_at` from the first publish; `version(id, n)` returns old versions after later publishes; `namesInUse({ exceptId })` covers drafts and published looks, lowercased; `isPublicFile` is true only for logos/previews referenced by a published version (false for the source and for draft-only pictures); `allReferencedShas` includes every `template_files` sha; `setBuiltinHidden` / `builtinSettings` round-trip; `appendEvent` stores `detail` JSON
- [X] T006 [P] Write `app/storymotion/__tests__/templates-store.test.ts` (part 3, purge): `runPurge` from `server/decks/purge.cjs` keeps a blob referenced only by `template_files` (source, logo and preview roles) and still deletes a true orphan older than the grace period
- [X] T007 [P] Write `app/storymotion/__tests__/templates-readers.test.ts` (part 1, fonts): `pickFont("Arial")` → Arimo with `substitutedFrom: "Arial"`; `pickFont("Inter")` → Inter without substitute; `pickFont("Helvetica Neue LT Std")` → Inter; `pickFont("Some Serif Display")` → the serif default; `pickFont("Corporate Mono")` → the mono default; `pickFont("Calibri")` → Carlito and `pickFont("Georgia")` → Gelasio (system fonts are never kept); every substitute target and every built-in template font exists in `fonts.json` as a non-system font; `BRAND_FONTS` (shell.ts) names are all in `fonts.json` with the same `system` flag; the list of fonts offered for templates (exported from `server/templates/fonts.cjs` as `templateFonts()` and used by T033) contains no `system` font
- [X] T008 [P] Write `app/storymotion/__tests__/templates-service.test.ts` (part 1, skeleton): with a store whose `appendEvent` throws, a service change throws `AuditUnavailable` and leaves no row changed (record-or-refuse); a demoted actor (role changed to `user` after sign-in) gets `TemplateRefused("forbidden")` and a `refused` event is recorded; `publicList()` on an empty database returns exactly the built-ins in `TEMPLATES` order with `builtin: true`, `version: null` and their `/demos/*.png` previews
- [X] T009 [P] Write `app/storymotion/__tests__/templates.test.ts` additions: `TEMPLATES` in `app/storymotion/templates.ts` has exactly the ids, names, descriptions, contexts, palettes and previews of `app/storymotion/builtin-templates.json`, in the same order; `resolveBrand` (shell.ts) prefers `deck.look` over `getTemplate(deck.templateId)` and Brand-panel overrides (`deck.brand`) still win over both; `buildDeckHtml` with `look.logo.placement` `title_closing` shows the logo on the first and last slide only, `corner` on every slide, `none` on none; a Brand-panel logo keeps today's `corner` behaviour

### Implementation

- [X] T010 Add migration 4 "templates: uploaded templates, versions, drafts, trail" to `server/store/migrations.cjs` exactly as in data-model.md, plus the `activity_calls` rebuild (research R12: create `activity_calls_new` with the same columns and the wider `kind` CHECK, `INSERT … SELECT` with ids, `DROP TABLE activity_calls`, rename, recreate both indexes and the two append-only triggers) inside the migration transaction; extend `CALL_KINDS` with `template_guide`, `template_sample` and export `TEMPLATE_ACTIONS` (the `template_events.action` list) and `TEMPLATE_STATUSES` (T004 passes)
- [X] T011 Create `server/store/templates.cjs` with `createTemplates(db)` implementing every function of contracts/storage.md `store.templates` (JSON columns parsed/serialised inside; `Conflict` class with a `latest` field exported); expose it as `store.templates` from `server/store/index.cjs` and document it in that file's header comment (T005 passes)
- [X] T012 Change `server/decks/purge.cjs` so `runPurge` adds `store.templates.allReferencedShas()` to the kept set before deleting orphan blobs (T006 passes)
- [X] T013 [P] Create `app/storymotion/builtin-templates.json` with each built-in's public data (`id, name, description, context, palette, fonts: { display, body, mono }, previews`) moved out of `app/storymotion/templates.ts`; change `templates.ts` to import it (Vite JSON import) and add only the app-side fields (`rich.fonts` with href, headline settings, reference file) by id, with no change to the resulting `TEMPLATES` values; the server reads the same file with `require` (no server copy) (T009 first half passes)
- [X] T014 Create `server/templates/service.cjs` with `createTemplatesService({ store, blobs, now, readers, ai, browser })`: error classes `TemplateInvalid(code, message?)`, `TemplateRefused(code, latest?)`, `TemplateNotFound`, `AuditUnavailable`; a private `change(actor, action, templateId, fn)` helper that, inside `store.transaction`, re-checks the actor is an active admin (`forbidden`), runs `fn`, appends the `ok` event, and on a `last_template`/`conflict`/`forbidden` refusal appends a `refused` event (in its own transaction) before rethrowing; any `appendEvent` failure aborts with `AuditUnavailable`; `detail` is `{ name, version?, revision? }` only; plus `publicList()` (visible built-ins in fixed order, then published uploaded ones by `first_published_at`, as `PublicTemplate` with logo/preview URLs `/api/templates/:id/files/:sha` and `fonts.href` from `fontsHref`) and `toAdminTemplate(row)` mapping to the contract's `AdminTemplate` (T008 passes)
- [X] T015 Create `server/routes/templates.cjs` exporting `templateRoutes({ store, blobs, config, service })` with `GET /api/templates` (access `user`, `{ templates: service.publicList() }`) and a shared error mapper (`TemplateInvalid` → 400 or 413 for `too_large`, `TemplateRefused` → 409 except `forbidden` → 403 and `incomplete` → 400, `TemplateNotFound` → 404, `AuditUnavailable` → 503 `audit_unavailable`, with `latest` included on `conflict`); wire it into `server/app.cjs` (create the service once, pass `store` and the blob store through), and give the service a `browser` launcher modelled on `server/html-source.cjs` (headless `puppeteer-core`, launched on first use, closed on shutdown)
- [X] T016 [P] Change `app/storymotion/rich/shell.ts`: rebuild `BRAND_FONTS` from every entry of `app/storymotion/fonts.json`, keeping `system: true` on Arial, Calibri and Georgia; add an optional `look?: DeckLook` (data-model.md) and `templateVersion?: number` to the deck type; make `resolveBrand` prefer `deck.look` (palette, fonts with href, logo) over the template, with `deck.brand` overrides winning; add logo placement to the deck shell runtime (`title_closing` default: first and last slide; `corner`: every slide; `none`), keeping a Brand-panel logo on `corner` (T009 second half passes)
- [X] T017 [P] Change `server/decks/content.cjs` to accept an optional `look` (object, serialised ≤ 600 KB; `logo.url` a `data:image/(png|jpeg|webp)` URL ≤ 500 KB; `placement` one of the three; palette four `#rrggbb`) and `templateVersion` (positive integer), refusing anything else with the existing `invalid_content` error; extend `app/storymotion/__tests__/workspace-content.test.ts` with valid and invalid `look` / `templateVersion` cases
- [X] T018 [P] Create `app/storymotion/admin/templates/api.ts`: types `Palette`, `Fonts`, `LogoPlacement`, `TemplateLook`, `DraftAnalysis`, `PublicTemplate`, `AdminTemplate`, `BuiltinTemplateRow` from contracts/http-api.md and data-model.md; typed calls for every admin template route (`listTemplates`, `uploadTemplate(file)` sending the raw body with `X-File-Name`, `getTemplate`, `saveDraft`, `draftGuide`, `streamSample` (NDJSON reader like `app/storymotion/rich/client.ts`), `addPicture(file, role)`, `captureSamplePreviews(html)`, `replaceSource(file, baseRevision)`, `publish`, `discard`, `unpublish`, `republish`, `setBuiltinHidden`, `sourceUrl(id)`) over the `adminGet`/`adminPost` helpers and `AdminApiError` in `app/storymotion/admin/api.ts`, with `AdminApiError` carrying `latest` for `conflict`
- [X] T019 Add a **Templates** tab to `app/storymotion/admin/AdminTabs.tsx` and `app/storymotion/admin/AdminConsole.tsx` rendering a placeholder `app/storymotion/admin/templates/TemplatesList.tsx` (empty "Uploaded" and "Built-in" sections loaded from `listTemplates`, forwarding 401/403 to `onForbidden`)

**Checkpoint**: migration, store, service skeleton, public list and Templates tab exist; `npm test` and `npx tsc --noEmit -p .` are green

---

## Phase 3: User Story 1 - Create a template from a PowerPoint and publish it (Priority: P1) 🎯 MVP

**Goal**: An admin uploads a .pptx, gets a draft (look, logo, cover image, AI style guide), edits it with an instant sample and "Try it with AI", and publishes it; drafts are invisible to users; edits to a published template stay a draft until "Publish changes".

**Independent Test**: As `dev-admin`, upload a .pptx, review the draft, publish it; as `dev-user`, `GET /api/templates` lists it after the built-ins with its previews, and no draft, guide or source.

### Tests for User Story 1

> Write these tests FIRST and make sure they FAIL before implementation

- [X] T020 [P] [US1] Write `app/storymotion/__tests__/templates-readers.test.ts` (part 2, PowerPoint) using `makePptx`: theme colours → palette (`bg` from `lt1`/background, `fg` from `dk1`, `accent` `accent1`, `accent2` `accent2`); `majorFont`/`minorFont` → `display`/`body` through `pickFont` with `substitutes` recorded; no theme colours → defaults and `guessed` contains `palette` with a note; no fonts → `guessed` contains `fonts`; the name from `docProps/core.xml` title, else the file name without extension (`guessed: ["name"]` in the second case); a master picture → `logo`; a picture repeated on half the slides → `logo` when there is no master picture; `docProps/thumbnail.jpeg` → `coverImage`; `layoutDigest` names each layout and lists its shapes as % positions; `outlines` hold at most 15 slides; `slideCount` is right; `oleFile()` → `protected_or_legacy`; `zipWithoutPresentation()` → `not_a_presentation`; zero slides → `no_slides`; random bytes → `unreadable`
- [X] T021 [P] [US1] Write `app/storymotion/__tests__/templates-service.test.ts` (part 2, draft and publish): upload creates a draft-only template with revision 1, `guideStatus: "none"`, the source linked as role `source`, the cover image and logo as candidates; `draftGuide` with a stubbed `ai` stores the guide (≤ 8,000 characters, truncated) with `guideStatus: "ready"` and appends one `activity_calls` row of kind `template_guide`; a failing `ai` sets `guideStatus: "failed"`, keeps the rest of the draft, records the failed call and throws `ai_unavailable`; a stubbed reply starting `Audience: technical` sets `context` to `technical` (still in `guessed`) and the line is not in the stored guide, while a reply with no or an invalid audience line leaves `context` unchanged; when the admin already changed `context` (no longer in `guessed`), the AI's audience is ignored; `saveDraft` validates every field of data-model.md "Validation rules" (one case per error code); a stale `baseRevision` → `conflict` with `latest` and a refused event; a name equal (case-insensitively) to a built-in or another uploaded template → `name_taken`; publish without a name → `incomplete`; publish → version 1, status `published`, draft removed; then `saveDraft` with `baseRevision: 0` creates a draft from version 1 while `publicList()` still returns version 1's look; "Publish changes" → version 2; `discard` on a published template removes the draft and leaves version 2 live; `discard` on a draft-only template → `nothing_to_fall_back_to`; every successful change appends exactly one `template_events` row whose `detail` never contains the guide
- [X] T022 [P] [US1] Write `app/storymotion/__tests__/templates-routes.test.ts` (part 1): the HTTP contract of `POST /api/admin/templates` (201 with an `AdminTemplate`; `413 too_large` above 50 MB checked from `Content-Length` before the body is read; `400 unsupported_type` for a .docx), `GET /api/admin/templates`, `GET /api/admin/templates/:id`, `PUT …/draft`, `POST …/draft/guide` (stubbed AI), `POST …/draft/pictures` (PNG ok; SVG and a 6 MB PNG refused; logo > 500 KB refused), `POST …/draft/sample-previews` (stubbed capture; and, with the capture page stub recording requests, sample HTML containing `<img src="http://127.0.0.1:3019/api/me">` and a `fetch("https://example.com")` is captured while both requests are blocked and a `https://fonts.gstatic.com/` request is allowed), `POST …/publish`, `DELETE …/draft`; `POST …/draft/sample` streams NDJSON with 3 slides from the stubbed generator and saves no deck (`decks` count unchanged) and appends a `template_sample` activity call; as `dev-user`, every route above returns `403 forbidden` and a refused event is recorded (SC-003; `auth-admin.test.ts` also covers them automatically); as `dev-user`, `GET /api/templates` before publish lacks the template and after publish contains it after the built-ins, and its JSON contains no `guide`, `draft`, `source` or `analysis` key; `GET /api/templates/:id/files/:sha` serves a published preview with a long cache header and returns 404 for the source sha and for a draft-only picture

### Implementation for User Story 1

- [X] T023 [US1] Create `server/templates/read-pptx.cjs`: `readPptx(buffer)` → `{ look, analysis, layoutDigest, outlines, coverImage?, logo? }` (contracts/storage.md) reusing `masterLook`, `deckLook` and `extractPptx` from `server/rich-deck.cjs` (export any helper it needs from there without changing behaviour), plus the three new readers of research R2 (layout digest, logo candidate, cover image) and the refusals `protected_or_legacy`, `not_a_presentation`, `no_slides`, `unreadable` thrown as `TemplateInvalid`; `look.context` defaults to `mixed` with `guessed` containing `context`; fonts go through `pickFont` (T020 passes)
- [X] T024 [P] [US1] Create `server/templates/guide.cjs`: `buildGuidePrompt({ look, layoutDigest, outlines, sourceKind })` (look, digest or HTML structure summary, ≤ 15 outlines, `app/storymotion/references/executive-style.md` as the format example, instructions to answer with a first line `Audience: executive|commercial|technical|mixed` followed by the guide in that Markdown structure only) and `draftGuide({ prompt, images, signal, run })` → `{ guide, context }` calling the existing LLM boundary (`runClaude` / `server/llm.cjs`, images through the same path that already sends slide pictures), stripping thinking, removing the audience line from the guide (`context: null` when it is missing or invalid), trimming the guide to 8,000 characters, throwing `ai_unavailable` on failure; never logs the prompt or reply
- [X] T025 [US1] Implement in `server/templates/service.cjs`: `upload({ actor, file, fileName })` (type detection by first bytes and name: ZIP + `.pptx` → `readPptx`, HTML → `readers.readHtml` (US3; `unsupported_type` until then), else `unsupported_type`; blobs stored; `template_files` rows for source, cover image (preview) and logo; `create` with `id = "t-" + randomUUID()`, a name made unique by appending " (2)", " (3)"; event `template_create`) and `saveDraft` (validation of every data-model rule, `name_taken`, `conflict`, creating the draft from the latest version when none exists and `baseRevision` is 0; previews and logo must be blobs linked to the template → `invalid_previews`; a changed `context` is removed from `analysis.guessed`; event `template_save`) (T021's upload and save cases pass)
- [X] T026 [US1] Implement in `server/templates/service.cjs`: `draftGuide` (sends the cover image or captures; stores `guide`; when the AI returns a `context` and `context` is still in `analysis.guessed`, sets it and keeps it marked guessed; records the `template_guide` activity call with outcome and duration; event `template_guide`), `addPicture` (PNG/JPEG/WebP by magic bytes, 5 MB / logo 500 KB, linked and added to `analysis.candidates`) and `captureSamplePreviews({ html })` (captures with `captureSlides` from `server/pptx-export.cjs` given a new option `allowHosts: ["https://fonts.googleapis.com/", "https://fonts.gstatic.com/"]` that turns on request interception allowing only `data:`, `blob:` and those prefixes, with a 30 s budget; export calls it without the option and is unchanged; stores PNGs, adds them to candidates; `invalid_html` when the HTML has no slides, `capture_failed` on error) (T021's guide and picture cases pass)
- [X] T027 [US1] Implement in `server/templates/service.cjs`: `publish` (`incomplete` without a name or palette; version n+1; status `published`; `first_published_at` on the first publish; event `template_publish`), `discard` (event `template_discard`) and `guideFor(id, version)` (T021 passes in full)
- [X] T028 [US1] Add the US1 admin routes to `server/routes/templates.cjs` (all `access: "admin"`, CSRF as usual): `GET /api/admin/templates`, `POST /api/admin/templates` (`body: "raw"`, 50 MB limit, `X-File-Name` header, sanitised to a base name ≤ 200 characters), `GET /api/admin/templates/:id`, `PUT …/draft`, `POST …/draft/guide` (abort signal from the request), `POST …/draft/pictures` (`body: "raw"`, 5 MB, `X-Picture-Role`), `POST …/draft/sample-previews` (JSON body limit large enough for a deck HTML, e.g. 15 MB), `POST …/publish`, `DELETE …/draft`; and the public `GET /api/templates/:id/files/:sha` (access `user`, only when `isPublicFile`, `Cache-Control: private, max-age=31536000, immutable`, media type from `template_files`)
- [X] T029 [US1] Add `POST /api/admin/templates/:id/draft/sample` to `server/routes/ai.cjs` (access `admin`; reuses the `generateRichStream` path and the `impl` stub; a fixed built-in 3-slide story constant in that file; `style` built from the draft look with `style.guide` = the draft guide; `404 no_draft`; one `template_sample` activity call with outcome and duration; nothing saved) (T022 passes)
- [X] T030 [US1] Build `app/storymotion/admin/templates/TemplatesList.tsx`: an **Upload** button (accept `.pptx,.html,.htm`, client-side 50 MB check, progress state, the server's error message shown on refusal), the "Uploaded" list (name, status badge draft / published / unpublished, "changes pending" when a draft exists on a published template, updated by and when) opening the editor; after a successful upload open the editor and start `draftGuide` automatically
- [X] T031 [P] [US1] Build `app/storymotion/admin/templates/SamplePreview.tsx`: builds a two-slide deck (a title slide; a content slide with a heading, three cards and a mono label) with `look` = the draft look (logo as the blob URL), renders `buildDeckHtml` into a sandboxed `iframe srcdoc` (`sandbox="allow-scripts"`), re-rendering on every look change (debounced 150 ms); a **Try it with AI** button streaming `streamSample` into a second iframe with progress, an error message when the AI is unavailable (the fixed sample keeps working), and **Use as previews** calling `captureSamplePreviews` with the current sample HTML
- [X] T032 [P] [US1] Build `app/storymotion/admin/templates/PreviewPicker.tsx`: the candidate previews (cover image, captures, uploaded screenshots) as thumbnails to toggle and reorder (up to 6, keyboard accessible up/down buttons), the logo candidates with "none", a placement choice (title and closing slides (default) / every slide in a small corner / nowhere, disabled without a logo), and **Add screenshot** / **Add logo** uploads through `addPicture`
- [X] T033 [US1] Build `app/storymotion/admin/templates/TemplateEditor.tsx`: form for name (1–60), description (≤ 400 with counter), audience type, palette (four colour inputs with hex text), fonts (three selects from the non-system fonts of `fonts.json`, each showing "substitute for <original>" when `substitutes` has it), `PreviewPicker`, the style guide textarea (≤ 8,000 with counter, status "Drafting style guide…" / failed with **Retry** / ready), `SamplePreview`; guessed values (FR-017) and `analysis.notes` shown as hints; **Save draft** sending `baseRevision`; on `409 conflict` a dialog offering to load the latest version; **Publish** / **Publish changes** and **Discard changes** (hidden for draft-only templates; asks first: "Discard your unpublished changes? Users keep the published version."); a "Users see the published version until you publish changes" note when a draft exists on a published template
- [X] T034 [US1] Extend `app/storymotion/__tests__/smoke-harness.tsx` and `app/storymotion/__tests__/smoke.test.ts`: the Templates tab renders the lists; the editor renders a draft with a substitute font hint, the guessed-palette hint and the sample iframe; a stale save shows the conflict dialog; "Discard changes" shows its confirmation and cancelling sends no request

**Checkpoint**: an admin can upload a .pptx, edit, try and publish a template; users see it in `GET /api/templates`. US1 is testable on its own through the API and back-office.

---

## Phase 4: User Story 2 - Generate presentations in an uploaded template (Priority: P1)

**Goal**: Uploaded templates appear in every picker; generation receives their palette, fonts and style guide by template version on the server; a deck keeps its look snapshot when the template changes.

**Independent Test**: Publish a template with a distinctive palette and a guide rule; generate a deck with it as `dev-user`; the AI receives that guide and the deck uses that palette; after the admin publishes changes, the existing deck's look and guide are unchanged (SC-004).

### Tests for User Story 2

- [X] T035 [P] [US2] Write `app/storymotion/__tests__/templates-generation.test.ts`: with stubbed `generateRichStream` / `generateOneSlide` / `editRichSlide` capturing the payload, `POST /api/rich/generate`, `/api/rich/slide` and `/api/rich/edit-slide` with `style.templateId` = an uploaded id and `style.templateVersion: 1` put version 1's guide into `style.guide`, ignoring a `style.guide` sent by the client; after "Publish changes" (version 2), version 1 requests still get version 1's guide; a missing version gets the latest published one; an unknown id or version → `400 unknown_template`; a version of an unpublished template still works (R13); built-in template requests are unchanged; `styleBrief` (rich-deck.cjs) uses `style.guide` when present and the built-in reference file otherwise; `GET /api/templates/:id/versions/:version` returns the `PublicTemplate` of that version (also when unpublished) and 404 for a draft-only template
- [X] T036 [P] [US2] Extend `app/storymotion/__tests__/templates.test.ts`: the client registry (`setServerTemplates(list)`) makes `getTemplate("t-…")` return the uploaded template and `getTemplate(id, version)` a registered version; unknown ids still fall back to the default template; `lookSnapshot(template, logoDataUrl)` produces a `DeckLook` with `version`, palette, fonts with `href` and the logo placement; a deck with a `look` renders the same `buildDeckHtml` output before and after the registry's template is replaced by a newer version (SC-004)

### Implementation for User Story 2

- [X] T037 [US2] Change `server/rich-deck.cjs` `styleBrief(style)` to use `style.guide` (trimmed, ≤ 8,000 characters) when present, and the built-in reference file otherwise; no other prompt change
- [X] T038 [US2] Change `server/routes/ai.cjs`: before `/api/rich/generate`, `/api/rich/slide` and `/api/rich/edit-slide` call the AI, when `style.templateId` starts with `t-`, delete any client `style.guide` and set it from `service.guideFor(templateId, style.templateVersion)` (latest published when the version is absent), refusing `400 unknown_template` when it returns null; pass the templates service into `aiRoutes` from `server/app.cjs`
- [X] T039 [US2] Add `GET /api/templates/:id/versions/:version` (access `user`) to `server/routes/templates.cjs` with a `service.publicVersion(id, version)` in `server/templates/service.cjs` (T035 passes)
- [X] T040 [US2] Change `app/storymotion/templates.ts`: `Template` gains optional `builtin`, `version`, `logo` (`{ url, placement }`) and `fonts.href`; add `setServerTemplates(list: PublicTemplate[])`, `visibleTemplates()` (the server order; the built-ins when the list has not loaded yet), `registerTemplateVersion(t)`, `getTemplate(id, version?)`; add `lookSnapshot(template, logoDataUrl)` returning a `DeckLook` (T036 passes)
- [X] T041 [P] [US2] Create `app/storymotion/templates/useTemplates.ts`: a hook loading `GET /api/templates` once per session (module-level promise), calling `setServerTemplates`, returning `{ templates, loading, error }`; on error keep the built-ins and expose the error
- [X] T042 [US2] Switch the three pickers to `useTemplates()` / `visibleTemplates()`: the wizard in `app/storymotion/wizard/StoryMotionWizard.tsx`, and the PowerPoint and PDF import pickers in `app/storymotion/HomeView.tsx` and `app/storymotion/StoryMotionApp.tsx`; uploaded templates show their preview URLs and description like built-ins; check `app/storymotion/editor/BrandPanel.tsx` and `app/storymotion/workspace/MyPresentations.tsx` still resolve uploaded template ids (thumbnail and template name) via `getTemplate`
- [X] T043 [US2] When a deck is created with an uploaded template (wizard, PowerPoint import, PDF import in `app/storymotion/StoryMotionApp.tsx`), fetch the logo as a data URL (≤ 500 KB) and store `look = lookSnapshot(...)` and `templateVersion` in the deck content; when a deck with `templateId` `t-…` but no registered template is opened, fetch `GET /api/templates/:id/versions/:version` and `registerTemplateVersion` (decks always render from `look` first)
- [X] T044 [US2] Change `app/storymotion/rich/client.ts` `styleFor` to send `templateVersion` (from the deck's `templateVersion`) next to `templateId`, and never send a guide for uploaded templates
- [X] T045 [US2] Extend `app/storymotion/__tests__/pptx-export.test.ts` (or `rich.test.ts`): a deck with a `look` exports and reopens (`import-html` round trip) with the same palette, fonts and logo placement

**Checkpoint**: US1 + US2 = MVP: templates are created by admins and used by everyone, and existing decks never change look.

---

## Phase 5: User Story 3 - Create a template from an HTML presentation (Priority: P2)

**Goal**: Admins upload a StoryMotion HTML export (exact look, its own slides as previews) or another HTML deck (read in an isolated, network-blocked page).

**Independent Test**: Upload a StoryMotion export; the draft's palette and fonts match the deck exactly (SC-002) and the candidates are captures of its slides; an HTML page that is not a presentation is refused with `not_a_presentation`.

### Tests for User Story 3

- [X] T046 [P] [US3] Write `app/storymotion/__tests__/templates-readers.test.ts` (part 3, HTML): `readHtml` on `storyMotionExport(deck)` returns exactly the deck's palette and fonts, the deck title as name, `sourceKind: "storymotion_html"`, `slideCount` 2 and its logo; with an injected fake `browser`, a generic HTML deck returns the computed colours and fonts the fake reports, `sourceKind: "html"`, missing fonts → defaults with `guessed: ["fonts"]` and a note; a page with no slides or text → `not_a_presentation`; the isolated page setup blocks every request except `data:` (assert the fake page's request-interception handler aborts an `https:` request and continues a `data:` one), disables cookies, uses 1600×900 and aborts after the 15 s budget
- [X] T047 [P] [US3] Extend `app/storymotion/__tests__/templates-routes.test.ts` (part 2): `POST /api/admin/templates` with a StoryMotion export creates a draft whose palette equals the deck's; with a plain HTML page without slides → `400 not_a_presentation` and no template row; with a real browser unavailable, a generic HTML upload fails with `400 unreadable`, never 500

### Implementation for User Story 3

- [X] T048 [US3] Create `server/templates/read-html.cjs`: `readHtml(buffer, { browser, signal })` → the `readPptx` shape plus `frames: Buffer[]`. StoryMotion export (has `<script id="ipx-data">`): parse the embedded document for palette, fonts (`pickFont`), logo and title, and capture slides with `captureSlides` (up to 6). Other HTML: a fresh incognito context, request interception aborting everything but `data:`, JavaScript on, no cookies, 1600×900, 15 s budget; read computed background/text colours of `body` and the main slide containers, the two most frequent non-neutral colours of headings, links and borders, computed `font-family` of headings, body and code; capture up to 6 distinct frames pressing → between captures and dropping identical frames; `not_a_presentation` when there are no slides or text; outlines from the visible text of each frame (T046 passes)
- [X] T049 [US3] Wire `readHtml` into `upload` in `server/templates/service.cjs` (HTML detected by `<html` / `<!doctype html` in the first 2 KB or a `.html`/`.htm` name with `text/html`): frames stored as preview candidates, the source kind recorded, and `draftGuide` sending up to 6 frames as pictures and the slide-structure summary instead of a layout digest (T047 passes)
- [X] T050 [US3] In `app/storymotion/admin/templates/TemplateEditor.tsx` show the source kind ("StoryMotion export" / "HTML presentation" / "PowerPoint") and, for `html`, the notes for values that could not be read

**Checkpoint**: HTML uploads work alongside PowerPoint uploads.

---

## Phase 6: User Story 4 - Manage templates over time (Priority: P3)

**Goal**: Unpublish/republish uploaded templates, hide/show built-ins (never zero visible), replace the source, download it, and see every template change in the admin activity trail.

**Independent Test**: Unpublish a template: it disappears from `dev-user`'s `GET /api/templates`; republish: it returns; the trail filtered to templates lists both with Alex Admin's name; hiding every built-in and then unpublishing the last uploaded template is refused with `409 last_template`.

### Tests for User Story 4

- [X] T051 [P] [US4] Write `app/storymotion/__tests__/templates-service.test.ts` (part 3, lifecycle): `unpublish` hides a published template from `publicList()` while `guideFor` and `publicVersion` still work; `unpublish` on a draft-only template → `not_published`; `republish` shows the latest version, or publishes the pending draft first (version n+1); `republish` on a published template → `not_unpublished`; `setBuiltinHidden` hides and shows built-ins; hiding or unpublishing the last visible template → `last_template` with a refused event, including the "every built-in hidden, one uploaded" case; an unknown built-in id → not found; `replaceSource` makes a new draft from the new file keeping name, description and context, links the new source, with a stale `baseRevision` → `conflict`; every one of these appends the matching `template_events` action
- [X] T052 [P] [US4] Write `app/storymotion/__tests__/templates-routes.test.ts` (part 3): HTTP contract of `POST …/unpublish`, `POST …/republish`, `POST /api/admin/templates/builtin/:id/visibility`, `POST …/draft/source` (raw body, `X-Base-Revision`), `GET …/source` (admin: the file with `Content-Disposition: attachment` and the original file name; `dev-user`: 403 recorded); `GET /api/admin/actions?subject=template` returns template entries with `subject: "template"`, `target: { id, name }`, the admin's `PersonRef`, and `refusal` on the refused unpublish; `subject=person` returns only 004 entries; `action=template_publish` and `target=<template id>` filter; paging with the opaque string `next` over a mix of person and template entries returns every entry once, newest first, with ties on `at` ordered by source then id
- [X] T053 [P] [US4] Update `app/storymotion/__tests__/admin-routes.test.ts` and `app/storymotion/__tests__/admin-store.test.ts` for the 004 contract change: `before`/`next` are strings; existing person-trail tests keep passing with the new cursor

### Implementation for User Story 4

- [X] T054 [US4] Implement in `server/templates/service.cjs`: `unpublish` and `setBuiltinHidden` with the last-visible guard computed inside the write transaction (visible = built-ins not hidden + published uploaded), `republish`, `replaceSource({ actor, id, baseRevision, file, fileName })` (reads the file like upload, keeps name/description/context, new candidates, `guideStatus: "none"`, event `template_replace_source`), and `sourceFile(id)` (T051 passes)
- [X] T055 [US4] Add the routes `POST /api/admin/templates/:id/unpublish`, `POST …/republish`, `POST …/draft/source` (`body: "raw"`, 50 MB, `X-File-Name`, `X-Base-Revision`), `GET …/source` (`Content-Disposition: attachment; filename*=UTF-8''…`) and `POST /api/admin/templates/builtin/:id/visibility` to `server/routes/templates.cjs`
- [X] T056 [US4] Change `server/store/admin.cjs` `listActions({ subject, admin, target, action, before, limit })` to merge `access_events` admin actions and `template_events` (`UNION ALL` with `src`), keyset paging on the opaque cursor `<at>|<src>|<id>` compared as `(at, src, id) < (?, ?, ?)`, returning `{ rows, next }`; template rows join the template's current name (draft name, else latest version name, else built-in name from `app/storymotion/builtin-templates.json`)
- [X] T057 [US4] Change `server/routes/admin.cjs` `GET /api/admin/actions`: accept `subject=person|template`, the template actions in `action`, a template id in `target`, a string `before` (validated as `<iso>|person|template|<int>`, else `400 invalid_cursor`); reply with `subject`, `target: { id, name }` and `refusal` for template entries (T052, T053 pass)
- [X] T058 [P] [US4] Change `app/storymotion/admin/ActivityTrail.tsx` (and its types in `app/storymotion/admin/api.ts`): a subject filter (All / People / Templates), the template action labels ("Created template", "Saved draft", "Drafted style guide", "Published changes", "Discarded draft", "Unpublished", "Republished", "Replaced source file", "Hid built-in template", "Showed built-in template"), the refusal text ("Refused: at least one template must stay available" / "Refused: changed by someone else" / "Refused: not an admin"), and the string cursor for "Load more"
- [X] T059 [US4] Extend `app/storymotion/admin/templates/TemplatesList.tsx` and `TemplateEditor.tsx`: **Unpublish** / **Republish** buttons, the "Built-in" list with previews and a **Hide in picker** / **Show in picker** toggle (no edit or delete), **Replace source file** (with `X-Base-Revision`; asks first: "Replacing the file re-reads the look and replaces the current draft's colours, fonts, logo and previews. Name, description and audience stay.") and **Download source**, a confirmation before **Unpublish** ("Hide this template from everyone's picker? Existing decks are not affected."), and the `last_template` message "At least one template must always be available."
- [X] T060 [US4] Extend `app/storymotion/__tests__/smoke.test.ts`: the built-in list shows hide/show and no edit action; the trail renders a template entry and a refused one; the "Replace source file" and "Unpublish" confirmations appear and cancelling sends no request

**Checkpoint**: all user stories work independently.

---

## Phase 7: Polish & Cross-Cutting Concerns

**Purpose**: Performance, privacy, docs and final validation

- [X] T061 [P] Add a case to `app/storymotion/__tests__/admin-perf.test.ts`: with 50 published uploaded templates, `GET /api/templates` answers in < 200 ms (plan.md performance goal); and a 20 MB .pptx fixture read by `readPptx` in < 15 s
- [X] T062 [P] Add a privacy test to `app/storymotion/__tests__/templates-routes.test.ts`: after uploads, guide drafting and publishes, the server log lines (captured by replacing `console.log`, `console.warn` and `console.error` for the test, turning off `log.silent` if the harness set it, and restoring both in `finally`) and every `template_events.detail` contain neither the guide text nor any string from the uploaded slides
- [X] T063 [P] Update `docs/STATUS.md` and `docs/ROADMAP.md` (005 delivered scope, the PowerPoint preview decision of research R3, template blobs excluded from the purge, and that `006-hosted-storage` must implement `store.templates`)
- [X] T064 Review `server/routes/templates.cjs`, `server/templates/*.cjs` and `server/store/templates.cjs` against the Constitution Check table in plan.md (admin on every change route, re-check in the write, record-or-refuse, isolation of uploaded HTML, no SQL outside the store) and record the result under "Post-implementation re-check" in `specs/005-admin-templates/plan.md`
- [ ] T065 Run `npm test` and `npx tsc --noEmit -p .`, then the quickstart.md manual walkthrough steps 1–11 with `dev-admin` and `dev-user`, and fix anything that fails; in step 1 use the Capgemini Group PowerPoint and check that the proposed `bg`, `fg`, `accent` and `accent2` equal the built-in `capgemini` palette in `app/storymotion/builtin-templates.json` (SC-002), recording the result in the commit message

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: no dependencies; T001 before T003 (fonts.cjs reads fonts.json)
- **Foundational (Phase 2)**: depends on Setup; blocks every user story
  - T004–T009 (tests) first; T010 → T011 → T012; T013, T016, T017, T018 in parallel; T014 after T011 and T013 (the service reads `builtin-templates.json`); T015 after T014; T019 after T018
- **US1 (Phase 3)**: after Foundational
- **US2 (Phase 4)**: after Foundational; its end-to-end test needs a published template, which T035 sets up through the store directly, so it does not wait for the US1 UI. T038 needs `guideFor` (T027)
- **US3 (Phase 5)**: after US1's `upload` (T025), which it extends
- **US4 (Phase 6)**: after US1's publish (T027); the trail merge (T056–T058) only needs Foundational
- **Polish (Phase 7)**: after the stories you ship

### User Story Dependencies

- **US1 (P1)**: Foundational only
- **US2 (P1)**: Foundational + `guideFor` from T027; independently testable through the store
- **US3 (P2)**: T025 (`upload`)
- **US4 (P3)**: T027 (publish); the trail part is independent

### Within Each User Story

- Tests are written first and fail before implementation
- Readers → service → routes → UI → smoke tests

### Parallel Opportunities

- Setup: T002 and T003 (after T001)
- Foundational tests T004–T009 together; T013, T016, T017, T018 together
- US1: T020, T021, T022 together; T024, T031, T032 alongside the service work
- US2: T035, T036 together; T041 alongside T037–T039
- US3: T046, T047 together
- US4: T051, T052, T053 together; T058 alongside the server work
- Polish: T061, T062, T063 together
- With two people, after Foundational: one on US1 server (T023–T029), one on US2 (T037–T044)

---

## Parallel Example: User Story 1

```bash
# Tests first, together:
Task: "PowerPoint reader tests in app/storymotion/__tests__/templates-readers.test.ts (part 2)"
Task: "Draft and publish service tests in app/storymotion/__tests__/templates-service.test.ts (part 2)"
Task: "US1 HTTP contract tests in app/storymotion/__tests__/templates-routes.test.ts (part 1)"

# Independent modules, together:
Task: "Style guide prompt and call in server/templates/guide.cjs"
Task: "Instant sample and Try it with AI in app/storymotion/admin/templates/SamplePreview.tsx"
Task: "Preview and logo picker in app/storymotion/admin/templates/PreviewPicker.tsx"
```

---

## Implementation Strategy

### MVP First (User Stories 1 and 2)

1. Phase 1: Setup
2. Phase 2: Foundational (CRITICAL: blocks every story)
3. Phase 3: US1 → **validate**: upload, edit, publish; users see it in the list
4. Phase 4: US2 → **validate**: generate with it; the deck keeps its look after "Publish changes" (SC-004)
5. Demo: the MVP is US1 + US2 together (spec: "this story and Story 1 together are the MVP")

### Incremental Delivery

1. Setup + Foundational → foundation ready
2. US1 → admins can create templates
3. US2 → everyone generates with them (MVP)
4. US3 → HTML uploads
5. US4 → lifecycle, built-in hiding, the merged trail
6. Polish

---

## Notes

- [P] tasks = different files, no dependencies on incomplete tasks
- `templates-store`, `templates-readers`, `templates-service` and `templates-routes` tests are each written in parts; parts touching the same file are not [P] with each other within a story
- Commit after each task or logical group; stop at any checkpoint to validate a story
- Never edit or delete `template_versions` rows; never delete template blobs
