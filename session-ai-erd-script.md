# From grilling.md to agentic workflows: speaker script & live demo runbook

Audience: ERD people managers, PLM engineers, using Copilot + grilling.md + a bi-weekly agent.
Duration: 75 min. Deck: `session-ai-erd-deck.html` (arrow keys to navigate).

---

## Before the session (T-1 day)

- [ ] Ask your colleague for their `grilling.md` so you can show it on screen (slide 7).
- [ ] Confirm it's OK to show StoryMotion (an internal Capgemini POC) to this audience.
- [ ] Dry-run the full live demo once, end to end, and time it.
- [ ] Prepare a **throwaway branch** for the live part so `005-admin-templates` stays clean:
      `git switch -c demo/erd-session` (delete it afterwards).
- [ ] Pick a backup: if the live AI step is slow or fails, show the finished `specs/004-admin/` instead.

## 15 min before

```bash
npm run api:detached
```
```bash
npm run dev
```
- Open http://127.0.0.1:3018/ and sign in as Dana. Check the deck shows in *My presentations*.
- Open VS Code on `D:\ipresent` with these tabs ready:
  `docs/ROADMAP.md`, `.specify/memory/constitution.md`, `specs/004-admin/spec.md`,
  `specs/004-admin/tasks.md`, `specs/005-admin-templates/spec.md`.
- Terminal with Claude Code open in `D:\ipresent`, on the `demo/erd-session` branch.
- Increase the font size in the editor and terminal (people at the back must be able to read it).
- Close mail and Teams notifications.

---

## Part 1: Slides (≈15 min)

**Slide 1: Title**
> "Thanks for having me. Today isn't a lecture about AI. I'll show you how we actually work,
> including where it goes wrong, and you'll leave with one concrete thing to try with your teams.
> Quick round first: what's the one thing you want to take away today?"
*(Write the answers down and come back to them at the end.)*

**Slide 2: Maturity ladder**
> "Here's a simple ladder. Step 1 is chatting with an assistant. Step 2 is structured prompting,
> and that's your grilling.md. Step 3 is AI inside your processes, like your bi-weekly agent.
> So you're at 2 and 3 already. Honestly, that's where most teams stall. Not because the tools
> are missing, but because the next step feels like a big jump."

**Slide 3: Step 4 is writing**
> "The good news: step 4 is mostly *writing things down*. The AI is only as good as the context
> you give it. Your conventions, your rules and your decisions go into files the agent reads every time.
> You don't need new tools for that. Copilot reads instruction files too. And your own grilling
> docs say the same: if the agent starts building too early, the fix is *'a line in your own
> AGENTS.md or CLAUDE.md'*. That's step 4, in your own tool's documentation."

**Slide 4: Proof: StoryMotion**
> "Let me prove it with a real project. StoryMotion is an AI presentation tool. This deck
> was generated with it. It was built in about 40 commits, with authentication, saved workspaces and an admin back-office,
> almost entirely by an AI agent, but driven by specs that I reviewed."

**Slide 5: Spec Kit pipeline**
> "Every feature goes through the same six steps: specify, clarify, plan, tasks, analyze,
> implement. Each step produces a document. The AI writes the code from documents a human has
> reviewed. That's the key mindset change: you review intent, not just output."

**Slide 6: Constitution**
> "On top of that there's a constitution: project-wide rules the AI must obey. Secure by default,
> test-first, user work is never lost. Every plan gets checked against it. Think of it as your
> engineering standards, written so a machine can follow them."

**Slide 7: grilling.md vs Spec Kit**
> "And here's the link to you: your grilling already does the hardest part, the interview, and
> honestly it does it better than Spec Kit's built-in clarify, which stops at five questions.
> Grilling works in rounds, looks facts up by itself and leaves the decisions to you. What Spec
> Kit adds is what happens *after* the interview: spec, plan, tasks, implementation. And it
> supports Copilot, so you can start tomorrow with what you have."
*(Show their grilling.md next to `/speckit-clarify` if you have it.)*

→ **"Enough slides. Let me show you." Switch to the live demo.**

---

## Part 2: Live demo (≈30 min)

### Step 1: The repo is the prompt (5 min)
1. `docs/ROADMAP.md`: "This is the original request: six bullet points. That's where it all started."
2. Scroll to the workflow section: "One folder per feature, one branch per feature."
3. `.specify/memory/constitution.md`: read out principle **I. Secure by Default**.
   > "Every plan the AI writes has to pass this gate."
