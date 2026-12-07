# StoryMotion: communication package (Phase 1 draft)

Audience: PLM community at Capgemini. Phase 1 runs Oct 2026 to Mar 2027 as a managed service. The self-service tool opens to all Capgemini employees in April 2027.
Items marked **[Phase 2]** must be updated when the tool launches.

**The Phase 1 package is the landing page `docs/communication-package/index.html`** (open it in a browser; it uses the media next to it). This file is the written source and the planning notes.

Real examples used throughout (all generated with StoryMotion):
- **Connect 2.0 Migration Accelerator**: old PPTX (59 slides) and new StoryMotion deck (58 slides). Slide-for-slide match.
- **Knowledge Graph for Datamodels**: StoryMotion deck, 18 slides.
- **TOWNHALL Global Practice**: StoryMotion deck, 42 slides.

Side-by-side frames of old and new slides: `docs/communication-assets/` (`sheet1.png`, `sheet2.png`, plus `old/NN.png` and `new/NN.png`, same number = same slide).

---

## 1. What is StoryMotion?

**Hours lost on slides that still look a decade old. StoryMotion fixes that.**

StoryMotion turns your existing material (PowerPoint, PDF or Word) into a modern, animated presentation. You send us your content and the template to use. We send back a finished, editable deck.

- **You bring:** your content and your template.
- **You get:** an editable PowerPoint (.pptx) and an animated HTML version you can present in any browser.
- **Turnaround:** within 24 hours (48 hours at peak demand).
- **Cost to you:** nothing. No tool to learn in this phase.

> From April 2027, StoryMotion becomes a self-service tool: import, shape the story in a guided wizard, export as PPT or HTML. **[Phase 2]**

What it is not: it does not replace PowerPoint, it produces PowerPoint. You always get an editable file you can adjust.

---

## 2. Intro video (64 s): script

Idea: show a real old slide, then the same slide transformed. Timings are placeholders until the animations are played live and the best moments are chosen.

| Time | On screen | Voice-over |
|---|---|---|
| 0-10s | Hook, then the StoryMotion title held: "Hours lost on slides that still look a decade old." | (music only) |
| 10-18s | Old #18 (static screenshot) -> new #18, the animated knowledge graph | "Same content. Sent to StoryMotion. Back in 24 hours." |
| 18-24s | Old #6 (XML snippets) -> new #6, a flow you can follow | "Complex technical flows become something people can follow." |
| 24-38s | **Another case:** the Connect 2.0 "in action" animation (Connect 2.0 deck, page 9) played about 2.7x, cut at the finished picture (all three BOM structures and the links drawn): source data streams into the engine, is mapped and validated, and comes out as connected E-BOM, M-BOM and S-BOM structures | "And it is not only slides: a whole product story can move." |
| 38-42s | Bridge: "You can also turn your presentation into something cooler." | "Just send us a request." |
| 42-52s | The email: attachments, the template, a short brief. Ticket reply | "To start: send an email with your files and the template you want." |
| 52-64s | Mailbox address, big. Chips: editable PPTX + animated HTML | "storymotion@piterion.com. Send your first request today." |

Current cut: `docs/communication-assets/StoryMotion_intro_v8.mp4`. Source: `docs/communication-assets/video-src/comp.html` (scene times are in the `render()` function; `music.py` is synced to the same cuts).

## 3. 3-minute demo: script

**[Phase 2] Not part of the Phase 1 package.** The 3-minute demo is produced for the April 2027 self-service launch, as a hands-on tutorial. The draft below is kept for reference.

Same pairs, with the full request-to-result flow.

1. **(0:00 - 0:20) The starting point.** The old Connect 2.0 PPTX: 59 slides, 55 MB, built by hand.
2. **(0:20 - 0:50) The request.** Email to storymotion@piterion.com: the PPTX attached, the template named, a short brief. Show the ticket-number reply.
3. **(0:50 - 2:10) The transformation, pair by pair** (old on the left, new on the right, then the new one plays full screen):
   - #18 SMARAGD data model: static screenshot → interactive graph canvas
   - #6 Pre-importer: XML snippets → input / rules / output panel
   - #40 Spec Kit: text and bubble → animated timeline
   - #22 Anomaly detection: two dense tables → cards with live count bars
   - #25 Competency questions: three small screenshots → "ask in plain language, see the answer as a graph"
   - #32 Document layers: flat diagram → layered panel building up
