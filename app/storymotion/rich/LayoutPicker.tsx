/**
 * Layout previews and a layout picker (012-template-layouts, research R3). A preview is the
 * layout's text-free picture with labelled stand-ins drawn over it from its areas; with no
 * picture (no slide renderer), the layout is drawn from its areas in the template's colours.
 * Shared by the back-office library, the wizard's outline review and the editor's Change layout.
 */
import type { CSSProperties } from "react";

export type PreviewArea = { kind: "title" | "text" | "picture" | "figure" | "decoration"; x: number; y: number; w: number; h: number; fill?: string };

export type PickerLayout = {
  id: string;
  name: string;
  purpose?: string;
  kinds?: string[];
  theme?: string;
  areas: PreviewArea[];
  /** The text-free picture's URL, or null (drawn from the areas). */
  preview: string | null;
};

const LABEL: Record<PreviewArea["kind"], string> = { title: "Title", text: "Text", picture: "Picture", figure: "Figure", decoration: "" };

/** A layout's preview: its picture (or a drawing of its areas) with labelled stand-ins. */
export function LayoutPreview({
  areas,
  src,
  palette,
  labels = true,
  className = "",
}: {
  areas: PreviewArea[];
  src?: string | null;
  palette?: { bg: string; fg: string; accent: string };
  labels?: boolean;
  className?: string;
}) {
  const shown = areas.filter((a) => a.kind !== "decoration");
  const style: CSSProperties = src ? {} : { background: palette?.bg ?? "#f4f6fa" };
  return (
    <div className={`sm-layout-preview ${className}`} style={style}>
      {src ? <img src={src} alt="" loading="lazy" /> : null}
      {!src
        ? areas
            .filter((a) => a.kind === "decoration")
            .slice(0, 12)
            .map((a, i) => (
              <span key={`d${i}`} className="sm-layout-deco" style={{ left: `${a.x}%`, top: `${a.y}%`, width: `${a.w}%`, height: `${a.h}%`, background: a.fill ?? palette?.accent ?? "#c9d3e3" }} />
            ))
        : null}
      {shown.map((a, i) => (
        <span key={i} className={`sm-layout-area sm-layout-area-${a.kind}`} style={{ left: `${a.x}%`, top: `${a.y}%`, width: `${a.w}%`, height: `${a.h}%` }}>
          {labels && a.w >= 6 && a.h >= 4 ? <span>{LABEL[a.kind]}</span> : null}
        </span>
      ))}
    </div>
  );
}

/**
 * A grid of layouts to pick one: the current one marked, keyboard-selectable (radio group).
 * `auto` adds a "Let AI choose" option (value null).
 */
export function LayoutPicker({
  layouts,
  value,
  onChange,
  palette,
  auto = false,
  label = "Layout",
}: {
  layouts: PickerLayout[];
  value: string | null;
  onChange: (id: string | null) => void;
  palette?: { bg: string; fg: string; accent: string };
  auto?: boolean;
  label?: string;
}) {
  return (
    <div className="sm-layout-picker" role="radiogroup" aria-label={label}>
      {auto ? (
        <button type="button" role="radio" aria-checked={value === null} className={`sm-layout-option sm-layout-auto${value === null ? " is-on" : ""}`} onClick={() => onChange(null)}>
          <span className="sm-layout-auto-mark" aria-hidden>✦</span>
          <span className="sm-layout-name">Let AI choose</span>
        </button>
      ) : null}
      {layouts.map((l) => (
        <button
          key={l.id}
          type="button"
          role="radio"
          aria-checked={value === l.id}
          className={`sm-layout-option${value === l.id ? " is-on" : ""}`}
          onClick={() => onChange(l.id)}
          title={l.purpose || l.name}
        >
          <LayoutPreview areas={l.areas} src={l.preview} palette={palette} labels={false} />
          <span className="sm-layout-name">{l.name}</span>
          {l.purpose ? <span className="sm-layout-purpose">{l.purpose}</span> : null}
        </button>
      ))}
    </div>
  );
}

/** 012: the ten generic layouts (templates without a library), drawn from simple areas. */
const T = (x: number, y: number, w: number, h: number): PreviewArea => ({ kind: "title", x, y, w, h });
const X = (x: number, y: number, w: number, h: number): PreviewArea => ({ kind: "text", x, y, w, h });
const F = (x: number, y: number, w: number, h: number): PreviewArea => ({ kind: "figure", x, y, w, h });
export const GENERIC_PICKER_LAYOUTS: PickerLayout[] = [
  { id: "title", name: "Title", purpose: "Opens the deck", areas: [T(10, 38, 80, 16), X(10, 58, 60, 8)], preview: null },
  { id: "statement", name: "Statement", purpose: "One strong message", areas: [T(12, 30, 76, 34)], preview: null },
  { id: "split", name: "Split", purpose: "Text beside a visual", areas: [T(6, 10, 42, 12), X(6, 26, 42, 60), F(54, 10, 40, 76)], preview: null },
  { id: "cards", name: "Cards", purpose: "Three to four parallel points", areas: [T(6, 8, 88, 12), X(6, 28, 27, 58), X(37, 28, 27, 58), X(68, 28, 27, 58)], preview: null },
  { id: "metrics", name: "Metrics", purpose: "Key numbers", areas: [T(6, 8, 88, 12), F(6, 32, 27, 36), F(37, 32, 27, 36), F(68, 32, 27, 36)], preview: null },
  { id: "timeline", name: "Timeline", purpose: "Steps over time", areas: [T(6, 8, 88, 12), F(6, 44, 88, 6), X(6, 56, 20, 24), X(30, 56, 20, 24), X(54, 56, 20, 24), X(78, 56, 16, 24)], preview: null },
  { id: "list", name: "List", purpose: "A title and points", areas: [T(6, 8, 88, 12), X(6, 26, 88, 62)], preview: null },
  { id: "comparison", name: "Comparison", purpose: "Two sides side by side", areas: [T(6, 8, 88, 12), X(6, 26, 42, 62), X(52, 26, 42, 62)], preview: null },
  { id: "quote", name: "Quote", purpose: "A quotation", areas: [X(14, 28, 72, 30), X(14, 64, 40, 6)], preview: null },
  { id: "closing", name: "Closing", purpose: "Ends the deck", areas: [T(14, 34, 72, 18), X(14, 58, 50, 8)], preview: null },
];
