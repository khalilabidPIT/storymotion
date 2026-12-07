# Data model: Keep original slides on import

**Feature**: [spec.md](spec.md) | **Research**: [research.md](research.md)

No database migration. The only stored change is an optional field on deck slides, and an
extra number in an existing JSON event detail.

## Source slide (browser only, never stored)

One entry of the slide picker, for a PowerPoint without editing data or a PDF read as a slide
deck.

| Field | Type | Notes |
|-------|------|-------|
| `n` | integer ≥ 1 | Position among the imported slides: visible PowerPoint slides, or PDF pages. The id used in `rebuild`. |
| `label` | integer ≥ 1 | Number shown in the picker: the PowerPoint file's own slide number (counts hidden slides, so gaps show), or the PDF page number. |
| `title` | string | Read title, or `""` (the picker then shows "Slide {label}"). |
| `preview` | data: URL \| undefined | Small picture; undefined while loading or when not available. |
| `keepable` | boolean | False when no picture can be made for this slide (renderer unavailable or failed, or page count mismatch). |
| `choice` | `"rebuild"` \| `"keep"` | Starts as `"rebuild"`. Only a `keepable` slide can be `"keep"`. |

**Rules**:
- Slides hidden in a PowerPoint are not source slides (clarify Q3).
- `rebuild` = the `n` of every slide whose choice is `"rebuild"`, in order.
- `titleFromFile` = slide `n = 1` is kept.
- If no slide is `"rebuild"`, the deck is built with no AI request (FR-012).

## Kept slide (stored in the deck)

`RichSlide` (in `app/storymotion/rich/shell.ts`) gains one optional field:

```ts
original?: { fileName: string; n: number; label: number };
```

| Field | Notes |
|-------|-------|
| `id` | `o-<8 hex>-<n>`: random per build, unique in the deck. |
| `title` | The source slide's title, or "Slide {label}". Shown in the rail and dots, never sent to the AI. |
| `status` | Always `"ready"`. |
| `html` | Exactly `<img class="ipx-original-img" data-ipx-asset="<assetId>" alt="Original slide {label} of {fileName}">`. |
| `original` | Where it came from (FR-008). Its presence is what makes a slide a "kept slide" everywhere. |
| `brief`, `figures`, `layout`, `chapter`, `review` | Never set. |

The picture lives in `deck.assets[assetId]` as a `data:image/jpeg;base64,…` URL, with
`assetId = "orig-<8 hex>-<n>"`. On save it becomes a SHA-256 blob like any deck picture (002).

**Validation (browser and re-import)**:
- `original.fileName` is a string of 1–255 characters.
- `n` and `label` are integers ≥ 1.
- A slide with `original` whose `html` is not the single picture form is re-imported as a
  normal slide (the `original` field is dropped). A hand-edited export can't turn arbitrary
  HTML into a slide that hides AI actions.

**Behaviour driven by `original`**:

| Where | Effect |
|-------|--------|
| Runtime (`RUNTIME_JS`) | Slide class `ipx-original`: no padding, no fit or zoom, the picture drawn whole on black. The stage gets `ipx-showing-original` while the slide is shown, which hides the chrome. |
| Editor rail | "Original" badge. No ↻ retry. Move and delete stay. |
| Editor actions | "Edit text" turned off. AI chat with the "This slide" scope is refused with a message. "All slides" skips kept slides. Figure actions are not shown. |
| AI requests | `aiOutline(deck)` (retry outline and index) leaves kept slides out. |
| Exports | HTML: the slide data carries `original`. PowerPoint: one full-slide picture. |
| Save | Stored as is (the server keeps slide JSON unchanged). `deck_generated.detail.keptCount` counts these slides. |

## Generation request: additions

`POST /api/rich/generate` body (see [contracts/http-api.md](contracts/http-api.md)):

| Field | Applies to | Notes |
|-------|-----------|-------|
| `rebuild` | `pptxBase64` | Positions (1-based) of visible slides to rebuild, ascending, no duplicates. Missing means all (today's behaviour). Empty is refused (`400 nothing_to_rebuild`); the browser never sends a request then. |
| `titleFromFile` | pptx, pdf | `true` means the plan title is `""` (the first slide is kept). |
| `pdf.pages` | pdf | Already exists. Now holds only the ticked pages, each with its own `n`. |

`RichRequest` (in the browser, `client.ts`) gains:
- `keep?: Array<{ n: number; label: number; title: string; picture: string /* data: URL */ }>`;
- `rebuild?: number[]`.

`RichSource` pdf gains `read?: PdfSource`, the result already read by the picker.

## Merge rule (pure function `withKeptSlides`, `deck.ts`)

Given the deck after the `plan` event (rebuilt slides in plan order), `rebuild` and `keep`:
- the *i*-th plan slide belongs at source position `rebuild[i]`;
- each kept slide sits at its own `n`;
- the final order is ascending by source position.

If the plan returns fewer slides than `rebuild`, the missing positions stay out (they
already show as errors through `slide-error`, as today). Kept slides are added once; a
second `plan` event (regenerate) rebuilds the whole list again.

## Usage event

`usage_events` row `deck_generated`, `detail` JSON:
`{ slideCount, bytes, keptCount }`. `keptCount` = slides with `original` (0 for every other
deck). Older rows have no `keptCount`; readers treat it as 0.
`slideCount` stays the deck's total slide count, as today. AI work is counted from
`activity_calls` (kind `deck`), which already records only the rebuilt slides, so the admin
statistics need no change; rebuilt slides of a deck = `slideCount − keptCount`.
