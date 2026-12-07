/**
 * The AI capabilities (interview, rich deck generation and editing, PowerPoint
 * import/export), moved unchanged from storymotion-api.cjs into route-table entries.
 * All of them require a signed-in person (access "user", the router default).
 *
 *   POST /api/interview        narrative brief + up to 3 optional questions for the wizard
 *   POST /api/rich/generate    rich deck, streamed slide by slide (NDJSON)
 *   POST /api/rich/slide       (re)generate one slide
 *   POST /api/rich/edit-slide  edit one slide by instruction
 *   POST /api/rich/export-pptx exported deck HTML -> .pptx (mode editable | pixel), progress streamed (NDJSON)
 *   POST /api/rich/open-pptx   a StoryMotion .pptx -> the deck HTML it carries ({ html } or { html: null })
 *   POST /api/rich/pptx-outline a .pptx -> its slide outline, then the slides as a PDF (NDJSON; 007,
 *                              keep original slides). No AI, nothing stored, not recorded as an AI call.
 *
 * Each of the first five appends one activity call when it ends (004-admin, research R4):
 * kind, outcome (succeeded / failed / abandoned), duration and slide count, never the
 * prompt or any content. Recording is best-effort and never changes the reply.
 * `impl` replaces the AI and export functions in tests.
 */
const { spawn } = require("node:child_process");
const { env } = require("../env.cjs");
const { generateRichStream, generateOneSlide, editRichSlide, extractJson, AbortError, checkGenerateBody, checkSlideBody, pptxOutline, pptxBufferOf, checkPlan, planStory, GENERIC_LAYOUTS } = require("../rich-deck.cjs");
const { createSlideRenderer, RenderUnavailable, RenderTimeout } = require("../slide-render/index.cjs");
const log = require("../log.cjs");
const { artworkCopy } = require("../pptx-artwork.cjs");
const { exportPptx, ExportAbortError, readEmbeddedDeck } = require("../pptx-export.cjs");
const llm = require("../llm.cjs");
const { BUILTIN_IDS } = require("../templates/service.cjs");
const { sendJson } = require("../router.cjs");

const CLAUDE_CMD = env("CLAUDE_CMD") || "claude";

/** Spawn the Claude CLI, feed the prompt on stdin, resolve with stdout text. */
function runClaude(prompt) {
  if (llm.enabled()) return llm.runLlmText(prompt, { timeoutMs: 150000 });
  return new Promise((resolve, reject) => {
    // No tools: the idea text comes from whoever uses the app, so Claude must
    // not be able to read files or run anything on this machine.
    const args = ["-p", "--output-format", "text", "--strict-mcp-config", "--tools", process.platform === "win32" ? '""' : ""];
    // shell:true so Windows resolves the `claude.cmd`/`claude.ps1` shim on PATH
    // (bare spawn('claude') fails with ENOENT for .cmd shims on Windows).
    const child = spawn(CLAUDE_CMD, args, {
      stdio: ["pipe", "pipe", "pipe"],
      shell: process.platform === "win32",
      windowsHide: true, // no console window per call when the sidecar runs detached
    });
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("claude CLI timed out"));
    }, 150000);
    child.stdout.on("data", (d) => (out += d.toString()));
    child.stderr.on("data", (d) => (err += d.toString()));
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(new Error(`failed to launch ${CLAUDE_CMD}: ${e.message}`));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) return reject(new Error(`claude exited ${code}: ${err.slice(0, 300)}`));
      resolve(out);
    });
    child.stdin.write(prompt);
    child.stdin.end();
  });
}

/** Hard cap on clarifying questions — refinement is optional, not a questionnaire. */
const MAX_QUESTIONS = 3;

