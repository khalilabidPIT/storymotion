# Contract: Storage boundary additions (002-workspace, Constitution II)

Feature code uses only these interfaces; the hosted implementation (PostgreSQL + Azure Blob
Storage) replaces them by configuration (`STORYMOTION_DATA_DIR` today).

## `store.decks` (repository; every method is scoped by `ownerId`)

```text
list(ownerId, { q?, deleted? })                 → DeckSummary[]
get(ownerId, id)                                → { summary, content: Buffer(gzip) } | null
create(ownerId, { clientRef, title, content, slideCount, templateId, cause, at })
                                                → { summary, created: boolean }
save(ownerId, id, { baseRevision, content, title?, slideCount, at, checkpoint? })
                                                → summary | { conflict: revision } | { deleted: true } | null
rename(ownerId, id, title, at)                  → summary | { deleted: true } | null
duplicate(ownerId, id, { clientRef, at })       → summary | { deleted: true } | null
softDelete(ownerId, id, at) / restore(ownerId, id) → summary | null
checkpoint(ownerId, id, cause, at)              → VersionSummary | null
linkAsset(ownerId, id, { sha256, mediaType, size, at }) → "linked" | "exists" | null
assetLinked(ownerId, id, sha256)                → { mediaType, size } | null
missingAssets(ownerId, id, sha256[])            → sha256[]
versions(ownerId, id) / version(ownerId, id, versionId)
restoreVersion(ownerId, id, versionId, { baseRevision, at }) → { summary, content } | { conflict } | null
setThumbnail(ownerId, id, { sha256, sourceHash })
purgeDeleted(olderThan)                         → { decks: number, shas: string[] }  (system job)
referencedShas(sha256[])                        → sha256[] still referenced (for blob GC)
```

`null` always means "not found or not owned". Multi-step writes (save + version + prune,
restore, duplicate, purge) run in one `store.transaction`.

## `store.usage` (append-only, best-effort — R12)

```text
record({ type, userId?, deckId?, detail?, at }) → boolean   (false + warning log on failure; never throws)
```

No read method in this feature (004 adds aggregation).

## `blobs` (content-addressed bytes)

```text
put(sha256, bytes)   → verifies the hash, writes atomically; no-op if present
get(sha256)          → Buffer | null   (stream later for large files)
has(sha256)          → boolean
remove(sha256)       → void (only called by GC for unreferenced hashes)
```

Local implementation: `<dataDir>/blobs/<aa>/<sha256>`. Hosted: one Azure Blob container,
blob name = sha256, accessed with the app's managed identity.
