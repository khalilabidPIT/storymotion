/**
 * Shared fixtures for 002-workspace tests (not a *.test file).
 */
import crypto from "node:crypto";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const content = require("../../../../server/decks/content.cjs");

export const T0 = "2026-11-11T10:00:00.000Z";
export const at = (minutes: number) => new Date(Date.parse(T0) + minutes * 60000).toISOString();

/** A tiny valid PNG-ish payload and its hash (the server only checks type, size and hash). */
export function picture(seed = "a") {
  const bytes = Buffer.from(`picture-${seed}`);
  return { bytes, sha256: crypto.createHash("sha256").update(bytes).digest("hex"), mediaType: "image/png", size: bytes.length };
}

/** Deck content as the client sends it (pictures as assetRefs). */
export function deckContent(title = "Quarterly review", slides = 3, pictures: ReturnType<typeof picture>[] = []) {
  return {
    title,
    templateId: "executive",
    slides: Array.from({ length: slides }, (_, i) => ({
      id: `s${i + 1}`,
      title: `Slide ${i + 1}`,
      status: "ready",
      html: `<section><h1>${title} ${i + 1}</h1>${pictures.map((_, j) => `<img data-ipx-asset="p${j}">`).join("")}</section>`,
    })),
    ...(pictures.length
      ? { assetRefs: Object.fromEntries(pictures.map((p, j) => [`p${j}`, { sha256: p.sha256, mediaType: p.mediaType, size: p.size }])) }
      : {}),
  };
}

export const LIMITS = { maxSlides: 200, contentMaxBytes: 20 * 1048576, deckMaxBytes: 200 * 1048576, assetMaxBytes: 25 * 1048576 };

/** Arguments for store.decks.create / save from client content. */
export function stored(c: any) {
  const v = content.validateContent(c, LIMITS);
  return { content: content.compress(v.json), contentSize: v.size, slideCount: v.slideCount, templateId: v.templateId, title: v.title };
}

export function makeUser(store: any, name: string) {
  return store.users.createFromIdentity({
    provider: "local",
    identity: { subject: `local:${name}`, displayName: name, email: `${name}@storymotion.local` },
    role: "user",
    at: T0,
  });
}
