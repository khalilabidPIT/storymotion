# HTTP API: Editable, lighter PowerPoint export

All routes keep their session and CSRF requirements (001-auth). No route is added and no
admin route changes. The error body shape is unchanged: `{ error, message? }`.

## Changed: `POST /api/rich/export-pptx`

**Request**: JSON, with the same body limit as today (LARGE, 300 MB).

```json
{ "html": "<!doctype html>…", "title": "Q3 review", "mode": "editable" }
```

| Field | Rule |
|-------|------|
| `html` | required, as today |
| `title` | optional, as today |
| `mode` | optional, `"editable"` (default) or `"pixel"`. Any other value → `400 { error: "invalid_mode" }` before streaming. |

**Response**: `200`, `application/x-ndjson`, as today:

```text
{"type":"progress","done":0,"total":14}
{"type":"progress","done":1,"total":14}
…
{"type":"file","data":"<base64 .pptx>","bytes":1834221,"report":{…ExportReport…}}
```

or, last:

```text
{"type":"error","error":"…"}
```

- `file` gains `bytes` and `report`; see [data-model.md](../data-model.md) ExportReport.
  Clients that ignore them still work.
- A Pixel-exact `report` carries only `mode` and `bytes`.
- Cancelling (the browser goes away) works as today: headless browsers are closed and the
  call is recorded as `abandoned`.

**Recording**:
- **Activity call**: the `activity_calls` row (`kind = 'export'`) gains `export_mode` and,
  when the export succeeded, `file_bytes` (migration 5).
- **Log line**: one `pptx_exported` line:
  `{ mode, slides, bytes, ms, parts: { frame, art, layers, segments, finished, svg, video, deck, xml } }`.
  It holds no deck content, title or text.

## Changed (behaviour only): `POST /api/rich/open-pptx`

The request and response are unchanged: `{ pptxBase64 }` → `{ html: string | null }`.
`readEmbeddedDeck` now follows `deck-media` relationships and puts the data URLs back
before returning the HTML (see [pptx-package.md](pptx-package.md)):

- References to missing parts are dropped. The deck still opens, and the figure shows as
  empty.
- Files exported before this feature are read as today.
- `400 { error: "This file is not a readable .pptx." }` is unchanged.

## Client (`app/storymotion/rich/client.ts`)

`exportPptx(html, title, onProgress, signal, mode = "editable")` resolves with
`{ file: Blob, report: ExportReport }` instead of a bare `Blob`. Its one caller,
`RichEditor.tsx`, is updated.
