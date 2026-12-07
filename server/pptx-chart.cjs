"use strict";
/**
 * Charts of an imported PowerPoint slide (011-import-charts-logos). A chart is a separate
 * part (ppt/charts/chartN.xml) with its own data: the slide only holds a frame pointing at
 * it, so without this the rebuilt slide knew nothing but the labels drawn around it.
 *
 *   readChart(chartXml, scheme) → { type, hole?, firstAngle?, labels, series: [{ name, points: [{ label, value, colour? }] }] } | null
 *   describeChart(chart)        → the text of the chart's line in the LAYOUT section
 */
const { colour } = require("./pptx-layout.cjs");

const decodeXml = (s) =>
  String(s).replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

/** Chart kinds read, in the order they are looked for (the first one found is the chart's type). */
const KINDS = ["doughnutChart", "pieChart", "pie3DChart", "barChart", "bar3DChart", "lineChart", "line3DChart", "areaChart", "radarChart", "scatterChart"];
/** Points listed per series (a long time series is summarised by its first ones). */
const MAX_POINTS = 40;
const MAX_SERIES = 8;

/** The cached values of a <c:cat> / <c:val> / <c:tx> block, by point index. */
function cache(block) {
  const out = [];
  if (!block) return out;
  for (const m of block.matchAll(/<c:pt\b[^>]*\bidx="(\d+)"[^>]*>\s*<c:v>([\s\S]*?)<\/c:v>/g)) out[Number(m[1])] = decodeXml(m[2]).trim();
  return out;
}

/** The fill colour of a <c:spPr> (its outline left out), or undefined. */
function fillColour(spPr, scheme) {
  if (!spPr) return undefined;
  const body = spPr.replace(/<a:ln\b[^>]*\/>|<a:ln\b[^>]*>[\s\S]*?<\/a:ln>/g, "");
  if (/<a:noFill\/>/.test(body)) return undefined;
  const solid = (body.match(/<a:solidFill>[\s\S]*?<\/a:solidFill>/) || [])[0];
  const grad = !solid && (body.match(/<a:gradFill\b[\s\S]*?<\/a:gradFill>/) || [])[0];
  const c = colour(solid || grad, scheme);
  return c && c.startsWith("#") ? c : undefined;
}

