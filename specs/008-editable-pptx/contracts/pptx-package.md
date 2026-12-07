# Contract: the exported .pptx file

What a StoryMotion export contains, so that tests, "Continue editing" and later features can
rely on it. Paths are package part names.

## Both modes

| Item | Rule |
|------|------|
| Zip | Deflate-compressed (research R14). |
| `ppt/media/*` | No two parts have equal bytes (R12). |
| `storymotion/deck.html` | The exported deck. `data:` URLs ≥ 4 KB are replaced by `ipx-part:<rId>` (R13). Reached by a package relationship of type `https://storymotion.app/relationships/deck` (unchanged). |
| `storymotion/_rels/deck.html.rels` | One relationship per `ipx-part:` reference, type `https://storymotion.app/relationships/deck-media`, target a `ppt/media/*` or `storymotion/media/*` part. |
| `storymotion/media/*` | Deck pictures and videos that are not also on a slide. |
| `[Content_Types].xml` | Has Defaults for `html`, `svg`, `png`, `jpeg`, `mp4`/`webm`, as used. |
| Slides | 16:9, 10 × 5.625 in. Fade transition. Speaker notes = the slide's text (unchanged). |
| Videos | As today. |

## Pixel-exact (`mode: "pixel"`)

The slides are as today: pictures named `Background`, `Reveal n`, `Demo n`,
`Finished slide`, and `Video …`. The timing XML is unchanged.

## Editable (`mode: "editable"`)

### Masters

| Master | Background | Used by |
|--------|------------|---------|
| `StoryMotion` | the frame picture (stage background, glows frozen, grid, brand / logo), stored once | every generated slide |
| `Original` | solid black | kept original slides (007) |

### Shapes on a generated slide (`p:spTree`, bottom to top)

| Name | Kind | Notes |
|------|------|-------|
| `Slide art n` | picture (PNG or JPEG), region clip | what the slide draws, without the frame, without exported text |
| `Picture: <alt or asset id>` | picture of the original asset's bytes, `a:srcRect` crop | `<img data-ipx-asset>` figures |
| `Shape n` *(P2)* | `p:sp` `roundRect` / `rect` / line, solid or gradient fill, `a:ln`, `outerShdw` | |
| `Illustration n` *(P2)* | `p:pic` PNG with `asvg:svgBlip` extension → `.svg` part | |
| `Text: <first 40 chars>` | `p:sp txBox="1"`, `bodyPr` insets 0, `noAutofit`, `anchor="t"` | `a:latin`/`a:ea`/`a:cs` = the export fonts (R7) |
| `Reveal n` + its native items | per entrance layer, picture first | same entrance on each shape id |
| `Demo n` | picture | demo units, text inside (unchanged) |
| `Finished demo` | JPEG picture over the demo units' union box | enters when the demo ends |
| `Video …` | as today | |

- **Shape ids**: native shape ids are ≥ 1000 and unique per slide.
- **Timing**: the timing XML references every animated shape id. Shapes of the same entrance
  layer share delay and duration, and the first is `afterEffect` / `withEffect` as today.
- **Chrome text**: the chapter label and the rail's chapter names and count are `Text:` shapes
  marked by a name prefix, `Text (chrome):`.

### Kept original slide

Master `Original`. One picture of the original asset's bytes, contained and centred. No
other shapes.

## What tests check

- **Editable fixture**:
  - slide XML contains `<a:t>` for each visible text;
  - there is no `Background` picture;
  - the `StoryMotion` master holds the frame picture once;
  - shape ids are unique;
  - every timing `spid` exists;
  - `noAutofit` is on every text body;
  - `cap="all"` is used for uppercase text;
  - `gradFill` is used in `.grad` runs.
- **Both modes**:
  - no duplicate media hashes;
  - `deck.html` contains no `data:` URL ≥ 4 KB;
  - `readEmbeddedDeck` gives back HTML whose `ipx-data` assets are the original data URLs.
- **Old files**: a fixture made the old way re-opens unchanged.
- **Missing part**: deleting a `deck-media` target from the zip → the deck still opens, and
  that asset is gone.
