"use client";
import { useEffect, useRef, useState } from "react";
import { TEMPLATE_FONTS } from "../../fonts.ts";
import { relativeWhen, isPerson } from "../api.ts";
import { AdminApiError, LIMITS, lookOf, templatesApi, type AdminTemplate, type Audience, type FontNames, type Guessable, type LayoutEdit, type TemplateLook } from "./api.ts";
import { LayoutLibrary, editsValid } from "./LayoutLibrary.tsx";
import { PreviewPicker } from "./PreviewPicker.tsx";
import { SamplePreview } from "./SamplePreview.tsx";
import { ConfirmDialog } from "./ConfirmDialog.tsx";

const AUDIENCES: Array<{ id: Audience; label: string }> = [
  { id: "executive", label: "Executive" },
  { id: "commercial", label: "Commercial" },
  { id: "technical", label: "Technical" },
  { id: "mixed", label: "Mixed" },
];
const COLOURS: Array<{ key: keyof TemplateLook["palette"]; label: string }> = [
  { key: "bg", label: "Background" },
  { key: "fg", label: "Text" },
  { key: "accent", label: "Accent" },
  { key: "accent2", label: "Second accent" },
];
const FONT_ROLES: Array<{ key: keyof FontNames; label: string }> = [
  { key: "display", label: "Headlines" },
  { key: "body", label: "Body" },
  { key: "mono", label: "Labels" },
];
const SOURCE_KINDS = { pptx: "PowerPoint", storymotion_html: "StoryMotion export", html: "HTML presentation" } as const;
const GUESS_HINT: Record<Guessable, string> = {
  palette: "Colours were guessed: the file has no theme colours.",
  fonts: "Fonts were guessed: the file names none.",
  name: "The name comes from the file name.",
  context: "The audience type is a suggestion: check it.",
};
const HEX = /^#[0-9a-fA-F]{6}$/;

export type Confirm = "discard" | "replace" | "layouts" | null;

/**
 * Edit an uploaded template's draft (005-admin-templates US1, FR-005/006/011a/012): name,
 * description, audience, colours, fonts (with "substitute for …"), previews, logo and its
 * placement, and the style guide; an instant sample; publish, publish changes or discard.
 * Users keep the published version until "Publish changes".
 */
