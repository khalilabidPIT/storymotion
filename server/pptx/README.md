# server/pptx

Pieces of the PowerPoint export (008-editable-pptx) that can be tested on their own.
`server/pptx-export.cjs` orchestrates them.

| Module | What |
|--------|------|
| `capture.cjs` | functions that run inside the deck page (text, shapes, SVG, art regions, frame) and the capture CSS |
| `drawingml.cjs` | pure DrawingML writers: text boxes, shapes, units, gradients, bullets |
| `package.cjs` | pure zip post-processing: native shape insertion, media dedupe, SVG pictures, embedded deck parts |
| `fonts.cjs` | the font names written into the file |
| `report.cjs` | the export summary |
| `size.cjs` | bytes per part category (+ CLI) |
