import { useEffect, useRef, useState } from "react";
import type { DeckSummary } from "./api.ts";

/** "⋯" menu on a presentation card (002-workspace US4). */
export function DeckMenu({
  deck,
  onRename,
  onDuplicate,
  onDelete,
}: {
  deck: DeckSummary;
  onRename: (d: DeckSummary) => void;
  onDuplicate: (d: DeckSummary) => void;
  onDelete: (d: DeckSummary) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", close);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", close);
    };
  }, [open]);
  const pick = (fn: (d: DeckSummary) => void) => () => {
    setOpen(false);
    fn(deck);
  };
  return (
    <div className="sm-menu" ref={ref}>
      <button className="sm-menu-trigger" aria-label={`Actions for ${deck.title}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        ⋯
      </button>
      {open ? (
        <div className="sm-menu-list" role="menu">
          <button role="menuitem" onClick={pick(onRename)}>Rename</button>
          <button role="menuitem" onClick={pick(onDuplicate)}>Duplicate</button>
          <button role="menuitem" className="sm-danger" onClick={pick(onDelete)}>Delete</button>
        </div>
      ) : null}
    </div>
  );
}

/** Small modal used for rename and delete confirmation. */
export function Modal({ title, children, onClose }: { title: string; children: React.ReactNode; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="sm-dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sm-dialog sm-dialog-small" role="dialog" aria-modal="true" aria-labelledby="sm-small-title">
        <header className="sm-dialog-head">
          <h2 id="sm-small-title">{title}</h2>
        </header>
        <div className="sm-dialog-body">{children}</div>
      </div>
    </div>
  );
}

export function RenameDialog({ deck, onSave, onClose }: { deck: DeckSummary; onSave: (title: string) => Promise<void> | void; onClose: () => void }) {
  const [title, setTitle] = useState(deck.title);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const clean = title.trim().replace(/\s+/g, " ");
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!clean) return setError("The title cannot be empty.");
    if (clean.length > 200) return setError("Keep the title under 200 characters.");
    setBusy(true);
    try {
      await onSave(clean);
      onClose();
    } catch {
      setError("Could not rename. Try again in a moment.");
      setBusy(false);
    }
  };
  return (
    <Modal title="Rename presentation" onClose={onClose}>
      <form onSubmit={submit}>
        <input className="sm-field" autoFocus value={title} maxLength={240} onChange={(e) => (setTitle(e.target.value), setError(null))} aria-label="Title" />
        {error ? <p className="sm-field-error" role="alert">{error}</p> : null}
        <div className="sm-dialog-buttons">
          <button type="button" className="sm-btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="sm-btn sm-btn-primary" disabled={busy || !clean}>{busy ? "Saving…" : "Rename"}</button>
        </div>
      </form>
    </Modal>
  );
}

export function DeleteDialog({ deck, trashDays, onConfirm, onClose }: { deck: DeckSummary; trashDays: number; onConfirm: () => Promise<void> | void; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <Modal title="Delete presentation?" onClose={onClose}>
      <p className="sm-dialog-text">
        “{deck.title}” moves to <b>Recently deleted</b>. You can restore it for {trashDays} days; after that it is removed for good.
      </p>
      <div className="sm-dialog-buttons">
        <button className="sm-btn" onClick={onClose} autoFocus>Cancel</button>
        <button
          className="sm-btn sm-btn-danger"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await onConfirm();
            } finally {
              onClose();
            }
          }}
        >
          {busy ? "Deleting…" : "Delete"}
        </button>
      </div>
    </Modal>
  );
}

/** Bottom toast with an optional action (e.g. Undo after delete). */
export function Toast({ text, action, onAction, onDone }: { text: string; action?: string; onAction?: () => void; onDone: () => void }) {
  useEffect(() => {
    const t = setTimeout(onDone, 8000);
    return () => clearTimeout(t);
  }, [onDone]);
  return (
    <div className="sm-toast" role="status">
      <span>{text}</span>
      {action ? (
        <button
          onClick={() => {
            onAction?.();
            onDone();
          }}
        >
          {action}
        </button>
      ) : null}
    </div>
  );
}

/** The deck title in the editor: click to rename (an ordinary edit, autosaved). */
export function EditableTitle({ title, onChange }: { title: string; onChange: (title: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(title);
  useEffect(() => setValue(title), [title]);
  const commit = () => {
    setEditing(false);
    const clean = value.trim().replace(/\s+/g, " ").slice(0, 200);
    if (clean && clean !== title) onChange(clean);
    else setValue(title);
  };
  if (!editing) {
    return (
      <button className="sm-title-button" title="Rename" onClick={() => setEditing(true)}>
        {title}
      </button>
    );
  }
  return (
    <input
      className="sm-title-edit"
      autoFocus
      value={value}
      aria-label="Presentation title"
      onChange={(e) => setValue(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") commit();
        if (e.key === "Escape") {
          setValue(title);
          setEditing(false);
        }
      }}
    />
  );
}
