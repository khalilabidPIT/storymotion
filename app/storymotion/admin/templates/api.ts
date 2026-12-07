/**
 * Typed calls to the template API (005-admin-templates, contracts/http-api.md). The server
 * enforces the admin role on every admin route; hiding the Templates tab is a convenience.
 */
import { apiFetch } from "../../auth/api.ts";
import { AdminApiError, adminGet, adminPost, parse, type Labelled, type PersonRef } from "../api.ts";

export type Palette = { bg: string; fg: string; accent: string; accent2: string };
export type FontNames = { display: string; body: string; mono: string };
export type LogoPlacement = "title_closing" | "corner" | "none";
export type Audience = "executive" | "commercial" | "technical" | "mixed";
export type SourceKind = "pptx" | "storymotion_html" | "html";
export type Guessable = "palette" | "fonts" | "name" | "context";

/** A template's look as admins edit it: pictures by SHA-256; `urls` maps each to a URL. */
export type TemplateLook = {
  name: string;
  description: string;
  context: Audience;
  palette: Palette;
  fonts: FontNames;
  substitutes?: Partial<Record<keyof FontNames, string>>;
  logo: { sha256: string; mediaType: string; placement: LogoPlacement } | null;
  previews: string[];
};

export type DraftAnalysis = {
  sourceKind: SourceKind;
  guessed: Guessable[];
  candidates: { previews: string[]; logos: string[] };
  notes: string[];
  slideCount: number;
};

/** 012: the content kinds a layout suits. */
export const LAYOUT_KINDS = ["opening", "agenda", "chapter", "statement", "text", "comparison", "figures", "timeline", "people", "closing", "other"] as const;
export type LayoutKind = (typeof LAYOUT_KINDS)[number];
export type LayoutArea = { kind: "title" | "text" | "picture" | "figure" | "decoration"; x: number; y: number; w: number; h: number };

/** 012: one entry of a template's layout library, as admins see it. */
export type LibraryEntry = {
  id: string;
  name: string;
  purpose: string;
  kinds: LayoutKind[];
  visible: boolean;
  hiddenReason?: string;
  from: { slide: number } | { layout: string };
  theme?: string;
  areas: LayoutArea[];
  arrangement: string;
  chart?: string;
  preview: { fullUrl?: string; plainUrl?: string };
};

export type LayoutLibrary = {
  source: { sha256: string; slides: number; layouts: number } | null;
  built: { at: string; renderer: boolean; ai: boolean; leftOut: number } | null;
  entries: LibraryEntry[];
};

export type LayoutsStatus = "none" | "building" | "ready" | "failed";

/** What PUT …/draft takes for a library edit: every entry once, in the wanted order. */
export type LayoutEdit = Pick<LibraryEntry, "id" | "name" | "purpose" | "kinds" | "visible">;

export type DraftView = TemplateLook & {
  urls: Record<string, string>;
  revision: number;
  guide: string;
  guideStatus: "none" | "ready" | "failed";
  layouts: LayoutLibrary | null;
  layoutsStatus: LayoutsStatus;
  analysis: DraftAnalysis;
  updatedBy: PersonRef | Labelled;
  updatedAt: string;
};

export type AdminTemplate = {
  id: string;
  status: "draft" | "published" | "unpublished";
  publishedVersion: number | null;
  firstPublishedAt: string | null;
  createdBy: PersonRef | Labelled;
  createdAt: string;
  updatedAt: string;
  published: (TemplateLook & { urls: Record<string, string>; guide: string; layouts: LayoutLibrary | null; version: number; publishedAt: string }) | null;
  draft: DraftView | null;
  source: { fileName: string; size: number; mediaType: string } | null;
};

/** What every signed-in person may see about a template. */
export type PublicTemplate = {
  id: string;
  builtin: boolean;
  version: number | null;
  name: string;
  description: string;
  context: Audience;
  palette: Palette;
  fonts: FontNames & { href: string };
  logo: { url: string; placement: LogoPlacement } | null;
  previews: string[];
  /** 012: a library's visible layouts (from the version route). */
  layouts?: PublicLayout[];
};

/** 012: a layout as everyone may see it (never its arrangement or the example's text). */
export type PublicLayout = { id: string; name: string; purpose: string; kinds: LayoutKind[]; theme?: string; areas: LayoutArea[]; preview: string | null };

export type BuiltinTemplateRow = PublicTemplate & { hidden: boolean };

export const LIMITS = { fileBytes: 50 * 1024 * 1024, pictureBytes: 5 * 1024 * 1024, logoBytes: 500 * 1024, name: 60, description: 400, guide: 14000, previews: 6 };

/** A built-in template's style guide (009): the admin's text, or the file's when `custom` is false. */
export type BuiltinGuide = { id: string; guide: string; custom: boolean };

/** 012 (research R9): the layouts generated decks used, for one template. */
export interface LayoutUsage {
  decks: number;
  chosenBy: { ai: number; person: number };
  layouts: Array<{ id: string; count: number }>;
}

const base = (id: string) => `/api/admin/templates/${encodeURIComponent(id)}`;

