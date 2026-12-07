import { useEffect, useState } from "react";
import { pickerCounts, setAll, setChoice, setTier, slideName, type SourceSlide } from "./sourceSlides.ts";

/**
 * The slide picker of the import dialog (007-keep-original-slides, FR-001–FR-005):
 * every source slide with its number, title, preview and a "Rebuild with AI" tick box.
 * Unticked slides are kept as pictures of the original.
 */
export function SlidePicker(props: {
  slides: SourceSlide[];
  onChange: (slides: SourceSlide[]) => void;
  /** A larger picture of slide n for the preview dialog (may be drawn on demand). */
  largePreview?: (n: number) => Promise<string | undefined>;
  /** Shown while previews are still being prepared. */
  status?: string;
  /** Why nothing can be kept (no converter, failed conversion). */
  unavailable?: string;
}) {
  const { slides, onChange } = props;
  const { rebuilt, kept } = pickerCounts(slides);
  const anyKeepable = slides.some((s) => s.keepable);
  const [zoom, setZoom] = useState<{ n: number; url?: string } | null>(null);

  const open = (s: SourceSlide) => {
    setZoom({ n: s.n, url: s.preview });
    props.largePreview?.(s.n).then((url) => url && setZoom((z) => (z && z.n === s.n ? { n: s.n, url } : z)), () => {});
  };

  useEffect(() => {
    if (!zoom) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setZoom(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [zoom]);

  const zoomed = zoom ? slides.find((s) => s.n === zoom.n) : undefined;

  return (
    <section className="sl-slide-picker" aria-label="Slides to rebuild">
      <div className="sl-slide-picker-head">
        <strong>Slides</strong>
        <span className="sl-slide-picker-count" role="status">
          {rebuilt} rebuilt · {kept} kept
        </span>
        <span className="sl-slide-picker-all">
          <button type="button" onClick={() => onChange(setAll(slides, "rebuild"))} disabled={kept === 0}>Tick all</button>
          <button type="button" onClick={() => onChange(setAll(slides, "keep"))} disabled={!anyKeepable || rebuilt === slides.filter((s) => !s.keepable).length}>Untick all</button>
        </span>
      </div>
      <p className="sl-slide-picker-hint">
        Ticked slides are rebuilt by the AI. Untick a slide to keep it exactly as it is: it goes into the deck as a picture of
        the original, and the AI never sees it.
      </p>
      <p className="sl-slide-picker-hint">
        <strong>Faithful</strong> keeps the original's layout, colours and pictures and adds one animation.{" "}
        <strong>Redesign</strong> keeps every word, number and picture but builds a new layout. Each slide is pre-set; change it if you like.
      </p>
      {props.unavailable ? <p className="sl-slide-picker-note">{props.unavailable}</p> : null}
      {props.status ? <p className="sl-slide-picker-note">{props.status}</p> : null}
      <ol className="sl-slide-picker-list">
        {slides.map((s) => {
          const name = slideName(s);
          return (
            <li key={s.n} className={s.choice === "keep" ? "is-kept" : ""}>
              <label className="sl-slide-picker-tick">
                <input
                  type="checkbox"
                  checked={s.choice !== "keep"}
                  disabled={!s.keepable}
                  onChange={(e) => onChange(setChoice(slides, s.n, e.target.checked ? "rebuild" : "keep"))}
                  aria-label={`Rebuild slide ${s.label} (${name}) with AI`}
                />
              </label>
              <button type="button" className="sl-slide-picker-thumb" onClick={() => open(s)} disabled={!s.preview} title={s.preview ? "Show larger" : undefined}>
                {s.preview ? <img src={s.preview} alt="" /> : <span>{s.label}</span>}
              </button>
              <span className="sl-slide-picker-text">
                <span className="sl-slide-picker-num">{s.label}</span>
                <span className="sl-slide-picker-title">{name}</span>
                <span className="sl-slide-picker-state">
                  {!s.keepable && !props.status ? "Preview not available — this slide can only be rebuilt" : s.choice === "keep" ? "Kept as the original" : "Rebuilt with AI"}
                </span>
              </span>
              {s.choice !== "keep" ? (
                <span className="sl-slide-picker-tier" role="radiogroup" aria-label={`How slide ${s.label} is rebuilt`} title={s.tierReason ? `Suggested: ${s.autoTier === "B" ? "Redesign" : "Faithful"} (${s.tierReason})` : undefined}>
                  {(["A", "B"] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      role="radio"
                      aria-checked={(s.tier ?? "A") === t}
                      className={(s.tier ?? "A") === t ? "is-on" : ""}
                      onClick={() => onChange(setTier(slides, s.n, t))}
                    >
                      {t === "A" ? "Faithful" : "Redesign"}
                    </button>
                  ))}
                  {s.autoTier && s.tier !== s.autoTier ? (
                    <button type="button" className="sl-slide-picker-tier-reset" onClick={() => onChange(setTier(slides, s.n, "auto"))} title="Back to the suggested choice">
                      Reset
                    </button>
                  ) : null}
                </span>
              ) : null}
            </li>
          );
        })}
      </ol>
      {rebuilt === 0 && slides.length ? <p className="sl-slide-picker-note">No slide will be rebuilt: the deck will hold the original slides only, with no AI.</p> : null}
      {zoom ? (
        <div className="sl-slide-picker-zoom" role="dialog" aria-modal="true" aria-label={`Slide ${zoomed?.label ?? zoom.n}`} onClick={() => setZoom(null)}>
          <figure onClick={(e) => e.stopPropagation()}>
            {zoom.url ? <img src={zoom.url} alt={`Slide ${zoomed?.label ?? zoom.n}`} /> : <span>Loading…</span>}
            <figcaption>
              {zoomed ? `${zoomed.label} · ${slideName(zoomed)}` : ""}
              <button type="button" onClick={() => setZoom(null)}>Close</button>
            </figcaption>
          </figure>
        </div>
      ) : null}
    </section>
  );
}
