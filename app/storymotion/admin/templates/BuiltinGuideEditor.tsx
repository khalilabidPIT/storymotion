"use client";
import { useEffect, useState } from "react";
import type { OnAdminError } from "../AdminConsole.tsx";
import { AdminApiError, LIMITS, templatesApi, type BuiltinGuide, type BuiltinTemplateRow } from "./api.ts";
import { ConfirmDialog } from "./ConfirmDialog.tsx";

/**
 * A built-in template's style guide (009-faithful-futuristic-import, US4): what the AI follows
 * for every slide made with this template. Admins can change it; "Restore default" brings back
 * the guide that ships with StoryMotion. Decks already made keep their slides.
 */
export function BuiltinGuideEditor({ template, onClose, onError, initial }: { template: BuiltinTemplateRow; onClose: () => void; onError: OnAdminError; initial?: BuiltinGuide }) {
  const [saved, setSaved] = useState<BuiltinGuide | null>(initial ?? null);
  const [text, setText] = useState(initial?.guide ?? "");
  const [busy, setBusy] = useState<"load" | "save" | null>(initial ? null : "load");
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);

  useEffect(() => {
    if (initial) return;
    let live = true;
    templatesApi
      .builtinGuide(template.id)
      .then((g) => live && (setSaved(g), setText(g.guide)))
      .catch((e) => live && (onError(e), setMessage({ kind: "error", text: "Could not load the style guide. Try again in a moment." })))
      .finally(() => live && setBusy(null));
    return () => {
      live = false;
    };
  }, [template.id, initial, onError]);

  const tooLong = text.length > LIMITS.guide;
  const empty = !text.trim();
  const dirty = !!saved && text !== saved.guide;

  const write = async (guide: string | null) => {
    setBusy("save");
    setMessage(null);
    try {
      const g = await templatesApi.setBuiltinGuide(template.id, guide);
      setSaved(g);
      setText(g.guide);
      setMessage({ kind: "ok", text: guide === null ? "The default style guide is back. The next decks follow it." : "Saved. The next decks made with this template follow it." });
    } catch (e) {
      onError(e);
      setMessage({ kind: "error", text: e instanceof AdminApiError && e.message && e.message !== e.code ? e.message : "The style guide could not be saved. Try again in a moment." });
    } finally {
      setBusy(null);
      setConfirmReset(false);
    }
  };

  return (
    <div className="sm-tpl-editor" data-builtin-guide={template.id}>
      <div className="sm-tpl-editor-head">
        <button type="button" className="sm-btn" onClick={onClose}>← All templates</button>
        <div>
          <h2 className="sm-tpl-title">{template.name}</h2>
          <p className="sm-log-sub">
            Built-in template. {saved ? (saved.custom ? "Its style guide was changed by an admin." : "It uses the style guide that ships with StoryMotion.") : ""}
          </p>
        </div>
      </div>

      {message ? <p className={message.kind === "error" ? "sm-field-error" : "sm-tpl-ok"} role={message.kind === "error" ? "alert" : "status"}>{message.text}</p> : null}

      <fieldset className="sm-tpl-fieldset">
        <legend>Style guide</legend>
        <p className="sm-tpl-hint">This is what the AI follows for every slide made with this template. Decks already made keep their slides.</p>
        <textarea className="sm-field sm-tpl-guide" aria-label="Style guide" value={text} onChange={(e) => setText(e.target.value)} disabled={busy !== null} />
        <p className={`sm-admin-counter ${tooLong ? "over" : ""}`}>{text.length.toLocaleString()} / {LIMITS.guide.toLocaleString()}</p>
      </fieldset>

      <div className="sm-tpl-actions">
        <button type="button" className="sm-btn sm-btn-primary" onClick={() => write(text)} disabled={busy !== null || !dirty || tooLong || empty} data-save-guide>
          {busy === "save" ? "Saving…" : "Save"}
        </button>
        {dirty ? <button type="button" className="sm-btn" onClick={() => saved && setText(saved.guide)} disabled={busy !== null}>Undo changes</button> : null}
        <span className="sm-tpl-actions-gap" />
        <button type="button" className="sm-btn sm-btn-danger-outline" onClick={() => setConfirmReset(true)} disabled={busy !== null || !saved?.custom} data-reset-guide>
          Restore default
        </button>
      </div>

      {confirmReset ? (
        <ConfirmDialog
          title="Restore the default style guide?"
          text="Replace this style guide with the one that ships with StoryMotion? The changes made here are lost. Decks already made keep their slides."
          confirmLabel="Restore default"
          danger
          onConfirm={() => write(null)}
          onClose={() => setConfirmReset(false)}
        />
      ) : null}
    </div>
  );
}
