# Data Model: Editable, lighter PowerPoint export

**Feature**: [spec.md](spec.md) | **Research**: [research.md](research.md)

Most of this feature is data that lives only for one export: what the browser measures on a
slide and what goes into the file. Three things persist:
- two columns on `activity_calls`;
- the layout of the .pptx file itself (see [contracts/pptx-package.md](contracts/pptx-package.md));
- the embedded deck's new binary parts.

## Persistent

### `activity_calls`: migration 5

| Column | Type | Rule |
|--------|------|------|
| `export_mode` | TEXT NULL | `'editable'` \| `'pixel'`. Set only on `kind = 'export'` rows written after migration 5. |
| `file_bytes` | INTEGER NULL | ≥ 0. The size of the .pptx sent. Set only on succeeded exports. |

- Existing rows keep NULL. The append-only triggers are unchanged.
- Admin statistics (`server/admin/stats.cjs`) do not read the new columns. The export count
  stays `kind = 'export' AND outcome = 'succeeded'`.
- **Migration test**:
  - a v4 database with export rows migrates to v5 with the rows unchanged;
  - an insert with `export_mode = 'other'` fails;
  - an UPDATE still fails.

### Deck data embedded in the .pptx

`storymotion/deck.html` is the exported single-file deck, as today, with one difference:
every `data:` URL of at least 4 KB is replaced by `ipx-part:<rId>`, which points to a binary
part (research R13).

| Rule | |
|------|--|
| Where the references come from | `ipx-data` JSON `assets[id]` values (originals and kept-slide pictures); `src` of `<video>` / `<source>` in slide markup |
| What a reference names | a relationship in `storymotion/_rels/deck.html.rels`, type `https://storymotion.app/relationships/deck-media` |
| What a relationship points to | a shared `ppt/media/*` part when the bytes are equal, otherwise `storymotion/media/<sha256[0..16]>.<ext>` |
| Reading | `readEmbeddedDeck` puts back `data:<content type>;base64,…`. The content type comes from `[Content_Types].xml` by extension. A missing part drops the asset value (the empty figure shows) or the video `src`. |
| Older files | no `.rels`, no `ipx-part:` references: read as today |
| Limits | at most 2 000 references; a part over 300 MB is refused (the open-pptx body cap) |

`DECK_DOC_VERSION` stays 1. The editing data inside `ipx-data` doesn't change shape. Only
how its data URLs travel inside the .pptx changes, and that is undone on read.

## Per export (in memory)

### ExportRequest

| Field | Type | Rule |
|-------|------|------|
| `html` | string | the exported single-file deck (required, as today) |
| `title` | string | optional, as today |
| `mode` | `"editable"` \| `"pixel"` | optional. If missing, `"editable"`. Any other value → 400. |

### ExportFonts (research R7)

`{ display, body, mono }`: the font names written into the file. They come from, in this
order:
1. the Brand panel font, for every role (spec Clarifications);
2. the uploaded template version's `substitutes` or `fonts`;
3. the built-in tokens, written as they are;
4. Arial / Consolas, only when none of these resolves.

The result also carries `notes[]`:

- `{ kind: "font", role, from, to }`: the font the slide was drawn in differs from the font
  written;
- `{ kind: "font-metrics", role, from, to }`: a pair that isn't metric-compatible;
- `{ kind: "font-not-office", name }`: the font written is not shipped with Office.

### TextBlock (measured in the page, research R3)

| Field | Meaning |
|-------|---------|
| `x, y, w, h` | content box, stage px |
| `align` | `l` \| `ctr` \| `r` \| `just` |
| `lines` | line count in the browser |
| `layer` | index of the entrance layer it is in, or null (static) |
| `z` | paint-order rank on the slide |
| `chrome` | true for the chapter label and the rail texts (R10) |
| `noWrap` | true only for a heading or short label that fitted on one line (R6) |
| `paragraphs[]` | `{ bullet: null \| { char \| autonum, colour, indentPx }, spaceBeforePx, lineHeightPx, runs[] }` |
| `runs[]` | `{ text, role: display\|body\|mono, sizePx, bold, italic, colour: rgba \| null, gradient: { angleDeg, stops[{ colour, at }] } \| null, letterSpacingPx, caps, underline, strike }` |

The block is excluded (stays a picture) for the reasons listed in R3. Each exclusion becomes
a note `{ kind: "picture-text", reason, slide }`.

### NativeShape (P2, research R15)

`{ x, y, w, h, z, layer, geometry: "roundRect" | "rect" | "line", radiusPx, fill: solid | gradient | none, border: { colour, widthPx } | null, shadow: { colour, blurPx, dx, dy } | null }`

### SvgPicture (P2, research R16)

`{ x, y, w, h, z, layer, svg: string, png: Buffer, entrance | null }`

### SlideCapture (Editable)

`{ art: [{ image, x, y, w, h, format: png|jpeg }], originals: [{ assetId, bytes, x, y, w, h, srcRect }], layers: [...today, + text[], shapes[], svgs[] ], text: TextBlock[], shapes: NativeShape[], svgs: SvgPicture[], segments: [...today], final: { image, x, y, w, h } | null, videos: [...today], notes: string, kept: { assetId } | null, reportNotes: [] }`

The Pixel-exact capture keeps today's shape: `{ background, layers, segments, final, videos, notes }`.

### ExportReport (research R17)

| Field | Type |
|-------|------|
| `mode` | `"editable"` \| `"pixel"` |
| `bytes` | number |
| `fontsReplaced` | `[{ role, from, to }]` |
| `fontsNotInOffice` | `string[]` |
| `lineBreaksMayDiffer` | boolean |
| `keptAsPicture` | `[{ reason: "covered" \| "effect" \| "emoji" \| "in-illustration" \| "blur", count, slides: number[] }]` (slide numbers as in the export, 1-based) |

The report is empty (every list empty, the flag false) when there is nothing to say, and then
the UI shows no summary. A Pixel-exact report has only `mode` and `bytes`.

## State transitions

The export job in the editor (`pptxJob`) gains a report:

`running` → `done { total, report }` → (the report is empty: hidden after 4 s) \| (the report has notes: stays until closed)

`running` → `error`, and Cancel, are unchanged.
