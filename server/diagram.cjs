/*
 * Diagram structure for imported pictures — "trace first, then draw".
 *
 * Redrawing a diagram from a picture in one go lets the model "snap" arrows to
 * whatever box seems meaningful (e.g. an arrow that ends on a group's border
 * gets moved onto a box inside the group). So a diagram picture is first
 * TRANSCRIBED by a focused, trace-only vision call into a structure (containers,
 * nodes, connections and what each arrowhead touches). The slide is then drawn
 * from that structure, every connector is tagged data-from / data-to, and the
 * result is checked against the structure without any AI.
 *
 * Everything here is pure (no I/O) so it can be unit-tested.
 */

const MAX_ITEMS = 60;
const ID_RE = /^[a-z][a-z0-9_]{0,39}$/;

/** Prompt for the trace-only call (the picture is attached as an image). */
function buildDiagramSpecPrompt() {
  return `You are transcribing a picture into a precise structure. Do NOT design anything.

First decide: is this picture a DIAGRAM (boxes / shapes / icons connected by lines or arrows: a flow, architecture, process, org chart, pipeline)? Screenshots of software, dashboards, charts, tables, photos and decorative icons are NOT diagrams.

If it is NOT a diagram, return exactly: {"isDiagram": false}

If it IS a diagram, return ONLY this JSON (no markdown, no commentary):
{
  "isDiagram": true,
  "artwork": true or false,
  "containers": [{"id": "snake_case_id", "label": "text as written", "contains": ["node or container ids"]}],
  "nodes": [{"id": "snake_case_id", "label": "text as written", "kind": "box|database|document|folder|person|cloud|icon|other", "container": "container id or null"}],
  "edges": [{"from": "id", "to": "id", "style": "solid|dashed", "arrow": "end|start|both|none", "label": "text on or next to the line, or null", "endsOn": "exactly what the arrowhead touches"}],
  "unclear": ["connections you could not trace with certainty, in plain words"]
}

Rules:
- Trace EVERY connector line from one end to the other, segment by segment, following each bend.
- An arrowhead that stops on the BORDER of a grouping box points at that GROUP: use the container id, not a node inside it. Likewise for a line that starts on a group's border.
- Lines that cross or run close together are separate connections: never merge or swap them.
- "from" is where the line starts and "to" where it ends; "arrow" says which end(s) have an arrowhead.
- Only record what is drawn. Never infer a connection from what would make sense.
- Use the exact visible text for labels. Ids: short snake_case, unique across nodes and containers.
- "unclear" lists only real doubts about connections (a loose end, an ambiguous crossing); otherwise [].
- "artwork" is true when the picture's look carries meaning a redraw would lose: pictograms or icons next to labels, logos or brand marks, illustrations or photos, or stylised graphics (thick curved or 3D arrows, rings, gradients). It is false for plain boxes, text and straight connectors.`;
}

const s = (v, max = 160) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/**
 * Validate a structure from the model (or sent back by the browser). Returns null
 * when it is not a usable diagram. Edges must reference known ids.
 */
function normSpec(raw) {
  if (!raw || typeof raw !== "object" || raw.isDiagram === false) return null;
  const idOf = (v) => {
    const id = s(v, 40).toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "");
    return ID_RE.test(id) ? id : "";
  };
  const seen = new Set();
  const containers = (Array.isArray(raw.containers) ? raw.containers : []).slice(0, MAX_ITEMS).flatMap((c) => {
    const id = c && idOf(c.id);
    if (!id || seen.has(id)) return [];
    seen.add(id);
    return [{ id, label: s(c.label) || id, contains: (Array.isArray(c.contains) ? c.contains : []).map(idOf).filter(Boolean) }];
  });
  const nodes = (Array.isArray(raw.nodes) ? raw.nodes : []).slice(0, MAX_ITEMS).flatMap((n) => {
    const id = n && idOf(n.id);
    if (!id || seen.has(id)) return [];
    seen.add(id);
    const container = idOf(n.container);
    return [{ id, label: s(n.label) || id, kind: s(n.kind, 20) || "box", container: container || null }];
  });
  const edges = (Array.isArray(raw.edges) ? raw.edges : []).slice(0, MAX_ITEMS).flatMap((e) => {
    const from = e && idOf(e.from), to = e && idOf(e.to);
    if (!from || !to || !seen.has(from) || !seen.has(to) || from === to) return [];
    return [{
      from,
      to,
      style: e.style === "dashed" ? "dashed" : "solid",
      arrow: ["end", "start", "both", "none"].includes(e.arrow) ? e.arrow : "end",
      label: s(e.label) || null,
      endsOn: s(e.endsOn, 200) || null,
    }];
  });
  if (edges.length === 0) return null;
  const unclear = (Array.isArray(raw.unclear) ? raw.unclear : Array.isArray(raw.ambiguous) ? raw.ambiguous : [])
    .map((u) => s(u, 300)).filter(Boolean).slice(0, 10);
  return { containers, nodes, edges, unclear, ...(raw.artwork === true ? { artwork: true } : {}) };
}

