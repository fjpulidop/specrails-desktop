import { parseSubagentRuntimeSetting, type SubagentRuntimeSetting } from './modules/project-settings'
import { DEFAULT_ROLE_ROUTING, readRoleRouting, type RoleRouting } from './shared/agent-role-settings'
import { readSessionRenewalSetting, type SessionRenewalOverride } from './shared/session-renewal-settings'
import fs from 'fs'
import path from 'path'
import os from 'os'
import Database from 'better-sqlite3'
import type { DbInstance } from './db'
import { enableStatementCache } from './db/statement-cache'
import type { ProviderId } from './providers/types'
import { secureDir, secureDbFile } from './util/secure-fs'
import { applyNumberedMigrations } from './util/sqlite-migrations'
import { randomUUID } from 'crypto'
import { canonicalRepositoryPath, repositoryPathKey, repositoryAvailable, legacyRepositoryKind, inspectRepositoryPath, assertDistinctRepositories, RepositoryValidationError, type ProjectRepository, type ProjectRepositoryInput } from './project-repositories'
import { isUpdateChannel, parseUpdateChannel, type UpdateChannel } from './update-channel'
import { resolveSpecrailsHome } from './util/specrails-home'

// ─── Types ────────────────────────────────────────────────────────────────────

// Provider id for a project. Open by design: the set of valid ids is owned by
// the provider registry (`server/providers`), not this union — adding a provider
// is one adapter file + one `register()` call, with no type edit here. Runtime
// validation of an actual value goes through `hasAdapter` / `validateRequestedProvider`.
export type CliProvider = ProviderId

export interface ProjectRow {
  id: string
  slug: string
  name: string
  path: string
  db_path: string
  /** Primary / default provider. Single source for single-provider projects and
   *  the fallback when a per-invocation provider override is not supplied. */
  provider: CliProvider
  /** All providers installed for this project. Always contains at least
   *  `provider`. When length === 1 every feature behaves exactly as a
   *  single-provider project. Stored as a JSON array in the `providers` column. */
  providers: CliProvider[]
  added_at: string
  last_seen_at: string
  repositories?: ProjectRepository[]
  primaryRepositoryId?: string
}

/** Raw row shape as SQLite returns it (`providers` is the JSON TEXT column). */
interface ProjectRowRaw extends Omit<ProjectRow, 'providers' | 'repositories' | 'primaryRepositoryId'> {
  providers: string | null
}

function parseProviders(raw: string | null | undefined, primary: CliProvider): CliProvider[] {
  if (raw) {
    try {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed) && parsed.length > 0 && parsed.every((x) => typeof x === 'string')) {
        return parsed as CliProvider[]
      }
    } catch {
      /* fall through to single-provider fallback */
    }
  }
  return [primary]
}

// Detected-set mirror (global-core-zero-friction). When the app-level
// detection singleton has a snapshot, every project row READS its `providers`
// as the machine's detected set (wire compat: the column keeps existing, but no
// longer gates anything) and its `provider` as the derived primary (stored
// primary while still detected → claude → fixed preference order). Null
// supplier (startup, unit tests) = legacy row behaviour, byte-identical.
let _detectedMirrorSupplier: (() => string[] | null) | null = null

export function setProjectProvidersMirror(fn: (() => string[] | null) | null): void {
  _detectedMirrorSupplier = fn
}

const PRIMARY_PREFERENCE: readonly CliProvider[] = ['claude', 'codex', 'gemini', 'kimi']

function mapProjectRow(db: DbInstance, row: ProjectRowRaw | undefined): ProjectRow | undefined {
  if (!row) return undefined
  // The position only orders the list (listProjects); it is not part of a project.
  const raw = { ...row } as ProjectRowRaw & { sort_order?: unknown }
  delete raw.sort_order
  const repositories = listProjectRepositories(db, raw.id)
  const membership = { repositories, primaryRepositoryId: repositories.find((repository) => repository.isPrimary)?.id }
  const provider = (raw.provider ?? 'claude') as CliProvider
  const stored = parseProviders(raw.providers, provider)
  const detected = _detectedMirrorSupplier?.()
  if (Array.isArray(detected) && detected.length > 0) {
    const mirrored = detected as CliProvider[]
    let primary: CliProvider | undefined = mirrored.includes(provider) ? provider : undefined
    if (!primary) primary = PRIMARY_PREFERENCE.find((p) => mirrored.includes(p)) ?? mirrored[0]
    return { ...raw, ...membership, provider: primary, providers: [...mirrored] }
  }
  return { ...raw, ...membership, provider, providers: stored }
}

export type AgentStatus = 'idle' | 'busy' | 'offline'

export interface AgentRow {
  id: string
  slug: string
  name: string
  role: string | null
  status: AgentStatus
  current_job_id: string | null
  last_heartbeat_at: string | null
  config: string | null
  created_at: string
}

// ─── Desktop DB path ──────────────────────────────────────────────────────────

export function getDesktopDbPath(): string {
  return path.join(resolveSpecrailsHome(), '.specrails', 'desktop.sqlite')
}

/**
 * Rebrand migration (Specrails Hub → Specrails Desktop): when the legacy
 * `hub.sqlite` exists next to the requested `desktop.sqlite` and the new file
 * does not exist yet, rename it (plus any `-wal`/`-shm` siblings) so user data
 * is preserved across the rename. Legacy filename allowed here only —
 * migration/compat code.
 */
function migrateLegacyDbFile(dbPath: string): void {
  if (dbPath === ':memory:') return
  if (path.basename(dbPath) !== 'desktop.sqlite') return
  const legacyPath = path.join(path.dirname(dbPath), 'hub.sqlite') // legacy (pre-rebrand) filename
  try {
    if (fs.existsSync(legacyPath) && !fs.existsSync(dbPath)) {
      // BUG-SQLITE-05: rename the -wal/-shm sidecars BEFORE the main DB file.
      // SQLite matches a WAL to its database by base filename; if the main file
      // is renamed first, a crash in the (sub-ms) window between renames leaves
      // `desktop.sqlite` with no adjacent WAL -> un-checkpointed commits in the
      // orphaned `hub.sqlite-wal` are silently discarded on next open. Moving the
      // sidecars first keeps the new main file from being opened without its
      // WAL. An interrupted migration resumes before opening either main file.
      for (const suffix of ['-wal', '-shm']) {
        if (fs.existsSync(legacyPath + suffix)) {
          fs.renameSync(legacyPath + suffix, dbPath + suffix)
        }
      }
      fs.renameSync(legacyPath, dbPath)
    }
  } catch (err) {
    // A failed rename must never fall through into creating an empty catalog.
    // Tolerate only a second startup that already completed the same rename.
    if (!fs.existsSync(legacyPath) && fs.existsSync(dbPath)) return
    const detail = err instanceof Error ? err.message : String(err)
    throw new Error(`Could not migrate the existing project database from hub.sqlite to desktop.sqlite: ${detail}`, { cause: err })
  }
}

function getProjectDbPath(slug: string): string {
  return path.join(resolveSpecrailsHome(), '.specrails', 'projects', slug, 'jobs.sqlite')
}

// ─── Mission search index ─────────────────────────────────────────────────────

/**
 * DDL for the mission full-text index (migration 24). Kept as a constant so
 * `rebuildAgentSearchIndex` and tests can reason about the same schema. The
 * column order matters: `content` is column 3, which is what `snippet()` and
 * `highlight()` address in `agent-store.ts`.
 */
export const AGENT_SEARCH_INDEX_DDL = `
  CREATE VIRTUAL TABLE IF NOT EXISTS agent_messages_fts USING fts5(
    conversation_id UNINDEXED,
    message_id UNINDEXED,
    role UNINDEXED,
    content,
    tokenize='trigram remove_diacritics 1'
  );
  CREATE TRIGGER IF NOT EXISTS agent_messages_fts_ai AFTER INSERT ON agent_messages BEGIN
    INSERT INTO agent_messages_fts (conversation_id, message_id, role, content)
    VALUES (new.conversation_id, new.id, new.role, new.content);
  END;
  CREATE TRIGGER IF NOT EXISTS agent_messages_fts_ad AFTER DELETE ON agent_messages BEGIN
    DELETE FROM agent_messages_fts WHERE message_id = old.id;
  END;
  CREATE TRIGGER IF NOT EXISTS agent_messages_fts_au AFTER UPDATE OF content, role, conversation_id ON agent_messages BEGIN
    DELETE FROM agent_messages_fts WHERE message_id = old.id;
    INSERT INTO agent_messages_fts (conversation_id, message_id, role, content)
    VALUES (new.conversation_id, new.id, new.role, new.content);
  END;
`

/**
 * Re-derive the whole mission search index from `agent_messages`. Idempotent
 * and cheap (the corpus is a few MB at most); the migration calls it once, and
 * any future bulk writer that bypasses SQL triggers (an import, a repair tool)
 * must call it afterwards. Runs in one transaction so a reader never observes
 * a half-empty index.
 */
export function rebuildAgentSearchIndex(db: DbInstance): void {
  const tx = db.transaction(() => {
    db.exec('DELETE FROM agent_messages_fts')
    db.exec(`
      INSERT INTO agent_messages_fts (conversation_id, message_id, role, content)
      SELECT conversation_id, id, role, content FROM agent_messages
    `)
  })
  tx()
}

// ─── Schema migrations ────────────────────────────────────────────────────────

