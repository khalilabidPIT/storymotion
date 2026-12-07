# Contract: Templates HTTP API (005-admin-templates)

The 001 rules apply: session required; state-changing requests need `X-StoryMotion-Request: 1`
and an allowed origin (`403 csrf`); ids in paths match `[A-Za-z0-9_-]{1,64}`. Errors are
`{ "error": "<code>", "message"?: "<text for people>" }`. Admin routes (`access: "admin"`) refuse
a `user` with `403 forbidden`, which is recorded; the existing every-admin-route test covers
them automatically.

## Types

```ts
type Palette = { bg: string; fg: string; accent: string; accent2: string };
type Fonts = { display: string; body: string; mono: string };            // names from fonts.json
type LogoPlacement = "title_closing" | "corner" | "none";

/** What every signed-in person may see about a template. */
type PublicTemplate = {
  id: string; builtin: boolean; version: number | null;                // null for built-ins
  name: string; description: string; context: "executive" | "commercial" | "technical" | "mixed";
  palette: Palette; fonts: Fonts & { href: string };                   // href: Google Fonts CSS URL
  logo: { url: string; placement: LogoPlacement } | null;              // /api/templates/:id/files/:sha
  previews: string[];                                                  // URLs (built-ins: /demos/*.png)
};

/** The admin view of an uploaded template. */
type AdminTemplate = {
  id: string; status: "draft" | "published" | "unpublished";
  publishedVersion: number | null; firstPublishedAt: string | null;
  createdBy: PersonRef; createdAt: string; updatedAt: string;
  published: TemplateLook & { guide: string } | null;                 // the live version
  draft: (TemplateLook & {
    revision: number; guide: string; guideStatus: "none" | "ready" | "failed";
    analysis: DraftAnalysis; updatedBy: PersonRef; updatedAt: string;
  }) | null;
  source: { fileName: string; size: number; mediaType: string };
};
type BuiltinTemplateRow = PublicTemplate & { hidden: boolean };
```

`TemplateLook` and `DraftAnalysis` are defined in [data-model.md](../data-model.md); in replies,
`logo.sha256` and `previews[]` are turned into URLs.

## For everyone (access `user`)

| Method & path | Success | Notes |
|---|---|---|
| `GET /api/templates` | `200 { templates: PublicTemplate[] }` | Visible templates in picker order: built-ins not hidden, then published uploaded ones by first-publish time. Never contains a guide, source or draft. |
| `GET /api/templates/:id/versions/:version` | `200 { template: PublicTemplate }` | Any published version (also of an unpublished template), so decks and open wizards keep working; `404` otherwise |
| `GET /api/templates/:id/files/:sha` | the picture, long cache | Only a logo or preview of some published version; `404` for anything else (source, draft-only pictures) |

## Admin: templates (access `admin`)

