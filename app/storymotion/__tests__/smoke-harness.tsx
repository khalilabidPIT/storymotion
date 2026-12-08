/**
 * Smoke-test render harness (NOT a *.test file — bundled + executed by smoke.test.ts).
 *
 * These functions render the real components to static HTML via react-dom/server.
 * The point is to actually EXECUTE each component function once, so bugs that only
 * surface at render time — a missing hook import, a bad prop access, a broken
 * archetype — throw here instead of black-screening the user. (react-dom/server
 * runs the component body and hook *calls*; effects are no-ops, which is fine.)
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { RichDeck } from "../rich/shell.ts";
import { StoryMotionApp } from "../StoryMotionApp.tsx";
import { StoryMotionWizard } from "../wizard/StoryMotionWizard.tsx";
import { AuthGate } from "../auth/AuthGate.tsx";
import { AccessLogDialog } from "../auth/AccessLogDialog.tsx";
import { SaveStatus, SyncBanner } from "../workspace/SaveStatus.tsx";
import type { SyncState } from "../workspace/sync.ts";
import { MyPresentations } from "../workspace/MyPresentations.tsx";
import { DeckMenu, DeleteDialog, RenameDialog, Toast } from "../workspace/DeckActions.tsx";
import { RecentlyDeleted } from "../workspace/RecentlyDeleted.tsx";
import { Dashboard } from "../workspace/Dashboard.tsx";
import { HistoryPanel } from "../workspace/HistoryPanel.tsx";
import { AdminConsole } from "../admin/AdminConsole.tsx";
import { People } from "../admin/People.tsx";
import { ConfirmChange } from "../admin/PersonPanel.tsx";
import { Overview } from "../admin/Overview.tsx";
import { DeckStatsView } from "../admin/DeckStats.tsx";
import { PersonActivity } from "../admin/PersonActivity.tsx";
import { ActivityTrail } from "../admin/ActivityTrail.tsx";
import { TemplatesList } from "../admin/templates/TemplatesList.tsx";
import { TemplateEditor } from "../admin/templates/TemplateEditor.tsx";
import type { AdminTemplate, BuiltinTemplateRow } from "../admin/templates/api.ts";

/** A rich deck in mid-generation: one ready, one pending, one failed slide. */
export function sampleRichDeck(): RichDeck {
  return {
    title: "Smoke deck",
    templateId: "commercial",
    brand: { font: "Inter" },
    source: { kind: "story", story: "A smoke-test story about migration tooling." },
    slides: [
      { id: "s1", title: "Opening", chapter: "INTRO", status: "ready", html: '<h1 class="title" data-reveal>Hello <span class="grad">world</span></h1><figure class="shot"><img data-ipx-asset="k-image25" alt="pipeline"></figure>', figures: [{ id: "k-image25", name: "image25.png", share: 0.79 }], review: ["Missing: input_dir → pre_importer."] },
      { id: "s2", title: "Results", chapter: "PROOF", status: "pending", brief: "- 80% faster" },
      { id: "s3", title: "Ask", chapter: "ASK", status: "error", error: "timed out", brief: "- approve the pilot" },
    ],
    assets: { "k-image25": "data:image/png;base64,iVBORw0KGgo=" },
    specs: {
      "k-image25": {
        containers: [],
        nodes: [{ id: "input_dir", label: "InputDir", kind: "folder", container: null }, { id: "pre_importer", label: "pre-importer", kind: "box", container: null }],
        edges: [{ from: "input_dir", to: "pre_importer", style: "solid", arrow: "end", label: null }],
        unclear: [],
      },
    },
  };
}

/** Render the rich editor (topbar + screens rail + stage + AI chat panel). */
export function renderEditor(): string {
  return renderToStaticMarkup(createElement(StoryMotionApp, { initialDeck: sampleRichDeck(), initialMode: "editor" }));
}

/** Render the home / landing page. */
export function renderHome(): string {
  return renderToStaticMarkup(createElement(StoryMotionApp, { initialDeck: null, initialMode: "home" }));
}

/** Render the wizard's first (template) step — the exact site of the black-screen bug. */
export function renderWizard(): string {
  return renderToStaticMarkup(createElement(StoryMotionWizard, { onRich: () => {}, onCancel: () => {} }));
}

