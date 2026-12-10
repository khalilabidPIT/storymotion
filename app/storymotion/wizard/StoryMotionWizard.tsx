"use client";
import { useEffect, useReducer, useRef, useState } from "react";
import { CONTEXTS } from "../brand.ts";
import { planOutline, type OutlinePlan, type RichRequest } from "../rich/client.ts";
import { OutlineReview } from "./OutlineReview.tsx";
import { saveBrief } from "../persistence.ts";
import { getTemplate, DEFAULT_TEMPLATE_ID } from "../templates.ts";
import { useTemplates } from "../templates/useTemplates.ts";
import { TemplateCard } from "../TemplateCard.tsx";
import { hasChoice, runInterview } from "../ai/interview.ts";
import {
  analysisKey,
  finalStory,
  initialIntake,
  intakeReducer,
  pendingAnswerCount,
} from "./intake.ts";

/**
 * StoryMotionWizard — the guided "template → idea → story → deck" flow.
 *
 *   1. template   — pick a starting style (Executive / Technical / Commercial / Neutral)
 *   2. describe   — pick audience + describe the idea in plain words
 *   3. story      — the AI reads the idea back as an editable narrative brief.
 *                   The user can generate immediately, or open up to three
 *                   OPTIONAL clarifying questions whose answers fold into the
 *                   brief. Slide count + extra instructions live here too.
 *                   "Generate deck" hands off to the rich editor, where slides
 *                   stream in as they are generated.
 *
 * The analysis degrades gracefully (idea as written + default questions when
 * the AI is offline).
 */
type Step = "template" | "describe" | "story";

