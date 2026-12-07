"use client";
/**
 * The outline review (012-template-layouts US3, FR-009): the planned slides with the layout each
 * one will use, before anything is generated. The person can pick another layout per slide (the
 * template's visible layouts, or the ten generic ones), or leave it to the AI.
 */
import { useState } from "react";
import { GENERIC_PICKER_LAYOUTS, LayoutPicker, LayoutPreview, type PickerLayout } from "../rich/LayoutPicker.tsx";
import type { OutlinePlan } from "../rich/client.ts";

export function OutlineReview({
  plan,
  onChange,
  onBack,
  onGenerate,
  palette,
}: {
  plan: OutlinePlan;
  onChange: (next: OutlinePlan) => void;
  onBack: () => void;
  onGenerate: () => void;
  palette?: { bg: string; fg: string; accent: string };
}) {
  const [open, setOpen] = useState<string | null>(null);
  const layouts: PickerLayout[] = plan.layouts?.length ? plan.layouts : GENERIC_PICKER_LAYOUTS;
  const byId = new Map(layouts.map((l) => [l.id, l]));
  const choose = (id: string, layout: string | null) => {
    onChange({ ...plan, slides: plan.slides.map((s) => (s.id === id ? { ...s, layout, layoutBy: layout ? "person" : "ai" } : s)) });
    setOpen(null);
  };

  return (
    <div className="sm-outline">
      <ol className="sm-outline-list">
        {plan.slides.map((s, i) => {
          const layout = s.layout ? byId.get(s.layout) : undefined;
          const newChapter = s.chapter && (i === 0 || plan.slides[i - 1].chapter !== s.chapter);
          return (
            <li key={s.id} className="sm-outline-slide">
              {newChapter ? <span className="sm-outline-chapter">{s.chapter}</span> : null}
              <div className="sm-outline-row">
                <span className="sm-outline-n">{i + 1}</span>
                <div className="sm-outline-text">
                  <strong>{s.title}</strong>
                  <span className="sm-outline-brief">{(s.brief.split("\n").find((l) => l.trim()) ?? "").replace(/^[-•*]\s*/, "").replace(/\*/g, "")}</span>
                </div>
                <button
                  type="button"
                  className="sm-outline-layout"
                  aria-expanded={open === s.id}
                  aria-label={`Layout of slide ${i + 1}: ${layout ? layout.name : "chosen by the AI"}. Change`}
                  onClick={() => setOpen(open === s.id ? null : s.id)}
                >
                  {layout ? <LayoutPreview areas={layout.areas} src={layout.preview} palette={palette} labels={false} /> : <span className="sm-layout-auto-mark" aria-hidden>✦</span>}
                  <span className="sm-outline-layout-name">
                    {layout ? layout.name : "Let AI choose"}
                    <em>{s.layoutBy === "person" ? "your choice" : "AI"}</em>
                  </span>
                </button>
              </div>
              {open === s.id ? (
                <LayoutPicker layouts={layouts} value={s.layoutBy === "person" ? s.layout : null} onChange={(id) => choose(s.id, id)} palette={palette} auto label={`Layout of slide ${i + 1}`} />
              ) : null}
            </li>
          );
        })}
      </ol>
      <div className="sl-wizard-actions">
        <button onClick={onBack}>← Back</button>
        <button className="sl-primary" onClick={onGenerate}>
          Generate deck
        </button>
      </div>
    </div>
  );
}
