"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { apiFetch } from "../../auth/api.ts";
import { fontsFromNames } from "../../fonts.ts";
import { COMPONENT_GUIDE, buildDeckHtml, type DeckLook, type RichDeck } from "../../rich/shell.ts";
import { applyRichEvent, type RichEvent } from "../../rich/deck.ts";
import { AdminApiError, templatesApi, type TemplateLook } from "./api.ts";

/** The fixed sample: a title slide and a content slide (005-admin-templates, research R9). */
const FIXED_SLIDES: RichDeck["slides"] = [
  {
    id: "sample-title",
    title: "Title",
    chapter: "INTRO",
    status: "ready",
    html: '<div class="stack center"><p class="kicker" data-reveal>Quarterly review</p><h1 class="title" data-reveal>Delivering <span class="grad">on time</span>, every time</h1><p class="lead" data-reveal>How we cut late deliveries in half</p></div>',
  },
  {
    id: "sample-content",
    title: "The plan",
    chapter: "PLAN",
    status: "ready",
    html: '<div class="stack"><p class="kicker" data-reveal><b>02</b> The plan</p><h2 class="h2" data-reveal>Three moves, <span class="grad">one goal</span></h2><div class="cols-3"><div class="card" data-reveal><h3 class="h3">Re-plan live</h3><p>Routes updated every 15 minutes.</p></div><div class="card" data-reveal><h3 class="h3">Guide drivers</h3><p>The next stop, always on screen.</p></div><div class="card" data-reveal><h3 class="h3">Review weekly</h3><p>The worst routes, fixed first.</p></div></div><p class="mono small muted" data-reveal>PILOT · 2 CITIES · 6 WEEKS</p></div>',
  },
  {
    id: "sample-closing",
    title: "Closing",
    chapter: "ASK",
    status: "ready",
    html: '<div class="stack center"><p class="statement" data-reveal>Approve the <span class="grad">roll-out</span></p><p class="lead" data-reveal>12 cities by the end of the year</p></div>',
  },
];

/** Logo pictures as data: URLs (the sample page loads nothing from the network). */
const logoCache = new Map<string, Promise<string | null>>();
function logoDataUrl(url: string): Promise<string | null> {
  if (!logoCache.has(url)) {
    logoCache.set(
      url,
      apiFetch(url)
        .then((r) => (r.ok ? r.blob() : null))
        .then(
          (blob) =>
            blob &&
            new Promise<string>((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(String(reader.result));
              reader.onerror = () => reject(reader.error);
              reader.readAsDataURL(blob);
            }),
        )
        .catch(() => null),
    );
  }
  return logoCache.get(url)!;
}

/** The deck look the sample slides use: exactly what a new deck will keep. */
export function sampleLook(look: TemplateLook, logoUrl: string | null): DeckLook {
  return {
    version: 1,
    name: look.name || "Template",
    palette: look.palette,
    fonts: fontsFromNames(look.fonts),
    logo: look.logo && logoUrl ? { url: logoUrl, placement: look.logo.placement } : null,
  };
}

/** The sample deck's HTML (the same shell every StoryMotion deck uses). */
export function sampleHtml(look: TemplateLook, logoUrl: string | null, slides: RichDeck["slides"] = FIXED_SLIDES): string {
  return buildDeckHtml({ title: look.name || "Sample", templateId: "sample", slides, look: sampleLook(look, logoUrl) });
}

/**
 * The instant sample (updates as the admin edits) and "Try it with AI": 3 real slides from a
 * short built-in story in the draft's look and guide, streamed and never saved (FR-006).
 * "Use as previews" turns the slides shown into preview pictures.
 */
