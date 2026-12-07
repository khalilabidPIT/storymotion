import type { SyncState } from "./sync.ts";

/** "Saving…", "Saved 14:02", "Not saved — retrying" (FR-003). */
export function SaveStatus({ state }: { state: SyncState }) {
  const time = state.savedAt ? new Date(state.savedAt).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" }) : null;
  let label: string;
  let tone: "ok" | "busy" | "warn" = "ok";
  switch (state.status) {
    case "saving":
      label = "Saving…";
      tone = "busy";
      break;
    case "retrying":
      label = "Not saved — retrying";
      tone = "warn";
      break;
    case "conflict":
    case "deleted":
    case "unavailable":
      label = "Not saved";
      tone = "warn";
      break;
    case "saved":
      label = time ? `Saved ${time}` : "Saved";
      break;
    default:
      label = state.dirty ? "Saving…" : time ? `Saved ${time}` : "Saved to your account";
      tone = state.dirty ? "busy" : "ok";
  }
  return (
    <span className={`sm-save sm-save-${tone}`} role="status" aria-live="polite" title={state.warning ?? undefined}>
      <i aria-hidden />
      {label}
      {state.warning ? " ⚠" : null}
    </span>
  );
}

/** Problems the person has to act on, shown above the stage. */
export function SyncBanner({
  state,
  onReloadLatest,
  onKeepMine,
  onRestore,
}: {
  state: SyncState;
  onReloadLatest: () => void;
  onKeepMine: () => void;
  onRestore?: () => void;
}) {
  if (state.status === "conflict") {
    return (
      <div className="sl-banner sm-sync-banner" role="alert">
        <span>This deck changed in another tab or browser. Your latest edits are not saved.</span>
        <button onClick={onReloadLatest}>Load latest</button>
        <button className="sl-primary" onClick={onKeepMine}>Keep mine as a copy</button>
      </div>
    );
  }
  if (state.status === "deleted") {
    return (
      <div className="sl-banner sm-sync-banner" role="alert">
        <span>This deck was deleted. Your edits are kept in this browser.</span>
        {onRestore ? <button className="sl-primary" onClick={onRestore}>Restore it</button> : null}
        <button onClick={onKeepMine}>Keep mine as a copy</button>
      </div>
    );
  }
  if (state.status === "unavailable") {
    return (
      <div className="sl-banner sm-sync-banner" role="alert">
        <span>This deck is not in your account, so your edits cannot be saved there.</span>
        <button className="sl-primary" onClick={onKeepMine}>Save as a new deck</button>
      </div>
    );
  }
  if (state.warning) {
    return (
      <div className="sl-banner sm-sync-banner sm-sync-warning" role="status">
        <span>⚠ {state.warning}</span>
      </div>
    );
  }
  return null;
}