/**
 * Better shown as the original picture: too intricate to redraw reliably, or made of icons,
 * logos and artwork a redraw cannot reproduce.
 */
function isTangled(spec) {
  return spec.edges.length > 16 || spec.unclear.length >= 3 || spec.artwork === true;
}

const labelOf = (spec, id) => (spec.containers.find((c) => c.id === id) || spec.nodes.find((n) => n.id === id) || { label: id }).label;

/** One connection as a short line for prompts and review messages. */
function edgeText(spec, e) {
  const arrow = e.arrow === "both" ? "↔" : e.arrow === "none" ? "—" : e.arrow === "start" ? "←" : "→";
  const isGroup = spec.containers.some((c) => c.id === e.to);
  return `${e.from} ${arrow} ${e.to}  ("${labelOf(spec, e.from)}" ${arrow} "${labelOf(spec, e.to)}"${isGroup ? ", ending on the GROUP's border" : ""}) [${e.style}${e.label ? `, label "${e.label}"` : ""}]`;
}

/** The structure as prompt text. */
function specPromptText(spec) {
  const lines = [];
  if (spec.containers.length) {
    lines.push("Groups (draw each as a visible frame around its members, with its label):");
    for (const c of spec.containers) lines.push(`- ${c.id} "${c.label}" contains: ${c.contains.join(", ") || "—"}`);
  }
  lines.push("Nodes:");
  for (const n of spec.nodes) lines.push(`- ${n.id} "${n.label}" (${n.kind}${n.container ? `, inside ${n.container}` : ""})`);
  lines.push("Connections — draw EXACTLY these, no more, no fewer:");
  for (const e of spec.edges) lines.push(`- ${edgeText(spec, e)}`);
  if (spec.unclear.length) lines.push(`Unclear in the original (draw them as listed, do not invent): ${spec.unclear.join(" | ")}`);
  return lines.join("\n");
}

/** Prompt rules that go with traced structures (slide and edit prompts). */
const STRUCTURE_RULES = `- Draw every listed connection and nothing else. An arrow to a GROUP ends on the group's frame, never on a node inside it.
- Tag every connector element (path / line / polyline, or a <g> wrapping one connector) with data-from="<id>" data-to="<id>" using the ids above, exactly as listed (also for "←" and "↔" connections). Give each node and group element data-node="<id>".
- Keep the arrowheads, line styles (solid / dashed) and connection labels as listed.
- Write nodes and connectors as static SVG markup (a script may animate them, but must not create them), so the connections can be checked.`;

/**
 * Check a slide's HTML against the structures of the diagrams it redraws.
 * Returns plain-language problems (empty = all connections match).
 */
function checkDiagram(html, specs) {
  const drawn = [];
  for (const m of String(html).matchAll(/<[a-zA-Z][^>]*\bdata-from="([^"]+)"[^>]*>/g)) {
    const to = /\bdata-to="([^"]+)"/.exec(m[0]);
    if (to) drawn.push([m[1].trim(), to[1].trim()]);
  }
  const issues = [];
  for (const spec of specs) {
    const key = (a, b) => `${a}>${b}`;
    const have = new Set(drawn.map(([a, b]) => key(a, b)));
    const wanted = new Set();
    for (const e of spec.edges) {
      const undirected = e.arrow === "both" || e.arrow === "none";
      wanted.add(key(e.from, e.to));
      if (undirected) wanted.add(key(e.to, e.from));
      if (have.has(key(e.from, e.to)) || (undirected && have.has(key(e.to, e.from)))) continue;
      if (have.has(key(e.to, e.from))) issues.push(`Reversed: ${edgeText(spec, e)} is drawn the wrong way round.`);
      else issues.push(`Missing: ${edgeText(spec, e)}.`);
    }
    const ids = new Set([...spec.nodes.map((n) => n.id), ...spec.containers.map((c) => c.id)]);
    for (const [a, b] of drawn) {
      if (!ids.has(a) || !ids.has(b) || wanted.has(key(a, b))) continue;
      if (spec.edges.some((e) => key(e.to, e.from) === key(a, b))) continue; // reported as reversed
      issues.push(`Extra: a connection ${a} → ${b} ("${labelOf(spec, a)}" → "${labelOf(spec, b)}") is drawn but does not exist in the original.`);
    }
  }
  return [...new Set(issues)];
}

module.exports = { buildDiagramSpecPrompt, normSpec, isTangled, specPromptText, STRUCTURE_RULES, checkDiagram, edgeText };
