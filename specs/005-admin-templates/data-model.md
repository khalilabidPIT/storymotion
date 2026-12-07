# Data model: Admin-managed presentation templates (005-admin-templates)

Builds on 001 (`users`, `access_events`), 002 (`decks`, the blob store) and 004
(`activity_calls`). All times are UTC ISO-8601 strings.

## Migration 4: "templates: uploaded templates, versions, drafts, trail"

```sql
CREATE TABLE templates (
  id TEXT PRIMARY KEY,                       -- 't-' + random UUID (never clashes with built-in ids)
  status TEXT NOT NULL CHECK (status IN ('draft', 'published', 'unpublished')),
  published_version INTEGER,                 -- null until first published
  first_published_at TEXT,                   -- picker order
  created_by TEXT NOT NULL,                  -- user id
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Immutable published snapshots: decks point at (template_id, version).
CREATE TABLE template_versions (
  template_id TEXT NOT NULL REFERENCES templates (id),
  version INTEGER NOT NULL,
  look TEXT NOT NULL,                        -- JSON TemplateLook (below)
  guide TEXT NOT NULL,                       -- style guide, Markdown, <= 8000 chars
  published_at TEXT NOT NULL,
  published_by TEXT NOT NULL,
  PRIMARY KEY (template_id, version)
);
CREATE TRIGGER template_versions_no_update BEFORE UPDATE ON template_versions
  BEGIN SELECT RAISE(ABORT, 'template_versions is append-only'); END;
CREATE TRIGGER template_versions_no_delete BEFORE DELETE ON template_versions
  BEGIN SELECT RAISE(ABORT, 'template_versions is append-only'); END;

-- The one pending draft per template (absent when nothing is being edited).
CREATE TABLE template_drafts (
  template_id TEXT PRIMARY KEY REFERENCES templates (id),
  revision INTEGER NOT NULL,                 -- +1 on every save (conflict check)
  look TEXT NOT NULL,                        -- JSON TemplateLook
  guide TEXT NOT NULL DEFAULT '',
  guide_status TEXT NOT NULL CHECK (guide_status IN ('none', 'ready', 'failed')),
  source_sha TEXT NOT NULL,                  -- the uploaded file this draft was read from
  analysis TEXT NOT NULL,                    -- JSON DraftAnalysis (below)
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL
);

-- Every blob a template uses (draft or any version), so the orphan purge keeps it.
CREATE TABLE template_files (
  template_id TEXT NOT NULL REFERENCES templates (id),
  sha256 TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('source', 'logo', 'preview')),
  media_type TEXT NOT NULL,
  size INTEGER NOT NULL,
  file_name TEXT,                            -- the uploaded name (source only)
  created_at TEXT NOT NULL,
  PRIMARY KEY (template_id, sha256, role)
);

CREATE TABLE builtin_template_settings (
  id TEXT PRIMARY KEY,                       -- built-in id, e.g. 'executive'
  hidden INTEGER NOT NULL CHECK (hidden IN (0, 1)),
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL
);

-- Admin trail for template changes (append-only, like access_events).
CREATE TABLE template_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('template_create', 'template_save', 'template_guide',
    'template_publish', 'template_discard', 'template_unpublish', 'template_republish',
    'template_replace_source', 'builtin_hide', 'builtin_show')),
  template_id TEXT NOT NULL,                 -- uploaded or built-in id
  actor TEXT NOT NULL,                       -- 'user:<id>'
  capability TEXT,
  outcome TEXT NOT NULL CHECK (outcome IN ('ok', 'refused')),
  reason TEXT,                               -- refusal code
  detail TEXT                                -- JSON { name, version?, revision? } (never the guide text)
);
CREATE INDEX template_events_at ON template_events (at);
CREATE INDEX template_events_template ON template_events (template_id, id);
CREATE TRIGGER template_events_no_update BEFORE UPDATE ON template_events
  BEGIN SELECT RAISE(ABORT, 'template_events is append-only'); END;
CREATE TRIGGER template_events_no_delete BEFORE DELETE ON template_events
  BEGIN SELECT RAISE(ABORT, 'template_events is append-only'); END;
```

Plus the `activity_calls` rebuild (research R12): the same columns, with `kind` allowing
`'deck','slide','edit','interview','export','template_guide','template_sample'`. Rows, ids,
indexes and triggers are copied or recreated. A test runs migration 4 on a database holding
001–004 data and checks that every earlier row and trigger survives (Constitution V).

## Shapes stored as JSON