4. **(2:10 - 2:35) The result in your hands.** Open the editable PPTX in PowerPoint (text and layout editable), then the single-file HTML shared as a link.
5. **(2:35 - 3:00) Your turn.** What to put in your email (section 4), the mailbox address.

For April 2027 this is replaced by a hands-on tutorial of the wizard. **[Phase 2]**

Pairs to skip in the video: #14 and #49. The old slides are already clean there, so the contrast is weak.

---

## 4. How to get access

No account and no installation. Send an email.

**To:** storymotion@piterion.com

1. **Attach your inputs:** PPT, PDF or Word files. Anything the deck should be based on.
2. **Name or attach the template** to use (for example the Capgemini template).
3. **Add a short brief** in the email body: audience, goal, number of slides, language, deadline.
4. **You receive a ticket number** when the team logs your request.
5. **You receive your deck within 24 hours** (48 hours at peak). Format: editable PPTX plus animated HTML.

There is no limit on the number of requests.

### Email template (copy and paste)

```
Subject: StoryMotion request - <short title>

Hello StoryMotion team,

Audience: <who will see this>
Goal: <what the deck should achieve / the decision it supports>
Template: <Capgemini template / attached>
Slides: <approximate number, or "your suggestion">
Language: <English / French / ...>
Needed by: <date>
Anything to keep as is or to avoid: <optional>

Inputs attached: <list of files>

Thank you
```

### Good request vs. incomplete request

| Incomplete | Good |
|---|---|
| "Please make this look better" + one file | "Customer workshop, 45 min, 58 slides. Goal: present the migration accelerator and its AI features. Capgemini template. Attached: the current PPTX. Keep the architecture diagrams as they are." |

**[Phase 2]** replace this section with: "Sign in with your Capgemini account and start from the tool."

---

## 5. Five PLM use cases (each with a real example)