export function StoryMotionWizard({
  onRich,
  onCancel,
}: {
  /** Start a rich (AI-designed HTML) deck; the app opens it and streams slides in. */
  onRich: (request: RichRequest, title: string) => void;
  onCancel: () => void;
}) {
  const [step, setStep] = useState<Step>("template");
  const [templateId, setTemplateId] = useState<string>(DEFAULT_TEMPLATE_ID);
  const { templates } = useTemplates();
  // The default may be hidden by an admin (005): fall back to the first template offered.
  useEffect(() => {
    if (templates.length && !templates.some((t) => t.id === templateId)) {
      setTemplateId(templates[0].id);
      setContext(templates[0].context);
    }
  }, [templates]); // eslint-disable-line react-hooks/exhaustive-deps
  const [context, setContext] = useState<(typeof CONTEXTS)[number]>("executive");
  const [extra, setExtra] = useState("");
  const [slideCount, setSlideCount] = useState(8);
  const [idea, setIdea] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [intake, dispatch] = useReducer(intakeReducer, initialIntake);
  const [detailsOpen, setDetailsOpen] = useState(false);
  // 012 US3: the optional outline review (null: not opened).
  const [outline, setOutline] = useState<OutlinePlan | null>(null);
  const [outlining, setOutlining] = useState(false);
  const outlineCtrl = useRef<AbortController | null>(null);

  /** Monotonic id for analysis requests (see intake.ts). */
  const requestRef = useRef(0);
  /** Set once "Generate deck" fires, so a double click can't start two decks. */
  const generatingRef = useRef(false);
  const headingRef = useRef<HTMLHeadingElement>(null);

  const busy = intake.analyzing;
  const key = analysisKey(context, idea);
  const alreadyAnalyzed = intake.analyzedKey === key;
  const canStart = idea.trim().length > 20 && !busy;
  const pending = pendingAnswerCount(intake);
  const story = finalStory(intake);
  const hasDetails = intake.questions.length > 0 || intake.merged > 0;

  // Move focus to the new step's heading so keyboard / screen-reader users land in context.
  useEffect(() => {
    headingRef.current?.focus();
  }, [step]);

  /** Step 0 -> 1: apply the template's default audience and move on. */
  const chooseTemplate = (id: string) => {
    setTemplateId(id);
    setContext(getTemplate(id).context);
  };

  /** Step 1 -> 2: analyze the idea (fresh state every time), then show the story. */
  const analyze = async () => {
    if (intake.analyzing) return;
    if (alreadyAnalyzed) {
      setStep("story"); // same idea + audience: keep the user's edits and answers
      return;
    }
    const requestId = ++requestRef.current;
    const ideaAtStart = idea;
    dispatch({ type: "analysis-start", requestId });
    setDetailsOpen(false);
    setError(null);
    try {
      const response = await runInterview({ context, idea: ideaAtStart, answered: [] });
      if (requestId !== requestRef.current) return; // superseded or cancelled
      dispatch({ type: "analysis-done", requestId, key, idea: ideaAtStart, response });
      setStep("story");
    } catch (err) {
      if (requestId !== requestRef.current) return;
      dispatch({ type: "analysis-cancel" });
      setError((err as Error).message);
    }
  };

  const backToTemplate = () => {
    if (intake.analyzing) {
      requestRef.current++; // drop the in-flight response
      dispatch({ type: "analysis-cancel" });
    }
    setStep("template");
  };

  /**
   * Default path: a RICH animated HTML deck via the local Claude. Any answers
   * not yet added to the story are folded in, so nothing typed is lost.
   */
  const generate = () => {
    if (generatingRef.current || story.trim().length < 20) return;
    generatingRef.current = true;
    saveBrief({ context, idea, story, templateId });
    const title = idea.trim().split("\n")[0].slice(0, 80) || "Your presentation";
    // 012 US3: from the review, the reviewed outline (in the template version it was planned with).
    const reviewed = outline ? { plan: outline, ...(outline.templateVersion ? { templateVersion: outline.templateVersion } : {}) } : {};
    onRich({ source: { kind: "story", story, slideCount }, templateId, extra, ...reviewed }, title);
  };

  /** 012 US3: plan the slides (with their layouts) for review, without generating them. */
  const reviewOutline = async () => {
    if (outlining || story.trim().length < 20) return;
    outlineCtrl.current?.abort();
    const ctrl = new AbortController();
    outlineCtrl.current = ctrl;
    setOutlining(true);
    setError(null);
    try {
      const plan = await planOutline({ source: { kind: "story", story, slideCount }, templateId, extra }, ctrl.signal);
      if (!ctrl.signal.aborted) setOutline(plan);
    } catch (err) {
      if (!ctrl.signal.aborted) setError((err as Error).message);
    } finally {
      if (outlineCtrl.current === ctrl) setOutlining(false);
    }
  };
  useEffect(() => () => outlineCtrl.current?.abort(), []);

  return (
    <div className="sl-wizard">
      <div className="sl-wizard-card">
        <button className="sl-wizard-close" onClick={onCancel} aria-label="Close">
          ✕
        </button>

        <WizardSteps step={step} />

        {step === "template" && (
          <>
            <h1 ref={headingRef} tabIndex={-1}>Choose a template</h1>
            <p className="sl-wizard-sub">
              Pick the style that fits your audience. You can fine-tune colours and logo later.
            </p>

            <div className="sl-template-grid">
              {templates.map((t) => (
                <TemplateCard
                  key={t.id}
                  template={t}
                  active={t.id === templateId}
                  onChoose={chooseTemplate}
                />
              ))}
            </div>

            <div className="sl-wizard-actions">
              <button onClick={onCancel}>Cancel</button>
              <button className="sl-primary" onClick={() => setStep("describe")}>
                Continue →
              </button>
            </div>
          </>
        )}

        {step === "describe" && (
          <>
            <h1 ref={headingRef} tabIndex={-1}>Describe your idea</h1>
            <p className="sl-wizard-sub">
              Tell StoryMotion what you want to present. The assistant will turn it into a story you
              can generate from right away.
            </p>

            <div className="sl-wizard-field" role="group" aria-labelledby="sl-audience-label">
              <span id="sl-audience-label">Audience</span>
              <div className="sl-context-pills">
                {CONTEXTS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    className={c === context ? "sl-pill sl-pill-active" : "sl-pill"}
                    aria-pressed={c === context}
                    onClick={() => setContext(c)}
                  >
                    {c}
                  </button>
                ))}
              </div>
            </div>

            <label className="sl-wizard-field">
              <span>Your idea</span>
              <textarea
                rows={7}
                placeholder="e.g. I want to pitch an internal tool that lets any employee turn a rough project story into a polished, on-brand presentation in minutes — no designer needed. It should refine the story with AI and generate animated slides..."
                value={idea}
                onChange={(e) => setIdea(e.target.value)}
              />
            </label>

            <p className="sl-wizard-status" aria-live="polite">
              {busy ? "Reading your idea and drafting the story…" : ""}
            </p>
            {error ? <p className="sl-wizard-error" role="alert">{error}</p> : null}

            <div className="sl-wizard-actions">
              <button onClick={backToTemplate}>← Back</button>
              <button className="sl-primary" onClick={analyze} disabled={!canStart} aria-busy={busy}>
                {busy ? "Analyzing…" : alreadyAnalyzed ? "Back to story →" : "Analyze idea →"}
              </button>
            </div>
          </>
        )}

        {step === "story" && outline ? (
          <>
            <h1 ref={headingRef} tabIndex={-1}>Review the outline</h1>
            <p className="sl-wizard-sub">
              {outline.slides.length} slides, each with the layout it will use. Pick another layout for any slide, or generate as it is.
            </p>
            <OutlineReview plan={outline} onChange={setOutline} onBack={() => setOutline(null)} onGenerate={generate} palette={getTemplate(templateId).theme.palette} />
          </>
        ) : null}

        {step === "story" && !outline && (
          <>
            <h1 ref={headingRef} tabIndex={-1}>Here’s the story I’ll build</h1>
            <p className="sl-wizard-sub">
              You can generate now, edit the story, or add a few optional details to make the deck
              more specific.
            </p>
            {intake.understanding ? <p className="sl-wizard-understanding">“{intake.understanding}”</p> : null}

            <label className="sl-wizard-field">
              <span>Story</span>
              <textarea
                rows={8}
                value={intake.brief}
                onChange={(e) => dispatch({ type: "edit-brief", brief: e.target.value })}
              />
            </label>

            {hasDetails ? (
              <section className="sl-details" aria-labelledby="sl-details-title">
                <div className="sl-details-head">
                  <h2 id="sl-details-title">Optional details that could strengthen the deck</h2>
                  {intake.questions.length > 0 ? (
                    <button
                      type="button"
                      className="sl-details-toggle"
                      aria-expanded={detailsOpen}
                      aria-controls="sl-details-body"
                      onClick={() => setDetailsOpen((o) => !o)}
                    >
                      {detailsOpen ? "Hide details" : pending > 0 ? `Review details (${pending})` : "Add details"}
                    </button>
                  ) : null}
                </div>
                <p className="sl-details-note" aria-live="polite">
                  {intake.merged > 0
                    ? `✓ ${intake.merged} detail${intake.merged === 1 ? "" : "s"} added to the story above.`
                    : "These can improve the result, but none are required — skip any of them."}
                </p>

                {detailsOpen && intake.questions.length > 0 ? (
                  <div id="sl-details-body">
                    <div className="sl-interview-questions">
                      {intake.questions.map((q) => {
                        const answer = intake.answers[q.id] ?? "";
                        return (
                          <div className="sl-interview-q" key={q.id}>
                            <label>
                              <span className="sl-q-text">{q.question}</span>
                              {q.hint ? <span className="sl-q-hint">{q.hint}</span> : null}
                              <textarea
                                rows={2}
                                value={answer}
                                onChange={(e) => dispatch({ type: "answer", id: q.id, value: e.target.value })}
                              />
                            </label>
                            {q.choices && q.choices.length > 0 ? (
                              <div className="sl-q-choices" role="group" aria-label={`Quick answers: ${q.question}`}>
                                {q.choices.map((choice) => {
                                  const on = hasChoice(answer, choice);
                                  return (
                                    <button
                                      key={choice}
                                      type="button"
                                      className={on ? "sl-q-choice sl-q-choice-on" : "sl-q-choice"}
                                      aria-pressed={on}
                                      onClick={() => dispatch({ type: "toggle-choice", id: q.id, choice })}
                                    >
                                      {choice}
                                    </button>
                                  );
                                })}
                              </div>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                    <div className="sl-details-actions">
                      <button
                        type="button"
                        onClick={() => dispatch({ type: "merge-answers" })}
                        disabled={pending === 0}
                      >
                        Add to story
                      </button>
                    </div>
                  </div>
                ) : null}
              </section>
            ) : null}

            <label className="sl-wizard-field">
              <span>Number of slides — <strong>{slideCount}</strong></span>
              <input
                type="range"
                min={2}
                max={20}
                step={1}
                value={slideCount}
                onChange={(e) => setSlideCount(Number(e.target.value))}
                className="sl-slide-range"
              />
              <span className="sl-range-hint">More slides take longer to generate. 6–10 works best for most decks.</span>
            </label>

            <label className="sl-wizard-field">
              <span>Extra design or content instructions <em>(optional)</em></span>
              <textarea
                rows={3}
                placeholder={"e.g. Product name is DeckForge. Keep it elegant, not too flashy. Put the metric slide first. Emphasise cost savings for the CFO."}
                value={extra}
                onChange={(e) => setExtra(e.target.value)}
              />
            </label>

            {pending > 0 ? (
              <p className="sl-range-hint">
                Your {pending === 1 ? "answer" : "answers"} will be added to the story when you generate.
              </p>
            ) : null}

            {error ? <p className="sl-wizard-error" role="alert">{error}</p> : null}
            <div className="sl-wizard-actions">
              <button onClick={() => setStep("describe")}>← Back</button>
              <button onClick={reviewOutline} disabled={outlining || story.trim().length < 20} aria-busy={outlining} title="See the planned slides and their layouts before generating">
                {outlining ? "Planning the slides…" : "Review outline"}
              </button>
              <button
                className="sl-primary"
                onClick={generate}
                disabled={story.trim().length < 20}
                title={`Premium animated ${getTemplate(templateId).name} deck via your configured AI provider; slides appear as they are ready`}
              >
                Generate deck
              </button>
            </div>
          </>
        )}

        <p className="sl-wizard-hint">
          Powered by your configured AI provider. Slides appear in the editor one by one as they are ready.
        </p>
      </div>
    </div>
  );
}

function WizardSteps({ step }: { step: Step }) {
  const labels: Record<Step | "generate", string> = {
    template: "Template",
    describe: "Describe",
    story: "Story",
    generate: "Generate",
  };
  const all: Array<Step | "generate"> = ["template", "describe", "story", "generate"];
  const activeIndex = all.indexOf(step);
  return (
    <div className="sl-wizard-steps" aria-hidden>
      {all.map((s, i) => (
        <span
          key={s}
          className={
            i === activeIndex ? "sl-step sl-step-active" : i < activeIndex ? "sl-step sl-step-done" : "sl-step"
          }
        >
          <b>{i < activeIndex ? "✓" : i + 1}</b>
          {labels[s]}
        </span>
      ))}
    </div>
  );
}