const SAMPLE_PROVIDERS = {
  provider: { id: "local", kind: "picker" as const, label: "Local development sign-in" },
  accounts: [
    { id: "dev-user", displayName: "Dana Developer", email: "dana.user@storymotion.local", role: "user" as const },
    { id: "dev-admin", displayName: "Alex Admin", email: "alex.admin@storymotion.local", role: "admin" as const },
  ],
};
const DANA = { id: "u-dana", displayName: "Dana Developer", email: "dana.user@storymotion.local", role: "user" as const };

/** Signed out: only the sign-in screen (no app). */
export function renderSignedOut(): string {
  return renderToStaticMarkup(
    createElement(AuthGate, { initialState: "signedOut", initialProviders: SAMPLE_PROVIDERS }, createElement(StoryMotionApp, { initialDeck: null, initialMode: "home" })),
  );
}

/** Signed in: the app with the person shown. */
export function renderSignedIn(): string {
  return renderToStaticMarkup(
    createElement(AuthGate, { initialState: { user: DANA }, initialProviders: SAMPLE_PROVIDERS }, createElement(StoryMotionApp, { initialDeck: null, initialMode: "home" })),
  );
}

/** Session expired while editing: the editor stays, with the sign-in overlay on top. */
export function renderExpired(): string {
  return renderToStaticMarkup(
    createElement(AuthGate, { initialState: { user: DANA, expired: true }, initialProviders: SAMPLE_PROVIDERS }, createElement(StoryMotionApp, { initialDeck: sampleRichDeck(), initialMode: "editor" })),
  );
}

const ALEX = { id: "u-alex", displayName: "Alex Admin", email: "alex.admin@storymotion.local", role: "admin" as const };

/** Signed in as an admin: the user menu offers the access log. */
export function renderAdmin(): string {
  return renderToStaticMarkup(
    createElement(AuthGate, { initialState: { user: ALEX }, initialProviders: SAMPLE_PROVIDERS }, createElement(StoryMotionApp, { initialDeck: null, initialMode: "home" })),
  );
}

/** The access log dialog with two events. */
export function renderAccessLog(): string {
  return renderToStaticMarkup(
    createElement(AccessLogDialog, {
      onClose: () => {},
      initialEvents: [
        { id: 2, at: "2026-11-11T10:01:00.000Z", type: "access_denied", user: DANA, actor: null, capability: "GET /api/admin/access-events", outcome: "refused", reason: "forbidden" },
        { id: 1, at: "2026-11-11T10:00:00.000Z", type: "sign_in", user: DANA, actor: null, capability: "POST /api/auth/local/sign-in", outcome: "ok", reason: null },
      ],
    }),
  );
}

/** Every save status plus the blocking banners (002-workspace FR-003, FR-006, FR-007). */
export function renderSaveStates(): string {
  const base: SyncState = { status: "idle", dirty: false, savedAt: Date.UTC(2026, 10, 11, 14, 2), warning: null };
  const states: SyncState[] = [
    { ...base, status: "saving", dirty: true },
    { ...base, status: "saved" },
    { ...base, status: "retrying", dirty: true },
    { ...base, status: "conflict", dirty: true, conflictRevision: 4 },
    { ...base, status: "deleted", dirty: true },
    { ...base, status: "unavailable", dirty: true },
    { ...base, status: "saved", warning: "A picture is too large to keep in your account (max 25 MB). It stays in this browser only." },
  ];
  const noop = () => {};
  return states
    .map((st) =>
      renderToStaticMarkup(
        createElement("div", { "data-status": st.status }, createElement(SaveStatus, { state: st }), createElement(SyncBanner, { state: st, onReloadLatest: noop, onKeepMine: noop, onRestore: noop })),
      ),
    )
    .join("");
}

/** "My presentations": two cards (thumbnail + placeholder), empty state, error (002-workspace US2). */
export function renderMyPresentations(): string {
  const now = Date.parse("2026-11-11T12:00:00Z");
  const deck = (id: string, title: string, thumbnail: boolean, updatedAt: string, slideCount: number) => ({
    id, title, thumbnail, updatedAt, slideCount, templateId: "executive", createdAt: updatedAt, deletedAt: null, revision: 3,
  });
  const noop = () => {};
  const list = renderToStaticMarkup(
    createElement(MyPresentations, {
      decks: [deck("d1", "Customer pitch", true, "2026-11-11T11:55:00Z", 12), deck("d2", "Budget 2027", false, "2026-11-10T09:00:00Z", 1)],
      openDeckId: "d1",
      onOpen: noop,
      onNewStory: noop,
      onImport: noop,
      now,
    }),
  );
  const empty = renderToStaticMarkup(createElement(MyPresentations, { decks: [], onOpen: noop, onNewStory: noop, onImport: noop }));
  const failed = renderToStaticMarkup(createElement(MyPresentations, { decks: null, error: "Could not load your presentations.", onOpen: noop, onNewStory: noop, onImport: noop }));
  return [list, empty, failed].join("");
}