| # | Use case | Typical inputs | What you get | Real example |
|---|---|---|---|---|
| 1 | **PLM migration programme and technical solution** | Existing PPTX of the solution, architecture and pipeline slides | An animated deck where pipelines, data flows and monitoring screens come alive | Connect 2.0 Migration Accelerator (59 slides → 58) |
| 2 | **Data model and knowledge graph explainer** | A technical deck, a data-model description | An explorable graph, with before/after, search and release comparison | Knowledge Graph for Datamodels (18 slides) |
| 3 | **AI tool or product showcase** | Product slides, a problem/solution story, example runs | Challenge → solution → how it works → value, with guided use-case walkthroughs | Connect 2.0 Assistant section (slides 46-59 of the Connect 2.0 deck) |
| 4 | **Method or workflow explainer** | A process description, a step-by-step example | A step-by-step animated sequence | Spec Kit slides (#40 and the five use-case slides #41-45) |
| 5 | **Community or practice update (townhall, event)** | Agenda, news, speaker slides, event announcement | One consistent deck for a recurring session | TOWNHALL Global Practice (42 slides) |

Examples for other typical PLM needs (ECO briefing, solution proposal, project kickoff) can be added later as they are done.

---

## 6. Input examples

For each use case: what to attach, and a suggested brief to paste into the email. These briefs are written as examples of good requests; adapt the figures to your case.

**1. Migration programme and technical solution**
- Attach: your current PPTX (the Connect 2.0 deck was 59 slides).
- Brief: "Customer workshop, 45 minutes. Goal: show how the migration accelerator works and the AI add-ons. Capgemini template. Keep the architecture diagrams recognisable."

**2. Data model and knowledge graph explainer**
- Attach: the technical slides or documents describing the model.
- Brief: "Mixed technical and business audience, 18 slides. Goal: they understand what a knowledge graph adds to data-model analysis. Show the graph, not only describe it."

**3. AI tool showcase**
- Attach: product slides, screenshots or logs of real examples.
- Brief: "Customer meeting, 10 minutes. Structure: the challenge, the solution, how it works, the added value, then 2-3 worked examples."

**4. Method or workflow explainer**
- Attach: the workflow description and one worked example.
- Brief: "Team onboarding, 5 slides. Goal: everyone understands the four steps and what is reviewed at each one."

**5. Community or practice update**
- Attach: last session's deck, the new agenda, news items.
- Brief: "Monthly townhall, about 40 slides. Same template as last month. Agenda: about us, business status, a good-to-know topic, administration, questions."

**Tips**
- The more concrete the goal, the better the story.
- Attach the real source documents. We do not invent figures; anything missing is marked as a placeholder.
- Tell us the audience and the time available.
- Say what must stay unchanged (a diagram, a legal text).

---

## 7. Example StoryMotions

Three real decks, shown as: input, brief, result. Each is available as animated HTML.

| Example | Input | Result | Shown as |
|---|---|---|---|
| **Connect 2.0 Migration Accelerator** | The original PPTX (59 slides) | StoryMotion deck, 58 slides | Side-by-side old vs. new for 6 slides (#18, #6, #40, #22, #25, #32); full deck as HTML |
| **Knowledge Graph for Datamodels** | Source to confirm (the content matches chapter 2 of the Connect 2.0 deck) | StoryMotion deck, 18 slides | Full deck as HTML. Highlight the graph and the search/compare slides |
| **TOWNHALL Global Practice** | Source to confirm | StoryMotion deck, 42 slides | Only the 7 StoryMotion slides from this deck, or a selection of slides cleared with the host |

### Highlights worth showing on screen

| Slide | Old | New |
|---|---|---|
| #18 data model | Static screenshot, red box and arrow | Dark graph canvas: focused view and full network |
| #6 pre-importer | XML snippets and arrows | Input / mapping rules / output, traced |
| #40 Spec Kit | Text and a speech bubble | Numbered timeline and cards |
| #22 anomaly detection | Two dense tables | Cards and live count bars |
| #25 competency questions | Three small screenshots | One query panel, answer as a graph |
| #32 document layers | Flat diagram | Layered panel that builds up |

---

## 8. FAQ

**Who can use it?** In this phase, the PLM community. From April 2027, all Capgemini employees.

**How do I request a deck?** Email storymotion@piterion.com with your inputs, the template and a short brief (section 4).

**How long does it take?** Within 24 hours. Up to 48 hours during high demand.

**Is there a limit on requests?** No.

**What do I get back?** An editable PowerPoint and an animated HTML version.

**Can I edit the result?** Yes. The PPTX is editable in PowerPoint. The HTML plays in any browser and can be shared as a single file.

**Which inputs can I send?** PowerPoint, PDF and Word.

**Can you use our template?** Yes. Name it or attach it in your email.

**Will my diagrams and screenshots survive?** Yes. Original pictures are kept and placed in the new design (see slide #18 in the Connect 2.0 example, where the old screenshots became a live graph view).

**Which languages?** Any language you write the brief in, and the content you send. Tell us the language you want.

**What if I need changes?** Reply to the same email with the ticket number.

**Is there a cost?** No cost to you in this phase.

**What changes in April 2027?** You will be able to do it yourself: import, shape the story in a wizard, export as PPT or HTML. Email requests keep working during the transition.

**Data handling and security.** Files are processed locally and internally, not sent to outside services. (Confirmed by the owner, 2026-11-20.)

---

## 9. Contact and support

- **Mailbox:** storymotion@piterion.com
- **Follow-up on a request:** reply to the confirmation email and quote your ticket number.
- **Service hours / team:** a team of 2, based in Tunisia. *[Confirm opening days for the announcement.]*
- **Feedback:** reply to the delivery email with what worked and what did not.

---

## Rollout

| When | What |
|---|---|
| Now | Announce to the PLM community: short email linking to this package |
| Phase 1 | Collect feedback and good examples, with permission |
| Early April 2027 | Replace items 3, 4, 9 and the call to action on 2. Announce the self-service launch to all employees **[Phase 2]** |

---

## Still to confirm before publishing

1. Whether the editable PPTX keeps the animations (the demo should not promise it unless it does). The branch for editable PPTX export (008) is not merged yet and its PowerPoint walkthrough is still open.
2. That the "reply to the same email for changes" promise and "free for users" are accepted.
3. The sources behind the Knowledge Graph and TOWNHALL decks.
4. The animations played live, to fix the exact seconds in the scripts above.
5. Security wording for the FAQ.
