# Contract: Storage additions (005-admin-templates)

Extends the storage interface (`server/store/index.cjs`, Constitution II). Feature code calls
only these functions, never SQL. A hosted database later implements the same shape (roadmap
`006-hosted-storage`).

## `store.templates`

```js
store.templates.listUploaded()                       // → TemplateRow[] (all statuses)
store.templates.get(id)                              // → TemplateRow | null (with draft and published version)
store.templates.visible()                            // → { builtinHidden: Set<id>, published: [{ id, version, look, firstPublishedAt }] }
store.templates.version(id, version)                 // → { look, guide, publishedAt } | null
store.templates.latestVersion(id)                    // → { version, look, guide } | null
store.templates.create({ id, look, analysis, sourceSha, guide, by, at })  // draft-only template + draft rev 1
store.templates.saveDraft(id, { baseRevision, look, guide, guideStatus, analysis?, sourceSha?, by, at })
                                                     // → new revision; throws Conflict(latest)
store.templates.publish(id, { baseRevision, by, at }) // → version (draft → template_versions, draft removed)
store.templates.discardDraft(id, { baseRevision })
store.templates.setStatus(id, "published" | "unpublished", at)
store.templates.namesInUse({ exceptId })             // → Set<lowercased name> (uploaded drafts + published)
store.templates.linkFile(id, { sha256, role, mediaType, size, fileName, at })
store.templates.fileOf(id, sha256)                   // → { role, mediaType, size, fileName } | null
store.templates.isPublicFile(id, sha256)             // logo or preview of some published version
store.templates.allReferencedShas()                  // → Set<sha256> (for the orphan-blob purge)
store.templates.builtinSettings()                    // → Map<id, { hidden, updatedAt, updatedBy }>
store.templates.setBuiltinHidden(id, hidden, { by, at })
store.templates.appendEvent({ at, action, templateId, actor, capability, outcome, reason, detail })
```

`store.transaction(fn)` (002) wraps every change together with its `appendEvent`.

## `store.admin.listActions` (changed from 004)

```js
store.admin.listActions({ subject, admin, target, action, before, limit })
  // before: opaque cursor string "<at>|<src>|<id>"; → { rows: [{ src: "person"|"template", ... }], next: string|null }
```

## Templates service (`server/templates/service.cjs`): not storage, but the only writer

```js
const templates = createTemplatesService({ store, blobs, now, readers, ai, recordEvent });
templates.upload({ actor, file, fileName })            // → AdminTemplate
templates.saveDraft({ actor, id, baseRevision, look, guide })
templates.draftGuide({ actor, id, baseRevision, signal })
templates.addPicture({ actor, id, bytes, role })
templates.captureSamplePreviews({ actor, id, html, signal })
templates.replaceSource({ actor, id, baseRevision, file, fileName })
templates.publish({ actor, id, baseRevision })
templates.discard({ actor, id, baseRevision })
templates.unpublish({ actor, id }) / republish({ actor, id })
templates.setBuiltinHidden({ actor, id, hidden })
templates.publicList()                                  // → PublicTemplate[] (picker order)
templates.guideFor(templateId, version)                 // → string | null (generation, research R7)
// throws TemplateInvalid(code) | TemplateRefused(code: "last_template"|"conflict"|"name_taken"|"forbidden"|"incomplete") | NotFound
```

## Readers (`server/templates/read-pptx.cjs`, `read-html.cjs`): pure where possible

```js
readPptx(buffer)  // → { look, analysis, layoutDigest, outlines, coverImage?: Buffer, logo?: { bytes, mediaType } }
readHtml(buffer, { browser, signal })  // → same shape; frames: Buffer[] (PNG captures)
pickFont(name)    // → { font, substitutedFrom?: string }  (fonts.json catalogue + substitutes)
```
