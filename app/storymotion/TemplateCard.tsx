"use client";
import { useEffect, useState, type CSSProperties } from "react";
import type { Template } from "./templates.ts";
import type { Theme } from "./brand.ts";

/** The template's theme as the CSS variables the preview mock reads. */
function themeToCssVars(theme: Theme): CSSProperties {
  return {
    "--sl-bg": theme.palette.bg,
    "--sl-fg": theme.palette.fg,
    "--sl-accent": theme.palette.accent,
    "--sl-accent2": theme.palette.accent2,
    "--sl-font": theme.font,
  } as CSSProperties;
}

/**
 * TemplatePreview — an animated preview for a template card.
 *   - With ≥2 frames: crossfades through the screenshots (an animated "GIF"
 *     feel) so the user sees the template in motion before choosing.
 *   - With 1 frame: shows it statically.
 *   - With no frames: falls back to a theme-coloured mini-slide mock.
 * A frame that fails to load is hidden, so a missing screenshot degrades to the
 * remaining frames or the mock.
 */
export function TemplatePreview({ frames, name, active }: { frames?: string[]; name: string; active: boolean }) {
  const list = frames ?? [];
  const [idx, setIdx] = useState(0);
  const [broken, setBroken] = useState<Record<number, boolean>>({});

  const usable = list.filter((_, i) => !broken[i]);

  useEffect(() => {
    if (usable.length < 2) return;
    const id = setInterval(() => setIdx((i) => (i + 1) % list.length), active ? 1800 : 2600);
    return () => clearInterval(id);
  }, [usable.length, list.length, active]);

  if (usable.length === 0) {
    return <TemplateMock name={name} />;
  }

  let show = idx % list.length;
  for (let n = 0; n < list.length && broken[show]; n++) show = (show + 1) % list.length;

  return (
    <>
      {list.map((src, i) => (
        <img
          key={src}
          src={src}
          alt={`${name} preview`}
          className={i === show ? "sl-tpl-frame sl-tpl-frame-on" : "sl-tpl-frame"}
          onError={() => setBroken((b) => ({ ...b, [i]: true }))}
        />
      ))}
      {usable.length > 1 ? <span className="sl-tpl-playing" aria-hidden>▸ preview</span> : null}
    </>
  );
}

/**
 * TemplateMock — a tiny slide rendered in the template's own theme variables,
 * used only when a template has no screenshot frames yet.
 */
export function TemplateMock({ name }: { name: string }) {
  return (
    <span className="sl-tpl-mock" aria-hidden>
      <i className="sl-tpl-orb" />
      <i className="sl-tpl-eyebrow" />
      <b className="sl-tpl-title">{name}</b>
      <i className="sl-tpl-line" />
      <i className="sl-tpl-line sl-tpl-line-short" />
    </span>
  );
}

/**
 * TemplateCard — the full rich template card (animated thumbnail + name +
 * "See it live" link + description). Shared by the wizard's picker and the
 * home page so both look identical.
 */
export function TemplateCard({
  template,
  active,
  onChoose,
}: {
  template: Template;
  active?: boolean;
  onChoose: (id: string) => void;
}) {
  const t = template;
  return (
    <div
      className={active ? "sl-template-card sl-template-active" : "sl-template-card"}
      onClick={() => onChoose(t.id)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && onChoose(t.id)}
    >
      <span className="sl-template-thumb" style={themeToCssVars(t.theme)}>
        <TemplatePreview frames={t.frames} name={t.name} active={!!active} />
      </span>
      <span className="sl-template-row">
        <span className="sl-template-name">{t.name}</span>
        {t.demoUrl ? (
          <a
            className="sl-template-demo"
            href={t.demoUrl}
            target="_blank"
            rel="noreferrer"
            onClick={(e) => e.stopPropagation()}
          >
            See it live ↗
          </a>
        ) : null}
      </span>
      <span className="sl-template-desc">{t.description}</span>
    </div>
  );
}