| Method & path | Request | Success | Errors |
|---|---|---|---|
| `GET /api/admin/templates` | — | `200 { uploaded: AdminTemplate[], builtin: BuiltinTemplateRow[] }` | |
| `POST /api/admin/templates` | raw file body (≤ 50 MB); header `X-File-Name` | `201 { template: AdminTemplate }`: a draft-only template, look read from the file (no AI yet) | `400 unsupported_type\|protected_or_legacy\|not_a_presentation\|no_slides\|unreadable`, `413 too_large` |
| `GET /api/admin/templates/:id` | — | `200 { template: AdminTemplate }` | `404` |
| `PUT /api/admin/templates/:id/draft` | `{ baseRevision, look: TemplateLook, guide }` (creates the draft from the published version when none exists and `baseRevision` is 0) | `200 { template }` | `400 invalid_*\|guide_too_long` (`invalid_logo` for a logo that is not one of the template's logo candidates or a bad placement), `404`, `409 conflict` (with `latest`), `409 name_taken` |
| `POST /api/admin/templates/:id/draft/guide` | `{ baseRevision }` | `200 { template }` (the guide is drafted by the AI; 30–90 s) | `409 conflict`, `502 ai_unavailable` (the draft gets `guideStatus: "failed"`) |
| `POST /api/admin/templates/:id/draft/sample` | `{ guide? }` (the component vocabulary the editor sends with every generation; never a style guide) | NDJSON stream like `/api/rich/generate` (3 slides, draft look + guide); nothing saved | `404 no_draft`, stream `error` |
| `POST /api/admin/templates/:id/draft/pictures` | raw PNG/JPEG/WebP (≤ 5 MB, logo ≤ 500 KB); header `X-Picture-Role: preview\|logo` | `201 { sha256, url, template }` (added to the draft's candidates; `template` carries the new revision) | `400 invalid_picture`, `413 too_large` |
| `POST /api/admin/templates/:id/draft/sample-previews` | `{ html }`: the sample deck HTML built in the browser (fixed or AI sample) | `201 { previews: [{ sha256, url }], template }` (captured slide PNGs, added to candidates; the page loads nothing but data: URLs and Google Fonts) | `400 invalid_html`, `502 capture_failed` |
| `GET /api/admin/templates/:id/files/:sha` | — | any picture linked to the template (draft candidates included), for the admin screens | `404` (also for the source file) |
| `POST /api/admin/templates/:id/draft/source` | raw file (like upload) | `200 { template }`: a new draft read from the new file; name, description and context are kept | as upload, plus `409 conflict` (send `X-Base-Revision`) |
| `POST /api/admin/templates/:id/publish` | `{ baseRevision }` | `200 { template }`: version n+1, draft removed, status `published` | `404 no_draft`, `409 conflict\|name_taken`, `400 incomplete` |
| `DELETE /api/admin/templates/:id/draft` | `{ baseRevision }` | `200 { template }` | `404 no_draft`, `409 conflict`, `400 nothing_to_fall_back_to` (draft-only template) |
| `POST /api/admin/templates/:id/unpublish` | `{}` | `200 { template }` | `409 last_template`, `400 not_published` |
| `POST /api/admin/templates/:id/republish` | `{}` | `200 { template }` | `400 not_unpublished` |
| `GET /api/admin/templates/:id/source` | — | the uploaded file, `Content-Disposition: attachment` | `404` |
| `POST /api/admin/templates/builtin/:id/visibility` | `{ hidden: boolean }` | `200 { builtin: BuiltinTemplateRow[] }` | `404`, `409 last_template` |

Common rules:
- **Trail**: every successful change, and every refusal with code `last_template`,
  `conflict` or `forbidden`, appends a `template_events` row in the same transaction. If that
  row can't be written, the reply is `503 audit_unavailable` and nothing changes. 400
  validation errors are not recorded.
- **Admin re-check**: inside the write the actor is re-checked (still an active admin), else
  `403 forbidden` (recorded), as in 004.
- **AI calls**: `…/draft/guide` and `…/draft/sample` append one `activity_calls` row each (kind
  `template_guide` / `template_sample`, with outcome and duration).
- **Logged data**: the guide text and file contents are never logged or recorded in events.

## Changed (004): admin activity trail

`GET /api/admin/actions` now merges person changes and template changes:
- Query adds `subject=person|template`. `action` also accepts the template actions:
  `template_create`, `template_save`, `template_guide`, `template_publish`, `template_discard`,
  `template_unpublish`, `template_republish`, `template_replace_source`, `builtin_hide`,
  `builtin_show`. `target` also accepts a template id.
- **`before` and `next` are now opaque strings** (keyset `at|source|id`, research R11). A
  malformed `before` → `400 invalid_cursor`.
- `AdminAction` adds `subject: "person" | "template"`. Template entries carry
  `target: { id, name }` (the template) and `refusal?: "last_template" | "conflict" |
  "forbidden"`.

## Changed (002/AI): uploaded templates in generation

`POST /api/rich/generate`, `/api/rich/slide` and `/api/rich/edit-slide` accept
`style.templateVersion`. When `style.templateId` is an uploaded template (`t-…`), the server
loads that version's guide (or the latest published one when the version is missing) into
`style.guide`, ignoring any guide sent by the client. An unknown template or version → `400
unknown_template`. Built-in templates are unchanged.
