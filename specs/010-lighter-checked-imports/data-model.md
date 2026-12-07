# Data model: Lighter, checked PowerPoint imports

No database change and no migration. Deck formats stay compatible: every change is additive or
session-only (Constitution V).

## Stored picture (deck asset), changed in value only

`deck.assets[id]` stays a `data:` URL. New possible media type: `image/webp` (transparent
pictures, research R1). Decks saved before this feature keep their PNG / JPEG / GIF assets and
open and export unchanged (FR-006).

| Rule | Source |
|---|---|
| Long side ≤ 1.5 × largest shown frame on the 1600×900 stage, clamped to 256 to 2400 px | FR-001, R1 |
| Transparent → WebP; opaque few-colour → PNG; opaque photo → JPEG | FR-002, R1 |
| Original bytes kept when already small enough or when the re-encode is not 10% lighter | FR-003 |
| Animated GIF, slide page pictures, kept-original slides: never reduced | Edge cases, R1 |

Server-side, during the import only (never sent, never kept): each figure's `frame` list
(slide position and `{ w, h }` in % of the slide), from which the largest frame is taken.

## Slide fault (session only)

Produced by `checkLayout`, never saved as such.

| Field | Type | Notes |
|---|---|---|
| `kind` | `"overlap" \| "cut-off" \| "missing"` | |
| `texts` | `string[]` (1 or 2) | each at most 60 characters |
| `edge` | `boolean?` | cut off by the slide edge rather than its own box |

Written as a sentence for the AI (`problems`) and for the person (`review`), e.g.
`Layout: "Revenue grew 12%" overlaps "Two new markets"`.

## Original texts per slide (session only)

`Map<slideId, string[]>` held by `useRichGeneration`, filled from the `plan` event's `texts`,
cleared when another deck is started or loaded. Not on `RichSlide`, not saved.

## RichSlide.review (existing field, new content)

Remaining faults after the fix attempt are added to `review` with the prefix `Layout:`. `review`
is already saved with the deck and shown in the editor; a later successful edit or rebuild
replaces it, as today.

## Import notice (session only)

At the end of an import (stream finished, checks and fixes done), when any slide still has
`Layout:` notes: `{ slides: { id, label, faults: string[] }[] }`, shown once in the editor and
dismissable. Not saved.
