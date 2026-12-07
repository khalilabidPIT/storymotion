/*
 * The export summary (008-editable-pptx, research R17): what an Editable export could not keep
 * exactly, for the progress card. A Pixel-exact report carries only its mode and size.
 *
 *   notes: { kind: "font", role, from, to } | { kind: "font-metrics", … } | { kind: "font-not-office", name }
 *        | { kind: "picture-text", reason, chars, slide } | { kind: "effect", reason, slide }
 */
function buildReport(notes, { mode, bytes }) {
  if (mode === "pixel") return { mode, bytes };
  const fontsReplaced = [];
  const seenFonts = new Set();
  const notInOffice = new Set();
  let lineBreaksMayDiffer = false;
  const pictures = new Map(); // reason → { reason, count, slides:Set, first }
  let order = 0;
  for (const n of notes || []) {
    if (n.kind === "font") {
      const key = `${n.role}|${n.from}|${n.to}`;
      if (!seenFonts.has(key)) { seenFonts.add(key); fontsReplaced.push({ role: n.role, from: n.from, to: n.to }); }
    } else if (n.kind === "font-metrics") lineBreaksMayDiffer = true;
    else if (n.kind === "font-not-office") notInOffice.add(n.name);
    else if (n.kind === "picture-text" || n.kind === "effect") {
      if (!pictures.has(n.reason)) pictures.set(n.reason, { reason: n.reason, count: 0, slides: new Set(), first: order++ });
      const p = pictures.get(n.reason);
      p.count++;
      if (Number.isInteger(n.slide)) p.slides.add(n.slide);
    }
  }
  const keptAsPicture = [...pictures.values()]
    .sort((a, b) => b.count - a.count || a.first - b.first)
    .map((p) => ({ reason: p.reason, count: p.count, slides: [...p.slides].sort((a, b) => a - b) }));
  return { mode, bytes, fontsReplaced, fontsNotInOffice: [...notInOffice], lineBreaksMayDiffer, keptAsPicture };
}

module.exports = { buildReport };