/** Signed in with no screen asked for: where a person lands after sign-in. */
export function renderLanding(): string {
  return renderToStaticMarkup(
    createElement(AuthGate, { initialState: { user: DANA }, initialProviders: SAMPLE_PROVIDERS }, createElement(StoryMotionApp, { initialDeck: null })),
  );
}

/** The signed-in person's dashboard, holding their presentations. */
export function renderDashboard(): string {
  const now = Date.parse("2026-11-11T12:00:00Z");
  const deck = (id: string, title: string, updatedAt: string, slideCount: number) => ({
    id, title, thumbnail: false, updatedAt, slideCount, templateId: "executive", createdAt: updatedAt, deletedAt: null, revision: 1,
  });
  const decks = [deck("d1", "Customer pitch", "2026-11-11T11:55:00Z", 12), deck("d2", "Budget 2027", "2026-11-10T09:00:00Z", 1)];
  const noop = () => {};
  return renderToStaticMarkup(
    createElement(
      AuthGate,
      { initialState: { user: DANA }, initialProviders: SAMPLE_PROVIDERS },
      createElement(
        Dashboard,
        { decks, onHome: noop, onNewStory: noop, onImportPptx: noop, onImportHtml: noop, now },
        createElement(MyPresentations, { decks, onOpen: noop, onNewStory: noop, onImport: noop, now }),
      ),
    ),
  );
}

/** Card menu, rename / delete dialogs, Undo toast and Recently deleted (002-workspace US4). */
export function renderDeckManagement(): string {
  const now = Date.parse("2026-11-11T12:00:00Z");
  const deck = { id: "d1", title: "Customer pitch", thumbnail: false, updatedAt: "2026-11-11T11:00:00Z", slideCount: 4, templateId: "executive", createdAt: "2026-11-01T09:00:00Z", deletedAt: null, revision: 2 };
  const noop = () => {};
  return [
    renderToStaticMarkup(createElement(DeckMenu, { deck, onRename: noop, onDuplicate: noop, onDelete: noop })),
    renderToStaticMarkup(createElement(RenameDialog, { deck, onSave: noop, onClose: noop })),
    renderToStaticMarkup(createElement(DeleteDialog, { deck, trashDays: 30, onConfirm: noop, onClose: noop })),
    renderToStaticMarkup(createElement(Toast, { text: "Deleted “Customer pitch”.", action: "Undo", onAction: noop, onDone: noop })),
    renderToStaticMarkup(
      createElement(RecentlyDeleted, {
        onClose: noop,
        onRestored: noop,
        now,
        initial: { trashDays: 30, decks: [{ ...deck, title: "Old plan", deletedAt: "2026-11-08T12:00:00Z" }] },
      }),
    ),
  ].join("");
}

/** Version history with a preview and the restore action (002-workspace US5). */
export function renderHistory(): string {
  const v = (id: string, cause: any, createdAt: string, title: string, slideCount: number, current = false, detail: any = null) => ({
    id, cause, createdAt, title, slideCount, current, revision: 1, detail,
  });
  const versions = [
    v("v4", "restored", "2026-11-11T14:10:00Z", "Smoke deck", 3, true, { fromVersionId: "v1" }),
    v("v3", "before_restore", "2026-11-11T14:09:00Z", "Smoke deck", 8),
    v("v2", "generated", "2026-11-11T14:00:00Z", "Smoke deck", 8),
    v("v1", "created", "2026-11-11T13:00:00Z", "Smoke deck", 3),
  ];
  return renderToStaticMarkup(
    createElement(HistoryPanel, { deckId: "d1", onRestore: async () => {}, onClose: () => {}, initial: { versions, preview: sampleRichDeck() } }),
  );
}

/** The back-office shell (004-admin) for an admin, on a given tab. */
export function renderAdminConsole(): string {
  return renderToStaticMarkup(
    createElement(
      AuthGate,
      { initialState: { user: ALEX }, initialProviders: SAMPLE_PROVIDERS },
      createElement(AdminConsole, { onExit: () => {}, initialTab: "overview", renderTab: (tab: string) => createElement("p", null, `tab:${tab}`) }),
    ),
  );
}

