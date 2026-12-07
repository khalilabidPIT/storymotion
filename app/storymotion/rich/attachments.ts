/**
 * Images pasted / dropped into the AI chat: screenshots that explain an edit, or
 * pictures to place on the slide (photos, logos; SVG is turned into a PNG). They are
 * scaled down in the browser (Claude reads images at ≤ ~1568 px anyway) so a 4K
 * screenshot does not become a multi-megabyte request.
 */
export interface ChatImage {
  /** data: URL, for the thumbnail. */
  url: string;
  mediaType: "image/png" | "image/jpeg";
  /** base64 without the data: prefix, for the sidecar. */
  data: string;
  /** Asset id the slide shows it under if the AI places it (a photo to add); the same image gets the same id. */
  id: string;
}

/** A short content hash (FNV-1a, two seeds) for asset ids. */
export function chatImageId(data: string): string {
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ data.length;
  for (let i = 0; i < data.length; i++) {
    const c = data.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x5bd1e995);
  }
  return `chat-${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`;
}

export const MAX_CHAT_IMAGES = 4;
const MAX_EDGE = 1600;
/** Above this a PNG is re-encoded as JPEG (photos / gradients compress badly as PNG). */
const MAX_PNG_BYTES = 1.5 * 1024 * 1024;

export async function readChatImage(file: Blob): Promise<ChatImage> {
  if (!isImageFile(file)) throw new Error("Only images can be attached.");
  const source = isSvg(file) ? await decodeSvg(file) : await createImageBitmap(file);
  // An SVG is drawn at full size (it is sharp at any size); a bitmap is only scaled down.
  const { width, height } = source;
  const scale = isSvg(file) ? MAX_EDGE / Math.max(width, height) : Math.min(1, MAX_EDGE / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("This browser cannot read images.");
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  if ("close" in source) source.close();
  // Transparency is kept (a logo to place on a slide keeps its shape on any background): PNG.
  // An opaque picture too big as PNG (a photo) becomes a JPEG.
  let url = canvas.toDataURL("image/png");
  let mediaType: ChatImage["mediaType"] = "image/png";
  if (url.length * 0.75 > MAX_PNG_BYTES && !hasTransparency(ctx, canvas.width, canvas.height)) {
    url = canvas.toDataURL("image/jpeg", 0.88);
    mediaType = "image/jpeg";
  }
  const data = url.slice(url.indexOf(",") + 1);
  return { url, mediaType, data, id: chatImageId(data) };
}

const isSvg = (file: Blob) => file.type === "image/svg+xml" || (!file.type && /\.svg$/i.test((file as File).name ?? ""));
/** An image, by its type (or an SVG by its name: some systems give .svg files no type). */
const isImageFile = (file: Blob) => file.type.startsWith("image/") || isSvg(file);

function hasTransparency(ctx: CanvasRenderingContext2D, w: number, h: number): boolean {
  const px = ctx.getImageData(0, 0, w, h).data;
  for (let i = 3; i < px.length; i += 4) if (px[i] < 250) return true;
  return false;
}

/**
 * An SVG as something a canvas can draw. createImageBitmap cannot decode SVG, an <img>
 * can. An SVG without width / height takes its size from the viewBox (else 1024 × 1024).
 */
async function decodeSvg(file: Blob): Promise<HTMLImageElement> {
  let text = await file.text();
  const root = /<svg(?=[\s>])[^>]*>/i.exec(text);
  if (!root) throw new Error("This SVG could not be read.");
  const tag = root[0];
  const attr = (name: string) => new RegExp(`\\s${name}\\s*=\\s*["']\\s*([\\d.]+)(px)?\\s*["']`, "i").exec(tag);
  if (!attr("width") || !attr("height")) {
    const box = /\sviewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(tag);
    const [w, h] = box ? [Number(box[1]), Number(box[2])] : [1024, 1024];
    const sized = tag
      .replace(/\s(width|height)\s*=\s*["'][^"']*["']/gi, "")
      .replace(/^<svg/i,`<svg width="${w}" height="${h}"`);
    text = text.replace(tag, sized);
  }
  const url = URL.createObjectURL(new Blob([text], { type: "image/svg+xml" }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode().catch(() => {
      throw new Error("This SVG could not be read.");
    });
    if (!img.naturalWidth || !img.naturalHeight) throw new Error("This SVG has no size.");
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** The image files in a paste or drop (screenshots arrive as clipboard "files"). */
export function imageFiles(data: DataTransfer | null): File[] {
  if (!data) return [];
  const files = Array.from(data.files).filter(isImageFile);
  if (files.length) return files;
  return Array.from(data.items)
    .filter((i) => i.kind === "file" && i.type.startsWith("image/"))
    .map((i) => i.getAsFile())
    .filter((f): f is File => !!f);
}
