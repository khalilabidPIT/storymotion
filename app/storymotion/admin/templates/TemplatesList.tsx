"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { isPerson, relativeWhen } from "../api.ts";
import type { OnAdminError } from "../AdminConsole.tsx";
import { AdminApiError, LIMITS, templatesApi, type AdminTemplate, type BuiltinTemplateRow } from "./api.ts";
import { TemplateEditor } from "./TemplateEditor.tsx";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import { BuiltinGuideEditor } from "./BuiltinGuideEditor.tsx";

type Lists = { uploaded: AdminTemplate[]; builtin: BuiltinTemplateRow[] };

const STATUS: Record<AdminTemplate["status"], string> = { draft: "Draft", published: "Published", unpublished: "Unpublished" };
const LAST_TEMPLATE = "At least one template must always be available.";

const nameOf = (t: AdminTemplate) => (t.draft ?? t.published)?.name ?? "Untitled template";
const thumbOf = (t: AdminTemplate) => {
  const s = t.draft ?? t.published;
  const sha = s?.previews[0];
  return sha ? s!.urls[sha] : null;
};

/**
 * Templates in the back-office (005-admin-templates US1, US4): upload a PowerPoint or HTML
 * presentation, the uploaded templates with their status, the built-in templates (hide or
 * show, and their style guide since 009; never deleted). A row opens the editor.
 */