// NOTE: existing migrations below intentionally keep the legacy `hub_settings`
// table name — they are append-only history and must stay byte-identical for
// already-migrated databases. Migration 13 renames the table to
// `desktop_settings`; fresh databases run 1→13 in order and converge on the
// new name. Legacy identifiers allowed here only — migration/compat code.
function applyDesktopMigrations(db: DbInstance): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version     INTEGER PRIMARY KEY,
      applied_at  TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `)

  const migrations: Array<() => void> = [
    // Migration 1: projects and hub_settings tables
    () => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS projects (
          id           TEXT PRIMARY KEY,
          slug         TEXT NOT NULL UNIQUE,
          name         TEXT NOT NULL,
          path         TEXT NOT NULL UNIQUE,
          db_path      TEXT NOT NULL,
          added_at     TEXT NOT NULL DEFAULT (datetime('now')),
          last_seen_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE INDEX IF NOT EXISTS idx_projects_slug ON projects(slug);
        CREATE INDEX IF NOT EXISTS idx_projects_path ON projects(path);

        CREATE TABLE IF NOT EXISTS hub_settings (
          key   TEXT PRIMARY KEY,
          value TEXT NOT NULL
        );
      `)
    },
    // Migration 2: agents table
    () => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS agents (
          id                 TEXT PRIMARY KEY,
          slug               TEXT NOT NULL UNIQUE,
          name               TEXT NOT NULL,
          role               TEXT,
          status             TEXT NOT NULL DEFAULT 'idle',
          current_job_id     TEXT,
          last_heartbeat_at  TEXT,
          config             TEXT,
          created_at         TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE INDEX IF NOT EXISTS idx_agents_slug ON agents(slug);
        CREATE INDEX IF NOT EXISTS idx_agents_current_job_id ON agents(current_job_id);
      `)
    },
    // Migration 3: add provider column to projects
    () => {
      db.exec(`ALTER TABLE projects ADD COLUMN provider TEXT NOT NULL DEFAULT 'claude'`)
    },
    // Migration 4: webhooks table
    () => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS webhooks (
          id         TEXT PRIMARY KEY,
          project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
          url        TEXT NOT NULL,
          secret     TEXT NOT NULL DEFAULT '',
          events     TEXT NOT NULL DEFAULT '["job.completed","job.failed"]',
          enabled    INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE INDEX IF NOT EXISTS idx_webhooks_project_id ON webhooks(project_id);
      `)
    },
    // Migration 5: seed terminal-settings defaults under reserved settings keys.
    // Idempotent — uses INSERT OR IGNORE so re-running never overwrites a user's
    // chosen value. See server/modules/terminals/runtime/terminal-settings.ts for the typed access layer.
    () => {
      const seed = db.prepare('INSERT OR IGNORE INTO hub_settings (key, value) VALUES (?, ?)')
      seed.run('terminal.fontFamily', "'DM Mono', 'JetBrains Mono', ui-monospace, Menlo, monospace")
      seed.run('terminal.fontSize', '12')
      seed.run('terminal.renderMode', 'auto')
      seed.run('terminal.copyOnSelect', 'false')
      seed.run('terminal.shellIntegrationEnabled', 'true')
      seed.run('terminal.notifyOnCompletion', 'true')
      seed.run('terminal.imageRendering', 'true')
      seed.run('terminal.longCommandThresholdMs', '60000')
    },
    // Migration 6: seed browserShortcutUrl default for the new Browser shortcut button.
    () => {
      db.prepare('INSERT OR IGNORE INTO hub_settings (key, value) VALUES (?, ?)').run(
        'terminal.browserShortcutUrl', 'https://specrails.dev',
      )
    },
    // Migration 7: seed quickScript default for the Quick Script shortcut button.
    // Uses the OS username so the default greets you by name.
    () => {
      let username = 'friend'
      try { username = os.userInfo().username || 'friend' } catch { /* keep fallback */ }
      const value = `echo "Wake up, ${username} (edit this snippet in settings to help your local development)"`
      db.prepare('INSERT OR IGNORE INTO hub_settings (key, value) VALUES (?, ?)').run(
        'terminal.quickScript', value,
      )
    },
    // Migration 8: seed default ui_theme for the app-wide theme system (fresh
    // installs start on `system`, Graphite following the OS appearance; existing installs keep what they had).
    // Allow-list enforced at the route layer (server/desktop-router-settings.ts) and the
    // client (client/src/features/settings/lib/themes.ts).
    () => {
      db.prepare('INSERT OR IGNORE INTO hub_settings (key, value) VALUES (?, ?)').run(
        'ui_theme', 'system',
      )
    },
    // Migration 9: seed code-explorer app settings — summary language + monthly
    // budget cap. Enforced by FileSummaryManager + desktop-router.
    () => {
      const seed = db.prepare('INSERT OR IGNORE INTO hub_settings (key, value) VALUES (?, ?)')
      seed.run('summary_language', 'en')
      seed.run('summary_monthly_budget_usd', '5.00')
    },
    // Migration 10: multi-provider per project. Add a `providers` JSON-array
    // column alongside the existing primary `provider` column and backfill it
    // from the current single provider so legacy projects become
    // providers=["<provider>"] (length 1 → behaves exactly as before).
    () => {
      db.exec(`ALTER TABLE projects ADD COLUMN providers TEXT NOT NULL DEFAULT '[]'`)
      db.exec(`UPDATE projects SET providers = json_array(provider) WHERE providers IS NULL OR providers = '[]'`)
    },
    // Migration 11: self-heal the `providers` column. An earlier WIP of the
    // multi-provider feature also numbered a migration #10 but used different
    // column names (`installed_engines` / `default_engine`). On a DB that ran
    // that variant, version 10 is already recorded so Migration 10 above is
    // skipped and `providers` is missing — addProject's INSERT then fails. This
    // higher-numbered migration is guarded by a column check so it is a no-op on
    // fresh DBs (where #10 already added the column) and repairs the orphaned-
    // WIP DBs, backfilling from `installed_engines` when present else `provider`.
    () => {
      const cols = (db.prepare('PRAGMA table_info(projects)').all() as { name: string }[]).map((c) => c.name)
      if (!cols.includes('providers')) {
        db.exec(`ALTER TABLE projects ADD COLUMN providers TEXT NOT NULL DEFAULT '[]'`)
      }
      const hasInstalledEngines = cols.includes('installed_engines')
      const rows = db.prepare(
        `SELECT id, provider, providers${hasInstalledEngines ? ', installed_engines' : ''} FROM projects`,
      ).all() as { id: string; provider: string | null; providers: string | null; installed_engines?: string | null }[]
      const upd = db.prepare('UPDATE projects SET providers = ? WHERE id = ?')
      for (const r of rows) {
        if (r.providers && r.providers !== '[]') continue
        let value: string | null = null
        if (hasInstalledEngines && r.installed_engines) {
          try {
            const parsed = JSON.parse(r.installed_engines)
            if (Array.isArray(parsed) && parsed.length > 0) value = JSON.stringify(parsed)
          } catch {
            /* fall through to provider-based backfill */
          }
        }
        if (!value) value = JSON.stringify([r.provider ?? 'claude'])
        upd.run(value, r.id)
      }
    },
    // Migration 12: mobile companion devices. Each paired phone/tablet gets a
    // hashed per-device bearer token (never the master server token), scoped to
    // `companion`, bound to the gateway cert fingerprint active at pair time
    // (rotating the cert revokes every device), with a sliding-expiry last_seen
    // and a one-tap revoke (revoked_at). See server/mobile/* for the gateway.
    () => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS mobile_devices (
          id               TEXT PRIMARY KEY,
          name             TEXT NOT NULL,
          platform         TEXT NOT NULL,
          token_hash       TEXT NOT NULL,
          scopes           TEXT NOT NULL DEFAULT 'companion',
          cert_fingerprint TEXT NOT NULL,
          created_at       TEXT NOT NULL DEFAULT (datetime('now')),
          last_seen_at     TEXT,
          last_ip          TEXT,
          revoked_at       TEXT
        );

        CREATE INDEX IF NOT EXISTS idx_mobile_devices_token ON mobile_devices(token_hash);
      `)
    },
    // Migration 13: Specrails Hub → Specrails Desktop rebrand. Renames the
    // legacy `hub_settings` table to `desktop_settings` (guard: skip if a
    // future code path ever created `desktop_settings` directly), migrates the
    // `hub_daily_budget_usd` settings key to `desktop_daily_budget_usd`, and
    // rewrites stored webhook event subscriptions from
    // `hub_daily_budget_exceeded` to `desktop_daily_budget_exceeded`.
    // Legacy identifiers allowed here only — migration/compat code.
    () => {
      const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[])
        .map((t) => t.name)
      if (tables.includes('hub_settings') && !tables.includes('desktop_settings')) {
        db.exec('ALTER TABLE hub_settings RENAME TO desktop_settings')
      }
      db.prepare(
        "UPDATE OR IGNORE desktop_settings SET key = 'desktop_daily_budget_usd' WHERE key = 'hub_daily_budget_usd'"
      ).run()
      const hooks = db.prepare(
        "SELECT id, events FROM webhooks WHERE events LIKE '%hub_daily_budget_exceeded%'"
      ).all() as { id: string; events: string }[]
      const upd = db.prepare('UPDATE webhooks SET events = ? WHERE id = ?')
      for (const h of hooks) {
        upd.run(h.events.split('hub_daily_budget_exceeded').join('desktop_daily_budget_exceeded'), h.id)
      }
    },
    // Migration 14: loops — global, cross-project library of visual automation
    // loop definitions (the Loops feature). Stored app-level (NOT per-project):
    // a loop is a reusable recipe used from any project's rail. `graph` is the
    // JSON node-graph (see server/modules/loops/runtime/loop-graph.ts); `status` is the Draft/Published
    // lifecycle. "Running" is NOT stored here — it is derived from active
    // per-project loop_runs at query time.
    () => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS loops (
          id          TEXT PRIMARY KEY,
          name        TEXT NOT NULL,
          description TEXT,
          status      TEXT NOT NULL DEFAULT 'draft',
          graph       TEXT NOT NULL,
          created_at  TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE INDEX IF NOT EXISTS idx_loops_status ON loops(status);
      `)
    },
    // 15: global, cross-loop constants library. Draggable into loop steps as
    // `{{const:NAME}}` tokens, resolved at run time by the engine. Shared by every
    // loop (like the loops table itself); built-in sentinels live in code, not here.
    () => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS loop_constants (
          id         TEXT PRIMARY KEY,
          name       TEXT NOT NULL UNIQUE,
          value      TEXT NOT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
      `)
    },
    // 16: seed a few EDITABLE starter constants so the library isn't bare — common
    // loop-authoring conventions the user can edit or delete (templates don't
    // auto-use them; only the read-only VERIFICATION_PASS/FAIL built-ins are wired
    // into templates). Runs once: deleting a seed is permanent (migration won't
    // re-insert). INSERT OR IGNORE so a pre-existing same-name user constant wins.
    () => {
      db.exec(`
        INSERT OR IGNORE INTO loop_constants (id, name, value) VALUES
          ('seed-main-branch',  'MAIN_BRANCH',  'main'),
          ('seed-pkg-manager',  'PKG_MANAGER',  'npm'),
          ('seed-min-coverage', 'MIN_COVERAGE', '80');
      `)
    },
    // 17: app-global agent chat (design D2). The agent chat lives ABOVE projects,
    // so its conversations are stored in the app registry DB (not any per-project
    // jobs.sqlite). `pinned_project_id` records the Cursor-style selector target
    // (NULL = Home / app-global); `tier_level` records the Shift+Tab ladder.
    () => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS agent_conversations (
          id                TEXT PRIMARY KEY,
          title             TEXT,
          provider          TEXT NOT NULL DEFAULT 'claude',
          model             TEXT,
          session_id        TEXT,
          pinned_project_id TEXT,
          tier_level        INTEGER NOT NULL DEFAULT 0,
          created_at        TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at        TEXT NOT NULL DEFAULT (datetime('now'))
        );
        CREATE TABLE IF NOT EXISTS agent_messages (
          id              TEXT PRIMARY KEY,
          conversation_id TEXT NOT NULL REFERENCES agent_conversations(id) ON DELETE CASCADE,
          role            TEXT NOT NULL,
          content         TEXT NOT NULL,
          created_at      TEXT NOT NULL DEFAULT (datetime('now'))
        );
        CREATE INDEX IF NOT EXISTS idx_agent_messages_conv ON agent_messages(conversation_id, created_at);
      `)
    },
    // 18: persist the per-turn attachment id list on user messages so historical
    // agent turns re-render pills/thumbnails after refresh (design D20). Nullable
    // JSON array of attachment ids; NULL/absent = text-only turn (all old rows).
    () => {
      db.exec(`ALTER TABLE agent_messages ADD COLUMN attachment_ids TEXT;`)
    },
    // 19: per-conversation reasoning effort for agent spawns. NULL = the app
    // default ("medium"); validated against the provider's effort catalog at the
    // router (claude: low…xhigh, codex: minimal…high, gemini: none).
    () => {
      db.exec(`ALTER TABLE agent_conversations ADD COLUMN reasoning_effort TEXT;`)
    },
    // 20: agent-chat cost accounting (COST-ACCOUNTING-AUDIT HIGH-3). The Desktop
    // Agent Chat / Mission Control operator turns are billable app-driving AI
    // invocations, but they live ABOVE projects (desktop.sqlite) so there was
    // nowhere to record them — the per-project `ai_invocations` table (in each
    // jobs.sqlite) does not fit an app-global turn. This mirrors ai_invocations'
    // columns but keeps `project_id` NULLABLE (the pinned project id when one is
    // set at turn time, else NULL for Home / app-global) and fixes
    // `surface = 'agent-chat'`. One row per agent-chat turn (all providers), cost
    // native-or-estimated via finaliseInvocationResult.
    () => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS agent_invocations (
          id                       TEXT    PRIMARY KEY,
          conversation_id          TEXT,
          project_id               TEXT,
          provider                 TEXT,
          surface                  TEXT    NOT NULL DEFAULT 'agent-chat',
          model                    TEXT,
          status                   TEXT    NOT NULL,
          started_at               TEXT    NOT NULL,
          finished_at              TEXT,
          duration_ms              INTEGER,
          duration_api_ms          INTEGER,
          tokens_in                INTEGER,
          tokens_out               INTEGER,
          tokens_cache_read        INTEGER,
          tokens_cache_create      INTEGER,
          total_cost_usd           REAL,
          total_cost_usd_estimated INTEGER NOT NULL DEFAULT 0,
          num_turns                INTEGER,
          session_id               TEXT,
          created_at               TEXT    NOT NULL DEFAULT (datetime('now'))
        );

        CREATE INDEX IF NOT EXISTS idx_agent_inv_started ON agent_invocations(started_at DESC);
        CREATE INDEX IF NOT EXISTS idx_agent_inv_conv ON agent_invocations(conversation_id);
      `)
    },
    // 21: structured context refs selected in the Agent Composer (`@`, `#`, `/`,
    // and the `+` palette). Persisted with the user row so conversation bubbles
    // can re-render exact chips after refresh without guessing from text.
    () => {
      db.exec(`ALTER TABLE agent_messages ADD COLUMN context_refs TEXT;`)
    },
    // 22: Project Builder day-0 conversations (add-project-builder D1). The
    // Builder runs BEFORE any project exists, so its conversations live in the
    // app registry DB — same shape as agent_conversations but a separate pair
    // of tables: the Builder has no tier ladder and no pinned project, and its
    // lifecycle (discarded after commit or abandoned) should never mix with
    // agent-chat history.
    () => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS blueprint_conversations (
          id         TEXT PRIMARY KEY,
          title      TEXT,
          provider   TEXT NOT NULL DEFAULT 'claude',
          model      TEXT,
          session_id TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        CREATE TABLE IF NOT EXISTS blueprint_messages (
          id              TEXT PRIMARY KEY,
          conversation_id TEXT NOT NULL REFERENCES blueprint_conversations(id) ON DELETE CASCADE,
          role            TEXT NOT NULL,
          content         TEXT NOT NULL,
          created_at      TEXT NOT NULL DEFAULT (datetime('now'))
        );
        CREATE INDEX IF NOT EXISTS idx_blueprint_messages_conv ON blueprint_messages(conversation_id, created_at);
      `)
    },
    // 23: durable Builder snapshots (harden-project-builder-snapshots). The
    // blueprint used to live ONLY in client memory — the persisted assistant
    // rows were stripped of the blueprint-draft JSON — so a closed panel, a
    // refresh, or a silently rejected block lost everything the model had
    // produced (and billed). Now every ACCEPTED snapshot is stored on the
    // conversation (normalized + exact raw payload), the model's unstripped
    // reply is kept per message for forensics/re-parsing, the last rejection
    // is recorded so a manual repair can resume after a restart, and a commit
    // links the conversation to the project it created (so the resume list
    // only offers unfinished blueprints).
    () => {
      db.exec(`
        ALTER TABLE blueprint_conversations ADD COLUMN blueprint_json TEXT;
        ALTER TABLE blueprint_conversations ADD COLUMN raw_blueprint_json TEXT;
        ALTER TABLE blueprint_conversations ADD COLUMN snapshot_updated_at TEXT;
        ALTER TABLE blueprint_conversations ADD COLUMN snapshot_issue_json TEXT;
        ALTER TABLE blueprint_conversations ADD COLUMN committed_project_id TEXT;
        ALTER TABLE blueprint_messages ADD COLUMN raw_content TEXT;
      `)
    },
    // 24: mission search (search-missions-in-palette). A standard FTS5 table
    // (NOT external-content: `agent_messages` has a TEXT primary key, so its
    // rowid is implicit and a VACUUM may renumber it — an external-content
    // index keyed on that rowid would silently desync) carrying its own copy of
    // every message body plus UNINDEXED conversation/message/role columns so a
    // search never has to join back. The trigram tokenizer gives substring
    // semantics ("etris" finds "Tetris") with an index and `snippet()`;
    // `remove_diacritics 1` makes "mision" find "misión". Three triggers keep
    // it in sync so every existing writer stays untouched; the one-off rebuild
    // indexes the history already on disk.
    () => {
      db.exec(AGENT_SEARCH_INDEX_DDL)
      rebuildAgentSearchIndex(db)
    },
    // 25: Builder decision cards (premium-milestone-progress follow-up): a user
    // turn sent from a one-click card ("surprise me", "approve") keeps its
    // intent so the thread renders the settled decision card in place of the
    // prompt bubble — across resumes and locale switches.
    () => {
      db.exec(`ALTER TABLE blueprint_messages ADD COLUMN intent TEXT;`)
    },
    // 26: logical projects retain their primary identity and one shared backlog.
    () => {
      db.exec(`
        CREATE TABLE project_repositories (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          name TEXT NOT NULL,
          path TEXT NOT NULL,
          canonical_key TEXT NOT NULL,
          git_identity TEXT,
          is_primary INTEGER NOT NULL DEFAULT 0 CHECK (is_primary IN (0, 1)),
          kind TEXT NOT NULL CHECK (kind IN ('git', 'folder')),
          integration_branch TEXT,
          added_at TEXT NOT NULL DEFAULT (datetime('now')),
          UNIQUE(project_id, canonical_key)
        );
        CREATE UNIQUE INDEX project_repositories_primary ON project_repositories(project_id) WHERE is_primary = 1;
        CREATE UNIQUE INDEX project_repositories_git_identity ON project_repositories(project_id, git_identity) WHERE git_identity IS NOT NULL;
      `)
      const insert = db.prepare(`INSERT INTO project_repositories (id, project_id, name, path, canonical_key, is_primary, kind, added_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)`)
      for (const project of db.prepare('SELECT id, name, path, added_at FROM projects').all() as Array<{id: string; name: string; path: string; added_at: string}>) {
        insert.run(`primary-${project.id}`, project.id, project.name, project.path, repositoryPathKey(canonicalRepositoryPath(project.path)), legacyRepositoryKind(project.path), project.added_at)
      }
    },
    // 27: durable mission inputs. Pending corrections survive a process restart
    // as visible interrupted user messages, without silently replaying actions.
    () => {
      db.exec(`
        CREATE TABLE agent_inputs (
          id TEXT PRIMARY KEY,
          conversation_id TEXT NOT NULL REFERENCES agent_conversations(id) ON DELETE CASCADE,
          queue_id TEXT NOT NULL,
          text TEXT NOT NULL,
          options_json TEXT NOT NULL DEFAULT '{}',
          enqueue_payload TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'delivered', 'cancelled', 'interrupted')),
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          message_id TEXT REFERENCES agent_messages(id) ON DELETE SET NULL,
          UNIQUE(conversation_id, queue_id)
        );
        CREATE INDEX idx_agent_inputs_pending ON agent_inputs(conversation_id, created_at) WHERE status = 'pending';
        CREATE UNIQUE INDEX idx_agent_inputs_message ON agent_inputs(message_id) WHERE message_id IS NOT NULL;
      `)
    },
    // 28: provider receipt is independent of transcript settlement. Existing
    // delivered inputs were accepted, but have no evidence of being read.
    () => {
      db.exec(`
        ALTER TABLE agent_inputs ADD COLUMN receipt TEXT NOT NULL DEFAULT 'sent'
          CHECK (receipt IN ('sent', 'received', 'read'));
        UPDATE agent_inputs SET receipt = 'received' WHERE status = 'delivered';
      `)
    },
    // 29: mission-rail-cards — a user DECISION taken on an agent-emitted card
    // (a ```rail-launch proposal launched or dismissed) is persisted on the
    // message row, so after reload the proposal renders as a frozen stub and
    // can never be launched twice (Builder `blueprint_messages.intent` precedent).
    () => {
      // Column-guarded: the agent-inputs upgrade tests replay migrations ≥ 27
      // on an already-migrated database, so this must be a no-op when present.
      const cols = (db.prepare('PRAGMA table_info(agent_messages)').all() as { name: string }[]).map((c) => c.name)
      if (!cols.includes('intent')) db.exec(`ALTER TABLE agent_messages ADD COLUMN intent TEXT;`)
    },
    // 30: preserve the original legacy loop graph before its first Core conversion.
    // Column guards also support the existing migration replay fixtures.
    () => {
      const columns = (db.prepare('PRAGMA table_info(loops)').all() as { name: string }[]).map(column => column.name)
      if (!columns.includes('graph_legacy')) db.exec('ALTER TABLE loops ADD COLUMN graph_legacy TEXT')
      if (!columns.includes('graph_legacy_saved_at')) db.exec('ALTER TABLE loops ADD COLUMN graph_legacy_saved_at TEXT')
    },
    // 31: editable built-in loops. `builtin_id` marks the row that IS a built-in
    // (its canonical factory id), `builtin_default_hash` records the default
    // content last seeded (an unedited row may be refreshed when Core changes)
    // and `published_graph` snapshots the last published graph so rails keep
    // launching it while the loop is edited. Existing published loops are
    // backfilled with their current graph. Column-guarded for replay fixtures.
    () => {
      const columns = (db.prepare('PRAGMA table_info(loops)').all() as { name: string }[]).map(column => column.name)
      if (!columns.includes('builtin_id')) db.exec('ALTER TABLE loops ADD COLUMN builtin_id TEXT')
      if (!columns.includes('builtin_default_hash')) db.exec('ALTER TABLE loops ADD COLUMN builtin_default_hash TEXT')
      if (!columns.includes('published_graph')) db.exec('ALTER TABLE loops ADD COLUMN published_graph TEXT')
      db.exec(`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_loops_builtin_id ON loops(builtin_id) WHERE builtin_id IS NOT NULL;
        UPDATE loops SET published_graph = graph WHERE status = 'published' AND published_graph IS NULL;
      `)
    },
    // 32: explicit code workspace; old memberships continue to use their root.
    () => {
      const columns = (db.prepare('PRAGMA table_info(project_repositories)').all() as { name: string }[]).map(column => column.name)
      if (!columns.includes('workspace_path')) db.exec('ALTER TABLE project_repositories ADD COLUMN workspace_path TEXT')
      if (!columns.includes('workspace_paths')) db.exec('ALTER TABLE project_repositories ADD COLUMN workspace_paths TEXT')
    },
    // 33: core-agent-sessions-host — Desktop's rebuildable projection of Core
    // agent sessions. Core's journal (~/.specrails/sessions/<scope>/) is the
    // source of truth; these rows are re-derivable by replaying it. Cursor and
    // projected rows are always written in one transaction. Column-guarded for
    // migration replay fixtures.
    () => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS agent_session_cursors (
          conversation_id TEXT PRIMARY KEY REFERENCES agent_conversations(id) ON DELETE CASCADE,
          core_session_id TEXT NOT NULL,
          scope TEXT NOT NULL,
          last_seq INTEGER NOT NULL DEFAULT 0,
          resident_phase TEXT NOT NULL DEFAULT 'idle' CHECK (resident_phase IN ('idle', 'turn', 'background')),
          process_alive INTEGER NOT NULL DEFAULT 0,
          live_subagents INTEGER NOT NULL DEFAULT 0,
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        CREATE TABLE IF NOT EXISTS agent_subagents (
          conversation_id TEXT NOT NULL REFERENCES agent_conversations(id) ON DELETE CASCADE,
          subagent_id TEXT NOT NULL,
          parent_id TEXT,
          kind TEXT NOT NULL CHECK (kind IN ('foreground', 'background')),
          agent_type TEXT,
          description TEXT NOT NULL,
          phase TEXT NOT NULL CHECK (phase IN ('running', 'idle', 'failed', 'stopped', 'killed', 'interrupted')),
          reason TEXT,
          restarts INTEGER NOT NULL DEFAULT 0,
          launched_turn_id TEXT,
          started_at TEXT NOT NULL,
          ended_at TEXT,
          usage_json TEXT,
          tool_uses INTEGER,
          duration_ms INTEGER,
          result_summary TEXT,
          updated_at TEXT NOT NULL DEFAULT (datetime('now')),
          PRIMARY KEY (conversation_id, subagent_id)
        );
        CREATE INDEX IF NOT EXISTS idx_agent_subagents_turn ON agent_subagents(conversation_id, launched_turn_id);
        CREATE TABLE IF NOT EXISTS agent_subagent_events (
          conversation_id TEXT NOT NULL,
          subagent_id TEXT NOT NULL,
          seq INTEGER NOT NULL,
          channel TEXT NOT NULL CHECK (channel IN ('text', 'tool')),
          delta TEXT,
          tool_json TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          PRIMARY KEY (conversation_id, subagent_id, seq),
          FOREIGN KEY (conversation_id, subagent_id) REFERENCES agent_subagents(conversation_id, subagent_id) ON DELETE CASCADE
        );
      `)
      const invocationColumns = (db.prepare('PRAGMA table_info(agent_invocations)').all() as { name: string }[]).map((c) => c.name)
      if (!invocationColumns.includes('origin')) db.exec(`ALTER TABLE agent_invocations ADD COLUMN origin TEXT NOT NULL DEFAULT 'user' CHECK (origin IN ('user', 'subagent', 'system'));`)
      const messageColumns = (db.prepare('PRAGMA table_info(agent_messages)').all() as { name: string }[]).map((c) => c.name)
      if (!messageColumns.includes('core_turn_id')) db.exec(`ALTER TABLE agent_messages ADD COLUMN core_turn_id TEXT;`)
      if (!messageColumns.includes('turn_origin')) db.exec(`ALTER TABLE agent_messages ADD COLUMN turn_origin TEXT CHECK (turn_origin IS NULL OR turn_origin IN ('user', 'subagent', 'system'));`)
      db.exec(`CREATE INDEX IF NOT EXISTS idx_agent_messages_core_turn ON agent_messages(conversation_id, core_turn_id) WHERE core_turn_id IS NOT NULL;`)
    },
    // 34: hybrid sub-agent runtime — sub-agents Core launched on another
    // provider record which driver and model ran them. Column-guarded.
    () => {
      const columns = (db.prepare('PRAGMA table_info(agent_subagents)').all() as { name: string }[]).map((c) => c.name)
      if (!columns.includes('delegated_driver')) db.exec('ALTER TABLE agent_subagents ADD COLUMN delegated_driver TEXT')
      if (!columns.includes('delegated_model')) db.exec('ALTER TABLE agent_subagents ADD COLUMN delegated_model TEXT')
    },
    // 35: flow-subagents — a mission conversation can own more than one Core
    // session (its own and its Intent's `flow:<flowId>`). The projection cursor
    // is keyed by (conversation, Core session) and each sub-agent records the
    // session that launched it, so Intent usage never mixes with the mission's.
    // Existing rows belong to the mission session (core_session_id =
    // conversation_id). Rebuild/column guarded for migration replay fixtures.
    () => {
      const cursorPk = (db.prepare('PRAGMA table_info(agent_session_cursors)').all() as { name: string; pk: number }[]).filter((c) => c.pk > 0).map((c) => c.name)
      if (!cursorPk.includes('core_session_id')) {
        db.exec(`
          CREATE TABLE agent_session_cursors_v35 (
            conversation_id TEXT NOT NULL REFERENCES agent_conversations(id) ON DELETE CASCADE,
            core_session_id TEXT NOT NULL,
            scope TEXT NOT NULL,
            last_seq INTEGER NOT NULL DEFAULT 0,
            resident_phase TEXT NOT NULL DEFAULT 'idle' CHECK (resident_phase IN ('idle', 'turn', 'background')),
            process_alive INTEGER NOT NULL DEFAULT 0,
            live_subagents INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            PRIMARY KEY (conversation_id, core_session_id)
          );
          INSERT INTO agent_session_cursors_v35 (conversation_id, core_session_id, scope, last_seq, resident_phase, process_alive, live_subagents, updated_at)
            SELECT conversation_id, core_session_id, scope, last_seq, resident_phase, process_alive, live_subagents, updated_at FROM agent_session_cursors;
          DROP TABLE agent_session_cursors;
          ALTER TABLE agent_session_cursors_v35 RENAME TO agent_session_cursors;
        `)
      }
      const columns = (db.prepare('PRAGMA table_info(agent_subagents)').all() as { name: string }[]).map((c) => c.name)
      if (!columns.includes('core_session_id')) db.exec('ALTER TABLE agent_subagents ADD COLUMN core_session_id TEXT')
      db.exec(`
        UPDATE agent_subagents SET core_session_id = conversation_id WHERE core_session_id IS NULL;
        CREATE INDEX IF NOT EXISTS idx_agent_subagents_session ON agent_subagents(conversation_id, core_session_id);
      `)
    },
    // 36: mission-core-session-generations — a Core session is bound to the
    // driver that opened it, so a provider switch (or a closed session) moves
    // the mission to a new session. Generation 0 keeps the historical id (the
    // conversation id); generation n uses `<conversationId>:g<n>`. `provider`
    // records the driver the current generation was opened with (null =
    // unknown for pre-existing sessions; the turn verifies it against Core).
    () => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS agent_core_sessions (
          conversation_id TEXT PRIMARY KEY REFERENCES agent_conversations(id) ON DELETE CASCADE,
          generation INTEGER NOT NULL DEFAULT 0 CHECK (generation >= 0),
          provider TEXT,
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
      `)
    },
    // 37: undo-instead-of-confirm — a deleted mission is SOFT-deleted: `deleted_at`
    // hides it from every list/search and starts its 30-day "Recently deleted"
    // window (restore clears it; the purge hard-deletes expired rows). NULL =
    // live, which is every pre-existing row.
    () => {
      const cols = new Set((db.prepare('PRAGMA table_info(agent_conversations)').all() as Array<{ name: string }>).map((c) => c.name))
      if (!cols.has('deleted_at')) db.exec(`ALTER TABLE agent_conversations ADD COLUMN deleted_at TEXT;`)
      db.exec(`CREATE INDEX IF NOT EXISTS idx_agent_conversations_deleted_at ON agent_conversations(deleted_at) WHERE deleted_at IS NOT NULL;`)
    },
    // 38: archive visibility is independent of trash retention.
    () => {
      const cols = new Set((db.prepare('PRAGMA table_info(agent_conversations)').all() as Array<{ name: string }>).map((c) => c.name))
      if (!cols.has('archived_at')) db.exec(`ALTER TABLE agent_conversations ADD COLUMN archived_at TEXT;`)
    },
    // 39: independent mission forks retain provenance without sharing sessions or inputs.
    () => {
      const conversations = new Set((db.prepare('PRAGMA table_info(agent_conversations)').all() as Array<{ name: string }>).map(c => c.name))
      const messages = new Set((db.prepare('PRAGMA table_info(agent_messages)').all() as Array<{ name: string }>).map(c => c.name))
      if (!conversations.has('fork_source')) db.exec('ALTER TABLE agent_conversations ADD COLUMN fork_source TEXT;')
      if (!messages.has('source_message_id')) db.exec('ALTER TABLE agent_messages ADD COLUMN source_message_id TEXT;')
      if (!messages.has('source_delivery_status')) db.exec('ALTER TABLE agent_messages ADD COLUMN source_delivery_status TEXT;')
    },
    // 40: latest "context used" snapshot of the mission's provider session (JSON,
    // see missions/runtime/mission-context-usage.ts). NULL = not measured yet.
    () => {
      const conversations = new Set((db.prepare('PRAGMA table_info(agent_conversations)').all() as Array<{ name: string }>).map(c => c.name))
      if (!conversations.has('context_usage')) db.exec('ALTER TABLE agent_conversations ADD COLUMN context_usage TEXT;')
    },
    // 41: machine-wide installs the person approved once (server/modules/machine-installs), keyed
    // by the normalized command. Machine-wide like the tool itself: every project reuses it.
    () => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS machine_install_approvals (
          command TEXT PRIMARY KEY,
          manager TEXT NOT NULL,
          tool TEXT NOT NULL,
          approved_at TEXT NOT NULL DEFAULT (datetime('now')),
          last_used_at TEXT,
          uses INTEGER NOT NULL DEFAULT 0
        );
      `)
    },
    // 42: what an external MCP client did is visible in Desktop: a mission it created or that
    // logs its session (`origin = 'mcp'`, `origin_client` = the client's name) and the messages
    // it sent (`surface = 'mcp'`). NULL = made in the app.
    () => {
      const conversations = new Set((db.prepare('PRAGMA table_info(agent_conversations)').all() as Array<{ name: string }>).map(c => c.name))
      const messages = new Set((db.prepare('PRAGMA table_info(agent_messages)').all() as Array<{ name: string }>).map(c => c.name))
      if (!conversations.has('origin')) db.exec("ALTER TABLE agent_conversations ADD COLUMN origin TEXT CHECK (origin IS NULL OR origin = 'mcp');")
      if (!conversations.has('origin_client')) db.exec('ALTER TABLE agent_conversations ADD COLUMN origin_client TEXT;')
      if (!messages.has('surface')) db.exec("ALTER TABLE agent_messages ADD COLUMN surface TEXT CHECK (surface IS NULL OR surface = 'mcp');")
    },
    // 43: one repository can belong to several projects (each with its own workspace and specs):
    // `projects.path` is no longer UNIQUE. SQLite cannot drop a column constraint, so the table is
    // rebuilt from its own current definition (every column added since migration 1 is kept);
    // foreign keys are off while it runs (see below), so no child row cascades.
    () => {
      const row = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'projects'").get() as { sql: string } | undefined
      if (!row || !/\bpath\s+TEXT\s+NOT\s+NULL\s+UNIQUE\b/i.test(row.sql)) return
      const rebuilt = row.sql
        .replace(/^\s*CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["`]?projects["`]?/i, 'CREATE TABLE projects_v43')
        .replace(/\bpath(\s+)TEXT(\s+)NOT(\s+)NULL\s+UNIQUE\b/i, 'path$1TEXT$2NOT$3NULL')
      const columns = (db.prepare('PRAGMA table_info(projects)').all() as Array<{ name: string }>).map((column) => `"${column.name}"`).join(', ')
      db.exec(`
        ${rebuilt};
        INSERT INTO projects_v43 (${columns}) SELECT ${columns} FROM projects;
        DROP TABLE projects;
        ALTER TABLE projects_v43 RENAME TO projects;
        CREATE INDEX IF NOT EXISTS idx_projects_slug ON projects(slug);
        CREATE INDEX IF NOT EXISTS idx_projects_path ON projects(path);
      `)
    },
    // 44: "Integrate locally" can push the repository's integration branch to origin
    // right after it advances (off by default; a failed push keeps the local merge).
    () => {
      const columns = (db.prepare('PRAGMA table_info(project_repositories)').all() as { name: string }[]).map(column => column.name)
      if (!columns.includes('push_after_local_merge')) db.exec('ALTER TABLE project_repositories ADD COLUMN push_after_local_merge INTEGER NOT NULL DEFAULT 0')
    },
    // 45: the person orders their projects (drag in the sidebar, or the MCP). Existing projects
    // keep the order they had (when they were added).
    () => {
      const columns = (db.prepare('PRAGMA table_info(projects)').all() as { name: string }[]).map(column => column.name)
      if (columns.includes('sort_order')) return
      db.exec('ALTER TABLE projects ADD COLUMN sort_order INTEGER')
      const ids = db.prepare('SELECT id FROM projects ORDER BY added_at ASC, rowid ASC').all() as { id: string }[]
      const update = db.prepare('UPDATE projects SET sort_order = ? WHERE id = ?')
      ids.forEach(({ id }, index) => update.run(index, id))
    },
    // 46: favorite missions live with the mission, not in one window's storage: every window,
    // the companion and the MCP read and change the same mark. NULL = not a favorite.
    () => {
      const columns = (db.prepare('PRAGMA table_info(agent_conversations)').all() as { name: string }[]).map(column => column.name)
      if (!columns.includes('favorited_at')) db.exec('ALTER TABLE agent_conversations ADD COLUMN favorited_at TEXT')
    },
    // 47: cost attribution of Core session turns (server/modules/accounting/domain/cost-attribution.ts).
    // A provider-native sub-agent's spend is folded into whichever parent turn settles next, so
    // `agent_invocations` (the provider-reported ledger, unchanged) cannot say what a turn or a helper
    // cost. `agent_turn_costs` keeps each Core turn's reported cost and its split (own share +
    // estimated sub-agent shares, integer micro-dollars that sum exactly to the reported figure);
    // `agent_subagent_costs` the shares per sub-agent (carved estimates, or a delegated sub-agent's
    // own billed usage). Sub-agents meter their usage reports (`metered_*`) until a priced turn
    // settles them (`settled_*`), and record the plan step in progress when they were launched.
    // Rebuildable from the Core journal like the rest of the projection. Column-guarded.
    () => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS agent_turn_costs (
          conversation_id     TEXT NOT NULL REFERENCES agent_conversations(id) ON DELETE CASCADE,
          core_session_id     TEXT NOT NULL,
          turn_id             TEXT NOT NULL,
          seq                 INTEGER NOT NULL,
          origin              TEXT NOT NULL,
          status              TEXT NOT NULL,
          outcome             TEXT NOT NULL,
          provider            TEXT,
          model               TEXT,
          started_at          TEXT NOT NULL,
          completed_at        TEXT NOT NULL,
          reported_micros     INTEGER,
          cost_estimated      INTEGER NOT NULL DEFAULT 0,
          own_micros          INTEGER,
          subagent_micros     INTEGER NOT NULL DEFAULT 0,
          own_ceiling_micros  INTEGER,
          tokens_in           INTEGER,
          tokens_out          INTEGER,
          tokens_cache_read   INTEGER,
          tokens_cache_create INTEGER,
          api_calls           INTEGER,
          context_tokens      INTEGER,
          context_window      INTEGER,
          compacted           INTEGER,
          invocation_id       TEXT,
          PRIMARY KEY (conversation_id, core_session_id, turn_id)
        );
        CREATE INDEX IF NOT EXISTS idx_agent_turn_costs_completed ON agent_turn_costs(conversation_id, completed_at);
        CREATE TABLE IF NOT EXISTS agent_subagent_costs (
          conversation_id TEXT NOT NULL REFERENCES agent_conversations(id) ON DELETE CASCADE,
          core_session_id TEXT NOT NULL,
          subagent_id     TEXT NOT NULL,
          source          TEXT NOT NULL,
          micros          INTEGER,
          estimated       INTEGER NOT NULL,
          tokens          INTEGER,
          calls           INTEGER,
          provider        TEXT,
          model           TEXT,
          at              TEXT NOT NULL,
          PRIMARY KEY (conversation_id, core_session_id, subagent_id, source)
        );
      `)
      const columns = (db.prepare('PRAGMA table_info(agent_subagents)').all() as { name: string }[]).map((c) => c.name)
      const add = (name: string, type: string) => { if (!columns.includes(name)) db.exec(`ALTER TABLE agent_subagents ADD COLUMN ${name} ${type}`) }
      add('metered_tokens', 'INTEGER NOT NULL DEFAULT 0')
      add('metered_calls', 'INTEGER NOT NULL DEFAULT 0')
      add('settled_tokens', 'INTEGER NOT NULL DEFAULT 0')
      add('settled_calls', 'INTEGER NOT NULL DEFAULT 0')
      add('meter_seq', 'INTEGER')
      add('plan_title', 'TEXT')
      add('plan_step', 'TEXT')
    },
    // 48: a mission's own helper-role override (server/modules/agent-roles): "use the mission
    // model for everything" and per-role choices, as JSON. NULL = no override.
    () => {
      const columns = (db.prepare('PRAGMA table_info(agent_conversations)').all() as { name: string }[]).map(column => column.name)
      if (!columns.includes('role_routing')) db.exec('ALTER TABLE agent_conversations ADD COLUMN role_routing TEXT')
    },
    // 49: projection snapshots of Core agent sessions (server/modules/agent-sessions,
    // MissionSessionProjector): the projected state at a committed sequence, so a host
    // (re)start replays only the journal after it. A rebuildable cache: a missing or
    // unusable row only costs the full replay. Table-guarded for migration replay fixtures.
    () => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS agent_session_snapshots (
          conversation_id TEXT NOT NULL REFERENCES agent_conversations(id) ON DELETE CASCADE,
          core_session_id TEXT NOT NULL,
          version INTEGER NOT NULL,
          last_seq INTEGER NOT NULL,
          state_json TEXT NOT NULL,
          updated_at TEXT NOT NULL DEFAULT (datetime('now')),
          PRIMARY KEY (conversation_id, core_session_id)
        );
      `)
    },
    // 50: how full each Core session's context was after its last turn (automatic session
    // renewal, server/modules/missions/runtime/session-renewal.ts), per (conversation, Core
    // session): an Intent session's value is its own and survives the next generation. JSON
    // `ContextUsageSnapshot`; NULL = not measured. Rebuilt with the projection. Column-guarded.
    () => {
      const columns = (db.prepare('PRAGMA table_info(agent_session_cursors)').all() as { name: string }[]).map(column => column.name)
      if (!columns.includes('context_json')) db.exec('ALTER TABLE agent_session_cursors ADD COLUMN context_json TEXT')
    },
    // 51: the cost attribution rebuild from the Core journals (server/modules/accounting/runtime/cost-backfill.ts).
    // `agent_cost_backfill` is its progress marker, one row per checked Core session: `done` (every turn closed up to
    // `checked_seq` has its attribution; later turns are attributed live), `no-journal`, or `failed` (retried at the next
    // start). `agent_turn_cost_rebuilds` flags the turns whose attribution was rebuilt after the fact (their request
    // counts are estimates); written with the turn's row, so an interrupted rebuild is recognised. Table-guarded.
    () => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS agent_cost_backfill (
          conversation_id TEXT NOT NULL REFERENCES agent_conversations(id) ON DELETE CASCADE,
          core_session_id TEXT NOT NULL,
          state           TEXT NOT NULL CHECK (state IN ('done', 'no-journal', 'failed')),
          checked_seq     INTEGER NOT NULL DEFAULT 0,
          rebuilt_turns   INTEGER NOT NULL DEFAULT 0,
          error           TEXT,
          updated_at      TEXT NOT NULL,
          PRIMARY KEY (conversation_id, core_session_id)
        );
        CREATE TABLE IF NOT EXISTS agent_turn_cost_rebuilds (
          conversation_id TEXT NOT NULL REFERENCES agent_conversations(id) ON DELETE CASCADE,
          core_session_id TEXT NOT NULL,
          turn_id         TEXT NOT NULL,
          rebuilt_at      TEXT NOT NULL,
          PRIMARY KEY (conversation_id, core_session_id, turn_id)
        );
      `)
    },
    // 52: consumption by agent (Core contract 5.26; server/modules/accounting/runtime/mission-usage.ts).
    // `agent_turn_costs.all_tokens_*`: every request of the provider process in the turn (main agent,
    // native sub-agents, auxiliary calls), when the provider reports it — Claude only; NULL = not
    // reported. `agent_subagents.consumed_json` / `context_json`: a sub-agent's own cumulative tokens by
    // kind and its own context window (Core `TokenCounts` / `ContextUsage`), NULL until reported. Rebuilt
    // with the projection and the cost rebuild like the rest. Column-guarded.
    () => {
      const turnColumns = (db.prepare('PRAGMA table_info(agent_turn_costs)').all() as { name: string }[]).map(column => column.name)
      for (const name of ['all_tokens_in', 'all_tokens_out', 'all_tokens_cache_read', 'all_tokens_cache_create']) {
        if (!turnColumns.includes(name)) db.exec(`ALTER TABLE agent_turn_costs ADD COLUMN ${name} INTEGER`)
      }
      const subagentColumns = (db.prepare('PRAGMA table_info(agent_subagents)').all() as { name: string }[]).map(column => column.name)
      for (const name of ['consumed_json', 'context_json']) {
        if (!subagentColumns.includes(name)) db.exec(`ALTER TABLE agent_subagents ADD COLUMN ${name} TEXT`)
      }
    },
  ]

  // Migration 43 rebuilds `projects`: with foreign keys on, its DROP would cascade-delete the
  // project's repositories and webhooks. The pragma cannot change inside a transaction, so it is
  // switched off around the run and checked afterwards.
  const rebuildPending = !(db.prepare('SELECT 1 FROM schema_migrations WHERE version = 43').get())
  const foreignKeys = db.pragma('foreign_keys', { simple: true }) === 1
  if (rebuildPending && foreignKeys) db.pragma('foreign_keys = OFF')
  try {
    applyNumberedMigrations(db, migrations)
  } finally {
    if (rebuildPending && foreignKeys) {
      db.pragma('foreign_keys = ON')
      const violations = db.pragma('foreign_key_check') as unknown[]
      if (violations.length) console.warn(`[desktop-db] ${violations.length} foreign key violation(s) after the projects rebuild`)
    }
  }
}

// ─── Public API ───────────────────────────────────────────────────────────────

export function initDesktopDb(dbPath: string = getDesktopDbPath()): DbInstance {
  const dir = path.dirname(dbPath)
  fs.mkdirSync(dir, { recursive: true })
  if (dbPath !== ':memory:') secureDir(dir) // H-13: owner-only ~/.specrails

  // Rebrand compat: pick up a pre-rename hub.sqlite before opening.
  migrateLegacyDbFile(dbPath)

  const db = new Database(dbPath)
  try {
    db.pragma('journal_mode = WAL')
    db.pragma('foreign_keys = ON')
    // Wait up to 5s on a lock instead of throwing SQLITE_BUSY, and cap the WAL.
    db.pragma('busy_timeout = 5000')
    db.pragma('journal_size_limit = 10000000') // ~10 MB

    applyDesktopMigrations(db)

    // H-13: desktop.sqlite stores webhook HMAC secrets in plaintext — restrict it
    // (and its WAL sidecars) to owner read/write.
    if (dbPath !== ':memory:') secureDbFile(dbPath)
  } catch (err) {
    db.close()
    throw err
  }
  return enableStatementCache(db)
}

export function listProjects(db: DbInstance): ProjectRow[] {
  return (db.prepare(
    'SELECT * FROM projects ORDER BY sort_order IS NULL, sort_order ASC, added_at ASC, rowid ASC'
  ).all() as ProjectRowRaw[]).map((r) => mapProjectRow(db, r)!)
}

/**
 * Puts the projects in the order of `ids` (the person's order). Ids it does not
 * name keep their relative order after them; unknown ids are an error, so a
 * stale list never reorders the wrong projects.
 */
export function setProjectOrder(db: DbInstance, ids: readonly string[]): ProjectRow[] {
  const current = listProjects(db).map((project) => project.id)
  const known = new Set(current)
  const unknown = ids.filter((id) => !known.has(id))
  if (unknown.length) throw new Error(`Unknown project: ${unknown.join(', ')}`)
  if (new Set(ids).size !== ids.length) throw new Error('A project appears twice in the order')
  const named = new Set(ids)
  const order = [...ids, ...current.filter((id) => !named.has(id))]
  const update = db.prepare('UPDATE projects SET sort_order = ? WHERE id = ?')
  db.transaction(() => { order.forEach((id, index) => update.run(index, id)) })()
  return listProjects(db)
}

export function getProject(db: DbInstance, id: string): ProjectRow | undefined {
  return mapProjectRow(db, db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as ProjectRowRaw | undefined)
}

export function getProjectBySlug(db: DbInstance, slug: string): ProjectRow | undefined {
  return mapProjectRow(db, db.prepare('SELECT * FROM projects WHERE slug = ?').get(slug) as ProjectRowRaw | undefined)
}

export function getProjectByPath(db: DbInstance, projectPath: string): ProjectRow | undefined {
  return mapProjectRow(db, db.prepare('SELECT * FROM projects WHERE path = ?').get(projectPath) as ProjectRowRaw | undefined)
}

export function addProject(
  db: DbInstance,
  project: {
    id: string
    slug: string
    name: string
    path: string
    provider?: CliProvider
    providers?: CliProvider[]
    repositories?: ProjectRepositoryInput[]
    workspacePaths?: string[]
  }
): ProjectRow {
  const dbPath = getProjectDbPath(project.slug)
  const providers =
    project.providers && project.providers.length > 0
      ? project.providers
      : [project.provider ?? 'claude']
  // Primary provider = explicit override, else the first selected provider.
  const provider = project.provider ?? providers[0]
  // Low-level callers may register unavailable legacy roots. HTTP validates all
  // roots first; membership and project rows are still committed atomically here.
  // Several repositories: the primary is named after its own folder (as its siblings are), not
  // after the project, so logs and repository lists say which repository is which.
  const primaryName = project.repositories?.length ? path.basename(project.path) : project.name
  const roots = [inspectRepositoryPath({ path: project.path, name: primaryName, workspacePaths: project.workspacePaths }, project.workspacePaths !== undefined), ...(project.repositories ?? []).map((input) => inspectRepositoryPath(input))]
  assertDistinctRepositories(roots)
  db.transaction(() => {
    db.prepare(`
      INSERT INTO projects (id, slug, name, path, db_path, provider, providers, sort_order)
      VALUES (?, ?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(sort_order) + 1, 0) FROM projects))
    `).run(project.id, project.slug, project.name, project.path, dbPath, provider, JSON.stringify(providers))
    const insert = db.prepare(`INSERT INTO project_repositories (id, project_id, name, path, canonical_key, git_identity, is_primary, kind, integration_branch, workspace_path, workspace_paths) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    roots.forEach((root, index) => insert.run(index === 0 ? `primary-${project.id}` : randomUUID(), project.id, root.name ?? path.basename(root.path), index === 0 ? project.path : root.path, root.canonicalKey, root.gitIdentity, index === 0 ? 1 : 0, root.kind, root.integrationBranch ?? null, root.workspacePath ?? null, root.workspacePaths ? JSON.stringify(root.workspacePaths) : null))
  })()
  return getProject(db, project.id) as ProjectRow
}

