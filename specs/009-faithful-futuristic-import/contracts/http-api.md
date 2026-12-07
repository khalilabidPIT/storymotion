# HTTP contract changes (009)

All routes keep their existing authentication: a session is required, and admin routes require
an admin. Only the changes are listed.

## POST /api/rich/pptx-outline (feature 007): NDJSON stream

`outline`: each slide gains its tier.

```json
{ "type": "outline", "slides": [ { "n": 1, "label": 1, "title": "…", "tier": "A", "tierReason": "title and photo" } ] }
```

`pdf`: unchanged.

`artwork`: **new**, emitted after `pdf` when the deck has artwork shapes and the artwork copy
was drawn. It is skipped silently otherwise; the import then works without cut-outs.

```json
{ "type": "artwork", "light": "<base64 PDF: the artwork on white>", "dark": "<base64 PDF: on black>",
  "pages": 14, "boxes": [ { "n": 3, "page": 3, "id": "a1", "x": 61.2, "y": 40.5, "w": 4.1, "h": 7.3 } ] }
```

Both PDFs have one page per visible slide; `page` is the box's page in them, and `n` is the
slide's position in the outline. The browser recovers transparency from the two (research R3).
They are drawn in a second renderer run, after `pdf`.

**Uploads (009)**: this route, `/api/rich/generate` and `/api/rich/open-pptx` also accept
`content-type: application/vnd.storymotion.upload`. The body is 4 bytes (big-endian length N),
then N bytes of JSON, then the PowerPoint's bytes. These routes accept up to 900 MB, so a deck
with videos imports. Base64 JSON bodies (`pptxBase64`) still work.

The `slides_rendered` log line gains `artwork` (number of boxes). It holds no content.

## Slide renderer interface (Constitution II)

The renderer gains one method, `toPdfs(buffers, { signal }) → Promise<Buffer[]>`, which
converts several PowerPoints in one LibreOffice run. `toPdf(buffer)` stays as a wrapper. The
`none` renderer rejects with `RenderUnavailable`.

## POST /api/rich/generate

New optional body fields, all validated by `checkGenerateBody`. An invalid value gives a `400`
with the error shown:

| Field | Shape | Rules | Error |
|---|---|---|---|
| `tiers` | `("A"\|"B")[]` | Same length as `rebuild` (or as the visible slides when `rebuild` is missing) | `invalid_tiers` |
| `pages` | `[{ n, data }]` | ≤ 80 items; `n` among the rebuilt slides, no repeats; `data` base64 JPEG ≤ 2.5 MB | `invalid_pages` |
| `artwork` | `[{ n, id, x, y, w, h, data }]` | ≤ 400 items, ≤ 40 per `n`; `n` among the rebuilt slides; `id` matches `^a\d{1,3}$`; box within 0–100; `data` base64 PNG ≤ 300 KB | `invalid_artwork` |

All `pages` and `artwork` data together must be ≤ 120 MB (error `too_large`). With the
PowerPoint itself, this stays well under the route's 300 MB body limit, so a big deck gets this
clear error instead of the generic "too large" refusal. The browser stays under the limit by
leaving out the slide pictures of the slides furthest down the deck first. Those slides are then
rebuilt without a picture, as today.

They apply to PowerPoint imports. For PDF slide decks only `tiers` applies (`pdf.pages` already
carries the page pictures).

**Stream changes**:

- `plan`: each slide gains `tier` and `texts` (the original's text runs, used by the slide
  check). Figures gain `artwork: true` where it applies.
- `asset`: artwork cut-outs are emitted as assets like other original pictures. Slide pictures
  (`page`) are never emitted.
- Pictures are re-encoded before `asset` (research R7). An asset's `mediaType` may now be
  `image/webp`.

## POST /api/rich/slide (regenerate one slide)

New optional body fields:

| Field | Shape | Rules |
|---|---|---|
| `tier` | `"A"` \| `"B"` | Default `"A"` for `source: "pptx"` and for PDF slide decks |
| `problems` | `string[]` | ≤ 20 items, each ≤ 300 characters. When given, the prompt includes the previous HTML (`previousHtml`, ≤ 200,000 characters) and the problems to fix |
| `previousHtml` | string | Required when `problems` is given (`invalid_body` otherwise) |

The response is unchanged: `{ html, review, specs }`.

## GET /api/admin/templates/:id/builtin-guide (admin)

`200 { "id": "capgemini-group", "guide": "…", "custom": true }`.

- `guide` is the stored guide, or the file's guide when `custom` is false.
- An `id` that is not a built-in gives `404`.
- A non-admin gets `403`, tested.

## PUT /api/admin/templates/:id/builtin-guide (admin, CSRF-protected like other admin writes)

The body is `{ "guide": "…" }` (1–14,000 characters) or `{ "guide": null }` (restore the
file's guide).

- `200` returns the same shape as GET.
- `400 invalid_guide` for text that is too long or empty.
- `404` for a non-built-in.
- `403` for a non-admin.

Each change writes a `template_events` row, with action `builtin_guide_edit` or
`builtin_guide_reset`. The text is never logged.

The next import that uses this template receives the stored guide in place of the file
(`withTemplateGuide`).
