import { useEffect, useState } from "react";
import { apiFetch } from "../auth/api.ts";
import { setServerTemplates, visibleTemplates, type ServerTemplate, type Template } from "../templates.ts";

/**
 * The picker list from the server (005-admin-templates, FR-007): built-ins that are not
 * hidden, then the published uploaded templates. Loaded once per session; until it arrives
 * (or if it fails) the pickers show the built-ins. Uploaded logos are fetched once as data:
 * URLs so a new deck can keep its logo offline (research R8).
 */
const MAX_LOGO_BYTES = 500 * 1024;

let loading: Promise<Template[]> | null = null;
let loadedError: string | null = null;
const listeners = new Set<() => void>();

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("could not read the logo"));
    reader.readAsDataURL(blob);
  });
}

async function fetchLogos(list: Template[]): Promise<void> {
  await Promise.all(
    list
      .filter((t) => t.builtin === false && t.logo && !t.logo.dataUrl)
      .map(async (t) => {
        try {
          const res = await apiFetch(t.logo!.url);
          if (!res.ok) return;
          const blob = await res.blob();
          if (blob.size <= MAX_LOGO_BYTES) t.logo!.dataUrl = await blobToDataUrl(blob);
        } catch {
          /* the deck falls back to the logo's URL */
        }
      }),
  );
}

/** Load (once) the server's template list. Resolves with the templates to offer. */
export function loadTemplates(force = false): Promise<Template[]> {
  if (!loading || force) {
    loading = (async () => {
      try {
        const res = await apiFetch("/api/templates");
        if (!res.ok) throw new Error(`templates: ${res.status}`);
        const body = (await res.json()) as { templates: ServerTemplate[] };
        const list = setServerTemplates(body.templates);
        loadedError = null;
        void fetchLogos(list).finally(() => listeners.forEach((l) => l()));
        return list;
      } catch (e) {
        loadedError = (e as Error).message;
        loading = null; // try again next time
        return visibleTemplates();
      } finally {
        listeners.forEach((l) => l());
      }
    })();
  }
  return loading;
}

export function useTemplates(): { templates: Template[]; loading: boolean; error: string | null } {
  const [, setTick] = useState(0);
  const [busy, setBusy] = useState(true);
  useEffect(() => {
    let live = true;
    const bump = () => live && setTick((n) => n + 1);
    listeners.add(bump);
    loadTemplates().finally(() => live && setBusy(false));
    return () => {
      live = false;
      listeners.delete(bump);
    };
  }, []);
  return { templates: visibleTemplates(), loading: busy, error: loadedError };
}
