/**
 * What to do with the browser's working copy when the app starts (002-workspace US6,
 * research R4/R5). Pure apart from browser storage, so it is tested without React.
 *
 * - Meta with a deck id or a pending create → resume it (save if dirty).
 * - A deck but no meta → a deck from before 002: carry it into the account once. The
 *   idempotency key is stored BEFORE any request, so a crash or lost response cannot
 *   create a second copy (the server returns the same deck for the same key).
 * - Nothing → nothing to do.
 *
 * Browser storage is scoped per person (001-auth), so another person's deck is never seen.
 */
import { loadWorkingCopyMeta, saveWorkingCopyMeta, type WorkingCopyMeta } from "../persistence.ts";

export type StartPlan = { kind: "none" } | { kind: "resume"; meta: WorkingCopyMeta } | { kind: "carryOver"; meta: WorkingCopyMeta };

export function planStart(hasDeck: boolean, newRef: () => string): StartPlan {
  const meta = loadWorkingCopyMeta();
  if (meta && (meta.deckId || meta.clientRef)) return { kind: "resume", meta };
  if (!hasDeck) return { kind: "none" };
  const fresh: WorkingCopyMeta = { clientRef: newRef(), cause: "imported", dirty: true, carryOver: true };
  saveWorkingCopyMeta(fresh); // persisted before the create request (R5)
  return { kind: "carryOver", meta: fresh };
}
