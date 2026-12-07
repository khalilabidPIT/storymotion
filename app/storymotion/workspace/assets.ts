/**
 * Pictures between the editor and the server (002-workspace, research R1/R2).
 * In memory a deck keeps pictures as data: URLs (`RichDeck.assets`); on the wire and on the
 * server they are separate blobs named by SHA-256, referenced from `assetRefs`.
 */
import type { RichDeck } from "../rich/shell.ts";
import type { AssetRef, DeckContent } from "./api.ts";

export interface Picture {
  bytes: Uint8Array;
  mediaType: string;
}

const DATA_URL = /^data:([^;,]+)(;base64)?,(.*)$/s;

export function dataUrlToBytes(url: string): Picture | null {
  const m = DATA_URL.exec(url);
  if (!m) return null;
  const [, mediaType, base64, data] = m;
  if (base64) {
    const bin = atob(data);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return { bytes, mediaType };
  }
  return { bytes: new TextEncoder().encode(decodeURIComponent(data)), mediaType };
}

export function bytesToDataUrl(bytes: Uint8Array, mediaType: string): string {
  let bin = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return `data:${mediaType};base64,${btoa(bin)}`;
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Hash cache: hashing the same data URL on every autosave would be wasteful. */
const hashCache = new Map<string, { sha256: string; picture: Picture }>();

async function describe(url: string): Promise<{ sha256: string; picture: Picture } | null> {
  const hit = hashCache.get(url);
  if (hit) return hit;
  const picture = dataUrlToBytes(url);
  if (!picture) return null;
  const entry = { sha256: await sha256Hex(picture.bytes), picture };
  if (hashCache.size > 500) hashCache.clear();
  hashCache.set(url, entry);
  return entry;
}

/**
 * Deck → wire form: content with `assetRefs`, plus the pictures by hash (to upload the
 * ones the server does not have yet).
 */
export async function toWire(deck: RichDeck): Promise<{ content: DeckContent; pictures: Map<string, Picture> }> {
  const { assets, ...rest } = deck;
  const pictures = new Map<string, Picture>();
  const assetRefs: Record<string, AssetRef> = {};
  for (const [id, url] of Object.entries(assets ?? {})) {
    const d = await describe(url);
    if (!d) continue;
    assetRefs[id] = { sha256: d.sha256, mediaType: d.picture.mediaType, size: d.picture.bytes.length };
    pictures.set(d.sha256, d.picture);
  }
  // Slides still generating can never arrive after a reload: store them as interrupted.
  const slides = rest.slides.map((s) => (s.status === "pending" ? { ...s, status: "error" as const, error: "Interrupted" } : s));
  return { content: { ...rest, slides, ...(Object.keys(assetRefs).length ? { assetRefs } : {}) }, pictures };
}

/** Wire form → deck: pictures fetched (once per hash) and turned back into data URLs. */
export async function fromWire(content: DeckContent, fetchPicture: (sha256: string) => Promise<Picture>): Promise<RichDeck> {
  const { assetRefs, ...rest } = content;
  const bySha = new Map<string, Promise<string | null>>();
  const assets: Record<string, string> = {};
  await Promise.all(
    Object.entries(assetRefs ?? {}).map(async ([id, ref]) => {
      if (!bySha.has(ref.sha256)) {
        bySha.set(
          ref.sha256,
          fetchPicture(ref.sha256)
            .then((p) => {
              const url = bytesToDataUrl(p.bytes, p.mediaType || ref.mediaType);
              hashCache.set(url, { sha256: ref.sha256, picture: p });
              return url;
            })
            .catch(() => null), // a missing picture must not stop the deck from opening
        );
      }
      const url = await bySha.get(ref.sha256)!;
      if (url) assets[id] = url;
    }),
  );
  return { ...(rest as RichDeck), ...(Object.keys(assets).length ? { assets } : {}) };
}