/** Build the interview prompt: read the idea back as a brief + up to 3 optional questions. */
function buildInterviewPrompt(context, idea, answered) {
  const prior =
    answered && answered.length
      ? "\n\nAlready answered (do NOT repeat these):\n" +
        answered.map((a) => `Q: ${a.question}\nA: ${a.answer || "(skipped)"}`).join("\n\n")
      : "";
  return `You are StoryMotion's intake assistant. A user wants to build a presentation for a ${context} audience.

Your job has two parts:
1. Rewrite their idea as a concise narrative brief (3 to 6 sentences, plain prose) that the deck will be built from: what it is, who it is for, the problem or opportunity, why it matters, and the ask — but ONLY as far as the idea itself supports. Keep every concrete fact, name and number they gave.
2. Suggest AT MOST ${MAX_QUESTIONS} OPTIONAL clarifying questions — only ones whose answers would clearly make the deck stronger (typically: the specific ask/outcome, what the audience cares about, concrete proof). The user can generate without answering, so ask nothing that is merely nice to know, and nothing the idea already covers. Zero questions is fine.

Never invent facts, metrics, customer names, results or proof that the user did not provide. If something is unknown, leave it out of the brief rather than guessing.

Return ONLY a JSON object (no markdown, no commentary) with this shape:
{
  "understanding": "<one sentence restating what they're presenting>",
  "refinedBrief": "<the narrative brief>",
  "enough": <true if the idea is already specific enough for a strong deck, else false>,
  "questions": [
    { "id": "<short-id>", "topic": "<1-3 word label, e.g. Goal, Audience, Proof>", "question": "<the question>", "hint": "<optional one-line guidance>", "choices": ["<optional quick answer>", "..."] }
  ]
}

Rules:
- At most ${MAX_QUESTIONS} questions, most valuable first.
- Make questions SPECIFIC to their idea, not generic boilerplate.
- Provide "choices" only when a few obvious options genuinely help; otherwise omit it.

The idea:
"""
${idea}
"""${prior}

Output the JSON now.`;
}

async function interview(context, idea, answered) {
  const prompt = buildInterviewPrompt(context, idea, answered);
  const raw = await runClaude(prompt);
  const parsed = extractJson(raw); // throws -> 502 -> client falls back
  const str = (v) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
  const questions = Array.isArray(parsed.questions)
    ? parsed.questions
        .filter((q) => q && str(q.question))
        .slice(0, MAX_QUESTIONS)
        .map((q, i) => ({
          id: str(q.id) || `q${i}`,
          question: q.question.trim(),
          topic: str(q.topic),
          hint: str(q.hint),
          choices: Array.isArray(q.choices) ? q.choices.filter((c) => str(c)).slice(0, 4) : undefined,
        }))
    : [];
  return {
    understanding: str(parsed.understanding),
    refinedBrief: str(parsed.refinedBrief),
    enough: Boolean(parsed.enough) || questions.length === 0,
    questions,
  };
}

/**
 * Stream a rich deck as NDJSON, one event per line, while slides generate in
 * parallel. If the browser disconnects (cancel / regenerate), the in-flight
 * Claude processes are killed.
 */
async function streamRichDeck(payload, res, call = NO_CALL, generate = generateRichStream) {
  const controller = new AbortController();
  res.writeHead(200, {
    "content-type": "application/x-ndjson; charset=utf-8",
    "cache-control": "no-cache",
    "x-accel-buffering": "no",
  });
  res.flushHeaders();
  let slides = 0;
  const emit = (event) => {
    if (event && event.type === "slide") call.slides(++slides);
    if (!res.writableEnded) res.write(JSON.stringify(event) + "\n");
  };
  const heartbeat = setInterval(() => emit({ type: "ping" }), 20000);
  res.on("close", () => { if (!res.writableFinished) controller.abort(); });
  try {
    await generate(payload, emit, controller.signal);
    call.done(controller.signal.aborted ? "abandoned" : slides > 0 ? "succeeded" : "failed");
  } catch (e) {
    if (e instanceof AbortError || controller.signal.aborted) call.done("abandoned");
    else {
      call.done("failed");
      emit({ type: "error", error: e.message });
    }
  } finally {
    clearInterval(heartbeat);
    res.end();
  }
}