export function TemplateEditor({
  template: initial,
  onChange,
  onClose,
  onError,
  autoDraftGuide = false,
  now,
  initialConflict = null,
  initialConfirm = null,
}: {
  template: AdminTemplate;
  onChange: (t: AdminTemplate) => void;
  onClose: () => void;
  onError: (e: unknown) => void;
  /** Start drafting the style guide right away (just uploaded). */
  autoDraftGuide?: boolean;
  now?: number;
  /** Start with a dialog open (smoke test). */
  initialConflict?: AdminTemplate | null;
  initialConfirm?: Confirm;
}) {
  const [template, setTemplate] = useState(initial);
  const source = template.draft ?? template.published;
  const [look, setLook] = useState<TemplateLook>(() => lookOf(source!));
  const [guide, setGuide] = useState(() => source!.guide);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ kind: "error" | "ok"; text: string } | null>(null);
  const [conflict, setConflict] = useState<AdminTemplate | null>(initialConflict);
  /** 012: the admin's pending edits of the layout library (null: none). */
  const [layoutEdits, setLayoutEdits] = useState<LayoutEdit[] | null>(null);
  const [tryLayout, setTryLayout] = useState<{ id: string; name: string; nonce: number } | null>(null);
  const [confirm, setConfirm] = useState<Confirm>(initialConfirm);
  const sourceInput = useRef<HTMLInputElement>(null);
  const drafted = useRef(false);

  const draft = template.draft;
  const revision = draft ? draft.revision : 0;
  const urls = { ...(template.published?.urls ?? {}), ...(draft?.urls ?? {}) };
  const candidates = draft?.analysis.candidates ?? { previews: template.published?.previews ?? [], logos: template.published?.logo ? [template.published.logo.sha256] : [] };
  const guessed = new Set(draft?.analysis.guessed ?? []);
  const isPublished = template.status !== "draft";
  const pending = isPublished && !!draft;

  /** Take a new server state (after any call) and, unless told otherwise, reset the form to it. */
  const accept = (t: AdminTemplate, reset = true) => {
    setTemplate(t);
    onChange(t);
    if (reset) {
      const s = t.draft ?? t.published;
      if (s) {
        setLook(lookOf(s));
        setGuide(s.guide);
      }
      setLayoutEdits(null);
      setDirty(false);
    }
  };

  const edit = (next: TemplateLook) => {
    setLook(next);
    setDirty(true);
  };

  const fail = (e: unknown, fallback: string) => {
    onError(e);
    if (e instanceof AdminApiError && e.code === "conflict" && e.latest) {
      setConflict(e.latest as AdminTemplate);
      return;
    }
    setMessage({ kind: "error", text: e instanceof AdminApiError && e.message && e.message !== e.code ? e.message : fallback });
  };

  const run = async (label: string, work: () => Promise<void>, fallback: string) => {
    setBusy(label);
    setMessage(null);
    try {
      await work();
    } catch (e) {
      fail(e, fallback);
    } finally {
      setBusy(null);
    }
  };

  /** Save the form when it changed; returns the revision to use next. */
  const saveIfDirty = async (): Promise<number> => {
    if (!dirty && draft) return draft.revision;
    const r = await templatesApi.saveDraft(template.id, revision, look, guide, layoutEdits ?? undefined);
    accept(r.template);
    return r.template.draft!.revision;
  };

  const save = () => run("save", async () => {
    await saveIfDirty();
    setMessage({ kind: "ok", text: isPublished ? "Draft saved. People still see the published version." : "Draft saved." });
  }, "The draft could not be saved.");

  const draftGuide = () =>
    run("guide", async () => {
      const rev = await saveIfDirty();
      const r = await templatesApi.draftGuide(template.id, rev).catch(async (e) => {
        // The failure is recorded on the draft: show it.
        const latest = await templatesApi.get(template.id).catch(() => null);
        if (latest) accept(latest.template, !dirty);
        throw e;
      });
      accept(r.template);
    }, "The style guide could not be drafted. Write it yourself or try again.");

  useEffect(() => {
    if (autoDraftGuide && !drafted.current && draft && draft.guideStatus === "none") {
      drafted.current = true;
      void draftGuide();
    }
  }, [autoDraftGuide]); // eslint-disable-line react-hooks/exhaustive-deps

  const publish = (confirmLayouts = false) =>
    run("publish", async () => {
      const rev = await saveIfDirty();
      try {
        accept((await templatesApi.publish(template.id, rev, confirmLayouts)).template);
      } catch (e) {
        // 012: no visible opening or content layout: the admin may publish anyway.
        if (e instanceof AdminApiError && e.code === "layouts_incomplete") {
          setConfirm("layouts");
          return;
        }
        throw e;
      }
      setConfirm(null);
      setMessage({ kind: "ok", text: template.publishedVersion ? "Changes published: new presentations use them." : "Published: everyone can now pick this template." });
    }, "The template could not be published.");

  /** 012: build (or rebuild) the layout library, then follow it while it builds. */
  const buildLayouts = () =>
    run("layouts", async () => {
      const rev = await saveIfDirty();
      accept((await templatesApi.buildLayouts(template.id, rev)).template);
      setMessage({ kind: "ok", text: "Building the layout library: it appears here when it is ready." });
    }, "The layout library could not be built.");

  const layoutsStatus = (template.draft ?? null)?.layoutsStatus ?? "none";
  useEffect(() => {
    if (layoutsStatus !== "building") return;
    const timer = setInterval(() => {
      void templatesApi
        .get(template.id)
        .then((r) => {
          if (r.template.draft?.layoutsStatus !== "building") accept(r.template, !dirty);
        })
        .catch(() => {});
    }, 3000);
    return () => clearInterval(timer);
  }, [layoutsStatus, template.id, dirty]); // eslint-disable-line react-hooks/exhaustive-deps

  const discard = () =>
    run("discard", async () => {
      accept((await templatesApi.discard(template.id, revision)).template);
      setConfirm(null);
      setMessage({ kind: "ok", text: "Changes discarded." });
    }, "The changes could not be discarded.");

  const replaceSource = (file: File) =>
    run("source", async () => {
      accept((await templatesApi.replaceSource(template.id, file, revision)).template);
      setMessage({ kind: "ok", text: "New file read: check the colours, fonts and pictures." });
    }, "That file could not be read.");

  const addPicture = (file: File, role: "preview" | "logo") =>
    run("picture", async () => {
      if (file.size > (role === "logo" ? LIMITS.logoBytes : LIMITS.pictureBytes)) {
        setMessage({ kind: "error", text: role === "logo" ? "A logo can be at most 500 KB." : "A picture can be at most 5 MB." });
        return;
      }
      const r = await templatesApi.addPicture(template.id, file, role);
      // Keep what the admin is typing; take the new candidates and revision.
      accept(r.template, false);
      if (role === "preview" && look.previews.length < LIMITS.previews) edit({ ...look, previews: [...look.previews, r.sha256] });
      if (role === "logo") edit({ ...look, logo: { sha256: r.sha256, mediaType: file.type, placement: look.logo?.placement ?? "title_closing" } });
    }, "That picture could not be added.");

  const nameOk = look.name.trim().length >= 1 && look.name.trim().length <= LIMITS.name;
  const paletteOk = COLOURS.every((c) => HEX.test(look.palette[c.key]));
  const valid = nameOk && paletteOk && look.description.length <= LIMITS.description && guide.length <= LIMITS.guide && editsValid(layoutEdits);
  const guideStatus = draft?.guideStatus ?? "ready";
  const kind = draft?.analysis.sourceKind;

  return (
    <div className="sm-tpl-editor" data-template={template.id}>
      <div className="sm-tpl-editor-head">
        <button type="button" className="sm-btn" onClick={onClose}>← All templates</button>
        <div>
          <h2 className="sm-tpl-title">{look.name || "Untitled template"}</h2>
          <p className="sm-log-sub">
            {template.status === "draft" ? "Not published yet: only admins see it." : template.status === "unpublished" ? "Unpublished: hidden from the picker." : `Published (version ${template.publishedVersion}).`}
            {template.source ? ` From ${kind ? SOURCE_KINDS[kind] : "a file"} “${template.source.fileName}”.` : ""}
            {draft ? ` Edited ${relativeWhen(draft.updatedAt, now)} by ${isPerson(draft.updatedBy) ? draft.updatedBy.displayName : draft.updatedBy.label}.` : ""}
          </p>
        </div>
      </div>

      {pending || (isPublished && dirty) ? (
        <p className="sm-tpl-banner" role="note">People see the published version until you publish changes.</p>
      ) : null}
      {message ? <p className={message.kind === "error" ? "sm-field-error" : "sm-tpl-ok"} role={message.kind === "error" ? "alert" : "status"}>{message.text}</p> : null}
      {(draft?.analysis.notes ?? []).map((n) => (
        <p key={n} className="sm-tpl-hint" data-note>{n}</p>
      ))}

      <div className="sm-tpl-grid">
        <div className="sm-tpl-form">
          <label className="sm-admin-label" htmlFor="sm-tpl-name">Name</label>
          <input id="sm-tpl-name" className="sm-field" maxLength={LIMITS.name} value={look.name} onChange={(e) => edit({ ...look, name: e.target.value })} aria-invalid={!nameOk} />
          {guessed.has("name") ? <p className="sm-tpl-hint" data-guessed="name">{GUESS_HINT.name}</p> : null}

          <label className="sm-admin-label" htmlFor="sm-tpl-desc">Description</label>
          <textarea id="sm-tpl-desc" className="sm-field sm-admin-reason" value={look.description} onChange={(e) => edit({ ...look, description: e.target.value })} />
          <p className={`sm-admin-counter ${look.description.length > LIMITS.description ? "over" : ""}`}>{look.description.length} / {LIMITS.description}</p>

          <label className="sm-admin-label" htmlFor="sm-tpl-audience">Audience type</label>
          <select id="sm-tpl-audience" className="sm-field sm-admin-select" value={look.context} onChange={(e) => edit({ ...look, context: e.target.value as Audience })}>
            {AUDIENCES.map((a) => (
              <option key={a.id} value={a.id}>{a.label}</option>
            ))}
          </select>
          {guessed.has("context") ? <p className="sm-tpl-hint" data-guessed="context">{GUESS_HINT.context}</p> : null}

          <fieldset className="sm-tpl-fieldset">
            <legend>Colours</legend>
            <div className="sm-tpl-colours">
              {COLOURS.map((c) => (
                <label key={c.key} className="sm-tpl-colour">
                  <span>{c.label}</span>
                  <input type="color" value={HEX.test(look.palette[c.key]) ? look.palette[c.key] : "#000000"} onChange={(e) => edit({ ...look, palette: { ...look.palette, [c.key]: e.target.value } })} aria-label={`${c.label} colour`} />
                  <input className="sm-field" value={look.palette[c.key]} maxLength={7} onChange={(e) => edit({ ...look, palette: { ...look.palette, [c.key]: e.target.value.trim() } })} aria-label={`${c.label} (#rrggbb)`} aria-invalid={!HEX.test(look.palette[c.key])} />
                </label>
              ))}
            </div>
            {guessed.has("palette") ? <p className="sm-tpl-hint" data-guessed="palette">{GUESS_HINT.palette}</p> : null}
          </fieldset>

          <fieldset className="sm-tpl-fieldset">
            <legend>Fonts</legend>
            {FONT_ROLES.map((r) => (
              <div key={r.key} className="sm-tpl-font">
                <label className="sm-admin-label" htmlFor={`sm-tpl-font-${r.key}`}>{r.label}</label>
                <select id={`sm-tpl-font-${r.key}`} className="sm-field sm-admin-select" value={look.fonts[r.key]} onChange={(e) => edit({ ...look, fonts: { ...look.fonts, [r.key]: e.target.value } })}>
                  {TEMPLATE_FONTS.map((f) => (
                    <option key={f.name} value={f.name}>{f.name}</option>
                  ))}
                </select>
                {look.substitutes?.[r.key] && source && look.fonts[r.key] === source.fonts[r.key] ? (
                  <p className="sm-tpl-hint" data-substitute={r.key}>Substitute for {look.substitutes[r.key]}</p>
                ) : null}
              </div>
            ))}
            {guessed.has("fonts") ? <p className="sm-tpl-hint" data-guessed="fonts">{GUESS_HINT.fonts}</p> : null}
          </fieldset>

          <PreviewPicker look={look} candidates={candidates} urls={urls} onChange={edit} onAddPicture={addPicture} busy={busy === "picture"} />

          <fieldset className="sm-tpl-fieldset">
            <legend>Style guide</legend>
            <p className="sm-tpl-hint" data-guide-status={guideStatus}>
              {busy === "guide" ? "Drafting style guide… (about a minute)" : guideStatus === "failed" ? "The style guide could not be drafted. Write it yourself or try again." : guideStatus === "none" ? "No style guide yet: draft one with the AI or write it." : "This is what the AI follows for every slide in this template."}
            </p>
            <textarea className="sm-field sm-tpl-guide" aria-label="Style guide" value={guide} onChange={(e) => (setGuide(e.target.value), setDirty(true))} disabled={busy === "guide"} />
            <p className={`sm-admin-counter ${guide.length > LIMITS.guide ? "over" : ""}`}>{guide.length.toLocaleString()} / {LIMITS.guide.toLocaleString()}</p>
            <button type="button" className="sm-btn" onClick={draftGuide} disabled={!!busy || !valid}>
              {guideStatus === "failed" ? "Retry drafting" : guide ? "Draft again with AI" : "Draft with AI"}
            </button>
          </fieldset>
        </div>

        <SamplePreview templateId={template.id} look={look} urls={urls} hasDraft={!!draft && !dirty} onPreviews={(t) => accept(t as AdminTemplate, false)} onError={onError} tryLayout={tryLayout} />
      </div>

      {kind === "pptx" || (!draft && template.source?.mediaType !== "text/html") ? (
        <LayoutLibrary
          library={draft?.layouts ?? template.published?.layouts ?? null}
          status={layoutsStatus}
          edits={layoutEdits}
          onEdit={(next) => {
            setLayoutEdits(next);
            setDirty(true);
          }}
          onBuild={buildLayouts}
          busy={!!busy}
          palette={look.palette}
          templateId={template.published ? template.id : undefined}
          onTry={draft && !dirty && draft.layouts ? (id, name) => setTryLayout({ id, name, nonce: Date.now() }) : undefined}
        />
      ) : null}

      <div className="sm-tpl-actions">
        <button type="button" className="sm-btn" onClick={save} disabled={!!busy || !valid || (!dirty && !!draft)}>{busy === "save" ? "Saving…" : "Save draft"}</button>
        <button type="button" className="sm-btn sm-btn-primary" onClick={() => publish()} disabled={!!busy || !valid || (!draft && !dirty)} data-publish>
          {busy === "publish" ? "Publishing…" : template.publishedVersion ? "Publish changes" : "Publish"}
        </button>
        {draft && template.publishedVersion ? (
          <button type="button" className="sm-btn sm-btn-danger-outline" onClick={() => setConfirm("discard")} disabled={!!busy}>Discard changes</button>
        ) : null}
        <span className="sm-tpl-actions-gap" />
        <button type="button" className="sm-btn" onClick={() => setConfirm("replace")} disabled={!!busy}>Replace source file…</button>
        <a className="sm-btn" href={templatesApi.sourceUrl(template.id)} download>Download source</a>
        <input ref={sourceInput} type="file" accept=".pptx,.html,.htm" hidden onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void replaceSource(f);
          e.target.value = "";
        }} />
      </div>

      {confirm === "discard" ? (
        <ConfirmDialog title="Discard your changes?" text="Discard your unpublished changes? Users keep the published version." confirmLabel="Discard changes" danger onConfirm={discard} onClose={() => setConfirm(null)} />
      ) : null}
      {confirm === "layouts" ? (
        <ConfirmDialog
          title="Publish with an incomplete library?"
          text="No visible layout can open a deck or carry ordinary content. Generation will use the generic layouts for those slides. Publish anyway?"
          confirmLabel="Publish anyway"
          onConfirm={() => void publish(true)}
          onClose={() => setConfirm(null)}
        />
      ) : null}
      {confirm === "replace" ? (
        <ConfirmDialog
          title="Replace the source file?"
          text="Replacing the file re-reads the look and replaces the current draft's colours, fonts, logo and previews. Name, description and audience stay."
          confirmLabel="Choose a file"
          onConfirm={() => {
            setConfirm(null);
            sourceInput.current?.click();
          }}
          onClose={() => setConfirm(null)}
        />
      ) : null}
      {conflict ? (
        <div className="sm-dialog-backdrop">
          <div className="sm-dialog sm-dialog-small" role="dialog" aria-modal="true" aria-labelledby="sm-tpl-conflict-title" data-conflict>
            <header className="sm-dialog-head"><h2 id="sm-tpl-conflict-title">Changed by someone else</h2></header>
            <div className="sm-dialog-body">
              <p className="sm-dialog-text">Another admin changed this template since you opened it. Load the latest version? Your unsaved changes will be lost.</p>
              <div className="sm-dialog-buttons">
                <button type="button" className="sm-btn" onClick={() => setConflict(null)}>Keep editing</button>
                <button type="button" className="sm-btn sm-btn-primary" onClick={() => (accept(conflict), setConflict(null))}>Load the latest version</button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** The editor's initial props from a template (tests and the list). */
export const editorSource = (t: AdminTemplate) => t.draft ?? t.published;
