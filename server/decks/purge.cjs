/**
 * Recently-deleted purge + picture garbage collection (002-workspace, research R8, FR-013).
 *
 * Decks deleted more than `trashDays` ago are removed with their versions and picture links;
 * then every stored blob that no deck, version or thumbnail references any more is removed.
 * Blobs younger than the grace period are kept: an upload is stored a moment before it is
 * linked to its deck.
 */
const log = require("../log.cjs");

const DAY = 86400000;
const GRACE_MS = 60 * 60000;

function runPurge({ store, config, graceMs = GRACE_MS }) {
  const nowMs = config.now();
  const olderThan = new Date(nowMs - config.decks.trashDays * DAY).toISOString();
  const purged = store.decks.purgeDeleted(olderThan);
  if (purged.length) {
    store.usage.record({ type: "deck_purged", detail: { count: purged.length }, at: new Date(nowMs).toISOString() });
  }
  const referenced = store.decks.allReferencedShas();
  // Template sources, logos and previews are never purged (005-admin-templates, FR-015).
  if (store.templates) for (const sha of store.templates.allReferencedShas()) referenced.add(sha);
  let blobs = 0;
  for (const sha of store.blobs.list()) {
    if (referenced.has(sha) || store.blobs.age(sha) < graceMs) continue;
    store.blobs.remove(sha);
    blobs++;
  }
  if (purged.length || blobs) log.info("deck_purged", { decks: purged.length, blobs });
  return { decks: purged.length, blobs };
}

/** Run now and then every hour without keeping the process alive. */
function startPurgeTimer({ store, config, everyMs = 60 * 60000 }) {
  const tick = () => {
    try {
      runPurge({ store, config });
    } catch (e) {
      log.warn("purge_failed", { error: e });
    }
  };
  tick();
  const t = setInterval(tick, everyMs);
  t.unref?.();
  return () => clearInterval(t);
}

module.exports = { runPurge, startPurgeTimer };