/** A chart's data and look, or null when the part holds no chart this reads. */
function readChart(xml, scheme) {
  if (typeof xml !== "string" || !xml.includes("<c:plotArea")) return null;
  const kind = KINDS.find((k) => xml.includes(`<c:${k}>`) || xml.includes(`<c:${k} `));
  if (!kind) return null;
  const body = (xml.match(new RegExp(`<c:${kind}\\b[\\s\\S]*?</c:${kind}>`)) || [])[0] || "";
  const type = kind.replace(/3D/, "").replace(/Chart$/, "");
  const barDir = (body.match(/<c:barDir\b[^>]*\bval="(\w+)"/) || [])[1];
  const hole = Number((body.match(/<c:holeSize\b[^>]*\bval="(\d+)"/) || [])[1]) || undefined;
  const firstAngle = Number((body.match(/<c:firstSliceAng\b[^>]*\bval="(\d+)"/) || [])[1]) || 0;
  const title = (xml.match(/<c:title>[\s\S]*?<\/c:title>/) || [""])[0];
  const titleText = [...title.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((m) => decodeXml(m[1])).join("").trim();
  const shownValues = /<c:dLbls>[\s\S]*?<c:showVal\b[^>]*\bval="1"/.test(body);
  const shownPercent = /<c:dLbls>[\s\S]*?<c:showPercent\b[^>]*\bval="1"/.test(body);
  const legend = /<c:legend>/.test(xml);
  // The outline drawn around each slice (a white gap between doughnut slices).
  const firstLn = (body.match(/<c:dPt>[\s\S]*?<a:ln\b[^>]*>([\s\S]*?)<\/a:ln>/) || [])[1];
  const gapC = firstLn && !/<a:noFill\/>/.test(firstLn) ? colour(firstLn, scheme) : undefined;
  const gap = gapC && gapC.startsWith("#") ? gapC : undefined;
  const series = [];
  for (const ser of (body.match(/<c:ser>[\s\S]*?<\/c:ser>/g) || []).slice(0, MAX_SERIES)) {
    const name = cache((ser.match(/<c:tx>[\s\S]*?<\/c:tx>/) || [])[0])[0] || "";
    const labels = cache((ser.match(/<c:(?:cat|xVal)>[\s\S]*?<\/c:(?:cat|xVal)>/) || [])[0]);
    const values = cache((ser.match(/<c:(?:val|yVal)>[\s\S]*?<\/c:(?:val|yVal)>/) || [])[0]);
    const format = (ser.match(/<c:(?:val|yVal)>[\s\S]*?<c:formatCode>([^<]*)<\/c:formatCode>/) || [])[1] || "";
    // The series colour, then each point's own (pie and doughnut slices have one each).
    const serPr = (ser.replace(/<c:dPt>[\s\S]*?<\/c:dPt>/g, "").replace(/<c:dLbls>[\s\S]*?<\/c:dLbls>/g, "").match(/<c:spPr>[\s\S]*?<\/c:spPr>/) || [])[0];
    const serColour = fillColour(serPr, scheme);
    const own = new Map();
    for (const dpt of ser.match(/<c:dPt>[\s\S]*?<\/c:dPt>/g) || []) {
      const idx = Number((dpt.match(/<c:idx\b[^>]*\bval="(\d+)"/) || [])[1]);
      const c = fillColour((dpt.match(/<c:spPr>[\s\S]*?<\/c:spPr>/) || [])[0], scheme);
      if (Number.isFinite(idx) && c) own.set(idx, c);
    }
    const n = Math.max(labels.length, values.length);
    const points = [];
    for (let i = 0; i < n && points.length < MAX_POINTS; i++) {
      const v = Number(values[i]);
      if (!Number.isFinite(v)) continue;
      const c = own.get(i) || serColour;
      points.push({ label: labels[i] || `#${i + 1}`, value: v, ...(c ? { colour: c } : {}) });
    }
    if (points.length) series.push({ name, points, ...(serColour ? { colour: serColour } : {}), ...(/%/.test(format) ? { percentFormat: true } : {}) });
  }
  if (!series.length) return null;
  return {
    type, ...(barDir ? { barDir } : {}), ...(hole ? { hole } : {}), ...(gap ? { gap } : {}), ...(firstAngle ? { firstAngle } : {}),
    ...(titleText ? { title: titleText } : {}), shownValues, shownPercent, legend, series,
  };
}

const fmt = (v) => (Math.abs(v) < 1 && v !== 0 ? String(Math.round(v * 1000) / 1000) : String(Math.round(v * 100) / 100));

/** "doughnut chart (hole 50%, values shown on the slices): North America 29 #0058AB, …". */
function describeChart(c) {
  const kind = c.type === "bar" ? (c.barDir === "bar" ? "horizontal bar" : "column") : c.type;
  const facts = [
    c.hole && `hole ${c.hole}% of the diameter`,
    c.gap && `${c.gap} outline between slices`,
    c.firstAngle && `first slice starts ${c.firstAngle}° clockwise from 12 o'clock`,
    (c.type === "pie" || c.type === "doughnut") && !c.firstAngle && "first slice starts at 12 o'clock, slices clockwise",
    c.shownValues && "each value written on its slice / bar",
    c.shownPercent && "percentages written on the slices",
    c.legend && "with a legend",
    !c.legend && "no legend (labels are the slide's own texts around it)",
  ].filter(Boolean);
  const pct = (s) => (s.percentFormat ? (v) => `${fmt(v * 100)}%` : fmt);
  const series = c.series.map((s) => {
    const f = pct(s);
    const pts = s.points.map((p) => `${p.label} = ${f(p.value)}${p.colour ? ` ${p.colour}` : ""}`).join("; ");
    return c.series.length > 1 ? `series "${s.name || "?"}"${s.colour ? ` ${s.colour}` : ""}: ${pts}` : pts;
  });
  return `${kind} chart${c.title ? ` titled "${c.title}"` : ""} (${facts.join(", ")}) — DATA (in the original's order): ${series.join(" | ")}`;
}

module.exports = { readChart, describeChart };
