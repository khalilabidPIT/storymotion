/**
 * Versioned database schema (Constitution V: stored data changes ship with a migration).
 * Each migration runs once, inside a transaction, and is recorded in schema_migrations.
 * Never edit a released migration; add a new one.
 */

const EVENT_TYPES = [
  "sign_in",
  "sign_in_refused",
  "sign_out",
  "session_expired",
  "access_denied",
  "user_created",
  "user_disabled",
  "user_enabled",
  "role_changed",
];

const VERSION_CAUSES = ["created", "imported", "generated", "edits", "before_restore", "restored"];

const USAGE_TYPES_V2 = [
  "deck_created",
  "deck_imported",
  "deck_generated",
  "deck_duplicated",
  "deck_deleted",
  "deck_restored",
  "version_restored",
  "deck_purged",
];
/** 012-template-layouts (migration 7): a slide's layout changed in the editor. */
const USAGE_TYPES = [...USAGE_TYPES_V2, "layout_changed"];

/** activity_calls (004-admin, research R4): one row per AI request or PowerPoint export. */
const CALL_KINDS_V3 = ["deck", "slide", "edit", "interview", "export"];
/** 005-admin-templates (research R12): the two template AI calls. */
const CALL_KINDS_V4 = [...CALL_KINDS_V3, "template_guide", "template_sample"];
/** 012-template-layouts (migration 7): the outline review (a plan without slides). */
const CALL_KINDS = [...CALL_KINDS_V4, "outline"];
const CALL_OUTCOMES = ["succeeded", "failed", "abandoned"];

/** template_events (005-admin-templates, research R11): the admin trail of template changes. */
const TEMPLATE_ACTIONS_V4 = [
  "template_create",
  "template_save",
  "template_guide",
  "template_publish",
  "template_discard",
  "template_unpublish",
  "template_republish",
  "template_replace_source",
  "builtin_hide",
  "builtin_show",
];
/** 009-faithful-futuristic-import (migration 6): admins edit and reset built-in guides. */
const TEMPLATE_ACTIONS_V6 = [...TEMPLATE_ACTIONS_V4, "builtin_guide_edit", "builtin_guide_reset"];
/** 012-template-layouts (migration 7): a layout library built, and edited. */
const TEMPLATE_ACTIONS = [...TEMPLATE_ACTIONS_V6, "layouts_build", "layouts_edit"];
/** 012: template_files roles (migration 7 adds the two layout previews). */
const TEMPLATE_FILE_ROLES = ["source", "logo", "preview", "layout-full", "layout-plain"];
const LAYOUTS_STATUSES = ["none", "building", "ready", "failed"];
const TEMPLATE_STATUSES = ["draft", "published", "unpublished"];
const quoted = (values) => values.map((v) => `'${v}'`).join(", ");

