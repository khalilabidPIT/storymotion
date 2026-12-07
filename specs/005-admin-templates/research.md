# Research: Admin-managed presentation templates (005-admin-templates)

Decisions taken while planning. Each names what was chosen, why, and what was rejected.

## R1: Where templates live

**Decision**: Migration 4 adds five tables (details in [data-model.md](data-model.md)):
- `templates`: one row per uploaded template, with status and published version.
- `template_versions`: immutable published snapshots (look and style guide), append-only.
- `template_drafts`: at most one per template, with a `revision` for safe concurrent edits.
- `template_files`: which blobs a template uses (source file, logo, previews).
- `builtin_template_settings`: the hidden flag for built-in templates.

Pictures and source files go into the existing content-addressed blob store (`data/blobs`,
by SHA-256), the same as deck pictures. The built-in templates stay in code.

**Rationale**: Published versions must never change once decks use them (FR-009), so they
are append-only rows. Keeping the draft in its own row gives FR-011a (users keep the
published version until "Publish changes"). The blob store already handles dedupe and size
limits.

**Alternatives considered**: Moving the built-ins into the database: this needs a data
migration for no user value, and the spec keeps them read-only. A single table with a JSON
history column: it can't be made append-only and is hard to query.

**Consequence**: The orphan-blob purge (`server/decks/purge.cjs`) currently keeps only blobs
that decks reference. It must also keep every blob in `template_files`, or the next start-up
would delete template pictures. A test covers this.

## R2: Reading a PowerPoint

**Decision**: Reuse the existing reader in `server/rich-deck.cjs` (adm-zip, already a
dependency):
- `masterLook` / `deckLook` give the palette and theme fonts.
- `extractPptx` gives slide texts.

Three new readers:
1. **Layout digest**: per slide layout and master, record its name, background, decorative
   shapes (kind, colour, position as % of the slide), text placeholders (position, size,
   alignment, font size) and lines or bars. This is a compact text description of the design
   for the AI.
2. **Logo candidate**: a picture placed on the slide master or a layout, or failing that a
   picture repeated on at least half the slides (the reader already detects these as chrome).
3. **Cover image**: `docProps/thumbnail.jpeg` when the file has one (PowerPoint writes it by
   default).

**Rationale**: No new dependency, and fast (seconds, no AI).

**Refusals**: a file starting with the OLE header (`D0 CF 11 E0`) is a password-protected or
old-format file → `protected_or_legacy`. A ZIP without `ppt/presentation.xml` →
`not_a_presentation`. No slides → `no_slides`.

## R3: Slide previews, and a spec adjustment for PowerPoint

**Finding**: Nothing in the lean stack can draw a PowerPoint slide as a picture. That needs
LibreOffice or PowerPoint, a large native dependency that is also unavailable on the planned
Azure hosts.

**Decision**: Previews come from three sources; the admin picks up to 6:
1. **HTML uploads**: the uploaded slides themselves, captured as 1600×900 PNGs in a locked-down
   headless page (R5).
2. **PowerPoint uploads**: the file's own cover image (`docProps/thumbnail.jpeg`), when present.
3. **Any template**: sample slides drawn in the template's look. The admin's browser builds
   the fixed sample (R9), or keeps the "Try it with AI" slides; the server captures them to
   PNG with the same capture code as PowerPoint export (`captureSlides`). Admins may also
   upload their own PNG/JPEG screenshots (≤ 5 MB each).

**Spec impact**: FR-003's "up to 6 slide previews taken from the file" is met for HTML. For
PowerPoint it becomes "the file's cover image plus sample slides in the template's look".
Arguably that is better, because it shows what StoryMotion will actually produce. The spec is
updated accordingly (FR-003, US1 scenario 1).

**Alternatives considered**: LibreOffice headless: rejected (Principle IV, hosting). Reading
the slide XML into HTML ourselves: a large, fragile renderer for previews only.

## R4: Drafting the style guide

**Decision**: One AI call through the existing LLM boundary (`runClaude` → Claude CLI in dev,
the API key later; images go through the same path that already sends slide pictures). It
receives:
- the look (palette, fonts);
- the layout digest (R2) or, for HTML, a summary of the slide structure;
- up to 15 slides' text outlines;
- up to 6 pictures (cover image or HTML slide captures);
- one built-in style guide as the format example (`references/executive-style.md`).