export function TemplatesList({
  onError,
  initial,
  now,
  initialConfirmUnpublish,
}: {
  onError: OnAdminError;
  initial?: Lists;
  now?: number;
  /** Open the unpublish confirmation for this template (smoke test). */
  initialConfirmUnpublish?: string;
}) {
  const [lists, setLists] = useState<Lists | null>(initial ?? null);
  const [loading, setLoading] = useState(!initial);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [editing, setEditing] = useState<{ template: AdminTemplate; autoGuide: boolean } | null>(null);
  const [editingGuide, setEditingGuide] = useState<BuiltinTemplateRow | null>(null);
  const [confirmUnpublish, setConfirmUnpublish] = useState<AdminTemplate | null>(() => initial?.uploaded.find((t) => t.id === initialConfirmUnpublish) ?? null);
  const input = useRef<HTMLInputElement>(null);

  const load = useCallback(() => {
    setLoading(true);
    templatesApi
      .list()
      .then((l) => (setLists(l), setError(null)))
      .catch((e) => {
        onError(e);
        setError("Could not load the templates. Try again in a moment.");
      })
      .finally(() => setLoading(false));
  }, [onError]);

  const skipFirst = useRef(Boolean(initial));
  useEffect(() => {
    if (skipFirst.current) {
      skipFirst.current = false;
      return;
    }
    load();
  }, [load]);

  const replace = (t: AdminTemplate) => setLists((l) => (l ? { ...l, uploaded: l.uploaded.some((x) => x.id === t.id) ? l.uploaded.map((x) => (x.id === t.id ? t : x)) : [...l.uploaded, t] } : l));
  const say = (e: unknown, fallback: string) => {
    onError(e);
    setNotice(e instanceof AdminApiError && e.code === "last_template" ? LAST_TEMPLATE : e instanceof AdminApiError && e.message && e.message !== e.code ? e.message : fallback);
  };

  const upload = async (file: File) => {
    setNotice(null);
    if (!/\.(pptx|html?)$/i.test(file.name)) return setNotice("Upload a PowerPoint (.pptx) or an HTML presentation.");
    if (file.size > LIMITS.fileBytes) return setNotice("Files can be at most 50 MB.");
    setUploading(true);
    try {
      const { template } = await templatesApi.upload(file);
      replace(template);
      setEditing({ template, autoGuide: true });
    } catch (e) {
      say(e, "That file could not be read.");
    } finally {
      setUploading(false);
    }
  };

  const unpublish = async (t: AdminTemplate) => {
    try {
      replace((await templatesApi.unpublish(t.id)).template);
      setConfirmUnpublish(null);
    } catch (e) {
      setConfirmUnpublish(null);
      say(e, "The template could not be unpublished.");
    }
  };
  const republish = async (t: AdminTemplate) => {
    try {
      replace((await templatesApi.republish(t.id)).template);
    } catch (e) {
      say(e, "The template could not be republished.");
    }
  };
  const setHidden = async (b: BuiltinTemplateRow, hidden: boolean) => {
    setNotice(null);
    try {
      const { builtin } = await templatesApi.setBuiltinHidden(b.id, hidden);
      setLists((l) => (l ? { ...l, builtin } : l));
    } catch (e) {
      say(e, "That did not work. Try again in a moment.");
    }
  };

  if (editingGuide) {
    return <BuiltinGuideEditor key={editingGuide.id} template={editingGuide} onClose={() => setEditingGuide(null)} onError={onError} />;
  }

  if (editing) {
    return (
      <TemplateEditor
        key={editing.template.id}
        template={editing.template}
        autoDraftGuide={editing.autoGuide}
        onChange={replace}
        onClose={() => (setEditing(null), load())}
        onError={onError}
        now={now}
      />
    );
  }

  return (
    <div className="sm-tpl-list">
      <div className="sm-admin-filters">
        <button type="button" className="sm-btn sm-btn-primary" onClick={() => input.current?.click()} disabled={uploading} data-upload>
          {uploading ? "Reading the file…" : "Upload a template…"}
        </button>
        <span className="sm-log-sub">A PowerPoint (.pptx) or an HTML presentation, up to 50 MB.</span>
        <input ref={input} type="file" accept=".pptx,.html,.htm" hidden onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void upload(f);
          e.target.value = "";
        }} />
      </div>
      {notice ? <p className="sm-field-error" role="alert">{notice}</p> : null}
      {error ? <p className="sm-field-error" role="alert">{error}</p> : null}
      {!lists && loading ? <p className="sm-decks-note">Loading…</p> : null}

      {lists ? (
        <>
          <section className="sm-admin-group">
            <h3 className="sm-admin-group-title">Uploaded</h3>
            {lists.uploaded.length ? (
              <ul className="sm-tpl-rows">
                {lists.uploaded.map((t) => (
                  <li key={t.id} className="sm-admin-card sm-tpl-row" data-template={t.id}>
                    <span className="sm-tpl-row-thumb">{thumbOf(t) ? <img src={thumbOf(t)!} alt="" /> : null}</span>
                    <div className="sm-tpl-row-main">
                      <button type="button" className="sm-tpl-row-name" onClick={() => setEditing({ template: t, autoGuide: false })}>{nameOf(t)}</button>
                      <span className={`sm-pill sm-tpl-status-${t.status}`} data-status={t.status}>{STATUS[t.status]}</span>
                      {t.status !== "draft" && t.draft ? <span className="sm-pill" data-pending>Changes pending</span> : null}
                      <span className="sm-log-sub">
                        Updated {relativeWhen(t.updatedAt, now)}
                        {t.draft ? ` by ${isPerson(t.draft.updatedBy) ? t.draft.updatedBy.displayName : t.draft.updatedBy.label}` : ""}
                      </span>
                    </div>
                    <div className="sm-tpl-row-actions">
                      <button type="button" className="sm-btn" onClick={() => setEditing({ template: t, autoGuide: false })}>Edit</button>
                      {t.status === "published" ? <button type="button" className="sm-btn" onClick={() => setConfirmUnpublish(t)}>Unpublish</button> : null}
                      {t.status === "unpublished" ? <button type="button" className="sm-btn" onClick={() => republish(t)}>Republish</button> : null}
                      <a className="sm-btn" href={templatesApi.sourceUrl(t.id)} download>Download source</a>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="sm-log-empty">No uploaded templates yet. Upload your organisation's PowerPoint template to start.</p>
            )}
          </section>

          <section className="sm-admin-group">
            <h3 className="sm-admin-group-title">Built-in</h3>
            <p className="sm-tpl-hint">Built-in templates are part of StoryMotion: you can hide them from the picker and change their style guide.</p>
            <ul className="sm-tpl-rows">
              {lists.builtin.map((b) => (
                <li key={b.id} className="sm-admin-card sm-tpl-row" data-builtin={b.id}>
                  <span className="sm-tpl-row-thumb">{b.previews[0] ? <img src={b.previews[0]} alt="" /> : null}</span>
                  <div className="sm-tpl-row-main">
                    <span className="sm-tpl-row-name static">{b.name}</span>
                    <span className={`sm-pill ${b.hidden ? "sm-pill-refused" : "sm-pill-ok"}`} data-hidden={String(b.hidden)}>{b.hidden ? "Hidden" : "In the picker"}</span>
                  </div>
                  <div className="sm-tpl-row-actions">
                    <button type="button" className="sm-btn" onClick={() => (setNotice(null), setEditingGuide(b))} data-guide={b.id}>Style guide</button>
                    <button type="button" className="sm-btn" onClick={() => setHidden(b, !b.hidden)} data-toggle={b.id}>
                      {b.hidden ? "Show in picker" : "Hide in picker"}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        </>
      ) : null}

      {confirmUnpublish ? (
        <ConfirmDialog
          title="Unpublish this template?"
          text="Hide this template from everyone's picker? Existing decks are not affected."
          confirmLabel="Unpublish"
          danger
          onConfirm={() => unpublish(confirmUnpublish)}
          onClose={() => setConfirmUnpublish(null)}
        />
      ) : null}
    </div>
  );
}