async function send<T>(path: string, method: string, body?: unknown): Promise<T> {
  return parse<T>(await apiFetch(path, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) }));
}

async function sendRaw<T>(path: string, file: Blob, headers: Record<string, string>): Promise<T> {
  return parse<T>(await apiFetch(path, { method: "POST", headers: { "content-type": file.type || "application/octet-stream", ...headers }, body: file }));
}

/** Read an NDJSON stream line by line (like the deck generator). */
async function readNdjson(res: Response, onEvent: (event: Record<string, unknown>) => void): Promise<void> {
  if (!res.ok || !res.body) {
    await parse(res);
    return;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      try {
        onEvent(JSON.parse(line));
      } catch {
        /* a broken line is skipped */
      }
    }
  }
  if (buf.trim()) {
    try {
      onEvent(JSON.parse(buf));
    } catch {
      /* ignore */
    }
  }
}

export const templatesApi = {
  list: () => adminGet<{ uploaded: AdminTemplate[]; builtin: BuiltinTemplateRow[] }>("/api/admin/templates"),
  upload: (file: File) => sendRaw<{ template: AdminTemplate }>("/api/admin/templates", file, { "X-File-Name": encodeURIComponent(file.name) }),
  get: (id: string) => adminGet<{ template: AdminTemplate }>(base(id)),
  saveDraft: (id: string, baseRevision: number, look: TemplateLook, guide: string, layouts?: LayoutEdit[]) =>
    send<{ template: AdminTemplate }>(`${base(id)}/draft`, "PUT", { baseRevision, look, guide, ...(layouts ? { layouts } : {}) }),
  /** 012: build (or rebuild) the draft's layout library from the template's PowerPoint, in the background. */
  /** 012: how often generated decks used each layout (counts only). */
  layoutUsage: (id: string) => adminGet<LayoutUsage>(`${base(id)}/layout-usage`),
  buildLayouts: (id: string, baseRevision: number) => adminPost<{ template: AdminTemplate }>(`${base(id)}/draft/layouts`, { baseRevision }),
  draftGuide: (id: string, baseRevision: number) => adminPost<{ template: AdminTemplate }>(`${base(id)}/draft/guide`, { baseRevision }),
  /** "Try it with AI": 3 sample slides streamed in the draft's look (nothing saved). */
  async streamSample(id: string, componentGuide: string, onEvent: (event: Record<string, unknown>) => void, signal?: AbortSignal, layoutId?: string): Promise<void> {
    const res = await apiFetch(`${base(id)}/draft/sample`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ guide: componentGuide, ...(layoutId ? { layoutId } : {}) }), signal });
    await readNdjson(res, onEvent);
  },
  addPicture: (id: string, file: Blob, role: "preview" | "logo") =>
    sendRaw<{ sha256: string; url: string; template: AdminTemplate }>(`${base(id)}/draft/pictures`, file, { "X-Picture-Role": role }),
  captureSamplePreviews: (id: string, html: string) => adminPost<{ previews: Array<{ sha256: string; url: string }>; template: AdminTemplate }>(`${base(id)}/draft/sample-previews`, { html }),
  replaceSource: (id: string, file: File, baseRevision: number) =>
    sendRaw<{ template: AdminTemplate }>(`${base(id)}/draft/source`, file, { "X-File-Name": encodeURIComponent(file.name), "X-Base-Revision": String(baseRevision) }),
  publish: (id: string, baseRevision: number, confirmLayouts = false) => adminPost<{ template: AdminTemplate }>(`${base(id)}/publish`, { baseRevision, ...(confirmLayouts ? { confirmLayouts: true } : {}) }),
  discard: (id: string, baseRevision: number) => send<{ template: AdminTemplate }>(`${base(id)}/draft`, "DELETE", { baseRevision }),
  unpublish: (id: string) => adminPost<{ template: AdminTemplate }>(`${base(id)}/unpublish`, {}),
  republish: (id: string) => adminPost<{ template: AdminTemplate }>(`${base(id)}/republish`, {}),
  setBuiltinHidden: (id: string, hidden: boolean) => adminPost<{ builtin: BuiltinTemplateRow[] }>(`/api/admin/templates/builtin/${encodeURIComponent(id)}/visibility`, { hidden }),
  builtinGuide: (id: string) => adminGet<BuiltinGuide>(`${base(id)}/builtin-guide`),
  /** `null` restores the guide that ships with StoryMotion. */
  setBuiltinGuide: (id: string, guide: string | null) => send<BuiltinGuide>(`${base(id)}/builtin-guide`, "PUT", { guide }),
  sourceUrl: (id: string) => `${base(id)}/source`,
};

/** The editable part of a draft (what PUT …/draft takes). */
export const lookOf = (d: TemplateLook): TemplateLook => ({
  name: d.name,
  description: d.description,
  context: d.context,
  palette: { ...d.palette },
  fonts: { ...d.fonts },
  ...(d.substitutes ? { substitutes: { ...d.substitutes } } : {}),
  logo: d.logo ? { ...d.logo } : null,
  previews: [...d.previews],
});

export { AdminApiError };
