# Data model: Template layout library

One migration (7). Every change is additive or a table rebuild that keeps every row and its
append-only triggers (Constitution V).

## Migration 7

| Table | Change | Why |
|---|---|---|
| `template_drafts` | `ADD COLUMN layouts TEXT` (JSON, null = no library), `ADD COLUMN layouts_status TEXT NOT NULL DEFAULT 'none'` (CHECK none, building, ready, failed) | The draft's library and its build state (R4, R11) |
| `template_versions` | `ADD COLUMN layouts TEXT` (JSON, null) | A published library (append-only, like look and guide) |
| `template_files` | Rebuilt: role CHECK adds `layout-full` and `layout-plain` | Preview pictures (R3) |
| `template_events` | Rebuilt: actions add `layouts_build` and `layouts_edit` | Activity trail (FR-015) |
| `activity_calls` | Rebuilt: kinds add `outline` | Outline review calls (R6) |
| `usage_events` | Rebuilt: types add `layout_changed` | Statistics (FR-016, R9) |

The migration test checks that every row is kept, that every trigger is recreated, and that the
old values are still accepted.

## Layout library (`layouts` JSON)

```text
{
  source: { sha256, slides: 51, layouts: 33 },  // what it was built from
  built:  { at, renderer: true|false, ai: true|false, leftOut: 0 },
  entries: Layout[]                              // in the admin's order
}
```

### Layout

| Field | Type | Rules |
|---|---|---|
| `id` | string | `L` + 8 hex characters. Stable across edits and versions; new on a rebuild |
| `name` | string | 1–60 characters, unique within the library (FR-003) |
| `purpose` | string | ≤ 300 characters |
| `kinds` | string[] | From: opening, agenda, chapter, statement, text, comparison, figures, timeline, people, closing, other |
| `visible` | boolean | Hidden entries are never offered or used (FR-008) |
| `from` | `{ slide: n }` or `{ layout: "name" }` | Where it came from in the source |
| `theme` | string? | The variant in the layout name ("Bright", "Blue", "Dark"), when there is one |
| `areas` | `Area[]` | `{ kind: title\|text\|picture\|figure\|decoration, x, y, w, h }` in % of the slide, ≤ 40 |
| `arrangement` | string | ≤ 2 000 characters, from `layoutText()`: areas, background, decorations. No example text |
| `chart` | string? | The chart kind of a figure area (from 011's `readChart`), never its data |
| `preview` | `{ full?: sha256, plain?: sha256 }` | `template_files` roles `layout-full` and `layout-plain`. Missing when the renderer was not available (R3) |
| `hiddenReason` | string? | Why the AI proposed hiding it (guidance page, icon sheet …), shown to the admin |

Validation on save (`saveDraft`):
- names unique and in length;
- kinds from the list;
- at most 60 entries;
- ids unchanged, so only name, purpose, kinds, visible and order can be edited;
- the order is the order of `entries`.

## Publish warning (FR-005 scenario 5)

At publish, a library whose visible entries have **no `opening`** kind, or **no** entry of kind
`text`, `comparison`, `figures` or `statement`, gives a warning. The admin may confirm and
publish anyway.

## What regular users receive (FR-017)

`GET /api/templates/:id/versions/:v` adds `layouts: [{ id, name, purpose, kinds, theme, areas,
preview: url-of-plain-or-null }]`, visible entries only, in order.

Never sent to regular users: the `arrangement`, `from`, `hiddenReason`, the full preview, or any
example text.

## Deck (browser `RichDeck`, saved by 002)

| Field | Type | Notes |
|---|---|---|
| `layouts` | `DeckLayout[]`? | Snapshot of the library the deck was made with: `{ id, name, purpose, kinds, theme, areas, preview }`, next to `look` (FR-012). Missing for built-in and HTML templates, which use the ten generic layouts |
| `slides[].layoutId` | string? | The library layout the slide uses (`layout` keeps the generic name for decks without a library) |
| `slides[].layoutBy` | `"ai"` \| `"person"`? | Who chose it (FR-016) |

Old decks have neither field, and they open and behave as today.

## Plan (outline review)

`POST /api/rich/outline` returns:

```text
{ title, templateVersion, slides: [{ id, title, chapter, brief, layout }] }
```

`layout` is a library id, or a generic name for templates without a library.

The reviewed plan goes back in `POST /api/rich/generate` as:

```text
plan: { …the plan…, slides[].layoutBy }
```

## Usage and activity (R9)

- `deck_generated.detail`: adds `layouts: { [layoutId]: count }` and `chosenBy: { ai, person }`.
- `layout_changed`: `detail: { templateId, from, to }`, layout ids only.
- `activity_calls.kind = "outline"`: an outline review call (duration, outcome, slide count).
