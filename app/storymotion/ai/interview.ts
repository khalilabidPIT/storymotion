import type { ContextValue } from "../brand.ts";
import { apiFetch } from "../auth/api.ts";

/**
 * Conversational intake ("interview") types + client.
 *
 * Flow: the user describes their idea in plain words -> the AI reads it back as
 * an editable narrative brief and suggests at most three OPTIONAL clarifying
 * questions -> the user can generate straight away, or fold any answers into
 * the brief first. There is a single analysis pass; no follow-up rounds.
 *
 * Everything degrades gracefully: if the AI endpoint is unavailable the brief
 * is the user's own idea and a small default question set is offered.
 */

/** Hard cap on clarifying questions — refinement is a quick boost, not a form. */
export const MAX_QUESTIONS = 3;

export interface InterviewQuestion {
  id: string;
  question: string;
  /** Short label used when the answer is folded into the brief (e.g. "Goal"). */
  topic?: string;
  /** Optional helper text shown under the question. */
  hint?: string;
  /** Optional suggested answers the user can click instead of typing. */
  choices?: string[];
}

export interface InterviewRequest {
  context: ContextValue;
  idea: string;
  /** Prior question/answer pairs (kept for API compatibility; the wizard sends []). */
  answered: Array<{ question: string; answer: string }>;
}

export interface InterviewResponse {
  /** Optional questions that would most improve the deck (0–3). */
  questions: InterviewQuestion[];
  /** True when the AI judges it has enough to build a strong deck. */
  enough: boolean;
  /** One-line read-back of what the AI understood (shown to the user). */
  understanding?: string;
  /** The idea rewritten as a concise narrative brief, using only supplied facts. */
  refinedBrief?: string;
}

/** Default questions when the AI is unavailable — generic but high-impact. */
export function fallbackQuestions(context: ContextValue): InterviewResponse {
  return {
    understanding: "The assistant is offline, so the story below is your idea as written.",
    enough: false,
    questions: [
      {
        id: "goal",
        topic: "Goal",
        question: "What's the single outcome you want from this presentation?",
        hint: "e.g. approval, budget, a pilot, a decision, buy-in.",
        choices: ["Get approval / sign-off", "Secure budget", "Start a pilot", "Build awareness"],
      },
      {
        id: "audience",
        topic: "Audience",
        question: "Who exactly is in the room, and what do they care about most?",
        hint: `Context is "${context}". Name roles and their priorities.`,
      },
      {
        id: "proof",
        topic: "Proof",
        question: "What proof, numbers, or results can you show?",
        hint: "Metrics, milestones, pilots, customer names. Leave blank if none yet.",
      },
    ],
  };
}

/** The brief shown first: the AI's narrative rewrite when available, else the idea. */
export function initialBrief(idea: string, refinedBrief?: string): string {
  const refined = refinedBrief?.trim();
  return refined && refined.length >= 20 ? refined : idea.trim();
}

/** Comma-separated answer parts, trimmed, blanks dropped. */
function answerParts(answer: string): string[] {
  return answer
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
}

/**
 * Toggle a quick-pick choice in a free-text answer: adds it once, or removes it
 * when already present (case-insensitive). Never creates duplicates.
 */
export function toggleChoice(answer: string, choice: string): string {
  const parts = answerParts(answer);
  const key = choice.trim().toLowerCase();
  const has = parts.some((p) => p.toLowerCase() === key);
  return (has ? parts.filter((p) => p.toLowerCase() !== key) : [...parts, choice.trim()]).join(", ");
}

/** True when the answer already contains this choice. */
export function hasChoice(answer: string, choice: string): boolean {
  const key = choice.trim().toLowerCase();
  return answerParts(answer).some((p) => p.toLowerCase() === key);
}

/** Label for a question when folded into the brief: its topic, else the question itself. */
function detailLabel(q: InterviewQuestion): string {
  const topic = q.topic?.trim();
  if (topic) return topic;
  return q.question.trim().replace(/[?:.\s]+$/, "");
}

/**
 * Fold answered questions into the brief as a tidy "Key details" block (no
 * Q:/A: transcript). Blank answers are skipped; if the brief already ends with
 * a Key details block, new lines are appended to it.
 */
export function mergeDetails(
  brief: string,
  questions: InterviewQuestion[],
  answers: Record<string, string>,
): string {
  const lines = questions
    .map((q) => ({ q, a: (answers[q.id] ?? "").trim().replace(/\s+/g, " ") }))
    .filter(({ a }) => a.length > 0)
    .map(({ q, a }) => `- ${detailLabel(q)}: ${/[.!?]$/.test(a) ? a : `${a}.`}`);
  const base = brief.trimEnd();
  if (lines.length === 0) return base;
  const heading = "Key details:";
  const block = lines.join("\n");
  const lastBlock = base.split(/\n\s*\n/).pop() ?? "";
  if (lastBlock.trimStart().startsWith(heading)) return `${base}\n${block}`;
  return base ? `${base}\n\n${heading}\n${block}` : `${heading}\n${block}`;
}

/**
 * Ask the interview endpoint to analyze the idea. On any failure, returns the
 * fallback question set (and no refined brief) so the flow still works offline.
 */
export async function runInterview(req: InterviewRequest): Promise<InterviewResponse> {
  try {
    const res = await apiFetch("/api/interview", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(req),
    });
    if (!res.ok) throw new Error(`interview failed: ${res.status}`);
    const json = (await res.json()) as InterviewResponse;
    if (!json || !Array.isArray(json.questions)) throw new Error("bad interview payload");
    return {
      questions: json.questions
        .filter((q) => q && typeof q.question === "string" && q.question.trim())
        .slice(0, MAX_QUESTIONS),
      enough: Boolean(json.enough),
      understanding: typeof json.understanding === "string" ? json.understanding : undefined,
      refinedBrief: typeof json.refinedBrief === "string" ? json.refinedBrief : undefined,
    };
  } catch (err) {
    console.warn("[storymotion] interview fell back:", err);
    // First pass: serve defaults. Later calls (legacy): signal we have enough.
    if (req.answered.length === 0) return fallbackQuestions(req.context);
    return { questions: [], enough: true };
  }
}