interface ProjectRepositoryRaw {
  id: string; project_id: string; name: string; path: string; is_primary: number
  kind: 'git' | 'folder'; integration_branch: string | null; added_at: string; workspace_path: string | null; workspace_paths: string | null
  push_after_local_merge?: number | null
}

export function listProjectRepositories(db: DbInstance, projectId: string): ProjectRepository[] {
  return (db.prepare('SELECT * FROM project_repositories WHERE project_id = ? ORDER BY is_primary DESC, added_at, rowid').all(projectId) as ProjectRepositoryRaw[]).map((row) => ({
    id: row.id, projectId: row.project_id, name: row.name, path: row.path,
    isPrimary: row.is_primary === 1, kind: row.kind, integrationBranch: row.integration_branch,
    pushAfterLocalMerge: row.push_after_local_merge === 1,
    addedAt: row.added_at, available: repositoryAvailable(row.path) && (row.workspace_paths ? (JSON.parse(row.workspace_paths) as string[]).every(repositoryAvailable) : repositoryAvailable(row.workspace_path ?? row.path)),
    ...(row.workspace_path ? { workspacePath: row.workspace_path } : {}),
    ...(row.workspace_paths ? { workspacePaths: JSON.parse(row.workspace_paths) as string[] } : {}),
  }))
}

