import { useEffect, useMemo, useState } from "react";
import { buildDeckHtml, type RichDeck } from "../rich/shell.ts";
import { decksApi, type VersionSummary } from "./api.ts";
import { fromWire } from "./assets.ts";

const CAUSE: Record<string, string> = {
  created: "Created",
  imported: "Imported",
  generated: "AI generation",
  edits: "Edits",
  before_restore: "Before a restore",
  restored: "Restored",
};

function when(iso: string) {
  const d = new Date(iso);
  const today = d.toDateString() === new Date().toDateString();
  return {
    time: d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" }),
    date: today ? "Today" : d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }),
  };
}

/** What a version is, in words: "Restored from Today 14:02", "AI generation"… */
export function versionLabel(v: VersionSummary, all: VersionSummary[]): string {
  if (v.cause === "restored" && v.detail?.fromVersionId) {
    const from = all.find((x) => x.id === v.detail!.fromVersionId);
    if (from) {
      const w = when(from.createdAt);
      return `Restored from ${w.date} ${w.time}`;
    }
  }
  return CAUSE[v.cause] ?? v.cause;
}

/**
 * Version history (002-workspace US5): versions newest first, a read-only preview that
 * never touches the open deck (FR-016), and "Restore this version" (FR-017, ≤ 3 actions).
 */
export function HistoryPanel({
  deckId,
  onRestore,
  onClose,
  initial,
}: {
  deckId: string;
  onRestore: (versionId: string) => Promise<void>;
  onClose: () => void;
  /** Static renders (smoke test). */
  initial?: { versions: VersionSummary[]; preview?: RichDeck };
}) {
  const [versions, setVersions] = useState<VersionSummary[] | null>(initial?.versions ?? null);
  const [selected, setSelected] = useState<string | null>(initial?.versions[0]?.id ?? null);
  const [preview, setPreview] = useState<RichDeck | null>(initial?.preview ?? null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (initial) return;
    decksApi
      .versions(deckId)
      .then((v) => {
        setVersions(v);
        setSelected(v[0]?.id ?? null);
      })
      .catch(() => setError("Could not load the history of this deck."));
  }, [deckId, initial]);

  useEffect(() => {
    if (initial || !selected) return;
    let live = true;
    setLoadingPreview(true);
    setConfirming(false);
    decksApi
      .version(deckId, selected)
      .then(({ content }) => fromWire(content, (sha) => decksApi.downloadPicture(deckId, sha)))
      .then((deck) => live && setPreview(deck))
      .catch(() => live && setError("Could not load this version."))
      .finally(() => live && setLoadingPreview(false));
    return () => {
      live = false;
    };
  }, [deckId, selected, initial]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const srcDoc = useMemo(() => {
    if (!preview) return "";
    try {
      return buildDeckHtml(preview, { index: 0 });
    } catch {
      return "";
    }
  }, [preview]);

  const current = versions?.find((v) => v.id === selected);
  const restore = async () => {
    if (!current) return;
    setBusy(true);
    setError(null);
    try {
      await onRestore(current.id);
      onClose();
    } catch (e) {
      setError((e as Error).message || "Could not restore this version. Try again in a moment.");
      setBusy(false);
    }
  };

  return (
    <div className="sm-dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sm-dialog sm-history" role="dialog" aria-modal="true" aria-labelledby="sm-history-title">
        <header className="sm-dialog-head">
          <div>
            <h2 id="sm-history-title">History</h2>
            <p className="sm-dialog-sub">Preview any earlier version. Restoring keeps everything: the current state stays in the history.</p>
          </div>
          <div className="sm-dialog-actions">
            <button className="sm-btn sm-btn-icon" onClick={onClose} aria-label="Close" autoFocus>✕</button>
          </div>
        </header>
        {error ? <p className="sm-signin-message sm-history-error" role="alert">{error}</p> : null}
        <div className="sm-history-body">
          <ol className="sm-history-list" aria-label="Versions, newest first">
            {!versions && !error ? <li className="sm-signin-muted">Loading…</li> : null}
            {versions?.map((v) => {
              const w = when(v.createdAt);
              return (
                <li key={v.id}>
                  <button className={v.id === selected ? "on" : ""} aria-current={v.id === selected} onClick={() => setSelected(v.id)}>
                    <span className="sm-log-strong">
                      {w.date} {w.time}
                      {v.current ? <span className="sm-history-current">Current</span> : null}
                    </span>
                    <span className="sm-log-sub">
                      {versionLabel(v, versions)} · {v.slideCount} {v.slideCount === 1 ? "slide" : "slides"}
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
          <div className="sm-history-preview">
            <div className="sm-history-stage">
              {srcDoc ? (
                <iframe title="Version preview" srcDoc={srcDoc} sandbox="allow-scripts" />
              ) : (
                <p className="sm-signin-muted">{loadingPreview ? "Loading preview…" : "No ready slide to preview in this version."}</p>
              )}
            </div>
            {current ? (
              <div className="sm-history-actions">
                <span className="sm-log-sub">“{current.title}” · {current.slideCount} {current.slideCount === 1 ? "slide" : "slides"}</span>
                {current.current ? (
                  <span className="sm-log-sub">This is the current version.</span>
                ) : confirming ? (
                  <>
                    <span>Replace the open deck with this version?</span>
                    <button className="sm-btn" onClick={() => setConfirming(false)} disabled={busy}>Cancel</button>
                    <button className="sm-btn sm-btn-primary" onClick={() => void restore()} disabled={busy}>{busy ? "Restoring…" : "Restore"}</button>
                  </>
                ) : (
                  <button className="sm-btn sm-btn-primary" onClick={() => setConfirming(true)}>Restore this version</button>
                )}
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
