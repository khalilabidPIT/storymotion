"use client";
import { useEffect, useState } from "react";
import type { DeckBrand, Palette } from "../brand.ts";
import { getTemplate } from "../templates.ts";
import { BRAND_FONTS, resolveBrand, type RichDeck } from "../rich/shell.ts";

/**
 * BrandPanel — live theming for the rich deck. Palette presets + custom colors +
 * font + logo + the top bar (deck title, which labels show). Writes the deck's brand overrides; the stage turns them into CSS
 * variables, so every slide (and the export) rebrands instantly.
 */

interface Preset {
  name: string;
  palette: Palette;
}

const PRESETS: Preset[] = [
  { name: "CrossLync", palette: { bg: "#04121f", fg: "#eaf6ff", accent: "#28b7ff", accent2: "#51dec2" } },
  { name: "Capgemini", palette: { bg: "#0a0a14", fg: "#f2f2f7", accent: "#12abdb", accent2: "#2b0a3d" } },
  { name: "Slate", palette: { bg: "#0f172a", fg: "#e2e8f0", accent: "#818cf8", accent2: "#38bdf8" } },
  { name: "Warm", palette: { bg: "#1a1310", fg: "#f7ede2", accent: "#f59e0b", accent2: "#ef7d5a" } },
  { name: "Light", palette: { bg: "#f7f8fa", fg: "#111827", accent: "#2563eb", accent2: "#0ea5e9" } },
  { name: "Forge", palette: { bg: "#070b17", fg: "#ecf1ff", accent: "#2f8cff", accent2: "#9a5cff" } },
  { name: "CrossLync Light", palette: { bg: "#f6f8fb", fg: "#0b1b2b", accent: "#0b84e0", accent2: "#6b4ee6" } },
  { name: "PiDF Light", palette: { bg: "#f5f7fc", fg: "#121829", accent: "#1b6fe0", accent2: "#7b3fd4" } },
];

export function BrandPanel({ deck, onChange, onTitle }: { deck: RichDeck; onChange: (brand: DeckBrand) => void; onTitle: (title: string) => void }) {
  const brand = deck.brand ?? {};
  const { palette } = resolveBrand(deck);
  const template = getTemplate(deck.templateId);

  const set = (patch: DeckBrand) => onChange({ ...brand, ...patch });
  const setColor = (key: keyof Palette, value: string) => set({ palette: { ...palette, [key]: value } });

  const onLogo = async (file: File) => set({ logoUrl: await fileToDataUrl(file) });

  return (
    <div className="sl-brand-panel">
      <section>
        <span className="sl-field-label">Palette presets</span>
        <div className="sl-preset-grid">
          {[{ name: `${template.name} (template)`, palette: template.theme.palette }, ...PRESETS].map((p) => (
            <button
              key={p.name}
              className={samePalette(p.palette, palette) ? "sl-preset sl-preset-on" : "sl-preset"}
              onClick={() => set({ palette: p.palette })}
              title={p.name}
            >
              <span className="sl-preset-swatch" style={{ background: p.palette.bg }}>
                <i style={{ background: p.palette.accent }} />
                <i style={{ background: p.palette.accent2 }} />
              </span>
              <small>{p.name}</small>
            </button>
          ))}
        </div>
      </section>

      <section>
        <span className="sl-field-label">Custom colors</span>
        <div className="sl-color-rows">
          {(["bg", "fg", "accent", "accent2"] as (keyof Palette)[]).map((key) => (
            <label key={key} className="sl-color-row">
              <span>{key}</span>
              <input type="color" value={normalizeHex(palette[key])} onChange={(e) => setColor(key, e.target.value)} />
              <HexInput value={palette[key]} onCommit={(v) => setColor(key, v)} />
            </label>
          ))}
        </div>
      </section>

      <section>
        <span className="sl-field-label">Font</span>
        <select value={brand.font ?? ""} onChange={(e) => set({ font: e.target.value || null })}>
          <option value="">{template.name} default</option>
          {BRAND_FONTS.map((f) => (
            <option key={f.name} value={f.name}>
              {f.name}
            </option>
          ))}
        </select>
      </section>

      <section>
        <span className="sl-field-label">Logo</span>
        <input type="file" accept="image/*" onChange={(e) => e.target.files?.[0] && onLogo(e.target.files[0])} />
        {brand.logoUrl ? (
          <div className="sl-logo-preview">
            <img src={brand.logoUrl} alt="logo preview" />
            <button onClick={() => set({ logoUrl: null })}>Remove</button>
          </div>
        ) : null}
      </section>

      <section>
        <span className="sl-field-label">Top bar</span>
        <label className="sl-topbar-field">
          <span>Deck title</span>
          <TextInput value={deck.title} onCommit={onTitle} />
        </label>
        <label className="sl-check-row">
          <input type="checkbox" checked={brand.showDeckTitle !== false} onChange={(e) => set({ showDeckTitle: e.target.checked })} />
          <span>Show the deck title (top left)</span>
        </label>
        <label className="sl-check-row">
          <input type="checkbox" checked={brand.showSlideLabel !== false} onChange={(e) => set({ showSlideLabel: e.target.checked })} />
          <span>Show the slide label (top right: its chapter or title)</span>
        </label>
        <label className="sl-check-row">
          <input type="checkbox" checked={brand.showSlideDots !== false} onChange={(e) => set({ showSlideDots: e.target.checked })} />
          <span>Show the slide dots (navigation at the right edge)</span>
        </label>
        <small className="sl-field-hint">Rename a slide by double-clicking it in the Screens list.</small>
      </section>

      {deck.brand && (deck.brand.palette || deck.brand.font || deck.brand.logoUrl || deck.brand.showDeckTitle === false || deck.brand.showSlideLabel === false || deck.brand.showSlideDots === false) ? (
        <section>
          <button onClick={() => onChange({})}>↺ Reset to {template.name} template</button>
        </section>
      ) : null}
    </div>
  );
}

/** A text field that commits on blur or Enter (empty keeps the old value). */
function TextInput({ value, onCommit }: { value: string; onCommit: (value: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    const next = draft.trim();
    if (next && next !== value) onCommit(next);
    else setDraft(value);
  };
  return (
    <input
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
    />
  );
}

/** A hex text field that keeps the user's draft and only commits complete colours. */
function HexInput({ value, onCommit }: { value: string; onCommit: (value: string) => void }) {
  const [draft, setDraft] = useState(value);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setDraft(value);
  }, [value, focused]);
  return (
    <input
      className="sl-hex-input"
      value={draft}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onChange={(e) => {
        const next = e.target.value.trim();
        setDraft(next);
        if (/^#[0-9a-fA-F]{6}$/.test(next)) onCommit(next);
      }}
    />
  );
}

function samePalette(a: Palette, b: Palette): boolean {
  return (["bg", "fg", "accent", "accent2"] as const).every((k) => a[k].toLowerCase() === b[k].toLowerCase());
}

/** color inputs need a 6-digit hex; fall back gracefully for 3/8-digit values. */
function normalizeHex(value: string): string {
  if (/^#[0-9a-fA-F]{6}$/.test(value)) return value;
  if (/^#[0-9a-fA-F]{3}$/.test(value)) {
    return "#" + value.slice(1).split("").map((c) => c + c).join("");
  }
  if (/^#[0-9a-fA-F]{8}$/.test(value)) return value.slice(0, 7);
  return "#000000";
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}