const ADMIN_NOW = Date.parse("2026-11-12T12:00:00Z");
const personRow = (id: string, displayName: string, email: string, role: "user" | "admin", status: "active" | "disabled", presentations: number, lastSeenAt: string | null) => ({
  id, displayName, email, role, status, presentations, lastSeenAt, firstSignInAt: "2026-11-01T09:00:00Z", lastSignInAt: lastSeenAt,
});

/** The People tab with two people (004-admin US1). */
export function renderAdminPeople(): string {
  const people = [
    personRow("u-alex", "Alex Admin", "alex.admin@storymotion.local", "admin", "active", 0, "2026-11-12T11:58:00Z"),
    personRow("u-dana", "Dana Developer", "dana.user@storymotion.local", "user", "disabled", 3, null),
  ];
  return renderToStaticMarkup(createElement(People, { onError: () => {}, initial: { people, total: 2, page: 1, pageSize: 50 }, now: ADMIN_NOW }));
}

/** The Disable dialog before a reason is typed (004-admin US1). */
export function renderConfirmDisable(): string {
  const dana = personRow("u-dana", "Dana Developer", "dana.user@storymotion.local", "user", "active", 3, null);
  return renderToStaticMarkup(createElement(ConfirmChange, { kind: "disable", person: dana, onConfirm: async () => {}, onClose: () => {} }));
}

/** The Overview with 12 figures over 7 days (004-admin US2). */
export function renderAdminOverview(): string {
  const keys = ["active_people", "sign_ins", "generated", "generation_failures", "failure_rate", "ai_failures", "created", "exported", "deleted", "restored", "sign_ins_refused", "access_denied"] as const;
  const dayStarts = Array.from({ length: 7 }, (_, i) => new Date(Date.parse("2026-11-05T23:00:00Z") + i * 86400000).toISOString());
  const figures = keys.map((key, i) =>
    key === "failure_rate"
      ? { key, value: 0.25, previous: 0.5, daily: [null, 0.5, null, 0, null, null, 0.25] }
      : { key, value: i + 2, previous: i, daily: [0, 1, 0, 2, 0, 0, i] },
  );
  return renderToStaticMarkup(
    createElement(Overview, {
      onError: () => {},
      days: 7,
      onDaysChange: () => {},
      initial: { days: 7, timeZone: "Europe/Paris", start: dayStarts[0], end: "2026-11-12T23:00:00.000Z", dayStarts, figures: figures as any },
    }),
  );
}

/** The Decks tab over 7 days: time saved, eight figures, the daily chart, templates and people. */
export function renderAdminDeckStats(): string {
  const dayStarts = Array.from({ length: 7 }, (_, i) => new Date(Date.parse("2026-11-05T23:00:00Z") + i * 86400000).toISOString());
  const slides = [0, 12, 0, 30, 6, 0, 18];
  const decks = [0, 2, 0, 3, 1, 0, 2];
  const figure = (key: string, value: number | null, previous: number | null, daily: (number | null)[]) => ({ key, value, previous, daily });
  const base = { days: 7, timeZone: "Europe/Paris", start: dayStarts[0], end: "2026-11-12T23:00:00.000Z", dayStarts, minutesPerSlide: 20 };
  const full = {
    ...base,
    figures: [
      figure("hours_saved", 22, 10, slides.map((s) => (s * 20) / 60)),
      figure("decks_generated", 8, 5, decks),
      figure("slides_generated", 66, 30, slides),
      figure("slides_per_deck", 8.3, 6, [null, 6, null, 10, 6, null, 9]),
      figure("generation_seconds", 150, 165, [null, 140, null, 150, 160, null, 150]),
      figure("people_generating", 3, 3, [0, 1, 0, 2, 1, 0, 1]),
      figure("slides_kept", 4, 0, [0, 0, 0, 4, 0, 0, 0]),
      figure("decks_imported", 2, null, [0, 0, 0, 2, 0, 0, 0]),
      figure("pptx_exports", 5, 2, [0, 1, 0, 2, 1, 0, 1]),
    ],
    templates: [
      { id: "executive", name: "Executive", decks: 5, slides: 42, previousDecks: 3, slot: 0 },
      { id: "tpl-cap", name: "Capgemini Group", decks: 3, slides: 24, previousDecks: 2, slot: 1 },
    ],
    series: [
      { key: "t0", slot: 0, templateId: "executive", name: "Executive", slides: 42, daily: [0, 12, 0, 18, 0, 0, 12] },
      { key: "t1", slot: 1, templateId: "tpl-cap", name: "Capgemini Group", slides: 24, daily: [0, 0, 0, 12, 6, 0, 6] },
    ],
    people: [
      { id: "u-dana", displayName: "Dana Developer", email: "dana.user@storymotion.local", decks: 6, slides: 50, hoursSaved: 16.7, byTemplate: [{ key: "t0", slot: 0, slides: 34 }, { key: "t1", slot: 1, slides: 16 }] },
      { id: "u-alex", displayName: "Alex Admin", email: "alex.admin@storymotion.local", decks: 2, slides: 16, hoursSaved: 5.3, byTemplate: [{ key: "t0", slot: 0, slides: 8 }, { key: "t1", slot: 1, slides: 8 }] },
    ],
    allTime: { decks: 41, slides: 380, hoursSaved: 126.7, since: "2026-10-02T08:00:00.000Z" },
  };
  const zeros = new Array(7).fill(0);
  const empty = {
    ...base,
    figures: ["hours_saved", "decks_generated", "slides_generated", "slides_per_deck", "generation_seconds", "people_generating", "slides_kept", "decks_imported", "pptx_exports"].map((k) =>
      figure(k, k === "slides_per_deck" || k === "generation_seconds" ? null : 0, null, k === "slides_per_deck" || k === "generation_seconds" ? zeros.map(() => null) : zeros),
    ),
    templates: [],
    series: [],
    people: [],
    allTime: { decks: 0, slides: 0, hoursSaved: 0, since: null },
  };
  const render = (initial: unknown) => renderToStaticMarkup(createElement(DeckStatsView, { onError: () => {}, days: 7, onDaysChange: () => {}, initial: initial as any }));
  return render(full) + "<!--empty-->" + render(empty);
}