export function addProjectRepository(db: DbInstance, projectId: string, input: ProjectRepositoryInput): ProjectRepository {
  if (!getProject(db, projectId)) throw new RepositoryValidationError('Project not found', 'project_not_found', 404)
  const root = inspectRepositoryPath(input)
  const existing = listProjectRepositories(db, projectId).map((repo) => inspectRepositoryPath(repo, false))
  assertDistinctRepositories([...existing, root])
  const id = randomUUID()
  db.prepare(`INSERT INTO project_repositories (id, project_id, name, path, canonical_key, git_identity, kind, integration_branch, workspace_path, workspace_paths) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, projectId, root.name ?? path.basename(root.path), root.path, root.canonicalKey, root.gitIdentity, root.kind, root.integrationBranch ?? null, root.workspacePath ?? null, root.workspacePaths ? JSON.stringify(root.workspacePaths) : null)
  return listProjectRepositories(db, projectId).find((repo) => repo.id === id)!
}

export function updateProjectRepository(db: DbInstance, projectId: string, repositoryId: string, input: Partial<ProjectRepositoryInput>): ProjectRepository {
  const repositories = listProjectRepositories(db, projectId)
  const current = repositories.find((repo) => repo.id === repositoryId)
  if (!current) throw new RepositoryValidationError('Repository does not belong to this project', 'repository_not_found', 404)
  if (current.isPrimary && input.path !== undefined) throw new RepositoryValidationError('The primary project path cannot be relocated here', 'primary_repository_protected', 409)
  const next = { ...current, ...input,
    ...(input.workspacePaths !== undefined && input.workspacePath === undefined ? { workspacePath: null } : {}),
    ...(input.workspacePath !== undefined && input.workspacePaths === undefined ? { workspacePaths: null } : {}),
  }
  const root = inspectRepositoryPath(next, input.path !== undefined || input.workspacePath !== undefined || input.workspacePaths !== undefined)
  if (input.path === undefined && !repositoryAvailable(current.path)) {
    root.kind = current.kind
    root.gitIdentity = (db.prepare('SELECT git_identity FROM project_repositories WHERE id = ?').get(repositoryId) as { git_identity: string | null }).git_identity
  }
  assertDistinctRepositories([...repositories.filter((repo) => repo.id !== repositoryId).map((repo) => inspectRepositoryPath(repo, false)), root])
  if (input.pushAfterLocalMerge !== undefined && typeof input.pushAfterLocalMerge !== 'boolean') throw new RepositoryValidationError('pushAfterLocalMerge must be true or false')
  const pushAfterLocalMerge = input.pushAfterLocalMerge ?? current.pushAfterLocalMerge ?? false
  db.prepare('UPDATE project_repositories SET name = ?, path = ?, canonical_key = ?, git_identity = ?, kind = ?, integration_branch = ?, workspace_path = ?, workspace_paths = ?, push_after_local_merge = ? WHERE project_id = ? AND id = ?')
    .run(root.name ?? current.name, input.path === undefined ? current.path : root.path, root.canonicalKey, root.gitIdentity, root.kind, root.integrationBranch ?? null, root.workspacePath ?? null, root.workspacePaths ? JSON.stringify(root.workspacePaths) : null, pushAfterLocalMerge ? 1 : 0, projectId, repositoryId)
  return listProjectRepositories(db, projectId).find((repo) => repo.id === repositoryId)!
}

/** Removes the association only. Operational reference guards belong to ProjectRegistry. */
export function removeProjectRepository(db: DbInstance, projectId: string, repositoryId: string): void {
  const current = listProjectRepositories(db, projectId).find((repo) => repo.id === repositoryId)
  if (!current) throw new RepositoryValidationError('Repository does not belong to this project', 'repository_not_found', 404)
  if (current.isPrimary) throw new RepositoryValidationError('The primary repository cannot be removed', 'primary_repository_protected', 409)
  db.prepare('DELETE FROM project_repositories WHERE project_id = ? AND id = ?').run(projectId, repositoryId)
}

export function removeProject(db: DbInstance, id: string): void {
  db.prepare('DELETE FROM projects WHERE id = ?').run(id)
  // No FK on agent_conversations.pinned_project_id — unpin so orphaned agent
  // conversations fold into Home instead of dangling on a dead project id.
  db.prepare('UPDATE agent_conversations SET pinned_project_id = NULL WHERE pinned_project_id = ?').run(id)
}

export function touchProject(db: DbInstance, id: string): void {
  db.prepare(
    "UPDATE projects SET last_seen_at = datetime('now') WHERE id = ?"
  ).run(id)
}

/** Specrails continues a failed run once by itself when the cause is known and fixable (default on). */
export const AUTO_CONTINUE_RUNS_KEY = 'auto_continue_runs'
export function getAutoContinueRuns(db: DbInstance): boolean {
  return getDesktopSetting(db, AUTO_CONTINUE_RUNS_KEY) !== 'false'
}

/** A run held on the DAILY budget resumes by itself when the day resets (default on). */
export const RESUME_ON_DAILY_RESET_KEY = 'resume_runs_on_daily_reset'
export function getResumeOnDailyReset(db: DbInstance): boolean {
  return getDesktopSetting(db, RESUME_ON_DAILY_RESET_KEY) !== 'false'
}

/**
 * Mission agents may save or delete app flows (Tapflow) in a project's checkout outside an Intent (default
 * off): such a file lands uncommitted on the checked-out branch, outside any delivery. Inside an active Intent
 * flows are always allowed (its worktree, delivered with it).
 */
export const MOBILE_FLOWS_OUTSIDE_INTENT_KEY = 'mobile_flows_outside_intent'
export function getMobileFlowsOutsideIntent(db: DbInstance): boolean {
  return getDesktopSetting(db, MOBILE_FLOWS_OUTSIDE_INTENT_KEY) === 'true'
}

/**
 * The person's own instructions for the mission agent (Settings → Specrails Agents), appended after the
 * operator core on every mission turn. Trimmed; empty = unset (the prompt stays byte-identical).
 */
export const MISSION_AGENT_INSTRUCTIONS_KEY = 'mission_agent_instructions'
export const MISSION_AGENT_INSTRUCTIONS_MAX = 8000

export function getMissionAgentInstructions(db: DbInstance): string {
  return (getDesktopSetting(db, MISSION_AGENT_INSTRUCTIONS_KEY) ?? '').trim()
}

/** The stored form of the instructions; throws on a non-string or over-long value. */
export function normalizeMissionAgentInstructions(value: unknown): string {
  if (typeof value !== 'string') throw new Error('missionAgentInstructions must be a string')
  const text = value.replace(/\r\n?/g, '\n').trim()
  if (text.length > MISSION_AGENT_INSTRUCTIONS_MAX) throw new Error(`missionAgentInstructions must be at most ${MISSION_AGENT_INSTRUCTIONS_MAX} characters`)
  return text
}

/** An empty value removes the setting. */
export function setMissionAgentInstructions(db: DbInstance, value: unknown): void {
  const text = normalizeMissionAgentInstructions(value)
  if (text) setDesktopSetting(db, MISSION_AGENT_INSTRUCTIONS_KEY, text)
  else db.prepare('DELETE FROM desktop_settings WHERE key = ?').run(MISSION_AGENT_INSTRUCTIONS_KEY)
}

/** Agents may find and clone public GitHub repositories of other owners (default off). See server/modules/repository-access. */
export const AGENT_PUBLIC_GITHUB_REPOS_KEY = 'agent_public_github_repos'
export function getAgentPublicGithubRepos(db: DbInstance): boolean {
  return getDesktopSetting(db, AGENT_PUBLIC_GITHUB_REPOS_KEY) === 'true'
}

/** Where agent-proposed clones go by default: `<clone root>/<repository name>` (default `<home>/repos`). */
export const AGENT_CLONE_ROOT_KEY = 'agent_clone_root'
export function defaultAgentCloneRoot(): string {
  return path.join(process.env.SPECRAILS_REGISTRY_HOME || os.homedir(), 'repos')
}
export function getAgentCloneRoot(db: DbInstance): string {
  const stored = getDesktopSetting(db, AGENT_CLONE_ROOT_KEY)
  return stored && path.isAbsolute(stored) ? stored : defaultAgentCloneRoot()
}
/** The stored clone root: an absolute path (a leading `~/` expands to home), or null (empty = default). Throws otherwise. */
export function normalizeAgentCloneRoot(value: unknown): string | null {
  if (typeof value !== 'string') throw new Error('agentCloneRoot must be a string')
  let text = value.trim()
  if (!text) return null
  if (text === '~' || text.startsWith('~/')) text = path.join(os.homedir(), text.slice(1))
  if (!path.isAbsolute(text)) throw new Error('agentCloneRoot must be an absolute folder path')
  return path.resolve(text)
}

export function setAgentCloneRoot(db: DbInstance, value: unknown): void {
  const root = normalizeAgentCloneRoot(value)
  if (root) setDesktopSetting(db, AGENT_CLONE_ROOT_KEY, root)
  else db.prepare('DELETE FROM desktop_settings WHERE key = ?').run(AGENT_CLONE_ROOT_KEY)
}

/** App-global "Allow sub-agents" for missions without a project (default on; only an explicit opt-out disables it). */
export const GLOBAL_ALLOW_SUBAGENTS_KEY = 'agent_allow_subagents'

export function getGlobalAllowSubagents(db: DbInstance): boolean {
  return getDesktopSetting(db, GLOBAL_ALLOW_SUBAGENTS_KEY) !== 'false'
}

/** App-wide "Run sub-agents with" for missions without a project; null = the mission agent's provider. */
export const GLOBAL_SUBAGENT_RUNTIME_KEY = 'agent_subagent_runtime'

export function getGlobalSubagentRuntime(db: DbInstance): SubagentRuntimeSetting | null {
  const raw = getDesktopSetting(db, GLOBAL_SUBAGENT_RUNTIME_KEY)
  if (!raw) return null
  try { return parseSubagentRuntimeSetting(JSON.parse(raw)) } catch { return null }
}

export function setGlobalSubagentRuntime(db: DbInstance, value: SubagentRuntimeSetting | null): void {
  if (value === null) db.prepare('DELETE FROM desktop_settings WHERE key = ?').run(GLOBAL_SUBAGENT_RUNTIME_KEY)
  else setDesktopSetting(db, GLOBAL_SUBAGENT_RUNTIME_KEY, JSON.stringify(value))
}

/**
 * App-wide helper-role routing (server/modules/agent-roles): `inherit` (default, today's
 * behaviour: every helper runs on the mission's model) or `tiered` (cheaper tiers of the
 * mission's own provider for the verifier and the runner).
 */
export const AGENT_ROLE_ROUTING_KEY = 'agent_role_routing'

export function getRoleRouting(db: DbInstance): RoleRouting {
  return readRoleRouting(getDesktopSetting(db, AGENT_ROLE_ROUTING_KEY))
}

export function setRoleRouting(db: DbInstance, value: RoleRouting): void {
  if (value === DEFAULT_ROLE_ROUTING) db.prepare('DELETE FROM desktop_settings WHERE key = ?').run(AGENT_ROLE_ROUTING_KEY)
  else setDesktopSetting(db, AGENT_ROLE_ROUTING_KEY, value)
}

/**
 * App-wide automatic session renewal (server/modules/agent-sessions/domain/renewal-policy.ts):
 * only what the person changed over the defaults (Intent: renew at a plan-step boundary past
 * 60% of the window or 200k tokens). No row = the defaults. A project can override it.
 */
export const SESSION_RENEWAL_KEY = 'session_renewal'

export function getSessionRenewal(db: DbInstance): SessionRenewalOverride | null {
  return readSessionRenewalSetting(getDesktopSetting(db, SESSION_RENEWAL_KEY))
}

export function setSessionRenewal(db: DbInstance, value: SessionRenewalOverride | null): void {
  if (!value || Object.keys(value).length === 0) db.prepare('DELETE FROM desktop_settings WHERE key = ?').run(SESSION_RENEWAL_KEY)
  else setDesktopSetting(db, SESSION_RENEWAL_KEY, JSON.stringify(value))
}

/** App-global release channel for Desktop and Core updates (default `latest`). */
export const UPDATE_CHANNEL_KEY = 'update_channel'

export function getUpdateChannel(db: DbInstance): UpdateChannel {
  return parseUpdateChannel(getDesktopSetting(db, UPDATE_CHANNEL_KEY))
}

export function setUpdateChannel(db: DbInstance, channel: UpdateChannel): void {
  if (!isUpdateChannel(channel)) throw new Error('updateChannel must be "latest" or "stable"')
  setDesktopSetting(db, UPDATE_CHANNEL_KEY, channel)
}

/** Keep Core on the newest compatible version automatically (default on). */
export const CORE_AUTO_UPDATE_KEY = 'core_auto_update'

export function getCoreAutoUpdate(db: DbInstance): boolean {
  return getDesktopSetting(db, CORE_AUTO_UPDATE_KEY) !== 'false'
}

export function setCoreAutoUpdate(db: DbInstance, enabled: boolean): void {
  setDesktopSetting(db, CORE_AUTO_UPDATE_KEY, enabled ? 'true' : 'false')
}

export function getDesktopSetting(db: DbInstance, key: string): string | undefined {
  const row = db.prepare('SELECT value FROM desktop_settings WHERE key = ?').get(key) as { value: string } | undefined
  return row?.value
}

export function setDesktopSetting(db: DbInstance, key: string, value: string): void {
  db.prepare(
    'INSERT OR REPLACE INTO desktop_settings (key, value) VALUES (?, ?)'
  ).run(key, value)
}

// ─── Setup session persistence ────────────────────────────────────────────────

export function setProjectSetupSession(db: DbInstance, projectId: string, sessionId: string): void {
  setDesktopSetting(db, `setup_session:${projectId}`, sessionId)
}

export function getProjectSetupSession(db: DbInstance, projectId: string): string | undefined {
  return getDesktopSetting(db, `setup_session:${projectId}`)
}

export function clearProjectSetupSession(db: DbInstance, projectId: string): void {
  db.prepare('DELETE FROM desktop_settings WHERE key = ?').run(`setup_session:${projectId}`)
}

// ─── Agent-chat invocations (cost accounting, HIGH-3) ───────────────────────────

export type AgentInvocationStatus = 'success' | 'failed' | 'aborted'
/** `agent-chat` = a mission turn; `flow` = an Intent session turn (its own Core session in the Intent worktree);
 *  `side-question` = an "Ask about this" side question about a mission selection (counted under Missions);
 *  `session-summary` = the summary written when a mission starts a fresh provider session (counted under Missions);
 *  `mission-title` = the short AI call that names a new mission (counted under Missions; not a turn, so cost
 *  attribution and per-turn forecasts leave it out). Older ledgers recorded it as `agent-chat`.
 *  `spec-reader` and `spec-review` = the models Specrails calls for a Spec (the fresh reader of its Intent, the
 *  reviewer of its work), under the Spec's conversation when it has one; not turns either. */
export type AgentInvocationSurface = 'agent-chat' | 'flow' | 'side-question' | 'session-summary' | 'mission-title' | 'spec-reader' | 'spec-review'

/** One agent-chat turn's billable accounting. App-global — `project_id` is the
 *  pinned project id when the turn ran project-scoped, else NULL (Home). Cost is
 *  native when the provider reports it, else estimated (from the pricing table);
 *  `total_cost_usd_estimated` flags which. */
export interface AgentInvocationInput {
  id: string
  /** Null: a Spec defined without a mission. */
  conversation_id: string | null
  project_id?: string | null
  provider: string
  /** Default `agent-chat`. */
  surface?: AgentInvocationSurface
  model?: string | null
  status: AgentInvocationStatus
  started_at: string
  finished_at?: string | null
  duration_ms?: number | null
  duration_api_ms?: number | null
  tokens_in?: number | null
  tokens_out?: number | null
  tokens_cache_read?: number | null
  tokens_cache_create?: number | null
  total_cost_usd?: number | null
  total_cost_usd_estimated?: boolean
  num_turns?: number | null
  session_id?: string | null
  /** Who started the turn: the user, Core after sub-agents finished, or a policy handoff. */
  origin?: 'user' | 'subagent' | 'system'
}

export interface AgentInvocationRow {
  id: string
  conversation_id: string | null
  project_id: string | null
  provider: string | null
  surface: string
  model: string | null
  status: AgentInvocationStatus
  started_at: string
  finished_at: string | null
  duration_ms: number | null
  duration_api_ms: number | null
  tokens_in: number | null
  tokens_out: number | null
  tokens_cache_read: number | null
  tokens_cache_create: number | null
  total_cost_usd: number | null
  total_cost_usd_estimated: number
  num_turns: number | null
  session_id: string | null
  created_at: string
}

export function recordAgentInvocation(db: DbInstance, input: AgentInvocationInput): void {
  db.prepare(`
    INSERT INTO agent_invocations (
      id, conversation_id, project_id, provider, surface, model, status,
      started_at, finished_at, duration_ms, duration_api_ms,
      tokens_in, tokens_out, tokens_cache_read, tokens_cache_create,
      total_cost_usd, total_cost_usd_estimated, num_turns, session_id, origin
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    input.id,
    input.conversation_id,
    input.project_id ?? null,
    input.provider,
    input.surface ?? 'agent-chat',
    input.model ?? null,
    input.status,
    input.started_at,
    input.finished_at ?? null,
    input.duration_ms ?? null,
    input.duration_api_ms ?? null,
    input.tokens_in ?? null,
    input.tokens_out ?? null,
    input.tokens_cache_read ?? null,
    input.tokens_cache_create ?? null,
    input.total_cost_usd ?? null,
    input.total_cost_usd_estimated ? 1 : 0,
    input.num_turns ?? null,
    input.session_id ?? null,
    input.origin ?? 'user',
  )
}

/**
 * Sum of all agent-chat turn costs, optionally since an ISO instant (inclusive).
 * Read helper for the analytics package so app-level surfaces (HOME, StatusBar,
 * exports) can include the previously-invisible orchestration spend. NULL costs
 * (a spawn-fail / no-usage turn) contribute 0.
 */
export function sumAgentInvocationsCost(db: DbInstance, sinceIso?: string): number {
  const row = (sinceIso
    ? db.prepare(
        'SELECT COALESCE(SUM(total_cost_usd), 0) AS total FROM agent_invocations WHERE started_at >= ?'
      ).get(sinceIso)
    : db.prepare('SELECT COALESCE(SUM(total_cost_usd), 0) AS total FROM agent_invocations').get()
  ) as { total: number }
  return row.total
}

// ─── Agent CRUD ───────────────────────────────────────────────────────────────

export function listAgents(db: DbInstance): AgentRow[] {
  return db.prepare('SELECT * FROM agents ORDER BY created_at ASC').all() as AgentRow[]
}

export function getAgent(db: DbInstance, id: string): AgentRow | undefined {
  return db.prepare('SELECT * FROM agents WHERE id = ?').get(id) as AgentRow | undefined
}

export function getAgentBySlug(db: DbInstance, slug: string): AgentRow | undefined {
  return db.prepare('SELECT * FROM agents WHERE slug = ?').get(slug) as AgentRow | undefined
}

export function addAgent(
  db: DbInstance,
  agent: { id: string; slug: string; name: string; role?: string; config?: string }
): AgentRow {
  db.prepare(`
    INSERT INTO agents (id, slug, name, role, config)
    VALUES (?, ?, ?, ?, ?)
  `).run(agent.id, agent.slug, agent.name, agent.role ?? null, agent.config ?? null)
  return db.prepare('SELECT * FROM agents WHERE id = ?').get(agent.id) as AgentRow
}

// B72: column names are interpolated into the SET clause below. TS restricts the
// keys at compile time, but a runtime caller passing an attacker-influenced
// object would otherwise inject SQL via the key. Gate on an explicit allow-list.
const UPDATABLE_AGENT_COLUMNS = new Set<string>([
  'name', 'role', 'status', 'current_job_id', 'last_heartbeat_at', 'config',
])

export function updateAgent(
  db: DbInstance,
  id: string,
  updates: Partial<Pick<AgentRow, 'name' | 'role' | 'status' | 'current_job_id' | 'last_heartbeat_at' | 'config'>>
): AgentRow | undefined {
  const fields = (Object.keys(updates) as (keyof typeof updates)[])
    .filter((f) => UPDATABLE_AGENT_COLUMNS.has(f as string))
  if (fields.length === 0) return getAgent(db, id)

  const setClauses = fields.map((f) => `${f} = ?`).join(', ')
  const values = fields.map((f) => updates[f] ?? null)
  db.prepare(`UPDATE agents SET ${setClauses} WHERE id = ?`).run(...values, id)
  return db.prepare('SELECT * FROM agents WHERE id = ?').get(id) as AgentRow | undefined
}

export function findAgentByCurrentJobId(db: DbInstance, jobId: string): AgentRow | undefined {
  return db.prepare('SELECT * FROM agents WHERE current_job_id = ?').get(jobId) as AgentRow | undefined
}

export function clearAgentJob(db: DbInstance, jobId: string): void {
  db.prepare(
    "UPDATE agents SET status = 'idle', current_job_id = NULL WHERE current_job_id = ? AND status != 'idle'"
  ).run(jobId)
}

// ─── Webhook CRUD ─────────────────────────────────────────────────────────────

export type WebhookEvent = 'job.completed' | 'job.failed' | 'job.canceled' | 'daily_budget_exceeded' | 'desktop_daily_budget_exceeded'

export interface WebhookRow {
  id: string
  project_id: string | null
  url: string
  secret: string
  events: string // JSON array of WebhookEvent
  enabled: number // 1 = enabled, 0 = disabled
  created_at: string
  updated_at: string
}

export function listWebhooks(db: DbInstance): WebhookRow[] {
  return db.prepare('SELECT * FROM webhooks ORDER BY created_at ASC').all() as WebhookRow[]
}

export function listWebhooksForProject(db: DbInstance, projectId: string): WebhookRow[] {
  return db.prepare(
    'SELECT * FROM webhooks WHERE enabled = 1 AND (project_id IS NULL OR project_id = ?) ORDER BY created_at ASC'
  ).all(projectId) as WebhookRow[]
}

export function getWebhook(db: DbInstance, id: string): WebhookRow | undefined {
  return db.prepare('SELECT * FROM webhooks WHERE id = ?').get(id) as WebhookRow | undefined
}

export function addWebhook(
  db: DbInstance,
  webhook: { id: string; projectId: string | null; url: string; secret?: string; events?: WebhookEvent[] }
): WebhookRow {
  const events = JSON.stringify(webhook.events ?? ['job.completed', 'job.failed'])
  db.prepare(`
    INSERT INTO webhooks (id, project_id, url, secret, events)
    VALUES (?, ?, ?, ?, ?)
  `).run(webhook.id, webhook.projectId ?? null, webhook.url, webhook.secret ?? '', events)
  return db.prepare('SELECT * FROM webhooks WHERE id = ?').get(webhook.id) as WebhookRow
}

export function updateWebhook(
  db: DbInstance,
  id: string,
  updates: { url?: string; secret?: string; events?: WebhookEvent[]; enabled?: boolean }
): WebhookRow | undefined {
  const fields: string[] = []
  const values: unknown[] = []
  if (updates.url !== undefined) { fields.push('url = ?'); values.push(updates.url) }
  if (updates.secret !== undefined) { fields.push('secret = ?'); values.push(updates.secret) }
  if (updates.events !== undefined) { fields.push('events = ?'); values.push(JSON.stringify(updates.events)) }
  if (updates.enabled !== undefined) { fields.push('enabled = ?'); values.push(updates.enabled ? 1 : 0) }
  if (fields.length === 0) return getWebhook(db, id)
  fields.push("updated_at = datetime('now')")
  db.prepare(`UPDATE webhooks SET ${fields.join(', ')} WHERE id = ?`).run(...values, id)
  return db.prepare('SELECT * FROM webhooks WHERE id = ?').get(id) as WebhookRow | undefined
}

export function removeWebhook(db: DbInstance, id: string): void {
  db.prepare('DELETE FROM webhooks WHERE id = ?').run(id)
}

/**
 * Real usage of a conversation's Intent turns in a time window (Intent bar).
 * `costUsd` sums ONLY provider-billed cost; turns whose cost was estimated (or
 * unknown) are counted in `unpricedTurns` and never added. Tokens are the
 * provider-reported counts.
 */
export function sumFlowInvocations(db: DbInstance, input: { conversationId: string; from: string; to: string | null }): {
  costUsd: number
  turns: number
  unpricedTurns: number
  tokensIn: number
  tokensOut: number
  byProvider: FlowProviderUsage[]
} {
  const row = db.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN total_cost_usd_estimated = 0 AND total_cost_usd IS NOT NULL THEN total_cost_usd ELSE 0 END), 0) AS costUsd,
      COUNT(*) AS turns,
      COALESCE(SUM(CASE WHEN total_cost_usd_estimated = 1 OR total_cost_usd IS NULL THEN 1 ELSE 0 END), 0) AS unpricedTurns,
      COALESCE(SUM(tokens_in), 0) AS tokensIn,
      COALESCE(SUM(tokens_out), 0) AS tokensOut
    FROM agent_invocations
    WHERE conversation_id = ? AND surface = 'flow' AND started_at >= ? AND (? IS NULL OR started_at <= ?)
  `).get(input.conversationId, input.from, input.to, input.to) as { costUsd: number; turns: number; unpricedTurns: number; tokensIn: number; tokensOut: number }
  // Per provider, so the caller can tell plan-included turns (a subscription:
  // no marginal cost) from API-billed ones. `estimatedUsd` is our list-price
  // estimate of the unpriced turns, never summed into `costUsd`.
  const byProvider = db.prepare(`
    SELECT
      COALESCE(provider, 'unknown') AS provider,
      COUNT(*) AS turns,
      COALESCE(SUM(CASE WHEN total_cost_usd_estimated = 0 AND total_cost_usd IS NOT NULL THEN total_cost_usd ELSE 0 END), 0) AS costUsd,
      COALESCE(SUM(CASE WHEN total_cost_usd_estimated = 1 AND total_cost_usd IS NOT NULL THEN total_cost_usd ELSE 0 END), 0) AS estimatedUsd,
      COALESCE(SUM(CASE WHEN total_cost_usd_estimated = 1 OR total_cost_usd IS NULL THEN 1 ELSE 0 END), 0) AS unpricedTurns
    FROM agent_invocations
    WHERE conversation_id = ? AND surface = 'flow' AND started_at >= ? AND (? IS NULL OR started_at <= ?)
    GROUP BY COALESCE(provider, 'unknown')
    ORDER BY provider
  `).all(input.conversationId, input.from, input.to, input.to) as FlowProviderUsage[]
  return { ...row, byProvider }
}

/** One provider's share of an Intent's turns (see `sumFlowInvocations`). */
export interface FlowProviderUsage {
  provider: string
  turns: number
  /** Provider-billed (reported) cost. */
  costUsd: number
  /** Our estimate for the turns the provider did not price. */
  estimatedUsd: number
  unpricedTurns: number
}
