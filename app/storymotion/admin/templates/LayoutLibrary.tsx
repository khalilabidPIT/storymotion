"use client";
/**
 * The Layouts section of an uploaded PowerPoint template (012-template-layouts US2, FR-001–FR-006):
 * build the library from the file, then rename, describe, choose content kinds, hide or show and
 * reorder its entries. Each entry shows the slide exactly as the file draws it (admins only) next
 * to the text-free preview people will see, with labelled stand-ins. Edits are part of the draft
 * and reach people only after "Publish changes".
 */
import { useEffect, useState } from "react";
import { LayoutPreview } from "../../rich/LayoutPicker.tsx";
import { LAYOUT_KINDS, templatesApi, type LayoutEdit, type LayoutKind, type LayoutLibrary as Library, type LayoutsStatus, type LayoutUsage } from "./api.ts";

const KIND_LABEL: Record<LayoutKind, string> = {
  opening: "Opening",
  agenda: "Agenda",
  chapter: "Chapter start",
  statement: "Statement",
  text: "Text",
  comparison: "Comparison",
  figures: "Figures",
  timeline: "Timeline",
  people: "People",
  closing: "Closing",
  other: "Other",
};

/** The edits list for a library (every entry, in order). */
export const editsOf = (library: Library): LayoutEdit[] => library.entries.map((e) => ({ id: e.id, name: e.name, purpose: e.purpose, kinds: [...e.kinds], visible: e.visible }));