/**
 * Export a deck to PowerPoint, streaming NDJSON: { type: "progress", done, total }
 * per captured slide, then { type: "file", data: base64 } or { type: "error" }.
 * If the browser disconnects (cancel), the headless browsers are closed.
 */
async function streamPptxExport(payload, res, call = NO_CALL, exporter = exportPptx) {
  const controller = new AbortController();
  res.writeHead(200, {
    "content-type": "application/x-ndjson; charset=utf-8",
    "cache-control": "no-cache",
    "x-accel-buffering": "no",
  });
  res.flushHeaders();
  const emit = (event) => { if (!res.writableEnded) res.write(JSON.stringify(event) + "\n"); };
  res.on("close", () => { if (!res.writableFinished) controller.abort(); });
  try {
    const result = await exporter(payload, controller.signal, ({ done, total }) => {
      call.slides(total);
      emit({ type: "progress", done, total });
    });
    // { file, report } (008); a bare Buffer from older exporters is accepted too.
    const file = Buffer.isBuffer(result) ? result : result.file;
    const report = (!Buffer.isBuffer(result) && result.report) || { mode: payload.mode, bytes: file.length };
    if (controller.signal.aborted) call.done("abandoned");
    else {
      emit({ type: "file", data: file.toString("base64"), bytes: file.length, report });
      call.done("succeeded", { fileBytes: file.length });
    }
  } catch (e) {
    if (e instanceof ExportAbortError || controller.signal.aborted) call.done("abandoned");
    else {
      call.done("failed");
      emit({ type: "error", error: e.message });
    }
  } finally {
    res.end();
  }
}

/** PowerPoint export modes (008-editable-pptx): editable text and shapes, or today's pictures. */
const EXPORT_MODES = ["editable", "pixel"];

// 40MB for small calls; 300MB where a base64 .pptx upload (import) or an exported deck with every original picture travels.
const SMALL = 40000000;
const LARGE = 300000000;
// 009: a PowerPoint sent as bytes (upload body) may carry videos; up to 900 MB with the request's
// slide pictures and cut-outs. A base64 JSON body that large cannot be read and is refused.
const PPTX_UPLOAD = 900000000;

/** Abort the work when the browser goes away (cancel / regenerate). */
function abortOnClose(res) {
  const controller = new AbortController();
  res.on("close", () => { if (!res.writableFinished) controller.abort(); });
  return controller.signal;
}

/** A call that records nothing (when no store is given). */
const NO_CALL = { slides() {}, done() {} };

/**
 * Start recording one AI request or export: `slides(n)` notes the slide count, `done(outcome)`
 * writes the row. Exactly one row per request: the first outcome wins, and a browser that
 * goes away before the end makes it "abandoned".
 */
function tracker({ store, now }) {
  if (!store || !store.activity) return () => NO_CALL;
  return function track(kind, { user, res, exportMode = null }) {
    const startedAt = now();
    let slideCount = 0;
    let recorded = false;
    // `extra.fileBytes`: an export's size once the file is sent (008); the mode is known from the start.
    const done = (outcome, extra = {}) => {
      if (recorded) return;
      recorded = true;
      const end = now();
      store.activity.record({
        userId: user ? user.id : null,
        kind,
        outcome,
        durationMs: Math.max(0, end - startedAt),
        slideCount,
        at: new Date(end).toISOString(),
        exportMode,
        fileBytes: extra.fileBytes ?? null,
      });
    };
    res.on("close", () => {
      if (!res.writableFinished) done("abandoned");
    });
    return {
      slides(n) {
        slideCount = n;
      },
      done,
    };
  };
}