4. Show `.claude/skills/speckit-*`: "These are the commands. They're *skills*, just Markdown files,
   exactly like your grilling skill. You already work this way."

### Step 2: One finished feature, end to end (7 min)
1. `specs/004-admin/spec.md`: "What and why, no technology. A PO or manager can review this."
2. Scroll to *User Stories* and *Acceptance Scenarios*: "Testable sentences, not wishes."
3. `specs/004-admin/tasks.md`: "The AI broke it into ordered tasks."
4. In the terminal:
   ```bash
   git log --oneline --grep=004-admin
   ```
   > "One commit per user story. Spec → plan → tasks → code, fully traceable."
5. Optional: open the app → Back-office as Alex Admin, so they see that the feature actually works.

### Step 3: Live, let the AI grill *them* (12 min) ⭐ the highlight
On the `demo/erd-session` branch, in Claude Code:
```
/speckit-specify Engineers can attach a PLM change request (ECR) to a presentation and StoryMotion generates an impact-summary slide for the change board.
```
> "I'm deliberately picking a PLM example. Watch what it does with a vague one-liner."

Then:
```
/speckit-clarify
```
- **Let the managers answer the AI's questions out loud.** They play product owner.
- Point out: "Same idea as your grilling, but the answers get written back into the spec automatically.
  With grill-with-docs your setup already does something similar: it writes a glossary and decision records."
- Optional twist (only if the grilling skill is installed and dry-run): run `/grilling` on the same
  one-liner first, then `/speckit-clarify`, and let them compare depth vs structure.
- Open the generated `spec.md` and scroll to the *Clarifications* section with their answers.

> If it's slow: talk over it. "This takes a minute. Meanwhile, what questions would *you* ask?"
> If it fails: "This happens too", then switch to `specs/005-admin-templates/spec.md`, which shows a
> finished clarification session.

### Step 4: The product itself (4 min)
1. Browser → StoryMotion → *My presentations* → open **From grilling.md to agentic workflows**.
2. Select slide 9 and type in the AI chat: `Make the headline punchier`
   > "Same idea: describe the change, review the result."
3. Click **History**: "Nothing is lost. Every version can be restored. That's constitution principle V."

### Step 5: Bridge back (2 min)
> "Everything you saw is text files in a repo. Spec Kit installs for Copilot with one command:
> `specify init --ai copilot`. Your next step is not a new tool, it's writing your first constitution."

---

## Part 3: Back to slides (≈10 min)

**Slide 8: PLM use cases**
> "Where would this pay off for you? Grilling change requests before the CCB. BOM and data-model
> mappings. Explaining legacy customisations nobody remembers. Requirements to test cases.
> Your bi-weekly agent producing tickets, not just minutes."
*Ask: "Which of these hurts most in your teams today?"*

**Slide 9: Honest guardrails**
> "Let me be honest. It gets things wrong, confidently. The human stays accountable. Reviews and
> tests matter *more*, not less. And only company-approved tools with company-approved data."

**Slide 10: The ask**
> "So, one ask per manager. In one repo or process: add one instruction file and one reusable prompt.
> We start a shared prompt library, and grilling.md is item number one. And an 'AI win of the week'
> slot in your team meetings: 10 minutes, one person shows one thing."

**Slide 11: Demo back in 4–6 weeks**
> "In 4–6 weeks we meet again, and this time *you* demo to me. That's how this multiplies:
> you stop being the audience and become the ones teaching your teams."

---

## Part 4: Q&A (≈15 min)

Go back to the take-aways from the opening round and check each one off.

| Likely question | Answer |
|---|---|
| Is our data safe? | Only approved tools and licences. No customer IP in unapproved tools. *(check the policy beforehand)* |
| Copilot vs Claude? | The workflow transfers. Spec Kit, instruction files and agent mode all exist in Copilot. |
| How much time does it save? | Give your honest numbers: features in days instead of weeks, and the places where it didn't help. |
| Doesn't writing specs slow us down? | Writing the spec is the fast part. Rework from unclear requirements is the slow part. |
| How do I get my team on board? | Small visible wins, a shared prompt library, AI win of the week. |

---

## After the session

- [ ] Send the deck plus a link to Spec Kit (github.com/github/spec-kit) and their own grilling.md.
- [ ] Set up the shared prompt library (Teams channel or repo).
- [ ] Book the follow-up in 4–6 weeks.
- [ ] Clean up: `git switch 005-admin-templates` and `git branch -D demo/erd-session`.
