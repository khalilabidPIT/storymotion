# HTTP contract: Template layout library

The existing rules apply: a session is required, POST/PUT/DELETE need CSRF, and admin routes go
through `access: "admin"` (the router refuses non-admins before reading the body and records an
`access_denied` event). Library-changing calls carry the draft's `baseRevision`; a conflict
answers `409 { error: "conflict", template }` (005).

## Admin

### POST /api/admin/templates/:id/draft/layouts

Builds (or rebuilds) the draft's library from the template's kept PowerPoint source, in the
background.

- Body: `{ baseRevision }`.
- `202 { template }`: the admin view, with `draft.layoutsStatus: "building"`.
- Errors:
  - `400 { error: "not_pptx" }` for an HTML template;
  - `404` for an unknown template;
  - `409` on a conflict.
- Recorded: `template_events` `layouts_build`, ok/failed (on finish) or refused.

### GET /api/admin/templates/:id

Unchanged, plus:
- `draft.layouts` and `draft.layoutsStatus` (or the published version's `layouts` when there is
  no draft);
- each entry with `preview.fullUrl` / `preview.plainUrl`, served by the existing admin files
  route.

### PUT /api/admin/templates/:id/draft

Unchanged, plus an optional
`layouts: [{ id, name, purpose, kinds, visible }]` in the wanted order.
- Ids must be the library's own.
- `400 { error: "invalid_layouts", field }` for names (length, duplicates), unknown kinds, or
  unknown or missing ids.
- Recorded: `layouts_edit`.

### POST /api/admin/templates/:id/publish

Unchanged, plus:
- with `layoutsWarning` not confirmed and no opening or content layout visible:
  `409 { error: "layouts_incomplete", missing: ["opening" | "content"] }`;
- the admin repeats with `{ confirmLayouts: true }`.

### POST /api/admin/templates/:id/draft/sample

Unchanged, plus an optional `{ layoutId }`: one slide of the sample story, in that layout.

## Everyone signed in

### GET /api/templates/:id/versions/:version

Adds `layouts: [{ id, name, purpose, kinds, theme, areas, preview }]`:
- visible entries only, in order;
- `preview` is the plain picture's URL or null.

Never included: arrangement, source references, hidden reasons, full previews.

### GET /api/templates/:id/files/:sha

Also serves `layout-plain` files of any version that was ever published.

### POST /api/rich/outline

Plans a story deck without generating it.
- Body: as `/api/rich/generate` for a story (`story`, `slideCount`, `style`, `extra`).
- `200 { title, templateVersion, slides: [{ id, title, chapter, brief, layout }] }`.
- Recorded: activity kind `outline`.

### POST /api/rich/generate

Unchanged, plus an optional
`plan: { title, templateVersion, slides: [{ title, chapter, brief, layout, layoutBy }] }`:
- the server skips its plan call and uses it;
- it checks: 1–30 slides; layouts in the library of `templateVersion` (or generic names);
- `400 { error: "invalid_plan" }` otherwise.

The `plan` event carries `layoutId` and `layoutBy` per slide, and the deck's `layouts` snapshot.

### POST /api/rich/slide

Unchanged, plus:
- `layoutId` (to regenerate a slide in its library layout);
- `relayout: { layoutId, html ≤ 200 000 chars }` (Change layout; the reply's `review` lists what
  was shortened or regrouped);
- `400 invalid_body` for an unknown layout or oversized html.
- Recorded: a `layout_changed` usage event (ids only) when `relayout` succeeds.
