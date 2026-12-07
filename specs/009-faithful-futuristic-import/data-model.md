# Data model: Faithful and better PowerPoint imports

Everything here lives in memory during an import, except the **built-in guide override**, which
is stored.

## Slide summary (input to the tier rule)

| Field | Type | Notes |
|---|---|---|
| words | integer | Visible words of the slide (no speaker notes) |
| blocks | integer | Text boxes (PowerPoint) or text blocks (PDF) |
| columns | integer | Groups of ≥ 3 blocks that share their left edge (±2% of the slide width) |
| pictures | integer | Pictures shown on the slide |
| smallPictures | integer | Pictures each ≤ 3% of the slide |
| table | boolean | A table, or a grid of ≥ 3×3 boxes |

## Slide tier

| Field | Type | Notes |
|---|---|---|
| tier | `"A"` \| `"B"` | A = faithful conversion, B = redesign |
| reason | string ≤ 80 | For example "3 columns, 14 text boxes"; shown in the picker |
| auto | `"A"` \| `"B"` | The rule's choice, kept so that "Reset" can restore it |

**Rules**:

- The tier is computed by `slideTier(summary)` (research R1).
- The person may set it per slide in the picker. The request then sends the person's choice.
- A slide the person keeps as an original picture has no tier.

## Source slide (picker entry, from feature 007, extended)

New fields: `tier`, `autoTier`, `tierReason`.

New helpers in `sourceSlides.ts`:

- `setTier(slides, n, tier)` sets one slide's tier;
- `requestParts()` also returns `tiers`, aligned with `rebuild`.

## Slide picture (import only)

| Field | Type | Notes |
|---|---|---|
| n | integer | Visible position (same as `rebuild`) |
| data | base64 JPEG | 1280 px wide, ≤ 2.5 MB |

On the server it becomes a figure `{ id: "<deck>-p<n>", name: "slide-<n>.jpg", page: true,
share: 1 }`. It is sent to the AI and never emitted as an asset.

## Artwork box (outline route → browser)

| Field | Type | Notes |
|---|---|---|
| n | integer | Visible position |
| id | string | `a<k>`, unique within the slide |
| x, y, w, h | number | % of the slide (0–100) |

## Artwork cut-out (browser → generate request)

The fields of an artwork box, plus `data` (base64 PNG, ≤ 300 KB, long side ≤ 1200 px).
All slide pictures and cut-outs of a request together are ≤ 120 MB.

On the server it becomes a figure `{ id: "<deck>-s<n>-<id>", name: "artwork-<n>-<k>.png",
mediaType: "image/png", share: w×h/10000, artwork: true, frame: { x, y, w, h } }`.

- It is sent to the AI and emitted as an asset.
- `artwork: true` makes it a must-keep original: it is shown, never redrawn, and may be tinted.

**Validation**:

- At most 40 cut-outs per slide and 400 per deck.
- `n` must be one of the slides in `rebuild`.
- Boxes must lie within 0–100.
- `data` must start with the PNG signature.

## Figure (existing, extended)

New optional fields:

- `artwork: boolean`;
- `frame: { x, y, w, h }` (place on the original slide, % of the slide). It is used to size
  pictures (research R7). It is already known for PowerPoint pictures through the layout, and is
  now kept on the figure.

## Slide check result (browser)

| Field | Type | Notes |
|---|---|---|
| overlaps | string[] | For example `"“Partnerships” overlaps “IA Powered PLM”"` |
| clipped | string[] | For example `"“PLM Global Practice…” is cut off by its box"` |
| missing | string[] | Original texts not found on the slide |
| fixed | boolean | Whether the fix attempt was kept |

Problems that remain are added to the slide's `review` notes, which are already shown in the
editor and the import summary.

## Saved slide (existing `RichSlide`, extended)

It gains one optional field, `tier` (`"A"` | `"B"`), kept so that regenerating a slide keeps its
tier.

- This is an **additive, optional** field. Decks saved before 009 have no `tier`, which reads as
  tier A for PowerPoint and PDF slide decks, and as "no tier" for other sources. No stored data
  is rewritten.
- So no migration is needed (Constitution V). A test loads a pre-009 deck and regenerates one of
  its slides.

## Plan event (existing, extended)

Each slide gains:

- `tier` (`"A"` | `"B"`);
- `texts: string[]`: the original's text runs, each ≤ 300 characters, at most 200 per slide.
  Used by the slide check only. They are not stored with the deck, beyond the existing `brief`.

## Built-in guide override (stored)

Table `builtin_template_settings` gains `guide TEXT NULL` (migration 6).

| Column | Type | Notes |
|---|---|---|
| id | TEXT PK | Built-in template id (existing) |
| hidden | INTEGER | Existing |
| guide | TEXT NULL | **New.** NULL = the file's guide; else ≤ 14,000 characters |
| updated_at, updated_by | TEXT | Existing; set on guide edits too |

**Rules**:

- When a row is first created by a guide edit, it gets `hidden = 0`.
- A PUT with `{ guide: null }` sets NULL.
- Every change appends a `template_events` row with action `builtin_guide_edit` (or
  `builtin_guide_reset`), recording who, which template and when. The guide text is never
  logged.

**Migration 6** does two things:

1. `ALTER TABLE builtin_template_settings ADD COLUMN guide TEXT`. Existing rows keep `hidden`
   and get a NULL guide.
2. It rebuilds `template_events`, because its `action` CHECK lists the allowed actions and
   SQLite cannot alter a CHECK. The rebuild:
   - creates `template_events_new` with the two new actions;
   - copies every row, keeping ids;
   - drops the old table;
   - renames the new one;
   - recreates the indexes and the append-only triggers.

   Migration 5 rebuilt `activity_calls` the same way.

The migration test checks that a database at version 5, with a hidden built-in and some
template events, keeps every row unchanged. It also checks that the triggers still refuse
updates and deletes.