It returns Markdown in the same structure as `app/storymotion/references/*.md`, capped at
8,000 characters. The upload route itself does no AI work. The admin screen then calls
`POST …/draft/guide`, which takes about 30–90 s. When that call fails, the draft keeps an
empty guide with a message, and a retry is offered (FR-004).

**Rationale**: The built-in guides are what the slide prompts already understand, so matching
their structure is what makes FR-008 "exactly as built-in templates" true.

## R5: Reading an HTML presentation safely

**Decision**:
- **StoryMotion export** (has `<script id="ipx-data">`): parse the embedded document. Its
  palette, fonts, logo and slides are exact (SC-002), and its slides are captured with the
  existing deck capture.
- **Other HTML decks**: opened in a fresh incognito browser context:
  - every network request is blocked except `data:` URLs (no remote scripts, fonts or
    beacons);
  - no cookies, 1600×900 viewport, 15 s budget;
  - JavaScript stays on, because slide frameworks render with it.

  The reader takes the computed background and text colours of the body and main
  slide containers, the most frequent non-neutral colours of headings, links and borders (two
  accents), and the computed `font-family` of headings, body text and code. It captures up to
  6 distinct frames by pressing → between captures and dropping identical frames. A page
  without slides or text gives `not_a_presentation`.

**Rationale**: Uploaded HTML is untrusted even from an admin. The same isolation already
protects deck thumbnails (002 R11). Fonts are blocked, so the reported family names come from
CSS, not from rendering.

## R6: Fonts: web fonts only, with substitutes

**Decision**: One shared font catalogue, `app/storymotion/fonts.json`, read by the app (Vite
JSON import) and the server (`require`). It holds about 40 Google Fonts with a category
(sans, serif, mono, display), plus a substitute map for common office fonts:

| Office font | Substitute |
|---|---|
| Arial | Arimo |
| Helvetica (Neue) | Inter |
| Calibri | Carlito |
| Cambria | Caladea |
| Segoe UI | Open Sans |
| Frutiger | Hind |
| Univers | Roboto |
| Futura | Jost |
| Gill Sans | Lato |
| DIN | Barlow |
| Myriad | Source Sans 3 |
| Avenir | Nunito Sans |
| Proxima Nova | Montserrat |
| Century Gothic | Questrial |
| Times New Roman | Tinos |
| Georgia | Gelasio |
| Garamond | EB Garamond |
| Verdana, Tahoma | PT Sans |
| Trebuchet | Fira Sans |
| Consolas | JetBrains Mono |
| Courier New | Cousine |

System fonts (Arial, Calibri, Georgia) are listed with `system: true` for the Brand panel only
and are never a template font, so they always get their substitute. Any other font in the
catalogue is used as is. Otherwise the substitute is used; with no substitute,
the category default by name (serif / mono words). Each look records
`substitutes: { display?: "<original>", body?: "<original>" }` for FR-018. The existing Brand
panel list (`BRAND_FONTS`) is rebuilt from the same catalogue.

## R7: How generation gets an uploaded template's guide

**Decision**: The browser never sends a style guide. A deck made with an uploaded template
stores `templateId` and `templateVersion`. Before calling the slide prompts, the AI routes
(`server/routes/ai.cjs`) read the guide from `template_versions` and put it into
`payload.style.guide`, replacing anything the client sent. `styleBrief` uses `style.guide`
when present, and the built-in file otherwise. "Try it with AI" uses the same path with the
draft's guide, through an admin route.

**Rationale**: It keeps request size and trust where they were. It also guarantees FR-009:
the version is frozen, so later edits can't change an existing deck's guide.

## R8: The deck keeps its look (FR-009)

**Decision**: When a deck is started with an uploaded template, the app copies a **look
snapshot** into the deck content: `look = { version, name, palette, fonts (RichFonts with
href), logo: { url: data:…, placement } }`. `resolveBrand` prefers the deck's snapshot over the
current template, and Brand-panel overrides still win over both. Exported HTML embeds the
resolved look already, so exports and reopened files are unchanged. Built-in decks carry no
snapshot (built-ins never change).

