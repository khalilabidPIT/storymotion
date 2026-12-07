"use strict";
/**
 * The hand-written style guides of the built-in templates (Markdown files under
 * app/storymotion/references). An admin can replace one in the back-office; the stored text
 * then wins (009-faithful-futuristic-import, research R6). This module only reads the files.
 */
const fs = require("node:fs");
const path = require("node:path");

const REF_DIR = path.join(__dirname, "..", "..", "app", "storymotion", "references");
const STYLE_REFS = {
  executive: "executive-style.md",
  technical: "technical-style.md",
  commercial: "commercial-style.md",
  neutral: "neutral-style.md",
  "capgemini-group": "capgemini-group-style.md",
  "pidf-light": "commercial-style.md", // legacy id
};

/** The guide file's text for a built-in template id, or "" when it has none. */
function fileGuide(id) {
  const file = Object.prototype.hasOwnProperty.call(STYLE_REFS, id) ? STYLE_REFS[id] : null;
  if (!file) return "";
  try {
    return fs.readFileSync(path.join(REF_DIR, file), "utf8");
  } catch (_) {
    return "";
  }
}

module.exports = { STYLE_REFS, REF_DIR, fileGuide };