const MIGRATIONS = [
  {
    version: 1,
    name: "people, sessions, access events",
    up(db) {
      db.exec(`
        CREATE TABLE users (
          id TEXT PRIMARY KEY,
          provider TEXT NOT NULL,
          subject TEXT NOT NULL,
          email TEXT NOT NULL,
          display_name TEXT NOT NULL,
          role TEXT NOT NULL CHECK (role IN ('user', 'admin')),
          status TEXT NOT NULL CHECK (status IN ('active', 'disabled')),
          created_at TEXT NOT NULL,
          last_sign_in_at TEXT,
          UNIQUE (provider, subject)
        );
        CREATE INDEX users_email ON users (email);

        CREATE TABLE sessions (
          id_hash TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
          created_at TEXT NOT NULL,
          last_seen_at TEXT NOT NULL,
          expires_at TEXT NOT NULL,
          user_agent TEXT
        );
        CREATE INDEX sessions_user ON sessions (user_id);

        CREATE TABLE access_events (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          at TEXT NOT NULL,
          type TEXT NOT NULL CHECK (type IN (${EVENT_TYPES.map((t) => `'${t}'`).join(", ")})),
          user_id TEXT,
          actor TEXT,
          capability TEXT,
          outcome TEXT NOT NULL CHECK (outcome IN ('ok', 'refused')),
          reason TEXT,
          detail TEXT
        );
        CREATE INDEX access_events_at ON access_events (at);
        CREATE INDEX access_events_user_at ON access_events (user_id, at);

        -- Append-only (Constitution VI): the audit trail cannot be rewritten.
        CREATE TRIGGER access_events_no_update BEFORE UPDATE ON access_events
          BEGIN SELECT RAISE(ABORT, 'access_events is append-only'); END;
        CREATE TRIGGER access_events_no_delete BEFORE DELETE ON access_events
          BEGIN SELECT RAISE(ABORT, 'access_events is append-only'); END;
      `);
    },
  },
  {
    version: 2,
    name: "saved presentations: decks, versions, pictures, usage events",
    up(db) {
      db.exec(`
        CREATE TABLE decks (
          id TEXT PRIMARY KEY,
          owner_id TEXT NOT NULL REFERENCES users (id),
          client_ref TEXT NOT NULL,
          title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
          content BLOB NOT NULL,
          content_size INTEGER NOT NULL,
          slide_count INTEGER NOT NULL,
          template_id TEXT NOT NULL,
          revision INTEGER NOT NULL DEFAULT 1,
          versioned_revision INTEGER,
          thumbnail_sha TEXT,
          thumbnail_source_sha TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          deleted_at TEXT,
          UNIQUE (owner_id, client_ref)
        );
        CREATE INDEX decks_owner_list ON decks (owner_id, deleted_at, updated_at DESC);

        CREATE TABLE deck_versions (
          id TEXT PRIMARY KEY,
          deck_id TEXT NOT NULL REFERENCES decks (id) ON DELETE CASCADE,
          created_at TEXT NOT NULL,
          cause TEXT NOT NULL CHECK (cause IN (${VERSION_CAUSES.map((c) => `'${c}'`).join(", ")})),
          revision INTEGER NOT NULL,
          slide_count INTEGER NOT NULL,
          title TEXT NOT NULL,
          content BLOB NOT NULL,
          detail TEXT
        );
        CREATE INDEX deck_versions_deck ON deck_versions (deck_id, created_at DESC);

        CREATE TABLE deck_assets (
          deck_id TEXT NOT NULL REFERENCES decks (id) ON DELETE CASCADE,
          sha256 TEXT NOT NULL,
          media_type TEXT NOT NULL,
          size INTEGER NOT NULL,
          created_at TEXT NOT NULL,
          PRIMARY KEY (deck_id, sha256)
        );
        CREATE INDEX deck_assets_sha ON deck_assets (sha256);

        -- Silent statistics for the admin back-office (004); no foreign keys so history
        -- outlives purged decks. Append-only like access_events.
        CREATE TABLE usage_events (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          at TEXT NOT NULL,
          type TEXT NOT NULL CHECK (type IN (${USAGE_TYPES_V2.map((t) => `'${t}'`).join(", ")})),
          user_id TEXT,
          deck_id TEXT,
          detail TEXT
        );
        CREATE INDEX usage_events_at ON usage_events (at);
        CREATE INDEX usage_events_type_at ON usage_events (type, at);
        CREATE TRIGGER usage_events_no_update BEFORE UPDATE ON usage_events
          BEGIN SELECT RAISE(ABORT, 'usage_events is append-only'); END;
        CREATE TRIGGER usage_events_no_delete BEFORE DELETE ON usage_events
          BEGIN SELECT RAISE(ABORT, 'usage_events is append-only'); END;
      `);
    },
  },
  {
    version: 3,
    name: "admin back-office: activity calls, statistics indexes",
    up(db) {
      db.exec(`
        -- One row per AI request or export, written when it ends. Outcome and duration only:
        -- no prompt, source material or content. No FK: history outlives people.
        CREATE TABLE activity_calls (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          at TEXT NOT NULL,
          user_id TEXT,
          kind TEXT NOT NULL CHECK (kind IN (${CALL_KINDS_V3.map((k) => `'${k}'`).join(", ")})),
          outcome TEXT NOT NULL CHECK (outcome IN (${CALL_OUTCOMES.map((o) => `'${o}'`).join(", ")})),
          duration_ms INTEGER NOT NULL CHECK (duration_ms >= 0),
          slide_count INTEGER NOT NULL DEFAULT 0 CHECK (slide_count >= 0)
        );
        CREATE INDEX activity_calls_kind_at ON activity_calls (kind, at);
        CREATE INDEX activity_calls_user_at ON activity_calls (user_id, at);
        CREATE TRIGGER activity_calls_no_update BEFORE UPDATE ON activity_calls
          BEGIN SELECT RAISE(ABORT, 'activity_calls is append-only'); END;
        CREATE TRIGGER activity_calls_no_delete BEFORE DELETE ON activity_calls
          BEGIN SELECT RAISE(ABORT, 'activity_calls is append-only'); END;

        CREATE INDEX access_events_type_at ON access_events (type, at);
        CREATE INDEX usage_events_user_at ON usage_events (user_id, at);
      `);
    },
  },
  {
    version: 4,
    name: "templates: uploaded templates, versions, drafts, trail",
    up(db) {
      db.exec(`
        CREATE TABLE templates (
          id TEXT PRIMARY KEY,
          status TEXT NOT NULL CHECK (status IN (${quoted(TEMPLATE_STATUSES)})),
          published_version INTEGER,
          first_published_at TEXT,
          created_by TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        -- Immutable published snapshots: decks point at (template_id, version).
        CREATE TABLE template_versions (
          template_id TEXT NOT NULL REFERENCES templates (id),
          version INTEGER NOT NULL,
          look TEXT NOT NULL,
          guide TEXT NOT NULL,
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
          revision INTEGER NOT NULL,
          look TEXT NOT NULL,
          guide TEXT NOT NULL DEFAULT '',
          guide_status TEXT NOT NULL CHECK (guide_status IN ('none', 'ready', 'failed')),
          source_sha TEXT NOT NULL,
          analysis TEXT NOT NULL,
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
          file_name TEXT,
          created_at TEXT NOT NULL,
          PRIMARY KEY (template_id, sha256, role)
        );

        CREATE TABLE builtin_template_settings (
          id TEXT PRIMARY KEY,
          hidden INTEGER NOT NULL CHECK (hidden IN (0, 1)),
          updated_at TEXT NOT NULL,
          updated_by TEXT NOT NULL
        );

        -- Admin trail for template changes (append-only, like access_events).
        CREATE TABLE template_events (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          at TEXT NOT NULL,
          action TEXT NOT NULL CHECK (action IN (${quoted(TEMPLATE_ACTIONS_V4)})),
          template_id TEXT NOT NULL,
          actor TEXT NOT NULL,
          capability TEXT,
          outcome TEXT NOT NULL CHECK (outcome IN ('ok', 'refused')),
          reason TEXT,
          detail TEXT
        );
        CREATE INDEX template_events_at ON template_events (at);
        CREATE INDEX template_events_template ON template_events (template_id, id);
        CREATE TRIGGER template_events_no_update BEFORE UPDATE ON template_events
          BEGIN SELECT RAISE(ABORT, 'template_events is append-only'); END;
        CREATE TRIGGER template_events_no_delete BEFORE DELETE ON template_events
          BEGIN SELECT RAISE(ABORT, 'template_events is append-only'); END;

        -- activity_calls gains the template AI kinds (research R12): SQLite cannot change a
        -- CHECK, so the table is rebuilt with every row and id, then its indexes and
        -- append-only triggers are recreated. DROP TABLE does not fire the delete trigger.
        CREATE TABLE activity_calls_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          at TEXT NOT NULL,
          user_id TEXT,
          kind TEXT NOT NULL CHECK (kind IN (${quoted(CALL_KINDS_V4)})),
          outcome TEXT NOT NULL CHECK (outcome IN (${quoted(CALL_OUTCOMES)})),
          duration_ms INTEGER NOT NULL CHECK (duration_ms >= 0),
          slide_count INTEGER NOT NULL DEFAULT 0 CHECK (slide_count >= 0)
        );
        INSERT INTO activity_calls_new (id, at, user_id, kind, outcome, duration_ms, slide_count)
          SELECT id, at, user_id, kind, outcome, duration_ms, slide_count FROM activity_calls;
        DROP TABLE activity_calls;
        ALTER TABLE activity_calls_new RENAME TO activity_calls;
        CREATE INDEX activity_calls_kind_at ON activity_calls (kind, at);
        CREATE INDEX activity_calls_user_at ON activity_calls (user_id, at);
        CREATE TRIGGER activity_calls_no_update BEFORE UPDATE ON activity_calls
          BEGIN SELECT RAISE(ABORT, 'activity_calls is append-only'); END;
        CREATE TRIGGER activity_calls_no_delete BEFORE DELETE ON activity_calls
          BEGIN SELECT RAISE(ABORT, 'activity_calls is append-only'); END;
      `);
    },
  },
  {
    version: 5,
    name: "PowerPoint export mode and file size on activity calls (008)",
    up(db) {
      // Nullable columns: older rows and other kinds keep NULL. ADD COLUMN keeps every row,
      // index and the append-only triggers (008-editable-pptx, research R18).
      db.exec(`
        ALTER TABLE activity_calls ADD COLUMN export_mode TEXT CHECK (export_mode IN ('editable', 'pixel'));
        ALTER TABLE activity_calls ADD COLUMN file_bytes INTEGER CHECK (file_bytes >= 0);
      `);
    },
  },
  {
    version: 6,
    name: "built-in template guides edited by admins (009)",
    up(db) {
      // A NULL guide means "the file's guide", so existing rows change nothing. template_events
      // is rebuilt for its new actions, with every row and id, as migration 4 did for
      // activity_calls (009-faithful-futuristic-import, research R6).
      db.exec(`
        ALTER TABLE builtin_template_settings ADD COLUMN guide TEXT;

        CREATE TABLE template_events_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          at TEXT NOT NULL,
          action TEXT NOT NULL CHECK (action IN (${quoted(TEMPLATE_ACTIONS_V6)})),
          template_id TEXT NOT NULL,
          actor TEXT NOT NULL,
          capability TEXT,
          outcome TEXT NOT NULL CHECK (outcome IN ('ok', 'refused')),
          reason TEXT,
          detail TEXT
        );
        INSERT INTO template_events_new (id, at, action, template_id, actor, capability, outcome, reason, detail)
          SELECT id, at, action, template_id, actor, capability, outcome, reason, detail FROM template_events;
        DROP TABLE template_events;
        ALTER TABLE template_events_new RENAME TO template_events;
        CREATE INDEX template_events_at ON template_events (at);
        CREATE INDEX template_events_template ON template_events (template_id, id);
        CREATE TRIGGER template_events_no_update BEFORE UPDATE ON template_events
          BEGIN SELECT RAISE(ABORT, 'template_events is append-only'); END;
        CREATE TRIGGER template_events_no_delete BEFORE DELETE ON template_events
          BEGIN SELECT RAISE(ABORT, 'template_events is append-only'); END;
      `);
    },
  },
  {
    version: 7,
    name: "template layout libraries (012)",
    up(db) {
      // The library lives on the draft and on each published version (JSON, NULL = none). Four
      // tables are rebuilt for new values in their CHECK (file roles, template actions, the
      // outline call, the layout_changed event), each with every row, id and column, then
      // their indexes and append-only triggers (012-template-layouts, research R4).
      db.exec(`
        ALTER TABLE template_drafts ADD COLUMN layouts TEXT;
        ALTER TABLE template_drafts ADD COLUMN layouts_status TEXT NOT NULL DEFAULT 'none' CHECK (layouts_status IN (${quoted(LAYOUTS_STATUSES)}));
        ALTER TABLE template_versions ADD COLUMN layouts TEXT;

        CREATE TABLE template_files_new (
          template_id TEXT NOT NULL REFERENCES templates (id),
          sha256 TEXT NOT NULL,
          role TEXT NOT NULL CHECK (role IN (${quoted(TEMPLATE_FILE_ROLES)})),
          media_type TEXT NOT NULL,
          size INTEGER NOT NULL,
          file_name TEXT,
          created_at TEXT NOT NULL,
          PRIMARY KEY (template_id, sha256, role)
        );
        INSERT INTO template_files_new (template_id, sha256, role, media_type, size, file_name, created_at)
          SELECT template_id, sha256, role, media_type, size, file_name, created_at FROM template_files;
        DROP TABLE template_files;
        ALTER TABLE template_files_new RENAME TO template_files;

        CREATE TABLE template_events_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          at TEXT NOT NULL,
          action TEXT NOT NULL CHECK (action IN (${quoted(TEMPLATE_ACTIONS)})),
          template_id TEXT NOT NULL,
          actor TEXT NOT NULL,
          capability TEXT,
          outcome TEXT NOT NULL CHECK (outcome IN ('ok', 'refused')),
          reason TEXT,
          detail TEXT
        );
        INSERT INTO template_events_new (id, at, action, template_id, actor, capability, outcome, reason, detail)
          SELECT id, at, action, template_id, actor, capability, outcome, reason, detail FROM template_events;
        DROP TABLE template_events;
        ALTER TABLE template_events_new RENAME TO template_events;
        CREATE INDEX template_events_at ON template_events (at);
        CREATE INDEX template_events_template ON template_events (template_id, id);
        CREATE TRIGGER template_events_no_update BEFORE UPDATE ON template_events
          BEGIN SELECT RAISE(ABORT, 'template_events is append-only'); END;
        CREATE TRIGGER template_events_no_delete BEFORE DELETE ON template_events
          BEGIN SELECT RAISE(ABORT, 'template_events is append-only'); END;

        CREATE TABLE activity_calls_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          at TEXT NOT NULL,
          user_id TEXT,
          kind TEXT NOT NULL CHECK (kind IN (${quoted(CALL_KINDS)})),
          outcome TEXT NOT NULL CHECK (outcome IN (${quoted(CALL_OUTCOMES)})),
          duration_ms INTEGER NOT NULL CHECK (duration_ms >= 0),
          slide_count INTEGER NOT NULL DEFAULT 0 CHECK (slide_count >= 0),
          export_mode TEXT CHECK (export_mode IN ('editable', 'pixel')),
          file_bytes INTEGER CHECK (file_bytes >= 0)
        );
        INSERT INTO activity_calls_new (id, at, user_id, kind, outcome, duration_ms, slide_count, export_mode, file_bytes)
          SELECT id, at, user_id, kind, outcome, duration_ms, slide_count, export_mode, file_bytes FROM activity_calls;
        DROP TABLE activity_calls;
        ALTER TABLE activity_calls_new RENAME TO activity_calls;
        CREATE INDEX activity_calls_kind_at ON activity_calls (kind, at);
        CREATE INDEX activity_calls_user_at ON activity_calls (user_id, at);
        CREATE TRIGGER activity_calls_no_update BEFORE UPDATE ON activity_calls
          BEGIN SELECT RAISE(ABORT, 'activity_calls is append-only'); END;
        CREATE TRIGGER activity_calls_no_delete BEFORE DELETE ON activity_calls
          BEGIN SELECT RAISE(ABORT, 'activity_calls is append-only'); END;

        CREATE TABLE usage_events_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          at TEXT NOT NULL,
          type TEXT NOT NULL CHECK (type IN (${quoted(USAGE_TYPES)})),
          user_id TEXT,
          deck_id TEXT,
          detail TEXT
        );
        INSERT INTO usage_events_new (id, at, type, user_id, deck_id, detail)
          SELECT id, at, type, user_id, deck_id, detail FROM usage_events;
        DROP TABLE usage_events;
        ALTER TABLE usage_events_new RENAME TO usage_events;
        CREATE INDEX usage_events_at ON usage_events (at);
        CREATE INDEX usage_events_type_at ON usage_events (type, at);
        CREATE INDEX usage_events_user_at ON usage_events (user_id, at);
        CREATE TRIGGER usage_events_no_update BEFORE UPDATE ON usage_events
          BEGIN SELECT RAISE(ABORT, 'usage_events is append-only'); END;
        CREATE TRIGGER usage_events_no_delete BEFORE DELETE ON usage_events
          BEGIN SELECT RAISE(ABORT, 'usage_events is append-only'); END;
      `);
    },
  },
];

/** Apply every pending migration. Safe to call on every start. */
function migrate(db, at = new Date().toISOString()) {
  db.exec("CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)");
  const done = new Set(db.prepare("SELECT version FROM schema_migrations").all().map((r) => r.version));
  for (const m of MIGRATIONS) {
    if (done.has(m.version)) continue;
    db.exec("BEGIN IMMEDIATE");
    try {
      m.up(db);
      db.prepare("INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)").run(m.version, at);
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw new Error(`database migration ${m.version} (${m.name}) failed: ${e.message}`);
    }
  }
}

module.exports = { migrate, MIGRATIONS, EVENT_TYPES, VERSION_CAUSES, USAGE_TYPES, CALL_KINDS, CALL_OUTCOMES, TEMPLATE_ACTIONS, TEMPLATE_STATUSES, TEMPLATE_FILE_ROLES, LAYOUTS_STATUSES };