The deck content check (`server/decks/content.cjs`) accepts an optional `look` (≤ 600 KB;
logo ≤ 500 KB as a data URL) and `templateVersion` (positive integer).

**Rationale**: Rendering stays synchronous and works offline. It does not depend on the
template still being published.

## R9: The instant sample and "Try it with AI"

**Decision**:
- **Instant sample**: built in the admin's browser with the real deck shell (`buildDeckHtml`):
  two fixed slides (a title slide; a content slide with a heading, three cards and a mono
  label) in the draft's look and logo placement. It re-renders on every change, with no AI.
- **"Try it with AI"**: `POST …/draft/sample` generates 3 slides from a short built-in story
  through the normal deck stream, with the draft guide (R7). It is recorded as an activity
  call and never saved as a deck.

## R10: Logo placement

**Decision**: The look has `logo.placement`: `title_closing` (default), `corner` or `none`.
The deck shell runtime shows the logo in the top bar only on the first and last slide for
`title_closing`, on every slide for `corner`, and never for `none`. A logo the person sets in
the Brand panel overrides the template's and keeps today's behaviour (`corner`). PowerPoint
export captures slides as pictures, so it follows automatically.

## R11: The admin trail for template changes

**Decision**:
- **Storage**: a new append-only `template_events` table, recorded in the same transaction as
  the change (record-or-refuse, 503). `access_events` is left untouched.
- **Shared trail**: `GET /api/admin/actions` merges both sources newest first.
- **Paging**: the keyset cursor becomes an opaque string `<at>|<source>|<id>`, compared as a
  row value `(at, src, id) < (?, ?, ?)`.
- **New fields**: `AdminAction` gains `subject: "person" | "template"` and the template
  actions `template_create`, `template_save`, `template_guide`, `template_publish`, `template_discard`,
  `template_unpublish`, `template_republish`, `template_replace_source`, `builtin_hide`,
  `builtin_show`.
- **Filters**: a new `subject` filter; the existing filters keep working.

**Contract change for 004**: `before` and `next` become strings. Only the Activity trail UI
and its tests use them.

**Alternatives considered**: Rebuilding `access_events` with a wider type list: that means
rewriting the security audit table, the riskiest migration there is. Keeping two separate
trails: the spec asks for one trail (FR-013).

## R12: Recording the AI calls (Constitution VI)

**Decision**: Migration 4 rebuilds `activity_calls` (created yesterday, small) to add the kinds
`template_guide` and `template_sample`. It follows SQLite's documented table-rebuild
procedure inside the migration transaction:
1. create the new table;
2. copy the rows with their ids;
3. drop the old table;
4. rename the new one;
5. recreate the indexes and append-only triggers.

`DROP TABLE` does not fire the delete trigger. A test proves every row and id survives and
that the triggers refuse UPDATE/DELETE afterwards. The dashboard's "AI requests failed" stays
deck/slide/edit/interview (004 FR-012); template calls appear in per-person activity.

## R13: Rules that keep the picker sane

**Decision**:
- **Names**: unique, case-insensitive, across built-in and uploaded templates (`name_taken`).
- **Last visible template**: hiding a built-in or unpublishing an uploaded template is refused
  when no other visible template would remain (`409 last_template`). Visible means a built-in
  not hidden, or an uploaded template that is published.
- **Concurrency**: draft saves carry `baseRevision`; a stale one gets `409 conflict` with the
  latest draft.
- **Picker order**: built-ins in their fixed order, then uploaded templates by first-publish
  time.
- **Opened wizard (FR-007 edge)**: generation accepts any published version, even if the
  template was unpublished since, because version rows never disappear.

## R14: Upload transport and limits

**Decision**:
- **Upload**: `POST /api/admin/templates` with a raw body (`body: "raw"`, the 002 picture
  upload pattern), limit 50 MB, the file name in a header. The router checks the session,
  role and CSRF before the body is read.
- **Pictures**: previews and logo uploads use a 5 MB limit each.
- **Source download**: `GET /api/admin/templates/:id/source` (admin only, `Content-Disposition:
  attachment`).
- **Public files**: `GET /api/templates/:id/files/:sha` (any signed-in person) serves only a
  logo or preview of a published version.