/** A JSON route that records one call: succeeded once the 200 is sent, failed when it throws. */
function recorded(track, kind, work, countSlides = () => 0) {
  return async ({ res, body, user }) => {
    const call = track(kind, { user, res });
    try {
      const result = await work(body, res);
      call.slides(countSlides(result));
      if (res.destroyed) return call.done("abandoned");
      sendJson(res, 200, result);
      call.done("succeeded");
    } catch (e) {
      call.done(res.destroyed ? "abandoned" : "failed");
      throw e;
    }
  };
}

/** A short built-in story for "Try it with AI" (005-admin-templates, research R9). */
const SAMPLE_STORY = `Northwind Logistics wants to cut late deliveries in half this year.
Today 18% of parcels arrive late, mostly because routes are planned once a day and ignore traffic.
The plan: live route planning that re-plans every 15 minutes, a driver app that shows the next stop, and a weekly review of the worst routes.
The pilot in two cities cut late deliveries from 18% to 9% in six weeks and saved 11% fuel.
The ask: approve the roll-out to all 12 cities by the end of the year.`;

/**
 * Uploaded templates (`t-…`): the style guide always comes from the server, from the
 * template version the deck was made with (research R7). Whatever guide the browser sent
 * is replaced. → null when fine, else the error reply to send.
 */
function applyTemplateGuide(body, templates) {
  const style = body && body.style && typeof body.style === "object" ? body.style : null;
  // The guide and (012) the layout library always come from the server, never the browser.
  if (style) {
    delete style.guide;
    delete style.layouts;
  }
  if (!style || typeof style.templateId !== "string") return null;
  // Built-ins: the guide an admin wrote, if any; else styleBrief reads the file (009 research R6).
  if (!style.templateId.startsWith("t-")) {
    const stored = templates && BUILTIN_IDS.has(style.templateId) ? templates.guideFor(style.templateId) : null;
    if (stored && stored.guide) style.guide = stored.guide;
    return null;
  }
  if (!templates) return { status: 400, error: "unknown_template" };
  const version = style.templateVersion === undefined || style.templateVersion === null ? undefined : style.templateVersion;
  const found = templates.guideFor(style.templateId, version);
  if (!found) return { status: 400, error: "unknown_template" };
  style.guide = found.guide;
  style.templateVersion = found.version;
  // 012 (research R5): that version's visible layouts, with their arrangement and a public URL
  // of the text-free preview; the pictures are read only when a slide uses them.
  const library = typeof templates.layoutsFor === "function" ? templates.layoutsFor(style.templateId, found.version) : null;
  if (library) {
    const id = style.templateId;
    style.layouts = library.entries.map((e) => ({ ...e, previewUrl: e.preview && e.preview.plain ? `/api/templates/${id}/files/${e.preview.plain}` : null }));
    Object.defineProperty(body, "layoutPicture", { value: (sha) => templates.layoutPicture(id, sha), enumerable: false, configurable: true });
  }
  return null;
}

/**
 * 012 US3: a reviewed outline is generated in the template version it was planned with, even when
 * a newer one was published meanwhile (the layouts it names are that version's).
 */
const withPlanVersion = (handler) => (ctx) => {
  const b = ctx.body;
  if (b && b.plan && typeof b.plan === "object" && Number.isInteger(b.plan.templateVersion) && b.style && typeof b.style === "object") {
    b.style.templateVersion = b.plan.templateVersion;
  }
  return handler(ctx);
};

/** Wrap a handler so uploaded templates get their guide (or a 400) first. */
const withTemplateGuide = (templates, handler) => (ctx) => {
  const refused = applyTemplateGuide(ctx.body, templates);
  if (refused) return sendJson(ctx.res, refused.status, { error: refused.error, message: "This template is not available." });
  return handler(ctx);
};

/** Keep in step with MAX_PDF_SLIDES in server/rich-deck.cjs and rich/pdfSource.ts. */
const MAX_KEEP_SLIDES = 80;
const PING_MS = 10000;

/** The number of pages of a PDF (pdf.js, already used by the app; no new package). */
async function pdfPageCount(buffer) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = pdfjs.getDocument({ data: new Uint8Array(buffer), isEvalSupported: false, disableFontFace: true, useSystemFonts: false, verbosity: 0 });
  try {
    return (await task.promise).numPages;
  } finally {
    await task.destroy();
  }
}

