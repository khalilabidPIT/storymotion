# StoryMotion — AI Presentation Authoring Tool (POC)

> **Status doc, rewritten 2026-09-18.** This replaces the original "Storyline POC"
> plan (2026-09-17), which is now historical. The tool was renamed **iPresent** (now **StoryMotion**)
> and has grown well past the original single-template scope. This file reflects
> **what is actually built today**, the decisions that hold, the scope changes we
> made along the way, and the real remaining work.

**Goal:** Turn the hand-coded CrossLync presentation into a reusable company tool:
an employee picks a template, describes their idea, an AI interviews them to build
a strong brief, generates an animated on-brand deck, and fine-tunes text / images /
branding — all without touching code. Deliverable is a POC to demo to management +
executives for approval to adopt.

**Architecture (unchanged and proven):** scenes are **data** (`deck.json`) validated
by a Zod schema and rendered by a fixed set of **archetype** components. A wizard
collects intent, a local-Claude AI step maps the brief onto archetypes, an editor
lets the user override any field, and branding is a theming layer (palette + logo →
CSS variables). Ships as a client-first Vite app with a thin local AI sidecar.

**Tech stack:** Vite + React 19, TypeScript, Zod, CSS custom properties. AI via a
Node sidecar that shells out to the local `claude` CLI (user's `~/.claude` OAuth —
no API keys). Node `--test` for the test suite.

---

## Where the code lives

```
app/storymotion/                   (renamed from app/storyline on 2026-11-11)
  schema.ts                        Zod DeckSchema — the single contract (10 archetypes)
  DeckRenderer.tsx                 archetype registry, theming, nav, ambient frame
  StorylineApp.tsx                 editor shell: rail + canvas + inspector, toolbar, banner
  deck-ops.ts                      pure deck mutations + archetype metadata + stock images
  visuals.ts                       semantic image matcher + abstract-backdrop catalog
  persistence.ts                   localStorage (deck + brief) + JSON import/export
  templates.ts                     the 4 templates (theme + demo + preview frames)
  storyline.css / editor.css       deck visual language / editor chrome
  archetypes/*.tsx                 10 archetype components + useActiveScene hook
  editor/                          FieldInspector (incl. image picker), BrandPanel
  wizard/StorylineWizard.tsx       template -> describe -> story -> generate
  ai/                              prompt, browser client, interview, fallback, enrich
  templates/crosslync-executive.json   the default deck expressed as data
  __tests__/*.test.ts              5 test files, 51 tests
share-preview/
  storyline.html / storyline-main.tsx   Vite entry (validates deck before render)
  storyline-api.cjs                /api/generate + /api/interview sidecar -> local claude
  vite.config.ts                   storyline entry + /api proxy (dev 3018 / preview 3016)
public/demos/                      live demo HTML + template preview screenshots
```

Scripts: `storyline:test`, `storyline:api` (sidecar, port 3019), `storyline:dev`
(3018), `presentation:build`, `presentation:preview` (3016).

---

## The 8-step user flow (all built)

```
[1] Template   -> pick a style (Executive / Technical / Commercial / Neutral),
                  each card shows an animated screenshot preview + "See it live" demo
[2] Describe   -> pick audience + describe the idea in plain words
[3] Story      -> AI drafts an editable narrative brief; generate now, or answer up
                  to 3 optional questions (quick-pick chips) that fold into it
[4] (merged into Story: brief edit, slide count, extra instructions)
[5] Generate   -> local Claude returns a validated deck; visuals enforced
[6] Edit       -> screen rail (add/reorder/hide/delete), click-to-edit text, inspector
[7] Brand      -> palette presets (incl. Capgemini) + custom colors + font + logo, live
[8] Present /   -> fullscreen playback; export deck as JSON (re-importable)
    Re-run      -> "Re-run idea" (regenerate from saved brief) / "Regenerate visuals"
```

---

## What is DONE (built + self-verified)

**Data model & rendering**
- Zod `DeckSchema`; discriminated union over **10 archetypes**: `title-paradox`,
  `hero-image`, `section-divider`, `impact-list`, `principle-statement`,
  `split-feature`, `bullet-cards`, `timeline`, `metric-callout`, `closing-cta`.
- `DeckRenderer` maps archetype → component, applies theme as CSS vars, keeps
  keyboard/wheel/dot navigation, wraps every deck in an ambient cinematic frame
  (drifting orbs, header chrome, progress dots).

**Visual language (matches the CrossLync feel)**
- Gradient emphasis text, reveal-on-active with blur, ken-burns hero images,
  parallax split-feature, spinning orbit, luminous thread, growing connectors.
- **Illustrative** motion on data screens: count-up metrics, left-to-right timeline
  rail with sequential node pops, radiating closing CTA.

