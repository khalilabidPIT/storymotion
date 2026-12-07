# HTTP contract changes

Only one route changes. Everything else (`/api/rich/generate` stream, `/api/rich/pptx-outline`,
`/api/rich/export-pptx`) keeps its contract; the generate stream's `asset` events may now carry
`mediaType: "image/webp"`, and their `data` is smaller.

## POST /api/rich/slide (changed, additive)

Request body: as today, plus two optional fields.

| Field | Type | Rule |
|---|---|---|
| `problems` | `string[]` | optional; at most 20 items, each at most 300 characters |
| `previousHtml` | `string` | required when `problems` is present; at most 200 000 characters |

- `problems` without `previousHtml` → `400 { "error": "invalid_body" }`.
- Wrong types or over the caps → `400 { "error": "invalid_body" }`.
- With both: the slide prompt gains a block

  ```text
  YOUR PREVIOUS VERSION OF THIS SLIDE (below) HAS THESE LAYOUT PROBLEMS:
  - <problem 1>
  - ...
  Return the full fragment with the same content, tier and look, fixing exactly these problems.
  Keep every text of the original; shorten nothing; shrink or move boxes instead.
  """
  <previousHtml>
  """
  ```

Response: unchanged, `{ html, review, specs }`.

Access: authenticated session and CSRF, as today (Constitution I). Recorded as activity kind
`slide`, as today. Log line `slide_fix { problems: <count> }` when `problems` is present; no
content (FR-015).

## Server log line (new)

`pictures_shrunk { pictures, reduced, kept, bytesBefore, bytesAfter, ms }`, once per PowerPoint
import that has pictures. Counts only.
