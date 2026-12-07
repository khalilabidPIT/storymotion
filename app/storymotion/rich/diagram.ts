import type { DiagramSpec } from "./shell.ts";

/**
 * A traced diagram's connections as editable text, one per line, using the
 * labels people see on the slide:
 *
 *   Meta-Data → Automated Master Import Process
 *   Pre-Importer → Teamcenter UA [dashed, both] "Teamcenter Connect for Delta Import"
 *
 * Arrows: → (arrowhead at the end), ← (at the start), ↔ (both), — (none);
 * ASCII ->, <-, <->, -- work too. Options in [ ]: dashed / solid.
 */
const ARROWS: Array<[RegExp, DiagramSpec["edges"][number]["arrow"]]> = [
  [/\s(?:↔|<->)\s/, "both"],
  [/\s(?:←|<-)\s/, "start"],
  [/\s(?:→|->)\s/, "end"],
  [/\s(?:—|--)\s/, "none"],
];
const SYMBOL = { end: "→", start: "←", both: "↔", none: "—" } as const;

export function connectionLines(spec: DiagramSpec): string {
  const label = (id: string) => [...spec.containers, ...spec.nodes].find((x) => x.id === id)?.label ?? id;
  return spec.edges
    .map((e) => `${label(e.from)} ${SYMBOL[e.arrow]} ${label(e.to)}${e.style === "dashed" ? " [dashed]" : ""}${e.label ? ` "${e.label}"` : ""}`)
    .join("\n");
}

/**
 * Read edited connection lines back into the structure (boxes and groups are
 * kept; only the connections change). The user has now checked the diagram, so
 * the tracing doubts are cleared.
 */
export function parseConnections(text: string, spec: DiagramSpec): { spec: DiagramSpec } | { error: string } {
  const items = [...spec.containers, ...spec.nodes];
  const find = (name: string) => {
    const key = name.trim().toLowerCase();
    const hits = items.filter((x) => x.label.toLowerCase() === key || x.id === key);
    return hits.length === 1 ? hits[0].id : hits.length > 1 ? "ambiguous" : null;
  };
  const edges: DiagramSpec["edges"] = [];
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  for (const [i, raw] of lines.entries()) {
    const where = `Line ${i + 1} (“${raw}”)`;
    let rest = raw;
    let label: string | null = null;
    const quoted = /\s"([^"]*)"\s*$/.exec(rest);
    if (quoted) {
      label = quoted[1].trim() || null;
      rest = rest.slice(0, quoted.index);
    }
    let style: "solid" | "dashed" = "solid";
    const opts = /\s\[([^\]]*)\]\s*$/.exec(rest);
    if (opts) {
      if (/\bdashed\b/i.test(opts[1])) style = "dashed";
      rest = rest.slice(0, opts.index);
    }
    const arrow = ARROWS.find(([re]) => re.test(rest));
    if (!arrow) return { error: `${where}: put an arrow (→, ←, ↔ or —) between two boxes.` };
    const [a, b] = rest.split(arrow[0]);
    const from = find(a), to = find(b);
    for (const [name, id] of [[a, from], [b, to]] as const) {
      if (id === "ambiguous") return { error: `${where}: more than one box is called “${name.trim()}”.` };
      if (!id) return { error: `${where}: no box called “${name.trim()}”. Use one of: ${items.map((x) => x.label).join(", ")}.` };
    }
    if (from === to) return { error: `${where}: a connection needs two different boxes.` };
    edges.push({ from: from!, to: to!, style, arrow: arrow[1], label, endsOn: null });
  }
  if (edges.length === 0) return { error: "Add at least one connection." };
  return { spec: { ...spec, edges, unclear: [] } };
}