**Relevant, guaranteed visuals**
- `visuals.ts` scores a tagged photo library against each slide's own text; a photo
  is used only when it genuinely matches, else an on-brand **abstract animated
  backdrop** (mesh / grid / orbit / waves) — no contradictory pictures.
- `ai/enrich.ts` enforces image density (≈1 per 3 screens, min 2), guarantees a
  hero-image, upgrades text screens to visuals, preserves user uploads. Runs on
  both the AI and fallback paths.

**AI intake & generation (local Claude, no API keys)**
- `/api/interview` — returns a narrative `refinedBrief` + at most 3 optional questions
  (single pass; never invents facts).
- `/api/generate` — returns a Zod-validated deck; one repair retry.
- Deterministic **fallback** deck when the sidecar is down — now strips brief
  scaffolding (`Core idea:` / `Q:/A:`) and derives a real title.
- Client shows an **"AI unavailable" banner** when it falls back, so the degraded
  path is never silent.
- Brief is persisted, enabling **Re-run idea**; **Regenerate visuals** re-runs the
  enricher on the current deck.

**Editor & branding**
- 3-pane editor: rail (add/reorder/hide/delete), live click-to-edit canvas, field
  inspector with an image picker (stock photos + abstract backdrops + upload/URL).
- Brand panel: 5 palette presets (incl. Capgemini), custom colors, font, logo →
  live CSS-variable theming.

**Templates (4)**
- Executive (CrossLync navy/blue), Technical (PiDF teal/violet), Commercial
  (amber/coral), Neutral (slate). Picking one seeds `deck.theme` and default
  audience, and persists with the brief so Re-run keeps the look.
- Template picker cards show an **animated crossfade preview** of real screenshots
  (falls back to a theme mock when frames are absent) plus a **"See it live ↗"**
  link to the full demo HTML.

**Quality gates (all green)**
- **51/51** tests across schema, deck-ops, ai (prompt/interview/fallback), enrich,
  templates.
- `presentation:build` passes; `check-edition-isolation.cjs` = PASS (the hash-gated
  baseline `app/page.tsx` / `app/original.css` and the `/corsslync` route are
  untouched).
- Generation verified end-to-end against the live local Claude (real idea →
  interview → brief → schema-valid animated deck with matched/abstract visuals).

---

## Decisions (still hold)

