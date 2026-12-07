/**
 * Deck content rules, independent of storage (002-workspace, research R2, data-model.md).
 *
 * On the wire and in storage a deck is the editor's RichDeck JSON with its pictures replaced
 * by references: `assetRefs: { [assetId]: { sha256, mediaType, size } }`. It is stored
 * gzip-compressed.
 */
const zlib = require("node:zlib");

const MEDIA_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/svg+xml"]);
const SHA = /^[0-9a-f]{64}$/;

class Invalid extends Error {
  constructor(message) {
    super(message);
    this.code = "invalid";
  }
}

class TooLarge extends Error {
  /** @param {"deck" | "picture"} what */
  constructor(what, message) {
    super(message);
    this.code = "too_large";
    this.what = what;
  }
}

/** Title rules shared by create, save and rename (FR-011): trimmed, 1–200 characters. */
function cleanTitle(title) {
  if (typeof title !== "string") throw new Invalid("title must be text");
  const t = title.trim().replace(/\s+/g, " ");
  if (!t) throw new Invalid("title must not be empty");
  if (t.length > 200) throw new Invalid("title must be at most 200 characters");
  return t;
}

const LOOK_MAX_BYTES = 600 * 1024;
const LOGO_MAX_CHARS = Math.ceil((500 * 1024 * 4) / 3) + 64;
const HEX = /^#[0-9a-fA-F]{6}$/;
const LOGO_URL = /^(data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+|\/api\/templates\/[A-Za-z0-9_-]{1,64}\/files\/[0-9a-f]{64})$/;

/**
 * The look snapshot of a deck made with an uploaded template (005-admin-templates,
 * research R8): ≤ 600 KB, a #rrggbb palette, font stacks, and a logo that is a picture
 * data: URL (≤ 500 KB) or the template's own logo URL.
 */
function checkLook(look) {
  const bad = (what) => new Invalid(`content.look ${what}`);
  if (!look || typeof look !== "object" || Array.isArray(look)) throw bad("must be an object");
  if (Buffer.byteLength(JSON.stringify(look)) > LOOK_MAX_BYTES) throw bad("is too large");
  if (!Number.isInteger(look.version) || look.version < 1) throw bad("needs a version");
  if (typeof look.name !== "string" || !look.name || look.name.length > 60) throw bad("needs a name");
  const p = look.palette;
  if (!p || !["bg", "fg", "accent", "accent2"].every((k) => typeof p[k] === "string" && HEX.test(p[k]))) throw bad("palette must be four #rrggbb colours");
  const f = look.fonts;
  if (!f || !["display", "body", "mono", "href"].every((k) => typeof f[k] === "string" && f[k].length <= 2000)) throw bad("fonts are invalid");
  if (!/^https:\/\/fonts\.googleapis\.com\//.test(f.href)) throw bad("fonts must load from Google Fonts");
  if (look.logo !== null && look.logo !== undefined) {
    const l = look.logo;
    if (!l || typeof l.url !== "string" || l.url.length > LOGO_MAX_CHARS || !LOGO_URL.test(l.url)) throw bad("logo must be a picture of at most 500 KB");
    if (!["title_closing", "corner", "none"].includes(l.placement)) throw bad("logo placement is invalid");
  }
}

/**
 * Validate deck content. Returns what storage needs:
 * { json, size, slideCount, keptCount, templateId, title, refs: [{ sha256, mediaType, size }] }.
 */
function validateContent(content, limits) {
  if (!content || typeof content !== "object" || Array.isArray(content)) throw new Invalid("content must be an object");
  if (typeof content.templateId !== "string" || !content.templateId) throw new Invalid("content.templateId is required");
  if (typeof content.title !== "string") throw new Invalid("content.title is required");
  if (!Array.isArray(content.slides)) throw new Invalid("content.slides must be an array");
  if (content.slides.length > limits.maxSlides) throw new TooLarge("deck", `a deck can have at most ${limits.maxSlides} slides`);
  if (content.assets && Object.keys(content.assets).length) throw new Invalid("pictures must be sent as assetRefs, not inline");
  const refs = new Map();
  if (content.assetRefs !== undefined) {
    if (!content.assetRefs || typeof content.assetRefs !== "object" || Array.isArray(content.assetRefs)) throw new Invalid("content.assetRefs must be an object");
    for (const [id, ref] of Object.entries(content.assetRefs)) {
      if (!ref || !SHA.test(ref.sha256) || !MEDIA_TYPES.has(ref.mediaType) || !Number.isInteger(ref.size) || ref.size < 0) {
        throw new Invalid(`content.assetRefs["${id}"] is not a valid picture reference`);
      }
      refs.set(ref.sha256, { sha256: ref.sha256, mediaType: ref.mediaType, size: ref.size });
    }
  }
  if (content.templateVersion !== undefined && (!Number.isInteger(content.templateVersion) || content.templateVersion < 1)) {
    throw new Invalid("content.templateVersion must be a positive whole number");
  }
  if (content.look !== undefined) checkLook(content.look);
  const { assets, ...rest } = content; // an empty `assets` is dropped
  const json = JSON.stringify(rest);
  const size = Buffer.byteLength(json);
  if (size > limits.contentMaxBytes) throw new TooLarge("deck", "this deck's slides are too large to save");
  const keptCount = content.slides.filter((s) => s && typeof s === "object" && s.original && typeof s.original === "object").length;
  // 012 (research R9): the template layouts the slides use, and who chose them (counts only).
  const layouts = {};
  const chosenBy = { ai: 0, person: 0 };
  for (const s of content.slides) {
    if (!s || typeof s !== "object" || typeof s.layoutId !== "string" || !s.layoutId || s.layoutId.length > 200) continue;
    layouts[s.layoutId] = (layouts[s.layoutId] || 0) + 1;
    chosenBy[s.layoutBy === "person" ? "person" : "ai"]++;
  }
  const layoutCounts = Object.keys(layouts).length ? { layouts, chosenBy } : null;
  return { json, size, slideCount: content.slides.length, keptCount, layoutCounts, templateId: content.templateId, title: content.title, refs: [...refs.values()] };
}

/** Total deck size check (content + its pictures ≤ deck limit). */
function checkTotalSize(contentSize, pictureBytes, limits) {
  if (contentSize + pictureBytes > limits.deckMaxBytes) {
    throw new TooLarge("deck", `this deck is larger than ${Math.round(limits.deckMaxBytes / 1048576)} MB with its pictures`);
  }
}

const compress = (json) => zlib.gzipSync(Buffer.from(json, "utf8"));
const decompress = (buf) => JSON.parse(zlib.gunzipSync(Buffer.from(buf)).toString("utf8"));

/** Hashes of the pictures a stored content references. */
const contentShas = (content) => [...new Set(Object.values(content.assetRefs || {}).map((r) => r.sha256))];

module.exports = { validateContent, checkTotalSize, cleanTitle, compress, decompress, contentShas, Invalid, TooLarge, MEDIA_TYPES };
