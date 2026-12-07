"use client";
import { useEffect, useRef, useState } from "react";

/**
 * Ask before an action that throws work away or hides something from everyone
 * (005-admin-templates: discard changes, replace the source file, unpublish).
 * Escape or a click outside cancels; nothing is sent until the admin confirms.
 */
export function ConfirmDialog({
  title,
  text,
  confirmLabel,
  danger = false,
  onConfirm,
  onClose,
}: {
  title: string;
  text: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => Promise<void> | void;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    box.current?.querySelector<HTMLButtonElement>("button[data-cancel]")?.focus();
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  const confirm = async () => {
    setBusy(true);
    try {
      await onConfirm();
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="sm-dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={box} className="sm-dialog sm-dialog-small" role="dialog" aria-modal="true" aria-labelledby="sm-tpl-confirm-title" data-confirm-dialog={confirmLabel}>
        <header className="sm-dialog-head">
          <h2 id="sm-tpl-confirm-title">{title}</h2>
        </header>
        <div className="sm-dialog-body">
          <p className="sm-dialog-text">{text}</p>
          <div className="sm-dialog-buttons">
            <button type="button" className="sm-btn" data-cancel onClick={onClose} disabled={busy}>
              Cancel
            </button>
            <button type="button" className={`sm-btn ${danger ? "sm-btn-danger" : "sm-btn-primary"}`} onClick={confirm} disabled={busy} data-confirm={confirmLabel}>
              {busy ? "Working…" : confirmLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