1. **AI = local Claude CLI** via the sidecar (user's `~/.claude` OAuth). No API keys.
2. **Client-only** POC (localStorage + JSON import/export) + the tiny local sidecar.
   A multi-user backend is a fast-follow, not the POC.
3. **Editing surface = both** inline `contentEditable` and a form inspector.
4. **"Generate" = select + order known archetypes and fill their text/visuals**, not
   synthesize new layouts. Set this expectation explicitly with executives.

## Scope changes vs. the original plan (intentional)

- **Renamed Storyline → iPresent → StoryMotion** (2026-10-15, with an animated logo: `Logo.tsx`).
- **One template → four**, with a dedicated template-selection step, animated
  previews, and live demo links. (Original plan deliberately shipped one and *implied*
  swappability; the user asked for real, previewable templates.)
- **"Paste a story" → a conversational interview** (describe → AI questions → brief).
- **8 → 10 archetypes** (added `hero-image`, `split-feature` for image-led slides).
- The animated **canvas** scenes (knowledge graph, process monitor) were **not**
  genericized — as the original risk note predicted. They remain CrossLync-only.

## Update 2026-11-11: sign-in and project process

- Renamed to **StoryMotion** throughout (code in `app/storymotion/`, settings
  `STORYMOTION_*`; old `STORYLINE_*` settings and browser storage still read).
- Big features now go through **GitHub Spec Kit** (`.specify/`, `specs/`); rules in
  `.specify/memory/constitution.md`, backlog in `docs/ROADMAP.md`.
- **001-auth** (branch `001-auth`): every screen and API call requires sign-in; local
  test-account sign-in for development (refused in production); roles user/admin;
  sessions in `data/storymotion.db`; admin access log; `npm run users` for maintenance.
  Microsoft Entra ID sign-in and Azure hosting are later phases. Node >= 22.13 required.

- **002-workspace** (branch `002-workspace`): decks saved to the account automatically
  (pictures included, working copy kept until confirmed, conflict handling), **My
  presentations** with search and thumbnails, rename / duplicate / delete with 30-day
  Recently deleted, version history with preview and restore, one-time carry-over of the
  browser deck, privacy tested on every deck route. Silent `usage_events` for 004.

- **004-admin** (branch `004-admin`): admin **Back-office** with an Overview of 12 figures
  over 7/30/90 days (daily sparklines, previous-period change, days in
  `STORYMOTION_TIME_ZONE`), People (search, disable / enable, promote / demote with a
  required reason for disable and demote, self and last-admin guards, per-person activity)
  and an Activity trail of every admin change and refused attempt. Every AI request and
  PowerPoint export now records an `activity_calls` row (no content). The CLI uses the same
  rules (`--reason`; the last active admin can't be removed).

- **005-admin-templates** (branch `005-admin-templates`): admins add templates in the
  back-office **Templates** tab by uploading a PowerPoint (.pptx) or an HTML presentation
  (≤ 50 MB). StoryMotion reads the look without AI (theme palette and fonts, logo, cover
  image, a layout digest; a StoryMotion export exactly; other HTML in an isolated,
  network-blocked page), proposes a free web font for office fonts ("substitute for
  Arial"), and drafts the style guide with the AI. The admin edits name, description,
  audience, colours, fonts, previews (up to 6), the logo and where it shows (title and
  closing slides / every slide / nowhere) and the guide, with an instant sample and "Try it
  with AI" (3 real slides, never saved), then publishes. Edits to a published template stay
  a draft until "Publish changes"; published versions never change. Built-ins can be
  hidden, never edited; at least one template always stays visible. The pickers (wizard,
  PowerPoint and PDF import) load the list from the server; generation gets an uploaded
  template's guide from the server by version, and each deck keeps a look snapshot so it
  never changes when the template does. Every template change and refusal is in the admin
  trail (filter "Templates"). Migration 4 adds the template tables and rebuilds
  `activity_calls` (rows and ids kept) for the template AI calls. Template files are never
  purged.

- **Decks tab** (branch `claude/deck-stats-dashboard`, 2026-12-08): a back-office tab on
  what StoryMotion produced, over 7/30/90 days with the previous-period change. It leads
  with the **estimated time saved** = slides generated × the minutes it takes to make one
  slide by hand (an assumption the admin sets on the tab, 1–240, default 20, kept in the
  browser; shown next to the figure), plus the all-time totals. Then eight figures with
  sparklines (decks generated, slides generated, slides per deck, median time to generate
  a deck, people generating, original slides kept, PowerPoints imported, PowerPoint
  exports), slides per day (column chart with tooltips and a table view), decks by template
  and the people who generated the most slides. "Slides generated" are the AI's: a
  generated deck's slides minus the original slides it kept. Read from the existing
  `deck_generated` usage events and `activity_calls` (no migration, no deck content).
  `GET /api/admin/deck-stats?days=&minutesPerSlide=` (admins only).
  - **Template colours and chart forms** (same branch): the charts follow the Capgemini 2026
    template's data slides 50–55: three big figures over a rule (time saved, slides, decks),
    slides per day **stacked by template**, a **donut** of the share of decks by template with
    the total in the middle, **paired columns** per template (this period solid, the one
    before outlined, values on top) and **thin bars** per person split by template, each
    with a legend, tooltips or a table view. Colour always means a template: the five used
    most so far (all time, `store.admin.templateRanking()`) keep one colour each in every
    chart and period; the rest are grey "Other templates". The hues are the template's
    accents (cyan, coral, blue, yellow, lavender) with their lightness moved to read on the
    dark panel, checked for colour-blind separation of neighbours (`admin/deck-charts.ts`).
    The template's concentric-ring chart (slide 54) was left out: ring lengths are hard to
    compare and the donut shows the same share.

## Known gaps / debts (honest)

- **PowerPoint slides are not drawn as pictures** (005, research R3): a PowerPoint
  template's previews are its cover image plus sample slides drawn in the template's look.
  Drawing the real slides would need LibreOffice or PowerPoint on the server.
- **Uploaded HTML templates need Chrome or Edge on the server** (`STORYMOTION_BROWSER`):
  without it, a non-StoryMotion HTML deck can't be read and a StoryMotion export gets no
  slide pictures (its look is still read exactly).

- **No pixel-match to `/corsslync`.** Original acceptance gate 0.5 wanted a
  side-by-side diff; we built a *new* look inspired by CrossLync, not a pixel copy.
  This is fine for the product but the original gate was never met — treat it as
  dropped, not pending.
- **Single-pass generation.** The planned two-pass "approve refined story, then map"
  became one generate pass (the interview + review step covers the intent).
- **Template previews incomplete.** Only Executive has real screenshots (the two
  CrossLync frames). Technical/Commercial/Neutral show the theme mock until frames
  are added under `public/demos/<id>-1.png`, `-2.png`.
- **Executive demo is heavy** (`CrossLync.html` ≈ 51 MB of embedded base64). "See it
  live" works but is slow and bloats the build; a lighter export would help.
- **Repeated small regressions during fast iteration** (dropped CSS selectors, a
  missing `useEffect` import that black-screened the wizard). No render-level smoke
  test exists to catch this class early — see roadmap.

---

## Remaining work / roadmap (prioritized)

**P1 — polish for the demo**
- [x] **Render smoke test** in `storyline:test`: esbuild-bundles a harness that
      renders every archetype + the editor shell + the wizard template step via
      react-dom/server, asserting non-empty HTML. Proven to catch the black-screen
      class (removing the wizard's `useEffect` import fails the test). 54 tests total.
- [x] **Template preview frames for all four templates.** Executive uses the two real
      CrossLync screenshots; Technical/Commercial/Neutral use on-brand generated
      previews (`scripts/generate-template-previews.mjs`, SVG→PNG via sharp, two frames
      each so the card crossfades a title + a metric slide). Every card now animates;
      the "See it live ↗" links still open the real demo HTML.
- [ ] Optionally replace the generated Technical/Commercial/Neutral frames with real
      screenshots (needs a one-time Chrome remote-debugging approval, or user PNGs
      dropped at `public/demos/<id>-1.png`, `-2.png`).
- [ ] Replace the 51 MB Executive demo with a lighter export if available.

**P2 — persuasiveness**
- [x] **Rich decks only (2026-10-07).** The structured "archetype" deck path is gone
      (schema, DeckRenderer, archetypes, deck-ops, field inspector, per-screen AI chat,
      enrich/fallback, JSON import/export, Re-run idea, Regenerate visuals, the wizard's
      Fast draft, and the sidecar's /api/generate + /api/edit-screen). The editor is now
      `RichEditor.tsx`: screens rail (status, ↻ retry via new `POST /api/rich/slide`,
      reorder, delete) · live rich stage · right panel with **AI chat** (this slide / all
      slides) and **Brand** (palette presets, custom colours, font, logo — applied live to
      the stage and to the export). The rich deck autosaves to localStorage ("Continue
      editing"; slides interrupted by a reload come back retryable). ↻ Regenerate keeps
      the brand and takes optional extra instructions.
- [x] **Rich decks generate screen by screen (2026-10-07).** Replaces the single
      8+ minute "write the whole HTML file" run. The browser now owns the stage
      (`rich/shell.ts`: 1600×900 scaled stage, nav, chrome, theme tokens, a themed
      component vocabulary, reveal / count-up hooks, and the runtime that mounts slide
      fragments). The sidecar (`server/rich-deck.cjs`, `POST /api/rich/generate`)
      streams NDJSON: a PowerPoint's slots appear instantly (no AI call), a story gets
      one quick outline call, then each slide is its own tool-less `claude -p` call,
      4 in parallel (`STORYLINE_RICH_CONCURRENCY`), streamed as soon as it is ready.
      RichDeckView shows finished slides immediately with "generating" placeholders for
      the rest; generation continues in the background (also from the editor, via
      "🎬 Rich deck · n/N"). Stop keeps finished slides. Export HTML assembles the full
      single file from ready slides (no AI). AI chat edits the current slide or all
      slides (`POST /api/rich/edit-slide`, can add slides); undo is per edit. Removed:
      /api/generate-rich, /api/generate-from-pptx, /api/edit-rich. PowerPoint import asks
      for the template first. New template: PiDF Light (+ `references/pidf-light-style.md`).
- [x] **Technical rebuilt, PiDF Light renamed Commercial (2026-10-12).** Technical now follows
      the dark PiDF deck (Archivo expanded / Hanken Grotesk / JetBrains Mono, `#070B17` +
      blue→violet→teal) with `references/technical-style.md` and real screenshot frames.
      PiDF Light became Commercial (`references/commercial-style.md`, `demos/commercial.html`),
      replacing the old amber/coral Commercial; saved `pidf-light` decks map to it.
- [x] **Neutral = Executive, light (2026-10-12).** Neutral (id kept) is now the CrossLync
      language on paper white `#F6F8FB` / navy ink, Geist + Geist Mono, blue→violet. New
      hand-built demo `demos/neutral.html` (5 slides, same chrome as Executive), real
      frames, and `references/neutral-style.md`.
- [x] **PowerPoint import sees figures (2026-10-12).** `extractPptx` replaces the text-only
      extractor: title placeholder, text minus repeated footers/page numbers, speaker notes,
      native connector links, and content pictures (>=3% of the slide, not repeated logos;
      png/jpeg/gif/webp, <=4.5MB, max 4 per slide). Slide calls with figures send them as
      image blocks via `claude -p --input-format stream-json` (still tool-less) with
      "rebuild the diagram as SVG / read text in the image" rules. Verified on a 59-slide deck: 40 slides carry
      figures; slide 8 (screenshot-only pipeline) is redrawn faithfully in ~75s.
- [x] **Keep-original pictures (2026-10-12).** The stream sends plan → `asset` events (one per
      figure, id `<pptx-hash>-<media name>`) → slides. deck.assets holds data: URLs (IndexedDB,
      debounced; localStorage keeps only the deck JSON); slide.figures lists its asset ids.
      Claude redraws diagrams but keeps screenshots/dashboards via
      `<figure class="shot"><img data-ipx-asset="id"></figure>`; the runtime fills src (never
      serialized back), the live preview gets each asset once, export embeds only referenced
      ones. Retry and AI edit send the slide's figures from the browser (sidecar cache
      removed), so "use the original picture" works via chat, also after a reload. Prompt
      rules added for two SVG pitfalls seen in practice: CSS transforms overriding
      transform="" on <g>, and gradient strokes vanishing on straight lines.
- [x] **Figure toggle (2026-10-12).** AI chat panel shows the current slide's original
      pictures (thumbnail, shown-as-original state) with Redraw / Keep original / Drop; each
      sends a figure-aware AI edit through the same path as chat (undoable). Chat edit logic
      refactored into runEdit(instruction, scope, label).
- [x] **Import HTML (2026-10-12).** Exports now embed editing data (`doc`: template id,
      DeckBrand, source; per slide layout/brief/figures). `parseDeckHtml` re-opens an export
      (older ones: template matched from exported --bg/--fg/--accent/--accent2 tokens, else
      Executive + palette as brand override). Home card "Continue editing an HTML deck"
      (resume of the autosave moved to a "Resume your last deck" link), editor button
      "📂 Import HTML", confirm before replacing a deck; gen.load() stops any run and
      remounts the editor (session key).
- [x] **Diagrams: trace first, then draw (2026-10-12).** Found on slide 4: a redraw moved the
      Meta-Data arrow from the "Automated Master Import Process" group onto Pre-Importer.
      Now (server/diagram.cjs): figures >=8% of the slide get a trace-only vision call ->
      structure {containers, nodes, edges (from/to/style/arrow/label/endsOn), unclear} or
      "not a diagram"; the slide prompt treats it as authoritative and requires
      data-from/data-to on every connector (static markup); checkDiagram compares drawn vs
      traced (missing / extra / reversed) and one corrective call fixes mismatches. Tangled
      diagrams (>16 edges or >=3 doubts) keep the original. Structures stream as
      `figure-spec` events into deck.specs (also exported/imported) and are reused by retries,
      edits and Redraw. Slides with leftover issues or tracing doubts get slide.review: ⚠ in
      the rail + notes in the picture panel. Picture panel shows "Connections (n)" with
      "Edit connections" (one per line by label, -> / <- / <-> / --, [dashed], "label")
      -> Save & redraw. Verified on slide 4: all 8 connections correct, ~2.5 min.
- [x] **Screenshots in the AI chat (2026-10-12).** Paste (Ctrl+V), drop or 📎 up to 4 images per
      message; scaled to <=1600px in the browser (rich/attachments.ts), shown as removable
      thumbnails and in the transcript; text optional ("Apply the changes shown…"). Sent as
      `attachments` to /api/rich/edit-slide, attached after the slide's original figures with a
      "USER SCREENSHOTS … never put them on the slide" prompt note. Tested with the slide-4
      red-marks screenshot + "Fix what I marked in red": correct when the slide's figure and
      traced structure are sent (normal for imported slides); with the screenshot alone the
      marks were read as "into Pre-Importer's side" — a short sentence of intent helps.
- [x] **Cancel an AI edit (2026-10-12).** While Claude edits, Send becomes "■ Cancel", the busy row
      in the chat has Cancel, and Esc cancels. The request is aborted (AbortController per run);
      the sidecar kills the Claude process on disconnect (verified through the Vite proxy: 2
      processes gone within 3 s) and no longer tries to answer a closed request. Late replies
      are dropped; "All slides" keeps the slides already finished and offers Undo for them.
- [x] **Home / landing page (futuristic).** The app opens on a branded landing page
      (HomeView.tsx, default mode "home"): two-column hero (copy + action cards on the left; an
      animated FLOW illustration on the right = STORY doc + .PPTX → glowing AI core with
      spinning rings/orbiting particles/energy beams → output deck of animated slide cards),
      a perspective grid floor + drifting ambient glows, a "HOW IT WORKS" 3-step strip each
      with its own mini CSS animation (typing input → spinning core → deck), and the template
      showcase. All pure CSS/SVG animation (offset-path particles, spin, breathe, beam-flow).
      Clicking the brand mark returns home. Audience-agnostic copy. StorylineApp
      gained optional `initialMode`. Smoke test: renderHome (57 tests).
- [x] **Import PowerPoint → rich deck.** "📥 Import PowerPoint" in the toolbar uploads a
      .pptx; the sidecar extracts the slide text (adm-zip unzip + <a:t> regex over the
      DrawingML) as a reliable baseline AND hands the actual .pptx file to the local Claude
      (which can unzip/read it), then Claude rebuilds it as a modern animated HTML deck in the
      template style — keeping the same content/order, not inventing facts. Returns
      {html, slideCount}, opens in RichDeckView (so AI-chat + inline edit apply). Sidecar body
      cap raised to 40MB for base64 uploads. Verified end-to-end: a 2-slide test .pptx
      (Quarterly Review / 18% YoY / EMEA) → animated deck preserving all content + the 18%
      metric card, ~3 min. Files: storyline-api.cjs (extractPptxText/generateFromPptx,
      /api/generate-from-pptx), ai/client.ts (generateFromPptx), StorylineApp.tsx (button +
      hidden .pptx input). Dep added: adm-zip.
- [x] **Rich Deck editing (AI chat + inline text edit).** RichDeckView now has TWO edit
      paths: (1) "✦ AI edit" side-panel chat — natural-language instructions ("change slide 3
      title", "accent to emerald") sent to /api/edit-rich, where the local Claude edits the
      HTML in place (writes current HTML to temp, edits, reads back) and returns new HTML;
      transcript + per-edit Undo. (2) "✎ Edit text" — toggles contentEditable in the iframe so
      the user clicks any text and types, then "Save text edits" captures the HTML back. Both
      update richHtml via onChange. Sidecar body cap raised to 5MB for the HTML payload.
      Verified end-to-end: "change headline to X, keep accent span" → smallest correct edit,
      kicker+accent preserved, ~34s. Files: RichDeckView.tsx, ai/client.ts (editRichDeck),
      storyline-api.cjs (editRich/buildRichEditPrompt, /api/edit-rich).
- [x] **Rich by default in the wizard.** "New from story" now ends on a Ready-to-generate
      step with the brief PLUS an "Extra design or content instructions (optional)" textarea.
      The primary "Generate deck ✨" button produces a RICH animated HTML deck (local Claude,
      reads the template reference + the extra instructions) and opens it in RichDeckView; a
      secondary "Fast draft" button keeps the ~30s structured archetype path (editable in the
      form UI). Wizard shows a live elapsed timer while the rich deck builds. onRich callback
      threads wizard→StorylineApp→rich mode. (smoke harness updated for the new onRich prop.)
- [x] **Rich Deck: reference-file grounding + extra instructions.** Clicking "🎬 Generate
      Rich Deck" now opens a modal with an "extra instructions" textarea (design/content
      direction — appended to the prompt as priority instructions). The sidecar also points
      the local CLI at a real structural reference file per template
      (app/storyline/references/executive-style.md — hand-authored from the demo's actual
      tokens: Geist font, #55c6ff→#9d7dff gradient, slide anatomy, animation vocabulary) and
      tells Claude to READ it first (the CLI can read disk files, verified). Proven: a run
      with extra="Product name DeckForge…, 3 value cards" produced a deck using DeckForge,
      COO/CFO/VP cards, Geist, and the exact gradient tokens. templateId+extra flow
      client→/api/generate-rich→generateRich(story, templateId, extra).
- [x] **Rich Deck mode (agentic HTML generation).** A "🎬 Generate Rich Deck" button drives
      the LOCAL Claude CLI to author a complete, self-contained animated HTML pitch deck in
      the executive reference style (glowing core, floating cards, mono kickers, chapter rail,
      count-ups). The CLI is agentic — it WRITES a file itself — so the sidecar's
      `/api/generate-rich` hands it an explicit output path, waits (long timeout; Vite proxy
      bumped to 15 min), reads the HTML back, and the app shows it in `RichDeckView` (isolated
      iframe) with Present / Export HTML / Regenerate / Back-to-editor. Proven the local CLI
      matches Claude Desktop quality (39KB deck, canvas+SVG+10 keyframes). Takes ~2–5 min, so
      it's a SECOND path alongside the fast archetype generator, not a replacement — the
      structured editor stays for the fast path. Files: share-preview/storyline-api.cjs
      (generateRich/runClaudeToFile), app/storyline/ai/client.ts (generateRichDeck),
      app/storyline/RichDeckView.tsx.
- [x] **Distinct template identities.** Templates were previously identical except for 4
      accent colours, so "Executive" didn't look different from the others. Each template now
      carries a `style` (executive/technical/commercial/neutral) + a real font, applied as a
      `.sl-style-*` class on the deck: Executive = Playfair serif headlines + wide-caps
      eyebrows; Technical = Space Grotesk + mono `//` eyebrows; Commercial = bold Poppins +
      amber pill eyebrows; Neutral = crisp Inter. Fonts loaded via Google Fonts in the entry
      HTML; `theme.style` persists through Brand-panel edits. The generated deck now visually
      matches the chosen template, not just its colours.
- [x] **Animated asset support.** Slides can now use an animated GIF or a short MP4/WebM
      clip as the visual (uploaded or by URL) — hero + split-feature render a looping muted
      `<video>` for clips and let GIFs animate themselves. `assetKind()` in visuals.ts
      classifies video/gif/photo/abstract; CSS motion only applies to still photos. This is
      how a "real robot animation" gets onto a slide (supply the clip; we can't generate it).
- [x] **Ask AI always replies.** The edit endpoint now returns a plain-language `_note`; the
      chat shows the AI's own explanation of what it did — and when a request is impossible
      (e.g. "extract the robots from the photo and animate them" = generative image editing a
      text LLM can't do), it says so honestly and suggests real alternatives instead of
      silently doing nothing. Verified with the exact robot-extraction prompt.
- [x] **Per-slide AI chat.** Each slide's Content tab has a real conversation
      ("Ask AI to edit this slide", `editor/AiChat.tsx`): the user types plain
      instructions ("make the title punchier", "make the image animated", "now shorten
      it"), the local Claude rewrites THAT slide via `/api/edit-screen`, and a scrolling
      transcript shows each turn with live status ("Reading the slide…", "Asking your
      local Claude…"), a change summary, and per-turn Undo. Conversation history is kept
      per slide and passed to the model so follow-ups build on prior edits. "Make the
      image animated" now KEEPS the photo and sets a `motion` field (kenburns/zoom/pan/
      float/glow) that animates the picture in place — it no longer replaces the image
      (verified: turbine photo retained, motion:kenburns applied). Users can also pick the
      motion manually from the image inspector, or switch to an abstract backdrop.
      A `split` motion breaks a photo into 3 slices that separate and move apart ("start as
      one block, divide into 3 parts") — verified: "divide into 3 separate parts" → motion:split.
- [x] Metric-callout guaranteed in generated decks. Both prompts (app + sidecar) now
      require at least one metric-callout with punchy figures (honest illustrative numbers
      allowed only there, with honest labels). Verified: a fresh generation produced a
      metrics slide ("15 min story to polished deck · 0 designers required · 100% on-brand").
- [x] Per-slide **animated backdrop picker**: the image field's inspector shows live
      mini-previews of all four backdrops (mesh/grid/orbit/waves) in the deck's colours,
      so users can pick a futuristic backdrop per slide. Backdrops themselves were rebuilt
      into rich, glowing, theme-driven visuals (no more empty boxes).
- [ ] Loading overlay during "Re-run idea" (~25–30 s) so it doesn't look frozen.

**P3 — export & reach**
- [x] **Export to standalone HTML.** "⬇ Export HTML" in the toolbar downloads a single,
      self-contained `.html` file: the deck markup, all Storyline CSS (~45KB), every photo
      inlined as a data: URI, and a keyboard/click nav script are baked in. Opens with no
      server (file://), shows one slide at a time with arrow-key/click navigation, and
      re-animates the metric count-ups. Verified: 11-screen deck → 5.4MB fully self-contained
      file, 0 external photo refs, renders styled with working nav. (`app/storyline/exportHtml.ts`)
- [x] **Export to PowerPoint (pixel-exact).** "⬇ Export PPTX" posts the exported deck HTML
      to `POST /api/rich/export-pptx`; the sidecar opens it in the installed Chrome/Edge
      (puppeteer-core, one browser per parallel worker — headless only runs animation frames
      in the foreground tab), settles each slide in its final animated state, screenshots it
      at 2x and lays the JPEGs full-bleed on 16:9 slides (pptxgenjs), slide text in the
      speaker notes. Runs in the background: progress streams as NDJSON into a floating card
      (n / N slides, Cancel closes the headless browsers) while the user keeps editing; the
      deck is snapshotted at click time. A dialog picks the slides first (Screens-list
      numbers: "2-5", "2,3,6", "1-3, 7", "5-", empty = all; `parseSlideSelection` in
      `rich/deck.ts`), with live feedback and not-ready slides skipped; a partial export is
      named `<deck>-slides-2-3-6.pptx`. Animated: each slide is a background picture plus
      one transparent PNG per element that animates in. Detection reads the browser's own
      animation list on slide entry (`document.getAnimations()`: shell `[data-reveal]`
      transitions AND the AI's custom keyframes), rewinds to compare each element's start vs
      end state: fade-in → Fade, SVG stroke-dashoffset draw → Wipe in the stroke's direction,
      grow from small → zoom, offset → motion; real delay/duration; nested animated elements
      are cut out of their parent's picture (`[data-ipx-layer]` / `[data-ipx-solo]` CSS, SVG
      defs/markers kept). Effects auto-start (one group, own delays), written into the slide
      XML after pptxgenjs (adm-zip); slides get a fade transition. Count-ups and loops show
      their final / resting state; animations started later by slide scripts are not seen;
      glass-blur cards lose the blur of what is behind them. Not editable in PowerPoint.
      Verified on the 14-slide brake-disc deck: slide 8 goes from 6 to 34 effects (nodes pop,
      edges wipe, labels fade, walk path wipes, as in the HTML) — checked with PowerPoint's
      own video render; whole export ~22s. Browser shutdown can hang on big decks, so it is
      bounded (5s, then kill) and no longer blocks the download. (`server/pptx-export.cjs`)
      Every slide is entered fresh before capture (the deck opens on its first slide, whose
      entrance had already played — first slide of an export lost its animations).
      Scripted demos (`server/pptx-timeline.cjs`; 38 of 58 slides in the Crosslync deck):
      a slide whose DOM changes within 2s of entry is recorded in real time until quiet 2s
      (max 15s) — every touched / pushed element sampled each 100ms (own style incl.
      ::before/::after, text, size, place, visibility, stroke drawn). Analysis picks the
      elements that change themselves and splits each into looks: appear (fade / wipe if
      growing or a stroke drawing), typing (one wipe of the finished text), moves (motion
      paths — PowerPoint paths are measured from the original place, not cumulative),
      look swaps (crossfade; an inline counter is swapped with its whole line), flashes
      (click ripples), exits. The slide is then replayed on a page clock the export drives
      (setTimeout / setInterval / rAF virtualised) so each picture is taken at exactly its
      moment. Gotchas fixed on the way: capture modes switch transitions off (`transition:
      all` delayed hiding the rest of the slide), the clock's cancel passes real timer ids
      to the real functions (or the recording pass's timers reset the replay). Verified on
      Crosslync slides 23–25 against the HTML with PowerPoint's own video render. Cost:
      ~15s per demo slide (recorded once in real time).
- [x] **Editable PowerPoint export (008-editable-pptx, 2026-11-18).** The export dialog offers
      **Editable** (the default) and **Pixel-exact** (the export above, unchanged).
      - **Editable text.** Every text block that can be shown faithfully becomes a native text
        box: our own DrawingML, with runs, bullets, gradient fills, `cap="all"`, exact line
        spacing and no autofit. Boxes get width slack, and the baseline is matched to the
        browser's (factor 0.8, calibrated in LibreOffice).
      - **Fonts.** Text uses the template's fonts: an uploaded template's original PowerPoint
        names, or the Brand panel font for headings and body.
      - **What stays a picture.** Covered, emoji, blurred and masked text stays in the picture.
      - **No doubled text.** Pictures are taken with the exported text transparent (`ipx-notext`).
      - **Animations.** Text, shapes and pictures of an entrance layer share its effect and timing.
      - **Demo slides** keep their demo pictures. The finished-state picture covers only the demo
        area, under editable static text.
      - **Native shapes.** Plain cards, pills, dividers and the rail progress bar are native shapes.
      - **SVG.** Inline SVG becomes SVG pictures with a PNG fallback. Animated strokes are split
        out, so they still wipe in.
      - **Original pictures**, inline data-URL images included, are placed as their own bytes,
        with crop and rounded corners.
      - **Frame and chrome.** The frame (background, glows, grid) is in the slide master once. The
        deck title, chapter and slide count are editable text.
      - **Pictures** are 1.2× (1920×1080) region clips. A PNG that turns out fully opaque is
        re-encoded as JPEG 82 in the browser.
      - **Both modes:** media stored once, zip compression, and the deck data for "Continue
        editing" pointing to its pictures as parts (`ipx-part:` references) instead of base64.
      - **Sizes.** brake-disc 4.7 MB → 0.6 MB, GP PLM Leadership Forum 67.5 MB → 11.4 MB (about
        6×). Exports are also faster.
      - **Summary.** The progress card says what was not kept exactly.
      - **Recording.** `activity_calls` records the export mode and size (migration 5).
      - **Tools.** `node server/pptx/size.cjs <file>` gives bytes per part;
        `node scripts/pptx-fidelity.mjs --deck <id>` gives line and position fidelity via
        LibreOffice. (`server/pptx/*`, `server/pptx-export.cjs`)
- [ ] PDF / PNG export of the finished deck (currently JSON-only).
- [ ] "Import an existing deck as a template" so real decks (not just palettes)
      become starting points.

**P4 — productionization (post-POC)**
- [ ] Multi-user backend (accounts, saved decks) to replace localStorage.
- [ ] Per-template fonts and richer archetype variety.
- [ ] Optional: reuse the existing narration pipeline (`app/speech/*`) for voiceover.

---

## How to run / verify

```
npm run storyline:api        # AI sidecar on :3019 (needs local `claude` CLI)
npm run presentation:preview # app on :3016  -> http://127.0.0.1:3016/storyline.html
npm run storyline:test       # 51 tests
npm run presentation:build && node scripts/check-edition-isolation.cjs  # build + isolation
```

Docs: `app/storyline/README.md`. Working tree only; branch `dev`; nothing committed.
```