/** A person's activity section (004-admin US3). */
export function renderPersonActivity(): string {
  const person = personRow("u-dana", "Dana Developer", "dana.user@storymotion.local", "user", "active", 3, "2026-11-12T11:00:00Z");
  const recent = [
    { at: "2026-11-12T11:00:00Z", type: "export_succeeded", outcome: "ok" as const },
    { at: "2026-11-12T10:00:00Z", type: "deck_failed", outcome: "ok" as const },
    { at: "2026-11-12T09:00:00Z", type: "access_denied", outcome: "refused" as const, reason: "forbidden" },
  ];
  const full = renderToStaticMarkup(createElement(PersonActivity, { detail: { person, generated: 4, days: 30, recent, isSelf: false, isLastActiveAdmin: false }, now: ADMIN_NOW }));
  const none = renderToStaticMarkup(createElement(PersonActivity, { detail: { person, generated: 0, days: 7, recent: [], isSelf: false, isLastActiveAdmin: false }, now: ADMIN_NOW }));
  return full + none;
}

/** The activity trail with a disable (with a note) and a refused self-demotion (004-admin US4). */
export function renderActivityTrail(): string {
  const alex = { id: "u-alex", displayName: "Alex Admin", email: "alex.admin@storymotion.local" };
  const dana = { id: "u-dana", displayName: "Dana Developer", email: "dana.user@storymotion.local" };
  const actions = [
    { id: 3, at: "2026-11-12T11:00:00Z", action: "demote" as const, admin: alex, target: alex, outcome: "refused" as const, refusal: "self" as const, note: "x" },
    { id: 2, at: "2026-11-12T10:00:00Z", action: "disable" as const, admin: alex, target: dana, outcome: "ok" as const, note: "left the team" },
    { id: 1, at: "2026-11-12T09:00:00Z", action: "promote" as const, admin: { label: "CLI (khalil)" }, target: alex, outcome: "ok" as const },
    // 005-admin-templates: a published template and a refused unpublish.
    { id: 7, subject: "template" as const, at: "2026-11-12T08:00:00Z", action: "template_publish" as const, admin: alex, target: { id: "t-1", name: "Acme" }, outcome: "ok" as const, version: 2 },
    { id: 8, subject: "template" as const, at: "2026-11-12T07:00:00Z", action: "template_unpublish" as const, admin: alex, target: { id: "t-1", name: "Acme" }, outcome: "refused" as const, refusal: "last_template" as const },
  ];
  return renderToStaticMarkup(createElement(ActivityTrail, { onError: () => {}, initial: { actions, next: "2026-11-12T07:00:00Z|template|8", admins: [] } }));
}

// ---------------------------------------------------------------- 005-admin-templates

