import assert from "node:assert/strict";
import test from "node:test";
import {
  MAX_QUESTIONS,
  fallbackQuestions,
  hasChoice,
  initialBrief,
  mergeDetails,
  toggleChoice,
  type InterviewQuestion,
  type InterviewResponse,
} from "../ai/interview.ts";
import {
  analysisKey,
  finalStory,
  initialIntake,
  intakeReducer,
  pendingAnswerCount,
  type IntakeAction,
  type IntakeState,
} from "../wizard/intake.ts";

const IDEA = "A tool that turns rough project stories into polished decks in minutes.";

const QUESTIONS: InterviewQuestion[] = [
  { id: "goal", topic: "Goal", question: "What outcome do you want?", choices: ["Secure budget", "Start a pilot"] },
  { id: "audience", topic: "Audience", question: "Who is in the room?" },
  { id: "proof", question: "What proof can you show?" }, // no topic -> label from question
];

const RESPONSE: InterviewResponse = {
  understanding: "You're pitching a deck-building tool.",
  refinedBrief: "StoryMotion turns rough project stories into polished, on-brand decks in minutes.",
  enough: false,
  questions: QUESTIONS,
};

function run(actions: IntakeAction[], from: IntakeState = initialIntake): IntakeState {
  return actions.reduce(intakeReducer, from);
}

/** A state that has finished one analysis of IDEA. */
function analyzed(requestId = 1, response: InterviewResponse = RESPONSE): IntakeState {
  return run([
    { type: "analysis-start", requestId },
    { type: "analysis-done", requestId, key: analysisKey("executive", IDEA), idea: IDEA, response },
  ]);
}

// ---- fallback ----

test("fallbackQuestions offers at most MAX_QUESTIONS optional questions with topics", () => {
  const res = fallbackQuestions("executive");
  assert.equal(res.enough, false);
  assert.ok(res.questions.length >= 1 && res.questions.length <= MAX_QUESTIONS);
  for (const q of res.questions) {
    assert.ok(q.id && q.question && q.topic);
  }
  assert.equal(res.refinedBrief, undefined); // offline: the brief is the idea as written
});

// ---- brief construction ----

test("initialBrief prefers the AI's refined brief, else the idea", () => {
  assert.equal(initialBrief(` ${IDEA} `, RESPONSE.refinedBrief), RESPONSE.refinedBrief);
  assert.equal(initialBrief(` ${IDEA} `, undefined), IDEA);
  assert.equal(initialBrief(IDEA, "   "), IDEA);
  assert.equal(initialBrief(IDEA, "too short"), IDEA);
});

test("mergeDetails with zero answers returns the brief unchanged", () => {
  assert.equal(mergeDetails(IDEA, QUESTIONS, {}), IDEA);
  assert.equal(mergeDetails(IDEA, QUESTIONS, { goal: "   ", audience: "" }), IDEA);
});

test("mergeDetails with partial answers adds only the answered ones, no Q:/A: transcript", () => {
  const out = mergeDetails(IDEA, QUESTIONS, { goal: "Secure budget", proof: "" });
  assert.equal(out, `${IDEA}\n\nKey details:\n- Goal: Secure budget.`);
  assert.ok(!/\bQ:|\bA:/.test(out));
});

test("mergeDetails with all answers labels each by topic (or the question) and tidies punctuation", () => {
  const out = mergeDetails(IDEA, QUESTIONS, {
    goal: "Secure budget",
    audience: "  CFO   and\nCTO ",
    proof: "Pilot cut prep time from 2 days to 2 hours!",
  });
  assert.equal(
    out,
    `${IDEA}\n\nKey details:\n- Goal: Secure budget.\n- Audience: CFO and CTO.\n` +
      "- What proof can you show: Pilot cut prep time from 2 days to 2 hours!",
  );
});

test("mergeDetails appends to an existing trailing Key details block instead of starting another", () => {
  const once = mergeDetails(IDEA, QUESTIONS, { goal: "Secure budget" });
  const twice = mergeDetails(once, QUESTIONS, { audience: "CFO" });
  assert.equal(twice.match(/Key details:/g)?.length, 1);
  assert.ok(twice.endsWith("- Goal: Secure budget.\n- Audience: CFO."));
});

// ---- choice chips ----

test("toggleChoice never duplicates a choice; a second click removes it", () => {
  let a = toggleChoice("", "Secure budget");
  assert.equal(a, "Secure budget");
  a = toggleChoice(a, "Start a pilot");
  assert.equal(a, "Secure budget, Start a pilot");
  a = toggleChoice(a, "Secure budget");
  assert.equal(a, "Start a pilot");
  assert.equal(toggleChoice("secure BUDGET", "Secure budget"), ""); // case-insensitive
  assert.ok(hasChoice("Start a pilot, Secure budget", "secure budget"));
  assert.ok(!hasChoice("Secure budgets", "Secure budget"));
});

