import {
  initialBrief,
  mergeDetails,
  toggleChoice,
  type InterviewQuestion,
  type InterviewResponse,
} from "../ai/interview.ts";

/**
 * Pure state for the wizard's "story" step: the editable brief plus up to three
 * optional clarifying questions. Kept out of the component so it can be tested
 * without React.
 *
 * `requestId` guards async analysis: a response is only applied while that
 * request is still the active one, so cancelling (or re-analyzing) mid-flight
 * can never overwrite fresher state.
 */
export interface IntakeState {
  requestId: number;
  analyzing: boolean;
  /** "context\nidea" that produced the current brief; lets Back → Forward skip re-analysis. */
  analyzedKey: string | null;
  understanding?: string;
  brief: string;
  questions: InterviewQuestion[];
  answers: Record<string, string>;
  /** Number of answers already folded into the brief (for the confirmation note). */
  merged: number;
}

export const initialIntake: IntakeState = {
  requestId: 0,
  analyzing: false,
  analyzedKey: null,
  brief: "",
  questions: [],
  answers: {},
  merged: 0,
};

export type IntakeAction =
  | { type: "analysis-start"; requestId: number }
  | { type: "analysis-cancel" }
  | { type: "analysis-done"; requestId: number; key: string; idea: string; response: InterviewResponse }
  | { type: "edit-brief"; brief: string }
  | { type: "answer"; id: string; value: string }
  | { type: "toggle-choice"; id: string; choice: string }
  | { type: "merge-answers" };

export function analysisKey(context: string, idea: string): string {
  return `${context}\n${idea.trim()}`;
}

/** Answers with real content, for questions still on screen. */
export function pendingAnswerCount(state: IntakeState): number {
  return state.questions.filter((q) => (state.answers[q.id] ?? "").trim()).length;
}

/** The story to generate from: the brief with any not-yet-merged answers folded in. */
export function finalStory(state: IntakeState): string {
  return mergeDetails(state.brief, state.questions, state.answers);
}

export function intakeReducer(state: IntakeState, action: IntakeAction): IntakeState {
  switch (action.type) {
    case "analysis-start":
      // A fresh analysis wipes every trace of the previous one.
      return { ...initialIntake, requestId: action.requestId, analyzing: true };
    case "analysis-cancel":
      return state.analyzing ? { ...state, analyzing: false } : state;
    case "analysis-done": {
      if (action.requestId !== state.requestId || !state.analyzing) return state; // stale
      const { response } = action;
      return {
        ...state,
        analyzing: false,
        analyzedKey: action.key,
        understanding: response.understanding,
        brief: initialBrief(action.idea, response.refinedBrief),
        questions: response.questions,
        answers: {},
        merged: 0,
      };
    }
    case "edit-brief":
      return { ...state, brief: action.brief };
    case "answer":
      return { ...state, answers: { ...state.answers, [action.id]: action.value } };
    case "toggle-choice":
      return {
        ...state,
        answers: { ...state.answers, [action.id]: toggleChoice(state.answers[action.id] ?? "", action.choice) },
      };
    case "merge-answers": {
      const answeredIds = new Set(
        state.questions.filter((q) => (state.answers[q.id] ?? "").trim()).map((q) => q.id),
      );
      if (answeredIds.size === 0) return state;
      // Merged questions leave the list so the same answer can't be added twice.
      return {
        ...state,
        brief: mergeDetails(state.brief, state.questions, state.answers),
        questions: state.questions.filter((q) => !answeredIds.has(q.id)),
        answers: Object.fromEntries(Object.entries(state.answers).filter(([id]) => !answeredIds.has(id))),
        merged: state.merged + answeredIds.size,
      };
    }
  }
}
