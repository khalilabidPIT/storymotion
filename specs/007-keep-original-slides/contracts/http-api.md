# HTTP API: Keep original slides on import

All routes require a signed-in session and the CSRF header on POST (001-auth). No admin route
is added. The error body shape is unchanged: `{ error, message? }`.

## New: `POST /api/rich/pptx-outline`

Reads a PowerPoint for the slide picker and converts it to a PDF for previews and kept-slide
pictures. Nothing is stored, and no AI is called.

**Request**: JSON `{ pptxBase64: string }`, with the same body limit as `/api/rich/generate`.

**Response**: `200`, `content-type: application/x-ndjson`, one event per line:

```text
{"type":"outline","slides":[{"n":1,"label":1,"title":"Q3 results"},{"n":2,"label":3,"title":""}]}
{"type":"ping"}                                   // keep-alive while converting (every 10 s)
{"type":"pdf","data":"<base64 PDF>","pages":2}    // pages == slides.length, guaranteed
```

Instead of `pdf`, the last event can be:

```text
{"type":"unavailable","reason":"no_renderer"|"failed"|"timeout"|"mismatch"|"too_many"}
```

- The `outline` event always comes first and never waits for the conversion.
- `n` is the position among visible slides; `label` is the number in the file (hidden slides
  counted). Hidden slides are not listed.
- If the browser goes away, the conversion is stopped and its temp folder deleted.

**Errors before streaming**:
- `400 { error: "missing pptx" }`: no file was sent.
- `400 { error: "invalid_pptx" }`: the file is not a PowerPoint.
- `413`: the file is too large.

**Logs**: one `slides_rendered` line `{ pages, ms, outcome }`. No file name, titles or bytes.

## Changed: `POST /api/rich/generate`

New optional body fields (see [data-model.md](../data-model.md)):

```jsonc
{
  "pptxBase64": "…",          // unchanged
  "rebuild": [1, 3, 4],        // NEW, pptx only: visible-slide positions to rebuild; missing = all
  "titleFromFile": true,       // NEW, pptx and pdf: plan title "" (first slide kept)
  "pdf": { "fileName": "…", "mode": "slides", "pages": [ /* only ticked pages, own n */ ] }
}
```

- `rebuild` is checked: an array of distinct integers, each between 1 and the number of
  visible slides, sorted ascending. A bad value gives `400 { error: "invalid_rebuild" }`. A position past the last visible slide can only be seen once the file is opened, so it ends the stream with an `error` event (`invalid_rebuild`) instead of a 400.
  An empty array gives `400 { error: "nothing_to_rebuild" }`.
- The server drops unlisted slides **before** planning, tracing or any prompt (FR-006). The
  `plan` event lists only rebuilt slides, in source order. Their ids stay `s1…sk`. The
  browser places them using `rebuild`.
- The stream events (`plan`, `asset`, `slide`, `slide-error`, `done`, `error`) are
  unchanged.
- The activity call (kind `deck`) records the rebuilt slide count, as today.

## Changed: `PUT /api/decks/:id` with `checkpoint: "generated"`

No request change. The `deck_generated` usage event detail gains `keptCount`, the number of
slides in `content.slides` with an `original` object.

## Unchanged, but relied on

- `POST /api/rich/slide` (retry): the browser now sends `outline` and `index` computed
  without kept slides.
- `POST /api/rich/edit-slide`: never called for a kept slide (the browser guard). The server
  does not change.
- `POST /api/rich/export-pptx`: a kept slide is captured like any slide.