test("toggle-choice action keeps typed text and never adds the same chip twice", () => {
  const s = run(
    [
      { type: "answer", id: "goal", value: "Approval from the board" },
      { type: "toggle-choice", id: "goal", choice: "Secure budget" },
    ],
    analyzed(),
  );
  assert.equal(s.answers.goal, "Approval from the board, Secure budget");
  const again = intakeReducer(s, { type: "toggle-choice", id: "goal", choice: "Secure budget" });
  assert.equal(again.answers.goal, "Approval from the board");
});

// ---- intake state ----

test("analysis fills the brief, understanding and at most the given questions, with no answers", () => {
  const s = analyzed();
  assert.equal(s.analyzing, false);
  assert.equal(s.brief, RESPONSE.refinedBrief);
  assert.equal(s.understanding, RESPONSE.understanding);
  assert.equal(s.questions.length, 3);
  assert.deepEqual(s.answers, {});
  assert.equal(s.analyzedKey, analysisKey("executive", IDEA));
});

test("generating with no answers uses the brief as-is", () => {
  assert.equal(finalStory(analyzed()), RESPONSE.refinedBrief);
});

test("answers typed but never 'added' are still included when generating", () => {
  const s = run([{ type: "answer", id: "audience", value: "Executives" }], analyzed());
  assert.equal(pendingAnswerCount(s), 1);
  assert.equal(s.brief, RESPONSE.refinedBrief); // not merged yet...
  assert.ok(finalStory(s).includes("- Audience: Executives.")); // ...but not lost
});

test("merge-answers folds answers into the brief once and removes those questions", () => {
  const s = run(
    [
      { type: "answer", id: "goal", value: "Secure budget" },
      { type: "answer", id: "audience", value: "Executives" },
      { type: "merge-answers" },
    ],
    analyzed(),
  );
  assert.ok(s.brief.includes("- Goal: Secure budget.") && s.brief.includes("- Audience: Executives."));
  assert.deepEqual(s.questions.map((q) => q.id), ["proof"]);
  assert.deepEqual(s.answers, {});
  assert.equal(s.merged, 2);
  assert.equal(finalStory(s), s.brief); // nothing double-counted at generate time
  // Merging again with nothing pending is a no-op.
  assert.equal(intakeReducer(s, { type: "merge-answers" }), s);
});

test("user edits to the brief survive merging answers", () => {
  const s = run(
    [
      { type: "edit-brief", brief: "My own rewritten story about the tool." },
      { type: "answer", id: "proof", value: "Two teams use it weekly" },
      { type: "merge-answers" },
    ],
    analyzed(),
  );
  assert.equal(
    s.brief,
    "My own rewritten story about the tool.\n\nKey details:\n- What proof can you show: Two teams use it weekly.",
  );
});

test("starting a fresh analysis clears every trace of the previous interview", () => {
  const dirty = run(
    [
      { type: "answer", id: "goal", value: "Secure budget" },
      { type: "merge-answers" },
      { type: "answer", id: "proof", value: "stale answer" },
      { type: "edit-brief", brief: "stale brief" },
    ],
    analyzed(),
  );
  const restarted = intakeReducer(dirty, { type: "analysis-start", requestId: 2 });
  assert.equal(restarted.analyzing, true);
  assert.equal(restarted.brief, "");
  assert.deepEqual(restarted.questions, []);
  assert.deepEqual(restarted.answers, {});
  assert.equal(restarted.merged, 0);
  assert.equal(restarted.analyzedKey, null);

  const done = intakeReducer(restarted, {
    type: "analysis-done",
    requestId: 2,
    key: analysisKey("executive", "new idea"),
    idea: "A completely different idea about onboarding.",
    response: { questions: [QUESTIONS[0]], enough: false },
  });
  assert.equal(done.brief, "A completely different idea about onboarding.");
  assert.deepEqual(done.answers, {});
  assert.ok(!finalStory(done).includes("stale"));
});

test("a stale or cancelled analysis response is ignored", () => {
  const started = run([
    { type: "analysis-start", requestId: 1 },
    { type: "analysis-start", requestId: 2 },
  ]);
  const late = intakeReducer(started, {
    type: "analysis-done",
    requestId: 1,
    key: "old",
    idea: IDEA,
    response: RESPONSE,
  });
  assert.equal(late, started); // request 1 was superseded

  const cancelled = intakeReducer(started, { type: "analysis-cancel" });
  assert.equal(cancelled.analyzing, false);
  const afterCancel = intakeReducer(cancelled, {
    type: "analysis-done",
    requestId: 2,
    key: "k",
    idea: IDEA,
    response: RESPONSE,
  });
  assert.equal(afterCancel, cancelled);
});

test("an analysis with zero questions still yields a generatable story", () => {
  const s = analyzed(1, { questions: [], enough: true, refinedBrief: RESPONSE.refinedBrief });
  assert.deepEqual(s.questions, []);
  assert.equal(pendingAnswerCount(s), 0);
  assert.equal(finalStory(s), RESPONSE.refinedBrief);
});
