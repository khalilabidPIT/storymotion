/**
 * Typed calls to the admin API (004-admin, contracts/http-api.md). The server enforces
 * the admin role on every route; the UI hiding the entry point is a convenience only.
 */
import { apiFetch } from "../auth/api.ts";

export type PersonRef = { id: string; displayName: string; email: string };
export type PersonRow = PersonRef & {
  role: "user" | "admin";
  status: "active" | "disabled";
  firstSignInAt: string;
  lastSignInAt: string | null;
  lastSeenAt: string | null;
  presentations: number;
};
export type FigureKey =
  | "active_people" | "sign_ins" | "generated" | "generation_failures" | "failure_rate"
  | "ai_failures" | "created" | "exported" | "deleted" | "restored"
  | "sign_ins_refused" | "access_denied";
export type Figure = { key: FigureKey; value: number | null; previous: number | null; daily: (number | null)[] };
export type Stats = { days: number; timeZone: string; start: string; end: string; dayStarts: string[]; figures: Figure[] };
/** Decks tab: generated decks, slides and the estimated time saved. */
export type DeckFigureKey =
  | "hours_saved" | "decks_generated" | "slides_generated" | "slides_per_deck" | "generation_seconds"
  | "people_generating" | "slides_kept" | "decks_imported" | "pptx_exports";
export type DeckFigure = { key: DeckFigureKey; value: number | null; previous: number | null; daily: (number | null)[] };
/**
 * `slot` is the template's colour (0–4), the same in every chart and period: the five templates
 * most used so far each keep one; null for any other template, drawn in grey.
 */
export type DeckTemplateRow = { id: string | null; name: string; decks: number; slides: number; previousDecks: number; slot: number | null; other?: true };
/** Slides generated per day for one colour group: a coloured template, or key "other" for the rest. */
export type DeckSeries = { key: string; slot: number | null; templateId: string | null; name: string; slides: number; daily: number[] };
export type DeckPersonRow = {
  id: string;
  displayName: string;
  email: string | null;
  decks: number;
  slides: number;
  hoursSaved: number;
  byTemplate: { key: string; slot: number | null; slides: number }[];
};
export type DeckStats = {
  days: number;
  timeZone: string;
  start: string;
  end: string;
  dayStarts: string[];
  minutesPerSlide: number;
  figures: DeckFigure[];
  templates: DeckTemplateRow[];
  series: DeckSeries[];
  people: DeckPersonRow[];
  allTime: { decks: number; slides: number; hoursSaved: number; since: string | null };
};
export type ActivityItem = { at: string; type: string; outcome: "ok" | "refused"; reason?: string };
export type Labelled = { label: string };
export type PersonAction = "disable" | "enable" | "promote" | "demote";
/** Template changes in the trail (005-admin-templates, research R11). */
export type TemplateAction =
  | "template_create" | "template_save" | "template_guide" | "template_publish" | "template_discard"
  | "template_unpublish" | "template_republish" | "template_replace_source" | "builtin_hide" | "builtin_show"
  | "builtin_guide_edit" | "builtin_guide_reset";
export type PersonTrailEntry = {
  id: number;
  subject?: "person";
  at: string;
  action: PersonAction;
  admin: PersonRef | Labelled;
  target: PersonRef | Labelled;
  outcome: "ok" | "refused";
  refusal?: "self" | "last_admin" | "forbidden";
  note?: string;
};
export type TemplateTrailEntry = {
  id: number;
  subject: "template";
  at: string;
  action: TemplateAction;
  admin: PersonRef | Labelled;
  target: { id: string; name: string };
  outcome: "ok" | "refused";
  refusal?: "last_template" | "conflict" | "forbidden";
  version?: number;
};
export type AdminAction = PersonTrailEntry | TemplateTrailEntry;
export type PersonDetail = {
  person: PersonRow;
  generated: number;
  days: number;
  recent: ActivityItem[];
  isSelf: boolean;
  isLastActiveAdmin: boolean;
};
export type PeoplePage = { people: PersonRow[]; total: number; page: number; pageSize: number };

/** An admin API refusal with its code (e.g. "self", "last_admin", "forbidden"). */
export class AdminApiError extends Error {
  // Plain fields (no constructor parameter properties): node --test strips types only.
  code: string;
  status: number;
  /** On a 409 conflict (005 templates): the latest version, to offer to load. */
  latest?: unknown;
  constructor(code: string, status: number, message?: string) {
    super(message || code);
    this.name = "AdminApiError";
    this.code = code;
    this.status = status;
  }
}

export async function parse<T>(res: Response): Promise<T> {
  if (res.ok) return (await res.json()) as T;
  const body = (await res.json().catch(() => ({}))) as { error?: string; message?: string; latest?: unknown };
  const err = new AdminApiError(body.error || `http_${res.status}`, res.status, body.message);
  if (body.latest !== undefined) err.latest = body.latest;
  throw err;
}

export async function adminGet<T>(path: string): Promise<T> {
  return parse<T>(await apiFetch(path));
}

export async function adminPost<T>(path: string, body: unknown): Promise<T> {
  return parse<T>(await apiFetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
}

const qs = (params: Record<string, string | number | undefined | null>) => {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") s.set(k, String(v));
  const text = s.toString();
  return text ? `?${text}` : "";
};

export const adminApi = {
  stats: (days: number) => adminGet<Stats>(`/api/admin/stats${qs({ days })}`),
  deckStats: (days: number, minutesPerSlide: number) => adminGet<DeckStats>(`/api/admin/deck-stats${qs({ days, minutesPerSlide })}`),
  people: (p: { q?: string; role?: string; status?: string; sort?: string; page?: number }) => adminGet<PeoplePage>(`/api/admin/people${qs(p)}`),
  person: (id: string, days?: number) => adminGet<PersonDetail>(`/api/admin/people/${encodeURIComponent(id)}${qs({ days })}`),
  setStatus: (id: string, status: PersonRow["status"], reason?: string) =>
    adminPost<{ person: PersonRow; unchanged?: true }>(`/api/admin/people/${encodeURIComponent(id)}/status`, { status, reason }),
  setRole: (id: string, role: PersonRow["role"], reason?: string) =>
    adminPost<{ person: PersonRow; unchanged?: true }>(`/api/admin/people/${encodeURIComponent(id)}/role`, { role, reason }),
  /** `before` / `next` are opaque cursors (005-admin-templates). */
  actions: (p: { subject?: "person" | "template"; admin?: string; target?: string; action?: string; before?: string | null; limit?: number }) =>
    adminGet<{ actions: AdminAction[]; next: string | null }>(`/api/admin/actions${qs(p)}`),
};

/** Session-scoped preference, safe when storage is unavailable. */
export function remember(key: string, value?: string): string | null {
  try {
    if (value === undefined) return sessionStorage.getItem(key);
    sessionStorage.setItem(key, value);
  } catch {
    /* private mode or blocked storage */
  }
  return value ?? null;
}

/** "3 minutes ago", "yesterday", "never". */
export function relativeWhen(iso: string | null, now = Date.now()): string {
  if (!iso) return "never";
  const s = Math.round((now - Date.parse(iso)) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  const d = Math.floor(s / 86400);
  if (d === 1) return "yesterday";
  if (d < 30) return `${d} days ago`;
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

export const isPerson = (x: PersonRef | Labelled): x is PersonRef => "id" in x;