export function LayoutLibrary({
  library,
  status,
  edits,
  onEdit,
  onBuild,
  busy,
  palette,
  templateId,
  onTry,
}: {
  library: Library | null;
  status: LayoutsStatus;
  /** The admin's pending edits (null: none yet). */
  edits: LayoutEdit[] | null;
  onEdit: (next: LayoutEdit[]) => void;
  onBuild: () => void;
  busy: boolean;
  palette: { bg: string; fg: string; accent: string };
  /** For "Layouts used" (published templates only). */
  templateId?: string;
  /** "Try this layout with AI" (one sample slide); missing while the draft is unsaved. */
  onTry?: (id: string, name: string) => void;
}) {
  const building = status === "building";
  const list = edits ?? (library ? editsOf(library) : []);
  const byId = new Map((library?.entries ?? []).map((e) => [e.id, e]));
  const change = (id: string, patch: Partial<LayoutEdit>) => onEdit(list.map((e) => (e.id === id ? { ...e, ...patch } : e)));
  const move = (i: number, by: number) => {
    const j = i + by;
    if (j < 0 || j >= list.length) return;
    const next = [...list];
    [next[i], next[j]] = [next[j], next[i]];
    onEdit(next);
  };
  const names = list.map((e) => e.name.trim().toLowerCase());
  const hidden = list.filter((e) => !e.visible).length;

  return (
    <section className="sm-lib" aria-label="Layouts" data-layouts={status}>
      <div className="sm-lib-head">
        <div>
          <h3 className="sm-admin-h3">Layouts</h3>
          {library ? (
            <span className="sm-lib-summary">
              {list.length} layouts · {hidden} hidden{library.built?.leftOut ? ` · ${library.built.leftOut} left out (60 at most)` : ""}
            </span>
          ) : null}
        </div>
        <button type="button" className="sm-btn" onClick={onBuild} disabled={busy || building}>
          {building ? "Building…" : library ? "Rebuild from the file" : "Build layout library"}
        </button>
      </div>
      {building ? <p className="sm-lib-status" role="status">Reading the file, drawing every slide and proposing names. This takes a minute or two; you can keep editing meanwhile.</p> : null}
      {status === "failed" ? <p className="sm-lib-note" role="alert">The library could not be built from this file. Try again, or replace the source file.</p> : null}
      {!library && !building && status !== "failed" ? (
        <p className="sm-lib-status">No layout library yet: generated slides use the ten generic layouts. Build one to have them follow this template's own covers, dividers, timelines and end slide.</p>
      ) : null}
      {library && library.built && !library.built.renderer ? <p className="sm-lib-note">Previews are drawn approximately: the slide renderer was not available.</p> : null}
      {library && library.built && !library.built.ai ? <p className="sm-lib-note">The AI did not propose names: entries carry the file's names. Describe each purpose yourself.</p> : null}
      {library ? (
        <ol className="sm-lib-list">
          {list.map((e, i) => {
            const entry = byId.get(e.id);
            if (!entry) return null;
            const dup = names.indexOf(e.name.trim().toLowerCase()) !== i;
            const nameBad = !e.name.trim() || e.name.length > 60 || dup;
            return (
              <li key={e.id} className={`sm-lib-entry${e.visible ? "" : " is-hidden"}`} data-layout={e.id}>
                <figure className="sm-lib-pic">
                  <LayoutPreview areas={[]} src={entry.preview.fullUrl ?? null} palette={palette} labels={false} />
                  <figcaption>In the file{"slide" in entry.from ? ` · slide ${entry.from.slide}` : ` · layout "${entry.from.layout}"`}</figcaption>
                </figure>
                <figure className="sm-lib-pic">
                  <LayoutPreview areas={entry.areas} src={entry.preview.plainUrl ?? null} palette={palette} />
                  <figcaption>What people see</figcaption>
                </figure>
                <div className="sm-lib-fields">
                  <input className="sm-field" aria-label={`Name of layout ${i + 1}`} aria-invalid={nameBad} value={e.name} maxLength={60} onChange={(ev) => change(e.id, { name: ev.target.value })} />
                  {dup ? <span className="sm-lib-reason">Another layout has this name.</span> : null}
                  <textarea className="sm-field" aria-label={`Purpose of layout ${i + 1}`} value={e.purpose} maxLength={300} placeholder="What slide is it for? e.g. A schedule of 3–6 dated steps" onChange={(ev) => change(e.id, { purpose: ev.target.value })} />
                  <div className="sm-lib-kinds" role="group" aria-label={`Content kinds of layout ${i + 1}`}>
                    {LAYOUT_KINDS.map((k) => {
                      const on = e.kinds.includes(k);
                      return (
                        <button key={k} type="button" className={`sm-lib-kind${on ? " is-on" : ""}`} aria-pressed={on} onClick={() => change(e.id, { kinds: on ? e.kinds.filter((x) => x !== k) : [...e.kinds, k] })}>
                          {KIND_LABEL[k]}
                        </button>
                      );
                    })}
                  </div>
                  <div className="sm-lib-row">
                    <label>
                      <input type="checkbox" checked={e.visible} onChange={(ev) => change(e.id, { visible: ev.target.checked })} /> Offered to people
                    </label>
                    {!e.visible && entry.hiddenReason ? <span className="sm-lib-reason">Proposed hidden: {entry.hiddenReason}</span> : null}
                    <span className="sm-tpl-actions-gap" />
                    <button type="button" className="sm-btn sm-btn-small" onClick={() => onTry?.(e.id, e.name)} disabled={!onTry} title={onTry ? "One sample slide in this layout, in the draft's look" : "Save the draft first"}>
                      Try this layout with AI
                    </button>
                    <button type="button" className="sm-btn sm-btn-small" onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Move layout ${i + 1} up`}>↑</button>
                    <button type="button" className="sm-btn sm-btn-small" onClick={() => move(i, 1)} disabled={i === list.length - 1} aria-label={`Move layout ${i + 1} down`}>↓</button>
                  </div>
                  {entry.theme ? <span className="sm-lib-from">Theme: {entry.theme}</span> : null}
                </div>
              </li>
            );
          })}
        </ol>
      ) : null}
      {library && templateId ? <LayoutsUsed templateId={templateId} names={new Map(list.map((e) => [e.id, e.name]))} /> : null}
    </section>
  );
}

/** 012 (research R9): "Layouts used": how often generated decks used each layout, and who chose. */
function LayoutsUsed({ templateId, names }: { templateId: string; names: Map<string, string> }) {
  const [usage, setUsage] = useState<LayoutUsage | null>(null);
  useEffect(() => {
    let live = true;
    templatesApi
      .layoutUsage(templateId)
      .then((u) => live && setUsage(u))
      .catch(() => live && setUsage(null));
    return () => {
      live = false;
    };
  }, [templateId]);
  if (!usage || !usage.decks) return null;
  const slides = usage.chosenBy.ai + usage.chosenBy.person;
  const byPerson = slides ? Math.round((usage.chosenBy.person / slides) * 100) : 0;
  return (
    <div className="sm-lib-used" aria-label="Layouts used">
      <h4 className="sm-admin-h3">Layouts used</h4>
      <span className="sm-lib-summary">
        {usage.decks} generated {usage.decks === 1 ? "deck" : "decks"} · {slides} slides · {byPerson}% chosen by a person
      </span>
      <table className="sm-lib-used-table">
        <thead>
          <tr>
            <th scope="col">Layout</th>
            <th scope="col">Slides</th>
          </tr>
        </thead>
        <tbody>
          {usage.layouts.map((l) => (
            <tr key={l.id}>
              <td>{names.get(l.id) ?? "A layout no longer in the library"}</td>
              <td>{l.count}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Whether a set of edits can be saved (names present, unique, short enough). */
export function editsValid(edits: LayoutEdit[] | null): boolean {
  if (!edits) return true;
  const seen = new Set<string>();
  for (const e of edits) {
    const n = e.name.trim().toLowerCase();
    if (!n || e.name.length > 60 || seen.has(n) || e.purpose.length > 300) return false;
    seen.add(n);
  }
  return true;
}
