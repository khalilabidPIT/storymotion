/**
 * What an Editable PowerPoint export could not keep exactly, in plain words for the progress
 * card (008-editable-pptx, FR-025). An empty list means there is nothing to say.
 */
import type { ExportReport } from "./client.ts";

const ROLE: Record<string, string> = { display: "headings", body: "body text", mono: "code" };

const REASON: Record<string, [string, string]> = {
  covered: ["text covered by another element", "texts covered by other elements"],
  emoji: ["text with emoji", "texts with emoji"],
  effect: ["element with a visual effect", "elements with visual effects"],
  blur: ["blurred (glass) effect", "blurred (glass) effects"],
  "in-illustration": ["text inside an illustration", "texts inside illustrations"],
};

const list = (items: string[]) => (items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`);
const slides = (ns: number[]) => (ns.length ? ` (slide${ns.length > 1 ? "s" : ""} ${ns.join(", ")})` : "");

export function exportSummary(report: ExportReport | null | undefined): string[] {
  if (!report || report.mode !== "editable") return [];
  const out: string[] = [];
  for (const f of report.fontsReplaced ?? []) out.push(`Fonts: ${f.from} replaced by ${f.to} for ${ROLE[f.role] ?? f.role}.`);
  if (report.lineBreaksMayDiffer) out.push("Line breaks may differ slightly where a font was replaced.");
  const missing = report.fontsNotInOffice ?? [];
  if (missing.length) {
    out.push(`${list(missing)} ${missing.length > 1 ? "are not Office fonts" : "is not an Office font"}: PowerPoint shows a substitute unless ${missing.length > 1 ? "they are" : "it is"} installed.`);
  }
  for (const k of report.keptAsPicture ?? []) {
    const [one, many] = REASON[k.reason] ?? ["element", "elements"];
    out.push(`Kept as picture: ${k.count} ${k.count === 1 ? one : many}${slides(k.slides)}.`);
  }
  return out;
}

/** "2.3 MB", "640 KB". */
export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
