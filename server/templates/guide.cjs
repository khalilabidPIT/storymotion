/**
 * Draft a template's style guide with the AI (005-admin-templates, research R4, FR-004).
 *
 *   buildGuidePrompt({ look, layoutDigest, outlines, sourceKind }) → prompt text
 *   draftGuide({ prompt, images, signal, run }) → { guide, context }
 *
 * The answer follows the structure of the built-in guides (app/storymotion/references/*.md),
 * so the slide prompts read it exactly as they read a built-in guide (FR-008). Its first line
 * proposes the audience type (`Audience: executive|commercial|technical|mixed`), which is
 * taken off the guide. Neither the prompt nor the answer is ever logged.
 */
const fs = require("node:fs");
const path = require("node:path");
const { runClaudeText } = require("../rich-deck.cjs");
const llm = require("../llm.cjs");
const { TemplateUnavailable } = require("./errors.cjs");

const GUIDE_MAX = 8000;
const CONTEXTS = ["executive", "commercial", "technical", "mixed"];
const TIMEOUT_MS = 240000;
const EXAMPLE_FILE = path.join(__dirname, "..", "..", "app", "storymotion", "references", "executive-style.md");

let example = null;
function exampleGuide() {
  if (example === null) {
    try {
      example = fs.readFileSync(EXAMPLE_FILE, "utf8").trim();
    } catch {
      example = "";
    }
  }
  return example;
}

const KIND_LABEL = { pptx: "a PowerPoint template", storymotion_html: "a StoryMotion HTML presentation", html: "an HTML presentation" };

function buildGuidePrompt({ look, layoutDigest = "", outlines = [], sourceKind = "pptx" }) {
  const p = look.palette || {};
  const f = look.fonts || {};
  return `You are a presentation art director. An organisation uploaded ${KIND_LABEL[sourceKind] || "a presentation"} whose look must become a StoryMotion template. StoryMotion generates animated 1600×900 HTML slides; your style guide is given to the AI that designs every slide in this template, exactly like the example guide below.

Write the style guide for THIS template: its visual language as seen in the attached pictures and the layout description — layout habits (where titles sit, margins, grids, how much white space), typography (sizes, weights, case, emphasis), use of colour (which colour fills backgrounds, panels, accents, text), imagery and iconography, recurring elements (bars, lines, shapes, logo, footers, numbering), and what to avoid. Be concrete and prescriptive ("titles top-left in the display font, 56–64px, sentence case"), never vague. Describe the look, not the content of the slides: never repeat their text, names, numbers or customers.

Answer with:
1. A first line exactly like: Audience: <one of executive, commercial, technical, mixed> — the audience this look suits best.
2. Then the guide in Markdown, with the same kind of sections as the example. At most ${GUIDE_MAX} characters. No preamble, no closing remarks, no code fences around the whole answer.

The template's look (already applied as CSS variables and loaded fonts):
- Palette: background ${p.bg}, text ${p.fg}, accent ${p.accent}, accent 2 ${p.accent2}
- Fonts: headlines ${f.display}, body ${f.body}, labels ${f.mono}

Layout description of the uploaded file:
${String(layoutDigest || "(none)").slice(0, 12000)}

Text outline of up to 15 of its slides (for structure only, do not copy):
${outlines.slice(0, 15).join("\n\n").slice(0, 8000) || "(none)"}

The example style guide (a built-in template; copy its form, not its content):
"""
${exampleGuide()}
"""`;
}

/** Split the AI answer into the audience line and the guide text. */
function parseGuideAnswer(raw) {
  let text = String(raw || "").replace(/<thinking>[\s\S]*?<\/thinking>/gi, "");
  if (typeof llm.stripThinking === "function") text = llm.stripThinking(text);
  text = text.trim().replace(/^```(?:markdown|md)?\s*\n([\s\S]*?)\n```$/i, "$1").trim();
  let context = null;
  const m = text.match(/^\s*\**audience\**\s*:\s*\**\s*([a-z]+)\**[^\n]*\n?/i);
  if (m) {
    const value = m[1].toLowerCase();
    if (CONTEXTS.includes(value)) context = value;
    text = text.slice(m[0].length).trim();
  }
  if (text.length > GUIDE_MAX) {
    const cut = text.slice(0, GUIDE_MAX);
    text = cut.slice(0, Math.max(cut.lastIndexOf("\n"), GUIDE_MAX - 400)).trim();
  }
  return { guide: text, context };
}

async function draftGuide({ prompt, images = [], signal, run = runClaudeText }) {
  let raw;
  try {
    raw = await run(prompt, { timeoutMs: TIMEOUT_MS, signal, images });
  } catch (e) {
    throw new TemplateUnavailable("ai_unavailable", "The style guide could not be drafted (the AI is unavailable). Write it yourself or try again.");
  }
  const answer = parseGuideAnswer(raw);
  if (!answer.guide) throw new TemplateUnavailable("ai_unavailable", "The AI returned an empty style guide. Try again or write it yourself.");
  return answer;
}

module.exports = { buildGuidePrompt, draftGuide, parseGuideAnswer, GUIDE_MAX, CONTEXTS };