/**
 * The slide picker's data for a PowerPoint (007-keep-original-slides, contracts/http-api.md):
 * the outline at once, then the slides drawn as a PDF by the renderer, or why not.
 */
async function streamPptxOutline(body, res, renderer) {
  const buffer = pptxBufferOf(body);
  if (!buffer) return sendJson(res, 400, { error: "missing pptx" });
  let slides;
  try {
    slides = pptxOutline(buffer);
  } catch {
    return sendJson(res, 400, { error: "invalid_pptx" });
  }
  if (!slides.length) return sendJson(res, 400, { error: "invalid_pptx" });

  res.writeHead(200, { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-cache", "x-accel-buffering": "no" });
  res.flushHeaders();
  const emit = (event) => { if (!res.writableEnded) res.write(JSON.stringify(event) + "\n"); };
  emit({ type: "outline", slides });

  const started = Date.now();
  let outcome = "ok";
  let pages = 0;
  let artworkBoxes = 0;
  const controller = new AbortController();
  res.on("close", () => { if (!res.writableFinished) controller.abort(); });
  const ping = setInterval(() => emit({ type: "ping" }), PING_MS);
  try {
    if (!renderer.available()) throw new RenderUnavailable();
    const pdf = await renderer.toPdf(buffer, { signal: controller.signal });
    try {
      pages = await pdfPageCount(pdf);
    } catch {
      outcome = "failed";
    }
    if (outcome === "ok" && pages > MAX_KEEP_SLIDES) outcome = "too_many";
    else if (outcome === "ok" && pages !== slides.length) outcome = "mismatch";
    emit(outcome === "ok" ? { type: "pdf", data: pdf.toString("base64"), pages } : { type: "unavailable", reason: outcome });
    // 009 (research R3): the artwork drawn with shapes, as two small copies (on white, on black)
    // drawn in a second run, after the slides, so the previews never wait for them. Any failure
    // only means no cut-outs: the import goes on without them.
    if (outcome === "ok") artworkBoxes = await streamArtwork(buffer, slides, pages, renderer, controller.signal, emit);
  } catch (e) {
    outcome = controller.signal.aborted ? "abandoned" : e instanceof RenderUnavailable ? "no_renderer" : e instanceof RenderTimeout ? "timeout" : "failed";
    if (!controller.signal.aborted) emit({ type: "unavailable", reason: outcome });
  } finally {
    clearInterval(ping);
    res.end();
    // No file name, titles or bytes (FR-020); 009: how many artwork boxes were sent.
    log.info("slides_rendered", { pages, ms: Date.now() - started, outcome, artwork: artworkBoxes });
  }
}

/**
 * The `artwork` event (009, contracts/http-api.md): the artwork copy drawn on white and on black,
 * and the box of each piece of artwork. Returns how many boxes were sent (0 when none or failed).
 */
async function streamArtwork(buffer, slides, pages, renderer, signal, emit) {
  if (typeof renderer.toPdfs !== "function") return 0;
  let copy = null;
  try {
    copy = artworkCopy(buffer, slides);
  } catch {
    return 0;
  }
  if (!copy || copy.pages !== pages) return 0;
  try {
    const [light, dark] = await renderer.toPdfs([copy.light, copy.dark], { signal });
    if (!light || !dark) return 0;
    if ((await pdfPageCount(light)) !== pages || (await pdfPageCount(dark)) !== pages) return 0;
    emit({ type: "artwork", light: light.toString("base64"), dark: dark.toString("base64"), pages, boxes: copy.boxes });
    return copy.boxes.length;
  } catch {
    return 0;
  }
}

function aiRoutes({ store, config, impl = {}, templates = null, renderer = null } = {}) {
  const fn = { generateRichStream, generateOneSlide, editRichSlide, interview, exportPptx, planStory, ...impl };
  const slideRenderer = fn.renderer || renderer || createSlideRenderer(config && config.slideRender ? config.slideRender : { renderer: "none" });
  const now = config && config.now ? config.now : Date.now;
  const track = tracker({ store, now });
  /** The published look of an uploaded template version (fonts for the PowerPoint export), or null. */
  const templateLook = (id, version) => {
    if (!store || !store.templates || typeof id !== "string" || !id) return null;
    try {
      const v = version === undefined || version === null ? store.templates.latestVersion(id) : store.templates.version(id, version);
      return v && v.look ? v.look : null;
    } catch (_) {
      return null;
    }
  };
  return [
    {
      method: "POST",
      path: "/api/interview",
      bodyLimit: SMALL,
      handler: recorded(track, "interview", (body) => {
        if (!body.idea || typeof body.idea !== "string") throw new Error("missing idea");
        return fn.interview(body.context || "executive", body.idea, Array.isArray(body.answered) ? body.answered : []);
      }),
    },
    {
      method: "POST",
      path: "/api/rich/generate",
      bodyLimit: PPTX_UPLOAD,
      handler: withPlanVersion(withTemplateGuide(templates, ({ res, body, user }) => {
        const invalid = checkGenerateBody(body);
        if (invalid) return sendJson(res, 400, { error: invalid });
        // 012 US3: a reviewed outline is checked against the library of its template version.
        if (body.plan !== undefined && !checkPlan(body.plan, body.style && Array.isArray(body.style.layouts) && body.style.layouts.length ? body.style.layouts : null)) {
          return sendJson(res, 400, { error: "invalid_plan" });
        }
        // The slide renderer also draws a PowerPoint's EMF / WMF pictures, which the AI cannot read.
        return streamRichDeck(body, res, track("deck", { user, res }), (p, emit, signal) => fn.generateRichStream(p, emit, signal, { pictures: slideRenderer }));
      })),
    },
    {
      // 012 US3: plan a story deck (with the template's layouts) without generating it.
      method: "POST",
      path: "/api/rich/outline",
      bodyLimit: SMALL,
      handler: withTemplateGuide(templates, (ctx) => {
        if (!ctx.body || typeof ctx.body.story !== "string" || ctx.body.story.trim().length < 10) return sendJson(ctx.res, 400, { error: "invalid_body" });
        return recorded(track, "outline", (body, res) => fn.planStory(body, abortOnClose(res)), (r) => (r && Array.isArray(r.slides) ? r.slides.length : 0))(ctx);
      }),
    },
    {
      method: "POST",
      path: "/api/rich/slide",
      bodyLimit: SMALL,
      // { html }. 010: with { problems, previousHtml }, one layout fix (logged as a count only).
      handler: withTemplateGuide(templates, (ctx) => {
        if (checkSlideBody(ctx.body)) return sendJson(ctx.res, 400, { error: "invalid_body" });
        const relayout = ctx.body.relayout;
        if (relayout !== undefined) {
          // 012 US4: a layout of the template's library (that version), or a generic one without.
          const library = ctx.body.style && Array.isArray(ctx.body.style.layouts) && ctx.body.style.layouts.length ? ctx.body.style.layouts : null;
          if (!(library ? library.some((l) => l.id === relayout.layoutId) : GENERIC_LAYOUTS.includes(relayout.layoutId))) return sendJson(ctx.res, 400, { error: "invalid_body" });
        }
        if (Array.isArray(ctx.body.problems)) log.info("slide_fix", { problems: ctx.body.problems.length });
        const work = async (body, res) => {
          const result = await fn.generateOneSlide(body, abortOnClose(res));
          // 012 (research R9): a layout change, ids only.
          if (relayout && result && result.html && store && store.usage) {
            const templateId = body.style && typeof body.style.templateId === "string" ? body.style.templateId : null;
            store.usage.record({ type: "layout_changed", userId: ctx.user ? ctx.user.id : null, deckId: null, detail: { templateId, ...(relayout.from ? { from: relayout.from } : {}), to: relayout.layoutId }, at: new Date(now()).toISOString() });
          }
          return result;
        };
        return recorded(track, "slide", work, (r) => (r && r.html ? 1 : 0))(ctx);
      }),
    },
    {
      method: "POST",
      path: "/api/rich/edit-slide",
      bodyLimit: SMALL,
      // { note, slides: [updatedHtml, ...newSlides] }
      handler: withTemplateGuide(templates, recorded(track, "edit", (body, res) => fn.editRichSlide(body, abortOnClose(res)), (r) => (r && Array.isArray(r.slides) ? r.slides.length : 0))),
    },
    {
      // "Try it with AI" (005-admin-templates, FR-006): 3 slides of a built-in story in the
      // draft's look and guide, streamed like /api/rich/generate. Nothing is saved.
      // Body: { guide? } — the component vocabulary the editor sends with every generation.
      method: "POST",
      path: "/api/admin/templates/:id/draft/sample",
      access: "admin",
      bodyLimit: SMALL,
      handler: ({ res, body, user, params, capability }) => {
        if (!templates) return sendJson(res, 404, { error: "not_found" });
        let draft;
        try {
          templates.assertAdmin({ id: user.id }, "template_save", params.id, capability);
          draft = templates.draftForSample(params.id, body && typeof body.layoutId === "string" ? body.layoutId : undefined);
        } catch (e) {
          const code = e && e.code;
          if (code === "forbidden") return sendJson(res, 403, { error: "forbidden" });
          if (code === "no_draft" || code === "not_found") return sendJson(res, 404, { error: code });
          throw e;
        }
        const { look, guide, layout } = draft;
        const payload = {
          templateId: params.id,
          style: {
            templateId: params.id,
            name: look.name,
            description: look.description,
            palette: look.palette,
            fonts: { display: templates.fontStack(look.fonts.display), body: templates.fontStack(look.fonts.body), mono: templates.fontStack(look.fonts.mono) },
            guide,
          },
          guide: body && typeof body.guide === "string" ? body.guide : "",
          story: SAMPLE_STORY,
          slideCount: layout ? 1 : 3,
        };
        if (layout) {
          // 012: one sample slide in that layout (a library of one entry: the plan must use it).
          payload.style.layouts = [{ ...layout, previewUrl: null }];
          Object.defineProperty(payload, "layoutPicture", { value: (sha) => templates.layoutPicture(params.id, sha), enumerable: false, configurable: true });
        }
        return streamRichDeck(payload, res, track("template_sample", { user, res }), fn.generateRichStream);
      },
    },
    {
      method: "POST",
      path: "/api/rich/export-pptx",
      bodyLimit: LARGE,
      handler: ({ res, body, user }) => {
        const mode = body.mode === undefined || body.mode === null ? "editable" : body.mode;
        if (!EXPORT_MODES.includes(mode)) return sendJson(res, 400, { error: "invalid_mode" });
        const payload = { html: body.html, title: body.title, mode, templateLook };
        return streamPptxExport(payload, res, track("export", { user, res, exportMode: mode }), fn.exportPptx);
      },
    },
    {
      method: "POST",
      path: "/api/rich/pptx-outline",
      bodyLimit: PPTX_UPLOAD,
      handler: ({ res, body }) => streamPptxOutline(body, res, slideRenderer),
    },
    {
      method: "POST",
      path: "/api/rich/open-pptx",
      bodyLimit: PPTX_UPLOAD,
      async handler({ res, body }) {
        const buffer = pptxBufferOf(body);
        if (!buffer) throw new Error("missing pptx");
        sendJson(res, 200, { html: readEmbeddedDeck(buffer) });
      },
    },
  ];
}

module.exports = { aiRoutes, CLAUDE_CMD, buildInterviewPrompt, applyTemplateGuide, SAMPLE_STORY };