export function SamplePreview({
  templateId,
  look,
  urls,
  hasDraft,
  onPreviews,
  onError,
  tryLayout,
}: {
  templateId: string;
  look: TemplateLook;
  urls: Record<string, string>;
  /** "Try it with AI" uses the saved draft: off while there is none. */
  hasDraft: boolean;
  onPreviews: (template: unknown) => void;
  onError: (e: unknown) => void;
  /** 012: a "Try this layout with AI" request (a new nonce starts it). */
  tryLayout?: { id: string; name: string; nonce: number } | null;
}) {
  const [logo, setLogo] = useState<string | null>(null);
  const [html, setHtml] = useState(() => sampleHtml(look, null));
  const [ai, setAi] = useState<RichDeck | null>(null);
  const [aiState, setAiState] = useState<"idle" | "running" | "error">("idle");
  const [aiMessage, setAiMessage] = useState<string | null>(null);
  const [capturing, setCapturing] = useState(false);
  const controller = useRef<AbortController | null>(null);

  const logoUrl = look.logo ? urls[look.logo.sha256] : null;
  useEffect(() => {
    let live = true;
    if (!logoUrl) setLogo(null);
    else logoDataUrl(logoUrl).then((d) => live && setLogo(d));
    return () => {
      live = false;
    };
  }, [logoUrl]);

  // Re-render the fixed sample on every change, a little after typing stops.
  const key = JSON.stringify([look.name, look.palette, look.fonts, look.logo?.placement, logo]);
  useEffect(() => {
    const t = setTimeout(() => setHtml(sampleHtml(look, logo)), 150);
    return () => clearTimeout(t);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  const aiHtml = useMemo(() => (ai && ai.slides.some((s) => s.status === "ready") ? sampleHtml(look, logo, ai.slides.filter((s) => s.status === "ready")) : null), [ai, key]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => controller.current?.abort(), []);

  const [inLayout, setInLayout] = useState<string | null>(null);
  const tryAi = async (layout?: { id: string; name: string }) => {
    setInLayout(layout ? layout.name : null);
    controller.current?.abort();
    const ctrl = new AbortController();
    controller.current = ctrl;
    setAi({ title: "Sample", templateId: "sample", slides: [] });
    setAiState("running");
    setAiMessage(null);
    try {
      await templatesApi.streamSample(
        templateId,
        COMPONENT_GUIDE,
        (event) => {
          if (ctrl.signal.aborted) return;
          if (event.type === "error") {
            setAiState("error");
            setAiMessage("The AI is unavailable right now. The fixed sample still shows the look.");
          }
          setAi((d) => (d ? applyRichEvent(d, event as RichEvent) : d));
        },
        ctrl.signal,
        layout?.id,
      );
      setAiState((s) => (s === "error" ? s : "idle"));
    } catch (e) {
      if (ctrl.signal.aborted) return;
      onError(e);
      setAiState("error");
      setAiMessage(e instanceof AdminApiError && e.code === "no_draft" ? "Save the draft first." : "The AI is unavailable right now. The fixed sample still shows the look.");
    }
  };

  const usePreviews = async () => {
    setCapturing(true);
    try {
      const r = await templatesApi.captureSamplePreviews(templateId, aiHtml ?? html);
      onPreviews(r.template);
    } catch (e) {
      onError(e);
      setAiMessage(e instanceof AdminApiError && e.message !== e.code ? e.message : "The slides could not be turned into pictures.");
    } finally {
      setCapturing(false);
    }
  };

  // 012: the layout library's "Try this layout with AI".
  useEffect(() => {
    if (tryLayout) void tryAi(tryLayout);
  }, [tryLayout?.nonce]); // eslint-disable-line react-hooks/exhaustive-deps

  const ready = ai ? ai.slides.filter((s) => s.status === "ready").length : 0;
  const total = inLayout ? 1 : 3;
  return (
    <div className="sm-tpl-sample">
      <div className="sm-tpl-sample-head">
        <h3>Sample slides</h3>
        <div className="sm-tpl-sample-actions">
          <button type="button" className="sm-btn" onClick={() => void tryAi()} disabled={!hasDraft || aiState === "running"} title={hasDraft ? "3 slides from a short story, in this look and style guide" : "Save the draft first"}>
            {aiState === "running" ? `Generating… ${ready}/${total}` : "Try it with AI"}
          </button>
          <button type="button" className="sm-btn" onClick={usePreviews} disabled={!hasDraft || capturing || aiState === "running"}>
            {capturing ? "Taking pictures…" : "Use as previews"}
          </button>
        </div>
      </div>
      {aiMessage ? <p className="sm-field-error" role="status">{aiMessage}</p> : null}
      <div className="sm-tpl-frames">
        <figure>
          <iframe title="Fixed sample" className="sm-tpl-frame" sandbox="allow-scripts" srcDoc={html} />
          <figcaption>Instant sample</figcaption>
        </figure>
        {ai ? (
          <figure>
            {aiHtml ? <iframe title="AI sample" className="sm-tpl-frame" sandbox="allow-scripts" srcDoc={aiHtml} /> : <div className="sm-tpl-frame sm-tpl-frame-empty">Waiting for the first slide…</div>}
            <figcaption>{inLayout ? `AI sample in "${inLayout}" (${ready} of 1)` : `AI sample (${ready} of 3)`}</figcaption>
          </figure>
        ) : null}
      </div>
    </div>
  );
}
