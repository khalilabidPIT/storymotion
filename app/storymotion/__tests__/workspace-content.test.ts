import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { LIMITS, deckContent, picture } from "./helpers/workspace-fixtures.ts";

const require = createRequire(import.meta.url);
const { validateContent, checkTotalSize, cleanTitle, compress, decompress, contentShas } = require("../../../server/decks/content.cjs");

test("valid content returns what storage needs", () => {
  const p = picture();
  const v = validateContent(deckContent("T", 4, [p]), LIMITS);
  assert.equal(v.slideCount, 4);
  assert.equal(v.templateId, "executive");
  assert.equal(v.title, "T");
  assert.deepEqual(v.refs, [{ sha256: p.sha256, mediaType: "image/png", size: p.size }]);
  assert.equal(v.size, Buffer.byteLength(v.json));
});

test("missing fields, inline pictures and bad references are invalid", () => {
  const ok = deckContent();
  for (const bad of [
    null,
    [],
    { ...ok, templateId: "" },
    { ...ok, title: 3 },
    { ...ok, slides: "x" },
    { ...ok, assets: { a: "data:image/png;base64,AAAA" } },
    { ...ok, assetRefs: { a: { sha256: "nothex", mediaType: "image/png", size: 1 } } },
    { ...ok, assetRefs: { a: { sha256: "a".repeat(64), mediaType: "text/html", size: 1 } } },
  ]) {
    assert.throws(() => validateContent(bad, LIMITS), (e: any) => e.code === "invalid", JSON.stringify(bad)?.slice(0, 80));
  }
  assert.doesNotThrow(() => validateContent({ ...ok, assets: {} }, LIMITS), "an empty assets object is dropped");
});

test("too many slides or too much content is too_large (deck)", () => {
  assert.throws(() => validateContent(deckContent("T", 201), LIMITS), (e: any) => e.code === "too_large" && e.what === "deck");
  assert.throws(() => validateContent(deckContent("T", 3), { ...LIMITS, contentMaxBytes: 100 }), (e: any) => e.code === "too_large");
  assert.throws(() => checkTotalSize(10, LIMITS.deckMaxBytes, LIMITS), (e: any) => e.what === "deck");
  assert.doesNotThrow(() => checkTotalSize(10, 10, LIMITS));
});

test("titles are trimmed and must be 1-200 characters", () => {
  assert.equal(cleanTitle("  My   deck "), "My deck");
  assert.throws(() => cleanTitle("   "), /empty/);
  assert.throws(() => cleanTitle("x".repeat(201)), /200/);
  assert.throws(() => cleanTitle(undefined), /text/);
});

test("compress / decompress round-trip and contentShas lists unique hashes", () => {
  const p = picture();
  const c = deckContent("T", 2, [p, p]);
  assert.deepEqual(decompress(compress(JSON.stringify(c))), c);
  assert.deepEqual(contentShas(c), [p.sha256]);
});

// 005-admin-templates (research R8): a deck made with an uploaded template keeps its look.
test("content.look and content.templateVersion: valid snapshots pass, anything else is invalid", () => {
  const look = {
    version: 2,
    name: "Brandco",
    palette: { bg: "#ffffff", fg: "#111111", accent: "#e63946", accent2: "#2a9d8f" },
    fonts: { display: '"Inter", system-ui', body: '"Inter", system-ui', mono: '"JetBrains Mono", monospace', href: "https://fonts.googleapis.com/css2?family=Inter&display=swap" },
    logo: { url: "data:image/png;base64,iVBORw0KGgo=", placement: "title_closing" },
  };
  const ok = { ...deckContent(), templateId: "t-x", templateVersion: 2, look };
  assert.equal(validateContent(ok, LIMITS).templateId, "t-x");
  assert.ok(validateContent({ ...ok, look: { ...look, logo: null } }, LIMITS));
  assert.ok(validateContent({ ...ok, look: { ...look, logo: { url: `/api/templates/t-x/files/${"a".repeat(64)}`, placement: "corner" } } }, LIMITS));
  const bad = (c: any) => assert.throws(() => validateContent(c, LIMITS), /content\.(look|templateVersion)/);
  bad({ ...ok, templateVersion: 0 });
  bad({ ...ok, templateVersion: "2" });
  bad({ ...ok, look: "blue" });
  bad({ ...ok, look: { ...look, version: 0 } });
  bad({ ...ok, look: { ...look, palette: { ...look.palette, bg: "white" } } });
  bad({ ...ok, look: { ...look, fonts: { ...look.fonts, href: "https://evil.example/f.css" } } });
  bad({ ...ok, look: { ...look, logo: { url: "data:image/svg+xml;base64,PHN2Zz4=", placement: "corner" } } });
  bad({ ...ok, look: { ...look, logo: { url: "https://evil.example/logo.png", placement: "corner" } } });
  bad({ ...ok, look: { ...look, logo: { url: `data:image/png;base64,${"A".repeat(700 * 1024)}`, placement: "corner" } } });
  bad({ ...ok, look: { ...look, logo: { ...look.logo, placement: "footer" } } });
});