const SHA = (c: string) => c.repeat(64);
const TPL_LOOK = {
  name: "Acme",
  description: "Our corporate look",
  context: "mixed" as const,
  palette: { bg: "#ffffff", fg: "#1a1a2e", accent: "#0058ab", accent2: "#1db8f2" },
  fonts: { display: "Arimo", body: "Inter", mono: "JetBrains Mono" },
  substitutes: { display: "Arial" },
  logo: { sha256: SHA("a"), mediaType: "image/png", placement: "title_closing" as const },
  previews: [SHA("b")],
};
const URLS = { [SHA("a")]: "/api/admin/templates/t-1/files/a", [SHA("b")]: "/api/admin/templates/t-1/files/b", [SHA("c")]: "/api/admin/templates/t-1/files/c" };
const ALEX_REF = { id: "u-alex", displayName: "Alex Admin", email: "alex.admin@storymotion.local" };

/** A published template with pending changes (guessed palette, a substitute font). */
export function sampleAdminTemplate(): AdminTemplate {
  return {
    id: "t-1",
    status: "published",
    publishedVersion: 1,
    firstPublishedAt: "2026-11-12T09:00:00Z",
    createdBy: ALEX_REF,
    createdAt: "2026-11-12T08:00:00Z",
    updatedAt: "2026-11-12T11:00:00Z",
    published: { ...TPL_LOOK, urls: URLS, guide: "# Look", layouts: null, version: 1, publishedAt: "2026-11-12T09:00:00Z" },
    draft: {
      ...TPL_LOOK,
      urls: URLS,
      revision: 3,
      guide: "# Look\nTitles top-left.",
      guideStatus: "ready",
      layouts: null,
      layoutsStatus: "none",
      analysis: { sourceKind: "pptx", guessed: ["palette", "context"], candidates: { previews: [SHA("b"), SHA("c")], logos: [SHA("a")] }, notes: ["No theme colours were found in this file: default colours are used."], slideCount: 12 },
      updatedBy: ALEX_REF,
      updatedAt: "2026-11-12T11:00:00Z",
    },
    source: { fileName: "acme.pptx", size: 1234, mediaType: "application/vnd.openxmlformats-officedocument.presentationml.presentation" },
  };
}

const builtinRow = (id: string, name: string, hidden: boolean): BuiltinTemplateRow => ({
  id, builtin: true, version: null, name, description: "", context: "executive",
  palette: { bg: "#04121f", fg: "#eaf6ff", accent: "#28b7ff", accent2: "#51dec2" },
  fonts: { display: "Geist", body: "Geist", mono: "Geist Mono", href: "https://fonts.googleapis.com/css2?family=Geist" },
  logo: null, previews: [`/demos/${id}-1.png`], hidden,
});

/** The Templates tab: one uploaded template with pending changes, two built-ins (one hidden). */
export function renderTemplatesList(): string {
  const initial = { uploaded: [sampleAdminTemplate()], builtin: [builtinRow("executive", "Executive", false), builtinRow("neutral", "Neutral", true)] };
  return renderToStaticMarkup(createElement(TemplatesList, { onError: () => {}, initial, now: ADMIN_NOW }));
}

/** The Templates tab with the unpublish confirmation open. */
export function renderTemplatesUnpublish(): string {
  const initial = { uploaded: [sampleAdminTemplate()], builtin: [builtinRow("executive", "Executive", false)] };
  return renderToStaticMarkup(createElement(TemplatesList, { onError: () => {}, initial, now: ADMIN_NOW, initialConfirmUnpublish: "t-1" }));
}

/** The template editor on a draft with guessed values and a substitute font. */
export function renderTemplateEditor(): string {
  return renderToStaticMarkup(createElement(TemplateEditor, { template: sampleAdminTemplate(), onChange: () => {}, onClose: () => {}, onError: () => {}, now: ADMIN_NOW }));
}

/** The editor after a stale save (conflict dialog) and with each confirmation open. */
export function renderTemplateDialogs(): string {
  const base = { template: sampleAdminTemplate(), onChange: () => {}, onClose: () => {}, onError: () => {}, now: ADMIN_NOW };
  return [
    renderToStaticMarkup(createElement(TemplateEditor, { ...base, initialConflict: sampleAdminTemplate() })),
    renderToStaticMarkup(createElement(TemplateEditor, { ...base, initialConfirm: "discard" as const })),
    renderToStaticMarkup(createElement(TemplateEditor, { ...base, initialConfirm: "replace" as const })),
  ].join("\n<!--split-->\n");
}
