"use client";
import { useRef } from "react";
import { LIMITS, type LogoPlacement, type TemplateLook } from "./api.ts";

const PLACEMENTS: Array<{ id: LogoPlacement; label: string }> = [
  { id: "title_closing", label: "Title and closing slides" },
  { id: "corner", label: "Every slide, small in the corner" },
  { id: "none", label: "Nowhere" },
];

/**
 * Choose the previews people see in the picker (up to 6, in order) and the logo with where
 * it appears on generated slides (005-admin-templates FR-003, FR-019). Candidates come from
 * the file (cover image, slide captures), the sample slides, or the admin's own pictures.
 */
export function PreviewPicker({
  look,
  candidates,
  urls,
  onChange,
  onAddPicture,
  busy = false,
}: {
  look: TemplateLook;
  candidates: { previews: string[]; logos: string[] };
  urls: Record<string, string>;
  onChange: (look: TemplateLook) => void;
  onAddPicture: (file: File, role: "preview" | "logo") => void;
  busy?: boolean;
}) {
  const previewInput = useRef<HTMLInputElement>(null);
  const logoInput = useRef<HTMLInputElement>(null);
  const chosen = look.previews;
  const others = candidates.previews.filter((sha) => !chosen.includes(sha));
  const full = chosen.length >= LIMITS.previews;

  const toggle = (sha: string) =>
    onChange({ ...look, previews: chosen.includes(sha) ? chosen.filter((s) => s !== sha) : full ? chosen : [...chosen, sha] });
  const move = (i: number, by: number) => {
    const next = [...chosen];
    const j = i + by;
    if (j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j], next[i]];
    onChange({ ...look, previews: next });
  };
  const pick = (input: HTMLInputElement | null, role: "preview" | "logo") => {
    const file = input?.files?.[0];
    if (file) onAddPicture(file, role);
    if (input) input.value = "";
  };

  return (
    <div className="sm-tpl-pictures">
      <fieldset className="sm-tpl-fieldset">
        <legend>Previews in the picker <span className="sm-log-sub">({chosen.length} of {LIMITS.previews})</span></legend>
        {chosen.length ? (
          <ol className="sm-tpl-thumbs">
            {chosen.map((sha, i) => (
              <li key={sha} className="sm-tpl-thumb on" data-preview={sha}>
                <img src={urls[sha]} alt={`Preview ${i + 1}`} />
                <span className="sm-tpl-thumb-actions">
                  <button type="button" className="sm-btn sm-btn-icon" aria-label={`Move preview ${i + 1} earlier`} onClick={() => move(i, -1)} disabled={i === 0}>↑</button>
                  <button type="button" className="sm-btn sm-btn-icon" aria-label={`Move preview ${i + 1} later`} onClick={() => move(i, 1)} disabled={i === chosen.length - 1}>↓</button>
                  <button type="button" className="sm-btn sm-btn-icon" aria-label={`Remove preview ${i + 1}`} onClick={() => toggle(sha)}>✕</button>
                </span>
              </li>
            ))}
          </ol>
        ) : (
          <p className="sm-decks-note">No preview chosen: people will see the template's colours only.</p>
        )}
        {others.length ? (
          <>
            <p className="sm-tpl-hint">More pictures you can show:</p>
            <ul className="sm-tpl-thumbs">
              {others.map((sha) => (
                <li key={sha} className="sm-tpl-thumb">
                  <button type="button" className="sm-tpl-thumb-add" onClick={() => toggle(sha)} disabled={full} aria-label="Show this preview">
                    <img src={urls[sha]} alt="" />
                    <span>{full ? "6 chosen" : "+ Show"}</span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        ) : null}
        <button type="button" className="sm-btn" onClick={() => previewInput.current?.click()} disabled={busy}>Add screenshot…</button>
        <input ref={previewInput} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={() => pick(previewInput.current, "preview")} />
      </fieldset>

      <fieldset className="sm-tpl-fieldset">
        <legend>Logo</legend>
        <div className="sm-tpl-logos" role="radiogroup" aria-label="Logo">
          <label className={`sm-tpl-logo ${look.logo ? "" : "on"}`}>
            <input type="radio" name="sm-tpl-logo" checked={!look.logo} onChange={() => onChange({ ...look, logo: null })} />
            <span>No logo</span>
          </label>
          {candidates.logos.map((sha) => (
            <label key={sha} className={`sm-tpl-logo ${look.logo?.sha256 === sha ? "on" : ""}`}>
              <input
                type="radio"
                name="sm-tpl-logo"
                checked={look.logo?.sha256 === sha}
                onChange={() => onChange({ ...look, logo: { sha256: sha, mediaType: look.logo?.mediaType ?? "image/png", placement: look.logo?.placement ?? "title_closing" } })}
              />
              <img src={urls[sha]} alt="Logo" />
            </label>
          ))}
        </div>
        <button type="button" className="sm-btn" onClick={() => logoInput.current?.click()} disabled={busy}>Add logo…</button>
        <input ref={logoInput} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={() => pick(logoInput.current, "logo")} />
        <div className="sm-tpl-placement" role="radiogroup" aria-label="Where the logo appears">
          {PLACEMENTS.map((p) => (
            <label key={p.id} className={!look.logo ? "off" : ""}>
              <input
                type="radio"
                name="sm-tpl-placement"
                disabled={!look.logo}
                checked={!!look.logo && look.logo.placement === p.id}
                onChange={() => look.logo && onChange({ ...look, logo: { ...look.logo, placement: p.id } })}
              />
              {p.label}
            </label>
          ))}
        </div>
      </fieldset>
    </div>
  );
}
