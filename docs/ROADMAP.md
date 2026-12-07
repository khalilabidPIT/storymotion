# StoryMotion roadmap

Large features are delivered with [GitHub Spec Kit](https://github.com/github/spec-kit)
(`.specify/`, skills in `.claude/skills/speckit-*`). Each feature gets its own
`specs/NNN-<name>/` folder (spec → plan → tasks) and its own branch.

Workflow per feature:

1. `/speckit-specify <feature description>` — what and why (no tech choices)
2. `/speckit-clarify` — resolve open questions before planning
3. `/speckit-plan` — technical design, data model, API contracts
4. `/speckit-tasks` — ordered task list
5. `/speckit-analyze` — cross-check spec / plan / tasks
6. `/speckit-implement`

Project-wide rules live in `.specify/memory/constitution.md` (`/speckit-constitution`).

## Original request (2026-11-11)

1. Change project name to StoryMotion
2. Add GitHub Spec Kit to use for upcoming big features
3. Add login and password to access StoryMotion
4. Save user work so users can resume or open old presentations
5. Users can share the generated files to SharePoint
6. Add an admin back-office (dashboard, statistics, user management, etc.)

## Decisions (2026-11-11)

- **Access**: only members of the Capgemini Microsoft Entra ID tenant. Sign-in is
  Microsoft single sign-on (OIDC, single-tenant app registration); no local passwords.
- **Hosting**: Azure. Production uses a Claude API key held by the server; local dev
  keeps the local Claude CLI provider.
- Secrets in production live in Azure Key Vault, read through a managed identity.

## Feature backlog

| # | Feature | Spec Kit? | Depends on | Status |
|---|---------|-----------|------------|--------|
| 0 | Spec Kit setup + constitution | — | — | Done (constitution v1.0.0) |
| 1 | Finish rename to StoryMotion (code, env vars, storage keys, docs) | No (small) | — | Done 2026-11-11 (legacy `STORYLINE_*` env + storage still read) |
| 2 | `001-auth` — sign-in (local dev provider now; Microsoft Entra ID later), sessions, roles, protected API | Yes | 0 | Done 2026-11-11 on branch `001-auth` (local sign-in; Entra pending) |
| 3 | `002-workspace` — server-side saved decks, assets, version history, "My presentations" | Yes | 2 | Done 2026-11-11 on branch `002-workspace` (silent usage events for 004) |
| 4 | `003-sharepoint` — export PPTX/PDF to a SharePoint site/library via Microsoft Graph | Yes | 2, 3 | Not started |
| 5 | `004-admin` — back-office: dashboard, usage statistics, user management, audit log | Yes | 2, 3 | Done 2026-11-12 on branch `004-admin` (local dev; admin trail reuses `access_events`; every AI request and export recorded in `activity_calls`) |
| 6 | `005-admin-templates` — admins add presentation templates by uploading a PowerPoint or an HTML deck (look, preview and style guide extracted), available to everyone in the wizard | Yes | 2, 3, 5 | Built 2026-11-13 on branch `005-admin-templates` (Templates tab, readers, AI style guide, draft / publish, deck look snapshot, merged admin trail). PowerPoint previews are the cover image plus sample slides: no LibreOffice (research R3) |
| 7 | `006-hosted-storage` — production storage behind the existing `server/store/` interface: Azure Database for PostgreSQL (people, sessions, deck metadata, versions index, audit, statistics) + Azure Blob Storage (deck content, version snapshots, pictures by SHA-256); SQLite stays for local dev; one-time data copy | Yes | 3, 5 | Not started — plan with Azure hosting and Entra sign-in (SQLite on one instance's disk or on Azure Files is not safe for production). Must also implement `store.templates` (005) and keep template files out of any purge. The container also needs LibreOffice for 007 (kept PowerPoint slides): install `libreoffice-impress`, `fonts-crosextra-carlito`, `fonts-crosextra-caladea`, `fonts-ubuntu`, `fonts-liberation2`, and set `STORYMOTION_SOFFICE` if `soffice` is not on the PATH (`STORYMOTION_SLIDE_RENDERER=none` turns PowerPoint keeping off). The PostgreSQL schema must carry `activity_calls.export_mode` / `file_bytes` (migration 5, 008) |
| 8 | `007-keep-original-slides` — on a PowerPoint or PDF-slide-deck import, a slide picker lets people untick slides; unticked slides are not sent to the AI and stay in the deck as an exact picture of the original | Yes | 3 | Done 2026-11-17, merged into `main`: PDF and PowerPoint slide picker, kept slides as pictures in the editor, saves, present and both exports. PowerPoint pictures come from LibreOffice on the server (`server/slide-render/`); without it, PowerPoint slides can only be rebuilt |
| 9 | `008-editable-pptx` — the PowerPoint export becomes editable (native text boxes in the template's fonts; then native shapes and SVG) and at least 3× smaller; "Editable" is the default, today's picture export stays as "Pixel-exact" | Yes | 6 | Done 2026-11-20, merged into `main`: Editable (default) and Pixel-exact; text, shapes and SVG native; frame in the master; reference decks about 6× smaller. T053 walked through in PowerPoint (R13 risk cleared) |
| 10 | `009-faithful-futuristic-import` — PowerPoint imports rebuilt per slide as Faithful or Redesign (tier picked automatically, changeable per slide), the original slide as visual truth, motion rules, the Capgemini design language in its template guide (admins edit built-in guides) | Yes | 7, 8, 9 | Done 2026-11-20 for US1–US4, merged into `main`. Also on the branch: **Open deck** imports an HTML slide deck made elsewhere as it is (its slides, styles, pictures and script animations; `app/storymotion/rich/foreignDeck.ts`); the PowerPoint export keeps endless loops (CSS and SMIL), colour changes and colour flashes, records script demos in full (timer-aware recording, replay clock in step), outlined text and an imported deck's own fonts (`docs/html-deck-to-animated-pptx.md`). US5, US6 and the polish phase moved to 11 and were delivered there: 009 is closed |
| 11 | `010-lighter-checked-imports` — lighter decks (pictures re-encoded to their shown size) and a slide check after an import (slides with remaining problems listed) | Yes | 10, 12 | Done 2026-11-23, merged into `main` (cdd84bd; follow-ups b8a13ef: text half on a shape, pictures in the top bar). US1 lighter pictures (009 reference deck: stored pictures 16.9 → 2.6 MB), US2 slide check with one fix (also after a retry and the editor's per-slide rebuild), US3 walkthrough on an 8-slide copy of a 59-slide customer deck (the 404 MB reference deck was not run, by choice). Decisions: pictures sized at import to 1.5× their largest shown size (256–2400 px), transparent → WebP, line art → PNG, photos → JPEG, kept when not 10% lighter; WebP placed as PNG in the editable PowerPoint export; one layout fix per faulty slide, kept only when better; the deck's own top bar counts as text a slide must not run into; remaining faults are saved as "Layout:" review notes, the end-of-import card is not saved. Pending: the person's rating of the walkthrough deck |
| 12 | `011-import-charts-logos` — PowerPoint charts read with their data and rebuilt as animated charts; chart and coloured-card slides suggested Faithful; the import never waits for slide previews; "Rebuild as original" / "Redesign" per slide in the editor; drawn logos laid over faithful slides | No (quick fixes) | 10 | Done 2026-11-23, merged into `main` (1adbff3). Follow-up 9928e52: drawn logos are never laid over a picture the slide already shows there |
| 13 | `012-template-layouts` — per-template layout library: an uploaded PowerPoint template's own layouts (covers, agenda, dividers, timeline, charts, end slide…) become a library admins curate in the back-office; generated slides follow them; optional outline review to pick a layout per slide; "Change layout" in the editor | Yes | 6, 8, 10 | Built 2026-11-24 on branch `012-template-layouts` (local, not merged). Library built from the template's PowerPoint (example slides + unused layouts, ≤ 60), named by the AI, previews drawn exactly by LibreOffice (admins: as in the file; people: text-free); migration 7; generation follows the library with role rules (opening, chapter, closing, no repeat); outline review; Change layout with Undo; the 010 slide check also on these slides; "Layouts used" counts per template. Open: the blind review of SC-002 (needs a reviewer); timeline labels can sit off their dots (not caught by the slide check) |