```ts
type TemplateLook = {
  name: string;                      // 1–60 chars, unique (case-insensitive) across all templates
  description: string;               // <= 400 chars
  context: "executive" | "commercial" | "technical" | "mixed";
  palette: { bg: string; fg: string; accent: string; accent2: string };   // #rrggbb
  fonts: { display: string; body: string; mono: string };                  // catalogue names (fonts.json)
  substitutes?: { display?: string; body?: string; mono?: string };        // original font names (FR-018)
  logo: { sha256: string; mediaType: string; placement: "title_closing" | "corner" | "none" } | null;
  previews: string[];                // up to 6 blob sha256s (PNG/JPEG), in display order
};

type DraftAnalysis = {
  sourceKind: "pptx" | "storymotion_html" | "html";
  guessed: Array<"palette" | "fonts" | "name" | "context">;              // FR-017
  candidates: { previews: string[]; logos: string[] };                   // picked from by the admin
  notes: string[];                   // e.g. "No theme colours found; defaults used."
  slideCount: number;
};
```

## Entities and states

### Template (uploaded)

```text
            upload                    publish                     unpublish
(nothing) ────────▶ draft-only ───────────────▶ published ─────────────────▶ unpublished
                       │                        │  ▲   save → draft pending   │      │
                       └── save/guide/discard   │  └── publish changes ───────┘      │
                                                └──────────── republish ◀────────────┘
```

- **draft-only** (`status = draft`, no version): only admins see it. Saving edits the draft.
  Publishing makes version 1. Discard is not offered, because there is nothing to fall back
  to; it stays draft-only.
- **published**: users see `published_version`. Any edit creates or updates the draft; users
  are unaffected. **Publish changes** writes version n+1 from the draft and removes the draft.
  **Discard** removes the draft.
- **unpublished**: hidden from pickers. Admins can still edit the draft. **Republish** shows
  the latest version again, or publishes the draft first if one exists.
- Templates are never deleted (FR-015).

Guards (in one write transaction):
- the actor is still an active admin (`forbidden`);
- `baseRevision` matches the draft (`conflict`);
- the name is unique across built-in and uploaded templates (`name_taken`);
- the template has a name and a palette before publishing (`incomplete`);
- unpublishing or hiding never leaves zero visible templates (`last_template`).

### Built-in template

Read-only, from `app/storymotion/templates.ts`. It is visible unless
`builtin_template_settings.hidden = 1`. Hide and show are guarded by `last_template`.

### Deck (002 `decks`, content JSON extended)

`content.templateVersion?: number` and `content.look?: DeckLook` are present only for decks
made with an uploaded template (research R8):

```ts
type DeckLook = {
  version: number; name: string;
  palette: Palette; fonts: RichFonts;               // with the Google Fonts href
  logo: { url: string /* data: URL, <= 500 KB */; placement: "title_closing" | "corner" | "none" } | null;
};
```

There is no schema change to `decks`; the content is validated in `server/decks/content.cjs`.

### Template change record (`template_events`)

| Field | Value |
|---|---|
| `action` | see the CHECK list |
| `template_id` | the uploaded or built-in template |
| `actor` | `user:<admin id>` |
| `outcome` / `reason` | `ok`, or `refused` with `last_template`, `conflict` or `forbidden` |
| `detail` | `{ name, version?, revision? }` (never the guide or file content) |

Validation errors (400) are not recorded, the same as in 004.

## Validation rules

| Input | Rule | Error |
|---|---|---|
| Upload | ≤ 50 MB; `.pptx` (ZIP with `ppt/presentation.xml`) or HTML (`text/html`, contains `<html` or a slide container) | `400 unsupported_type`, `413 too_large`, `400 protected_or_legacy`, `400 not_a_presentation`, `400 no_slides`, `400 unreadable` |
| name | trimmed, 1–60 characters, unique case-insensitive | `400 invalid_name`, `409 name_taken` |
| description | ≤ 400 characters | `400 invalid_description` |
| context | one of the four | `400 invalid_context` |
| palette | four `#rrggbb` | `400 invalid_palette` |
| fonts | each a name in `fonts.json` | `400 invalid_font` |
| logo / preview picture | PNG, JPEG or WebP (checked by their first bytes; no SVG); ≤ 5 MB (logo ≤ 500 KB) | `400 invalid_picture`, `413 too_large` |
| previews | ≤ 6, each a blob linked to the template | `400 invalid_previews` |
| guide | ≤ 8,000 characters | `400 guide_too_long` |
| `baseRevision` | equals the draft revision | `409 conflict` |
