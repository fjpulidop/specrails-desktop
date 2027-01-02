import type { DbInstance } from './types'
import { applyNumberedMigrations } from '../util/sqlite-migrations'
import { attributeProgrammaticUsage, migrateMultiRepoExecution } from './migration-helpers'
import { migrateRepositoryProvenance } from '../project-repository-provenance'
import { migrateFileStoryMetadata } from '../modules/code/runtime/file-story'
import { createJobSearchSchema, rebuildJobSearchIndex } from './job-search'
import { estimateCostUsd } from '../modules/accounting/runtime/pricing'
import { distributeIntByWeight, distributeIntEvenly } from '../util/distribute-int'

// ─── Migrations ──────────────────────────────────────────────────────────────

type Migration = (db: DbInstance) => void

interface ProgrammaticLedgerRow {
  id: string; project_id: string; surface_ref_id: string | null; ticket_id: number | null; status: string
  started_at: string; finished_at: string | null; duration_ms: number | null; tokens_in: number | null; tokens_out: number | null
  total_cost_usd: number | null; total_cost_usd_estimated: number; session_id: string | null; created_at: string; loop_run_id: string
}

/**
 * Migration 95: Core v1 programmatic runs were recorded as ONE row per
 * invocation with provider 'agent-runtime' / model 'per-role'. Re-attribute a
 * row set to its real phases and engines ONLY when the stored Core events prove
 * it: the run holds exactly one such invocation (so every Core event of the run
 * is that invocation's), its settled step attempts name one provider each and
 * their usage reconciles with the stored totals (attributeProgrammaticUsage).
 * Anything else — several invocations in one run, mixed providers inside an
 * attempt, recordings without role-context events, figures that disagree —
 * stays as it was. Totals are unchanged by construction. The deterministic
 * completion check's $0 rows are removed: no provider was called.
 */
function reattributeCoreV1Invocations(db: DbInstance): void {
  db.prepare(`DELETE FROM ai_invocations WHERE provider = 'agent-runtime' AND model = 'deterministic-verification'
    AND COALESCE(total_cost_usd, 0) = 0 AND COALESCE(tokens_in, 0) = 0 AND COALESCE(tokens_out, 0) = 0`).run()
  const rows = db.prepare(`SELECT id, project_id, surface_ref_id, ticket_id, status, started_at, finished_at, duration_ms,
      tokens_in, tokens_out, total_cost_usd, total_cost_usd_estimated, session_id, created_at, loop_run_id
    FROM ai_invocations WHERE surface = 'loop' AND provider = 'agent-runtime' AND model = 'per-role' AND loop_run_id IS NOT NULL
    ORDER BY loop_run_id, id`).all() as ProgrammaticLedgerRow[]
  const byRun = new Map<string, Map<string, ProgrammaticLedgerRow[]>>()
  for (const row of rows) {
    const base = row.id.replace(/:t\d+$/, '')
    const groups = byRun.get(row.loop_run_id) ?? new Map<string, ProgrammaticLedgerRow[]>()
    groups.set(base, [...(groups.get(base) ?? []), row])
    byRun.set(row.loop_run_id, groups)
  }
  const events = db.prepare(`SELECT payload FROM events WHERE job_id = ? AND source = 'stdout'
    AND event_type IN ('workflow-event', 'runtime-efficiency-event') ORDER BY seq`)
  const remove = db.prepare('DELETE FROM ai_invocations WHERE id = ?')
  const insert = db.prepare(`INSERT INTO ai_invocations (
      id, project_id, provider, surface, surface_ref_id, ticket_id, model, status, started_at, finished_at,
      duration_ms, tokens_in, tokens_out, total_cost_usd, total_cost_usd_estimated, session_id, created_at, loop_run_id
    ) VALUES (?, ?, ?, 'loop', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
  for (const [runId, groups] of byRun) {
    if (groups.size !== 1) continue
    const [[base, group]] = [...groups]
    const sum = (key: 'tokens_in' | 'tokens_out' | 'total_cost_usd' | 'duration_ms'): number | undefined =>
      group.some((row) => row[key] === null) ? undefined : group.reduce((acc, row) => acc + (row[key] as number), 0)
    const shares = attributeProgrammaticUsage(
      (events.all(runId) as Array<{ payload: string }>).map((row) => row.payload),
      { cost: sum('total_cost_usd'), tokensIn: sum('tokens_in'), tokensOut: sum('tokens_out') },
    )
    if (!shares) continue
    const first = group[0]
    const tickets = group.map((row) => row.ticket_id)
    const refBase = (first.surface_ref_id ?? '').replace(/:t\d+$/, '')
    const totalDuration = sum('duration_ms')
    const weights = shares.map((share) => share.durationMs ?? (share.tokensIn ?? 0) + (share.tokensOut ?? 0))
    const durations = distributeIntByWeight(totalDuration === undefined ? undefined : Math.round(totalDuration), weights)
    for (const row of group) remove.run(row.id)
    shares.forEach((share, shareIndex) => {
      const inTokens = distributeIntEvenly(share.tokensIn, tickets.length)
      const outTokens = distributeIntEvenly(share.tokensOut, tickets.length)
      const duration = distributeIntEvenly(durations[shareIndex], tickets.length)
      tickets.forEach((ticketId, index) => {
        const suffix = ticketId == null || tickets.length === 1 ? '' : `:t${ticketId}`
        insert.run(
          `core-v1:${base}:${shareIndex}${suffix}`, first.project_id, share.provider,
          `${refBase}${share.stepId ? `:${share.stepId}` : ''}${suffix}`, ticketId, share.model, first.status,
          first.started_at, first.finished_at, duration[index] ?? null, inTokens[index] ?? null, outTokens[index] ?? null,
          share.cost === undefined ? null : share.cost / tickets.length, share.cost === undefined ? 1 : 0,
          first.session_id, first.created_at, runId,
        )
      })
    })
  }
}

/** Backfill only terminal Safe-PR rows whose ticket ownership is unambiguous.
 * Eligibility is intentionally deferred to the outbox drainer, which freezes
 * only candidates still parked at on_review in the external ticket JSON. */
function backfillTerminalRailPrTicketEffects(db: DbInstance): void {
  const terminalRows = db.prepare(`
    SELECT id, ticket_ids, run_ids, decision, is_continuation,
           supersedes_delivery_id, pr_url
      FROM rail_pr_deliveries
     WHERE decision = 'merged'
        OR (decision = 'discarded' AND is_continuation = 0
            AND supersedes_delivery_id IS NULL AND pr_url IS NULL)
  `).all() as Array<{
    id: string
    ticket_ids: string
    run_ids: string
    decision: 'merged' | 'discarded'
    is_continuation: number
    supersedes_delivery_id: string | null
    pr_url: string | null
  }>
  const insertEffect = db.prepare(`
    INSERT OR IGNORE INTO rail_pr_ticket_effects (
      delivery_id, ticket_ids, causal_owners, target_status, jira_action, pr_url
    ) VALUES (?, ?, ?, ?, ?, ?)
  `)
  const currentOwner = db.prepare(`
    SELECT owner_id FROM ticket_outcome_ownership WHERE ticket_id = ?
  `)
  for (const row of terminalRows) {
    let ticketIds: number[] = []
    let runIds: string[] = []
    try {
      const parsed = JSON.parse(row.ticket_ids) as unknown
      if (Array.isArray(parsed)) {
        ticketIds = [...new Set(
          parsed.filter((id): id is number => Number.isSafeInteger(id) && id > 0),
        )]
      }
    } catch { /* malformed historical evidence is not safe to act on */ }
    try {
      const parsed = JSON.parse(row.run_ids) as unknown
      if (Array.isArray(parsed)) {
        runIds = [...new Set(parsed.filter((id): id is string => typeof id === 'string' && id.length > 0))]
      }
    } catch { /* absent causal evidence means the historical effect is unsafe */ }
    if (ticketIds.length === 0 || runIds.length === 0) continue

    const allowedOwners = new Set(runIds)
    const causalOwners: Record<string, string> = {}
    ticketIds = ticketIds.filter((ticketId) => {
      const owner = currentOwner.get(ticketId) as { owner_id: string } | undefined
      if (!owner || !allowedOwners.has(owner.owner_id)) return false
      causalOwners[String(ticketId)] = owner.owner_id
      return true
    })
    if (ticketIds.length === 0) continue
    const merged = row.decision === 'merged'
    insertEffect.run(
      row.id,
      JSON.stringify(ticketIds),
      JSON.stringify(causalOwners),
      merged ? 'done' : 'todo',
      // A v49 fresh discard has lost whether it meant Refine or a real
      // discard. Recover the backlog status without inventing either cause.
      merged ? 'merged' : 'backlog',
      merged ? row.pr_url : null,
    )
  }
}

const MIGRATIONS: Migration[] = [
  // Migration 1: initial schema
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version     INTEGER PRIMARY KEY,
        applied_at  TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS jobs (
        id                   TEXT    PRIMARY KEY,
        command              TEXT    NOT NULL,
        started_at           TEXT    NOT NULL,
        finished_at          TEXT,
        status               TEXT    NOT NULL DEFAULT 'running',
        exit_code            INTEGER,
        tokens_in            INTEGER,
        tokens_out           INTEGER,
        tokens_cache_read    INTEGER,
        tokens_cache_create  INTEGER,
        total_cost_usd       REAL,
        num_turns            INTEGER,
        model                TEXT,
        duration_ms          INTEGER,
        duration_api_ms      INTEGER,
        session_id           TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_jobs_started_at ON jobs(started_at);
      CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status);

      CREATE TABLE IF NOT EXISTS events (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        job_id      TEXT    NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
        seq         INTEGER NOT NULL,
        event_type  TEXT    NOT NULL,
        source      TEXT,
        payload     TEXT    NOT NULL,
        timestamp   TEXT    NOT NULL DEFAULT (datetime('now'))
      );

      CREATE INDEX IF NOT EXISTS idx_events_job_id ON events(job_id);

      CREATE TABLE IF NOT EXISTS job_phases (
        job_id      TEXT    NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
        phase       TEXT    NOT NULL,
        state       TEXT    NOT NULL,
        updated_at  TEXT    NOT NULL,
        PRIMARY KEY (job_id, phase)
      );
    `)
  },

  // Migration 2: add queue_position column to jobs
  (db) => {
    db.exec(`
      ALTER TABLE jobs ADD COLUMN queue_position INTEGER;
    `)
  },

  // Migration 3: add queue_state table for persisting queue config (e.g., paused)
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS queue_state (
        key   TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      INSERT OR IGNORE INTO queue_state (key, value) VALUES ('paused', 'false');
    `)
  },

  // Migration 4: chat conversations and messages
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS chat_conversations (
        id           TEXT PRIMARY KEY,
        title        TEXT,
        model        TEXT NOT NULL DEFAULT 'sonnet',
        session_id   TEXT,
        created_at   TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at   TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS chat_messages (
        id              INTEGER PRIMARY KEY AUTOINCREMENT,
        conversation_id TEXT NOT NULL REFERENCES chat_conversations(id) ON DELETE CASCADE,
        role            TEXT NOT NULL CHECK(role IN ('user', 'assistant')),
        content         TEXT NOT NULL,
        created_at      TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE INDEX IF NOT EXISTS idx_chat_messages_conv ON chat_messages(conversation_id);
    `)
  },

  // Migration 5: proposals table
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS proposals (
        id              TEXT    PRIMARY KEY,
        idea            TEXT    NOT NULL,
        session_id      TEXT,
        status          TEXT    NOT NULL DEFAULT 'input',
        result_markdown TEXT,
        issue_url       TEXT,
        created_at      TEXT    NOT NULL DEFAULT (datetime('now')),
        updated_at      TEXT    NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_proposals_status ON proposals(status);
      CREATE INDEX IF NOT EXISTS idx_proposals_created_at ON proposals(created_at);
    `)
  },

  // Migration 6: job templates
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS job_templates (
        id          TEXT NOT NULL PRIMARY KEY,
        name        TEXT NOT NULL UNIQUE,
        description TEXT,
        commands    TEXT NOT NULL,
        created_at  TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_job_templates_created_at ON job_templates(created_at);
    `)
  },

  // Migration 7: add priority column to jobs
  (db) => {
    db.exec(`
      ALTER TABLE jobs ADD COLUMN priority TEXT NOT NULL DEFAULT 'normal';
    `)
  },

  // Migration 8: job dependencies and pipelines
  (db) => {
    db.exec(`
      ALTER TABLE jobs ADD COLUMN depends_on_job_id TEXT REFERENCES jobs(id);
      ALTER TABLE jobs ADD COLUMN pipeline_id TEXT;
      ALTER TABLE jobs ADD COLUMN skip_reason TEXT;
      CREATE INDEX IF NOT EXISTS idx_jobs_depends_on ON jobs(depends_on_job_id);
      CREATE INDEX IF NOT EXISTS idx_jobs_pipeline_id ON jobs(pipeline_id);
    `)
  },

  // Migration 9: rails table for Rails board job integration
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS rails (
        rail_index  INTEGER NOT NULL,
        ticket_id   INTEGER NOT NULL,
        position    INTEGER NOT NULL,
        mode        TEXT    NOT NULL DEFAULT 'implement',
        PRIMARY KEY (rail_index, ticket_id)
      );
      CREATE INDEX IF NOT EXISTS idx_rails_rail_index ON rails(rail_index);
    `)
  },

  // Migration 10: pipeline telemetry blob and summary tables.
  // The pipelineTelemetryEnabled flag reuses the existing queue_state key-value
  // store (key = 'config.pipeline_telemetry_enabled') so no schema change needed
  // for settings; only the raw-data tables are new.
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS telemetry_blobs (
        jobId      TEXT    PRIMARY KEY,
        path       TEXT,
        byteSize   INTEGER NOT NULL DEFAULT 0,
        startedAt  INTEGER,
        endedAt    INTEGER,
        state      TEXT    NOT NULL DEFAULT 'active'
                           CHECK(state IN ('active','compacted','expired'))
      );

      CREATE TABLE IF NOT EXISTS telemetry_summaries (
        jobId        TEXT    NOT NULL,
        phase        TEXT    NOT NULL,
        durationMs   INTEGER,
        tokensInput  INTEGER,
        tokensOutput INTEGER,
        tokensCache  INTEGER,
        toolCalls    TEXT,
        apiErrors    INTEGER,
        costUsd      REAL,
        PRIMARY KEY (jobId, phase)
      );
    `)
  },

  // Migration 11: agent profiles — per-rail profile snapshots, custom agent
  // version history, and sandboxed "test agent" run records. These back the
  // Agents section (profiles + studio) added by add-agents-profiles.
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS job_profiles (
        job_id        TEXT    PRIMARY KEY,
        profile_name  TEXT    NOT NULL,
        profile_json  TEXT    NOT NULL,
        created_at    INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_job_profiles_name ON job_profiles(profile_name);

      CREATE TABLE IF NOT EXISTS agent_versions (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        agent_name   TEXT    NOT NULL,
        version      INTEGER NOT NULL,
        body         TEXT    NOT NULL,
        created_at   INTEGER NOT NULL,
        UNIQUE (agent_name, version)
      );

      CREATE INDEX IF NOT EXISTS idx_agent_versions_name ON agent_versions(agent_name);

      CREATE TABLE IF NOT EXISTS agent_tests (
        id             INTEGER PRIMARY KEY AUTOINCREMENT,
        agent_name     TEXT    NOT NULL,
        draft_hash     TEXT    NOT NULL,
        sample_task_id TEXT,
        tokens         INTEGER,
        duration_ms    INTEGER,
        output         TEXT,
        created_at     INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_agent_tests_name ON agent_tests(agent_name);
    `)
  },

  // Migration 12: remember per-rail agent profile selection across launches.
  (db) => {
    try {
      db.exec(`ALTER TABLE rails ADD COLUMN profile_name TEXT`)
    } catch {
      // Column may already exist (partially-migrated DB); no-op.
    }
  },

  // Migration 13: agent_refine_sessions — in-flight AI Edit sessions for
  // custom agents. Distinct from agent_versions (which is committed history);
  // rows here are drafts in progress that may or may not be applied.
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS agent_refine_sessions (
        id              TEXT    PRIMARY KEY,
        agent_id        TEXT    NOT NULL,
        session_id      TEXT,
        base_version    INTEGER NOT NULL,
        base_body_hash  TEXT    NOT NULL,
        draft_body      TEXT,
        history_json    TEXT    NOT NULL DEFAULT '[]',
        phase           TEXT    NOT NULL DEFAULT 'idle',
        status          TEXT    NOT NULL DEFAULT 'idle',
        auto_test       INTEGER NOT NULL DEFAULT 1,
        last_test_at    INTEGER,
        last_test_hash  TEXT,
        created_at      INTEGER NOT NULL,
        updated_at      INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_agent_refine_sessions_agent
        ON agent_refine_sessions(agent_id, status);
      CREATE INDEX IF NOT EXISTS idx_agent_refine_sessions_updated
        ON agent_refine_sessions(updated_at);
    `)
  },

  // Migration 14: terminal_settings_override — per-project key/value override
  // for app-wide terminal settings. Absence of a row means "inherit app default".
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS terminal_settings_override (
        key   TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `)
  },

  // Migration 15: terminal_command_marks — per-session record of completed
  // commands derived from OSC 133 prompt marks. FIFO-capped at 1000 rows per
  // session by the marks store.
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS terminal_command_marks (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id   TEXT    NOT NULL,
        started_at   INTEGER NOT NULL,
        finished_at  INTEGER,
        exit_code    INTEGER,
        command      TEXT,
        cwd          TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_terminal_marks_session_started
        ON terminal_command_marks(session_id, started_at);
    `)
  },

  // Migration 16: ai_invocations — unified per-project AI CLI invocation
  // tracking across surfaces (job, quick-spec, explore-spec, ai-edit).
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS ai_invocations (
        id                   TEXT    PRIMARY KEY,
        project_id           TEXT    NOT NULL,
        surface              TEXT    NOT NULL,
        surface_ref_id       TEXT,
        ticket_id            INTEGER,
        conversation_id      TEXT,
        model                TEXT,
        status               TEXT    NOT NULL,
        started_at           TEXT    NOT NULL,
        finished_at          TEXT,
        duration_ms          INTEGER,
        duration_api_ms      INTEGER,
        tokens_in            INTEGER,
        tokens_out           INTEGER,
        tokens_cache_read    INTEGER,
        tokens_cache_create  INTEGER,
        total_cost_usd       REAL,
        num_turns            INTEGER,
        session_id           TEXT,
        created_at           TEXT    NOT NULL DEFAULT (datetime('now'))
      );

      CREATE INDEX IF NOT EXISTS idx_ai_inv_project_started
        ON ai_invocations(project_id, started_at DESC);
      CREATE INDEX IF NOT EXISTS idx_ai_inv_project_surface
        ON ai_invocations(project_id, surface);
      CREATE INDEX IF NOT EXISTS idx_ai_inv_project_ticket
        ON ai_invocations(project_id, ticket_id) WHERE ticket_id IS NOT NULL;
    `)
  },

  // Migration 17: chat_conversations.kind — distinguishes Explore conversations
  // (kind='explore') from sidebar chat (kind='sidebar'). Capture for ai_invocations
  // is gated on kind='explore'.
  (db) => {
    db.exec(`
      ALTER TABLE chat_conversations ADD COLUMN kind TEXT NOT NULL DEFAULT 'sidebar';
    `)
  },

  // Migration 18: chat_conversations.context_scope — per-conversation JSON
  // freezing the Add Spec context scope at creation time. NULL means "legacy
  // behavior" so existing rows behave unchanged.
  //
  // Idempotent: a parallel WIP branch shipped this column under migration #20,
  // so on machines where it already exists we swallow the duplicate-column
  // error rather than crash on a re-run.
  (db) => {
    try {
      db.exec(`ALTER TABLE chat_conversations ADD COLUMN context_scope TEXT;`)
    } catch (err) {
      const msg = (err as Error).message ?? ''
      if (!/duplicate column name/i.test(msg)) throw err
    }
  },

  // Migration 19: ai_invocations.provider — provider id stamped at insert.
  // Existing rows backfill to 'claude' since pre-migration that was the only
  // path. New rows MUST be populated from the resolved adapter's id (see
  // openspec/changes/add-multi-provider-support/specs/project-spending/spec.md).
  //
  // Idempotent: same dual-WIP concern — multi-provider branch originally
  // numbered this #18, so on machines that ran the pre-merge multi-provider
  // build the column already exists.
  (db) => {
    try {
      db.exec(`ALTER TABLE ai_invocations ADD COLUMN provider TEXT;`)
    } catch (err) {
      const msg = (err as Error).message ?? ''
      if (!/duplicate column name/i.test(msg)) throw err
    }
    db.exec(`UPDATE ai_invocations SET provider = 'claude' WHERE provider IS NULL;`)
    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_ai_inv_project_provider
        ON ai_invocations(project_id, provider);
    `)
  },

  // Migration 20: ai_invocations.total_cost_usd_estimated — 1 when the cost
  // came from server/modules/accounting/runtime/pricing.ts (estimated fallback for non-native-cost
  // providers); 0 when authoritative from the provider's terminal event.
  //
  // Idempotent for the same reason as #18/#19.
  (db) => {
    try {
      db.exec(`
        ALTER TABLE ai_invocations
          ADD COLUMN total_cost_usd_estimated INTEGER NOT NULL DEFAULT 0;
      `)
    } catch (err) {
      const msg = (err as Error).message ?? ''
      if (!/duplicate column name/i.test(msg)) throw err
    }
  },

  // Migration 21: self-heal `ai_invocations.provider` and
  // `ai_invocations.total_cost_usd_estimated` for projects whose
  // `schema_migrations` table marked versions 19 / 20 as applied without the
  // corresponding ALTER actually running (parallel WIP branches reshuffled
  // migration indices during development, leaving some on-disk DBs with the
  // applied row but no column). Uses `PRAGMA table_info` so we only ALTER
  // when the column is genuinely missing — safe to re-run.
  (db) => {
    const cols = new Set(
      (db.prepare(`PRAGMA table_info(ai_invocations)`).all() as { name: string }[])
        .map((r) => r.name),
    )
    if (!cols.has('provider')) {
      db.exec(`ALTER TABLE ai_invocations ADD COLUMN provider TEXT;`)
      db.exec(`UPDATE ai_invocations SET provider = 'claude' WHERE provider IS NULL;`)
      db.exec(`
        CREATE INDEX IF NOT EXISTS idx_ai_inv_project_provider
          ON ai_invocations(project_id, provider);
      `)
    }
    if (!cols.has('total_cost_usd_estimated')) {
      db.exec(`
        ALTER TABLE ai_invocations
          ADD COLUMN total_cost_usd_estimated INTEGER NOT NULL DEFAULT 0;
      `)
    }
  },

  // Migration 22: file_provenance — per-project file ⇄ ticket tracking,
  // populated by the QueueManager post-job hook and consumed by the Code
  // Explorer router + TicketDetailModal.
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS file_provenance (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        file_path   TEXT    NOT NULL,
        ticket_id   INTEGER,
        job_id      TEXT,
        kind        TEXT    NOT NULL CHECK(kind IN ('created','modified','deleted')),
        at          INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_fp_path   ON file_provenance(file_path);
      CREATE INDEX IF NOT EXISTS idx_fp_ticket ON file_provenance(ticket_id);
      CREATE INDEX IF NOT EXISTS idx_fp_at     ON file_provenance(at DESC);
    `)
  },

  // Migration 23: optional per-job file patch storage for Code Explorer
  // provenance. Older provenance rows remain valid without a patch.
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS file_provenance_diffs (
        provenance_id INTEGER PRIMARY KEY REFERENCES file_provenance(id) ON DELETE CASCADE,
        patch         TEXT NOT NULL,
        truncated     INTEGER NOT NULL DEFAULT 0
      );
    `)
  },

  // Migration 24: chat_conversations.provider — per-conversation AI engine for
  // multi-provider projects. NULL means "fall back to the project's primary
  // provider" (single-provider projects never set it, so behaviour is
  // unchanged). Set at conversation creation from the Add Spec AI Engine
  // selector; resume turns reuse it so the right CLI binary is spawned.
  (db) => {
    db.exec(`ALTER TABLE chat_conversations ADD COLUMN provider TEXT;`)
  },

  // Migration 25: rails.ai_engine — per-rail AI engine override for
  // multi-provider projects. NULL means "use the project's primary provider".
  // Stored on every rail row alongside profile_name; getRail reads the first
  // row's value.
  (db) => {
    db.exec(`ALTER TABLE rails ADD COLUMN ai_engine TEXT;`)
  },

  // Migration 26: self-heal the multi-provider columns. An earlier WIP of the
  // multi-provider feature consumed migration versions 24 and 25 on some
  // databases with DIFFERENT meaning — those DBs already record v24/v25 so
  // Migrations 24/25 above are skipped, leaving `rails.ai_engine` (and possibly
  // `chat_conversations.provider`) missing. This higher-numbered migration is
  // guarded by column checks: a no-op on DBs where the columns already exist,
  // and an additive repair everywhere else. (Mirrors the #18/#19 self-heal
  // precedent in this file.)
  (db) => {
    const convCols = (db.prepare("PRAGMA table_info(chat_conversations)").all() as { name: string }[]).map((c) => c.name)
    if (!convCols.includes('provider')) {
      db.exec(`ALTER TABLE chat_conversations ADD COLUMN provider TEXT;`)
    }
    const railCols = (db.prepare("PRAGMA table_info(rails)").all() as { name: string }[]).map((c) => c.name)
    if (!railCols.includes('ai_engine')) {
      db.exec(`ALTER TABLE rails ADD COLUMN ai_engine TEXT;`)
    }
  },

  // Migration 27: jobs.total_cost_usd_estimated — 1 when jobs.total_cost_usd
  // came from server/modules/accounting/runtime/pricing.ts (estimated fallback for non-native-cost
  // providers like codex); 0 when authoritative from the provider's terminal
  // event. Mirrors the ai_invocations column (migration 20) so the app
  // dashboard, budget enforcement, and webhook can distinguish a rate-card
  // estimate from a provider-billed figure. Additive + idempotent.
  (db) => {
    const cols = (db.prepare(`PRAGMA table_info(jobs)`).all() as { name: string }[]).map((r) => r.name)
    if (!cols.includes('total_cost_usd_estimated')) {
      db.exec(`
        ALTER TABLE jobs
          ADD COLUMN total_cost_usd_estimated INTEGER NOT NULL DEFAULT 0;
      `)
    }
  },

  // Migration 28: rail_meta — per-rail display name, keyed by rail_index.
  // The `rails` table stores name-less ticket rows (and has NO rows for an
  // empty rail), so a rail's user-given name can't live there — a renamed but
  // empty rail would lose its name. rail_meta is a separate, ticket-independent
  // store so every rail (0/1/2) keeps its name regardless of assignments.
  // NULL name = client falls back to the default "Rail N" label. This backs the
  // desktop ⇄ mobile rail-name sync (broadcast via rail.updated).
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS rail_meta (
        rail_index  INTEGER PRIMARY KEY,
        name        TEXT
      );
    `)
  },

  // Migration 29: Jira integration (per-project). Each project syncs with its
  // own Jira board, so every Jira table lives here in the per-project jobs.sqlite
  // and is keyed by nothing but its own rows. See docs/jira-integration-plan.md.
  //   - jira_connection: one row, the connection config (token stored encrypted).
  //   - jira_links: spec↔issue map keyed on the IMMUTABLE Jira numeric id.
  //   - jira_outbox: durable transactional write-back queue (status + comments).
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS jira_connection (
        project_id        TEXT PRIMARY KEY,
        base_url          TEXT NOT NULL,
        deployment        TEXT NOT NULL,
        api_version       TEXT NOT NULL,
        auth_scheme       TEXT NOT NULL,
        account_email     TEXT,
        jira_project_key  TEXT NOT NULL,
        jira_project_id   TEXT NOT NULL,
        encrypted_token   TEXT,
        enabled           INTEGER NOT NULL DEFAULT 1,
        status_map        TEXT,
        high_water_ms     INTEGER,
        created_at        TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at        TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS jira_links (
        local_id          INTEGER PRIMARY KEY,
        jira_issue_id     TEXT NOT NULL UNIQUE,
        jira_key          TEXT,
        jira_project_id   TEXT NOT NULL,
        deployment        TEXT NOT NULL,
        status_category   TEXT,
        state             TEXT NOT NULL DEFAULT 'linked',
        tombstoned        INTEGER NOT NULL DEFAULT 0,
        created_at        TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at        TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_jira_links_issue ON jira_links(jira_issue_id);

      CREATE TABLE IF NOT EXISTS jira_outbox (
        id                INTEGER PRIMARY KEY AUTOINCREMENT,
        jira_issue_id     TEXT NOT NULL,
        op_type           TEXT NOT NULL,
        idempotency_key   TEXT NOT NULL UNIQUE,
        payload           TEXT NOT NULL,
        state             TEXT NOT NULL DEFAULT 'pending',
        attempts          INTEGER NOT NULL DEFAULT 0,
        next_attempt_at   TEXT,
        last_error        TEXT,
        dead_reason       TEXT,
        created_at        TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at        TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_jira_outbox_state ON jira_outbox(state);
      CREATE INDEX IF NOT EXISTS idx_jira_outbox_issue ON jira_outbox(jira_issue_id);
    `)
  },

  // Migration 30: Jira sprint custom-field id. The field that holds an issue's
  // sprint(s) is a custom field whose id varies per instance; we discover it
  // (schema com.pyxis.greenhopper.jira:gh-sprint) and cache it here. NULL =
  // not yet checked, 'none' = checked and no sprint field exists, '<id>' = found.
  (db) => {
    try {
      db.exec(`ALTER TABLE jira_connection ADD COLUMN sprint_field_id TEXT`)
    } catch {
      // Column may already exist on a partially-migrated DB — no-op.
    }
  },

  // Migration 31: Jira discard target status. The user-configured status name to
  // which a discarded spec's issue is transitioned (instead of being deleted) in
  // a Jira-synced project. NULL/empty = not configured (delete behaves normally).
  (db) => {
    try {
      db.exec(`ALTER TABLE jira_connection ADD COLUMN discard_status TEXT`)
    } catch {
      // Column may already exist on a partially-migrated DB — no-op.
    }
  },

  // Migration 32: jobs.interactive — 1 when the job is an interactive persistent
  // freestyle session (the user sends multiple prompts across turns; the job
  // stays 'running' until an explicit finalize, at which point every turn's real
  // tokens/cost/num_turns are already summed into the row and status flips to
  // 'completed'); 0 (default) for standard autonomous jobs. Additive + idempotent
  // (guarded by PRAGMA table_info, mirroring migrations 18–26).
  (db) => {
    const cols = (db.prepare(`PRAGMA table_info(jobs)`).all() as { name: string }[]).map((r) => r.name)
    if (!cols.includes('interactive')) {
      db.exec(`ALTER TABLE jobs ADD COLUMN interactive INTEGER NOT NULL DEFAULT 0`)
    }
  },

  // Migration 33: loop_runs — per-project record of an executed Loop (the Loops
  // feature). A loop DEFINITION is global (desktop.sqlite `loops`); a RUN happens
  // in a project, bound to a rail + spec. Powers loop analytics (iterations,
  // final outcome, success rate, totals) alongside the per-step ai_invocations
  // rows (surface='loop', linked via loop_run_id). "Running" loop state is
  // derived from rows here with status='running'.
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS loop_runs (
        id                TEXT PRIMARY KEY,
        project_id        TEXT NOT NULL,
        loop_id           TEXT NOT NULL,
        loop_name         TEXT,
        rail_index        INTEGER,
        ticket_id         INTEGER,
        provider          TEXT,
        model             TEXT,
        reasoning_effort  TEXT,
        status            TEXT NOT NULL DEFAULT 'running',
        final_outcome     TEXT,
        iteration_limit   INTEGER NOT NULL DEFAULT 0,
        iteration_count   INTEGER NOT NULL DEFAULT 0,
        total_cost_usd    REAL NOT NULL DEFAULT 0,
        total_tokens      INTEGER NOT NULL DEFAULT 0,
        total_duration_ms INTEGER NOT NULL DEFAULT 0,
        started_at        TEXT NOT NULL,
        finished_at       TEXT,
        created_at        TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_loop_runs_project_started ON loop_runs(project_id, started_at DESC);
      CREATE INDEX IF NOT EXISTS idx_loop_runs_outcome ON loop_runs(project_id, final_outcome);
      CREATE INDEX IF NOT EXISTS idx_loop_runs_loop ON loop_runs(loop_id);
    `)
  },

  // Migration 34: ai_invocations.loop_run_id — links a loop's per-iteration AI
  // invocations (AI Step + Loop Decider, surface='loop') to their loop_runs row
  // for run-level rollups. NULL for every non-loop invocation. Additive +
  // idempotent (guarded by PRAGMA table_info, mirroring migrations 18–32).
  (db) => {
    const cols = (db.prepare(`PRAGMA table_info(ai_invocations)`).all() as { name: string }[]).map((r) => r.name)
    if (!cols.includes('loop_run_id')) {
      db.exec(`ALTER TABLE ai_invocations ADD COLUMN loop_run_id TEXT`)
      db.exec(
        `CREATE INDEX IF NOT EXISTS idx_ai_invocations_loop_run ON ai_invocations(loop_run_id) WHERE loop_run_id IS NOT NULL`
      )
    }
  },

  // Migration 35: rail_worktrees — per-(rail launch, ticket) ledger for parallel
  // worktree isolation + merge-back. Lets a restarted server reconcile orphaned
  // worktrees and lets the UI render integration state. Additive + idempotent.
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS rail_worktrees (
        id            TEXT PRIMARY KEY,
        rail_index    INTEGER NOT NULL,
        ticket_id     INTEGER NOT NULL,
        run_id        TEXT,
        branch        TEXT NOT NULL,
        worktree_path TEXT NOT NULL,
        overlay_path  TEXT,
        merge_state   TEXT NOT NULL DEFAULT 'building',
        created_at    TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_rail_worktrees_state ON rail_worktrees(merge_state);
      CREATE INDEX IF NOT EXISTS idx_rail_worktrees_rail ON rail_worktrees(rail_index);
    `)
  },

  // Migration 36: rail_pr_deliveries — one row per isolated rail LAUNCH tracking
  // the ask-first PR decision lifecycle (building → on_review → pr_draft →
  // pr_ready → merged | discarded | implementation_failed | pr_failed). The durable single source of
  // truth both decision surfaces (rail row + agent chat) read and write, so a
  // refresh/restart never loses a pending PR decision. `branches` captures the
  // per-unit DeliverBranch records at build-settle (deferred deliverRailAsPr
  // cannot be reconstructed without them); `worktree_ids` links the
  // rail_worktrees ledger rows for discard cleanup. Additive + idempotent.
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS rail_pr_deliveries (
        id                     TEXT PRIMARY KEY,
        rail_index             INTEGER NOT NULL,
        loop_id                TEXT,
        rail_key               TEXT NOT NULL,
        ticket_ids             TEXT NOT NULL,
        base_branch            TEXT NOT NULL,
        branch                 TEXT,
        pr_url                 TEXT,
        pr_number              INTEGER,
        pr_state               TEXT NOT NULL DEFAULT 'none',
        decision               TEXT NOT NULL DEFAULT 'building',
        branches               TEXT NOT NULL DEFAULT '[]',
        loop_name              TEXT NOT NULL DEFAULT '',
        worktree_ids           TEXT NOT NULL DEFAULT '[]',
        origin_surface         TEXT NOT NULL DEFAULT 'dashboard',
        origin_conversation_id TEXT,
        created_at             TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at             TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_rail_pr_deliveries_rail ON rail_pr_deliveries(rail_index);
      CREATE INDEX IF NOT EXISTS idx_rail_pr_deliveries_active ON rail_pr_deliveries(decision);
    `)
  },

  // Migration 37: file_story_contributions — per-intervention "construction
  // story" data for the Code/Files explorer. One row per file_provenance row
  // that had a collectable patch: line stats (added/removed), a ~4KB patch
  // excerpt (the full patch stays in file_provenance_diffs), and a nullable
  // plain-language AI `summary` of what that spec contributed to the file
  // (generated on demand, budget-gated — see file-story-manager.ts). Written
  // inside recordProvenanceForJob's transaction so EVERY provenance producer
  // (queue-manager jobs AND the loop-run seam) gets stats for free. Additive.
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS file_story_contributions (
        provenance_id        INTEGER PRIMARY KEY,
        job_id               TEXT,
        file_path            TEXT NOT NULL,
        added_lines          INTEGER NOT NULL DEFAULT 0,
        removed_lines        INTEGER NOT NULL DEFAULT 0,
        patch_excerpt        TEXT,
        summary              TEXT,
        summary_model        TEXT,
        summary_generated_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_file_story_contributions_path ON file_story_contributions(file_path);
    `)
  },

  // Migration 38: rail_pr_deliveries.run_ids — JSON string[] of the loop-run
  // ids an isolated rail launch fanned out (order matches ticket order; a
  // scope='all' launch has exactly one). Persisted right after allocation so
  // the PR decision surfaces (agent-chat card + dashboard strip) can render a
  // per-run "View log" chip with live vitals that survives refresh/restart.
  // Additive + idempotent (guarded by PRAGMA table_info, mirroring 18–36).
  (db) => {
    const cols = (db.prepare(`PRAGMA table_info(rail_pr_deliveries)`).all() as { name: string }[]).map((r) => r.name)
    if (!cols.includes('run_ids')) {
      db.exec(`ALTER TABLE rail_pr_deliveries ADD COLUMN run_ids TEXT NOT NULL DEFAULT '[]'`)
    }
  },

  // Migration 39: seed the three BASE rails (indices 0-2) into rail_meta.
  // Dynamic rails make rail_meta the EXISTENCE authority (a rail exists iff it
  // has a rail_meta identity row or leftover ticket rows) — seeding once here,
  // instead of re-seeding on every read, lets a user genuinely delete a base
  // rail (the router still guards: never the last one, never a non-empty or
  // active one). INSERT OR IGNORE keeps any existing renamed-rail rows intact.
  (db) => {
    db.exec(`
      INSERT OR IGNORE INTO rail_meta (rail_index, name) VALUES (0, NULL), (1, NULL), (2, NULL);
    `)
  },

  // Migration 40: durable idempotency ledger for billable job spawns. Clients
  // can safely retry a timed-out POST (or double-submit) without enqueueing a
  // second job. Entries are deliberately short-lived and pruned by the route;
  // the ledger is not job history and therefore has no foreign key to jobs.
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS job_spawn_requests (
        idempotency_key TEXT PRIMARY KEY,
        fingerprint     TEXT NOT NULL,
        job_id          TEXT NOT NULL,
        created_at_ms   INTEGER NOT NULL,
        expires_at_ms   INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_job_spawn_requests_expires
        ON job_spawn_requests(expires_at_ms);
    `)
  },

  // Migration 41: durable outbox for jobs left RUNNING by an ungraceful
  // process exit. QueueManager atomically snapshots each orphan here before it
  // flips the job to failed, then checkpoints accounting and the terminal
  // domain callback independently. A second crash can therefore resume either
  // step without duplicating the ai_invocations ledger or losing the callback.
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS orphan_job_recovery (
        job_id               TEXT PRIMARY KEY,
        payload              TEXT NOT NULL,
        accounting_completed INTEGER NOT NULL DEFAULT 0 CHECK (accounting_completed IN (0, 1)),
        callback_completed   INTEGER NOT NULL DEFAULT 0 CHECK (callback_completed IN (0, 1)),
        created_at           TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_orphan_job_recovery_pending
        ON orphan_job_recovery(accounting_completed, callback_completed);
    `)
  },

  // Migration 42: persist the provider actually selected for each job and add
  // a third durable recovery checkpoint for queue/pipeline terminal invariants.
  // Both ALTERs are guarded so developer databases that already applied the
  // unreleased orphan-outbox migration can advance safely.
  (db) => {
    const jobCols = (db.prepare(`PRAGMA table_info(jobs)`).all() as { name: string }[]).map((r) => r.name)
    if (!jobCols.includes('provider')) {
      db.exec(`ALTER TABLE jobs ADD COLUMN provider TEXT`)
    }

    const recoveryCols = (db.prepare(`PRAGMA table_info(orphan_job_recovery)`).all() as { name: string }[]).map((r) => r.name)
    if (!recoveryCols.includes('terminal_completed')) {
      db.exec(`
        ALTER TABLE orphan_job_recovery
        ADD COLUMN terminal_completed INTEGER NOT NULL DEFAULT 0
          CHECK (terminal_completed IN (0, 1))
      `)
    }
  },

  // Migration 43: durable pre-start queue. This is intentionally separate from
  // jobs: a queue admission is not an execution and therefore has no truthful
  // jobs.started_at value. createJob atomically promotes a row out of this table
  // when the provider process actually starts.
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS queued_jobs (
        id                TEXT PRIMARY KEY,
        command           TEXT NOT NULL,
        queue_position    INTEGER,
        priority          TEXT NOT NULL DEFAULT 'normal',
        depends_on_job_id TEXT,
        pipeline_id       TEXT,
        provider          TEXT,
        model             TEXT,
        profile_name      TEXT,
        profile_selection_set INTEGER NOT NULL DEFAULT 0
          CHECK (profile_selection_set IN (0, 1)),
        interactive       INTEGER CHECK (interactive IN (0, 1)),
        causal_ownership  INTEGER NOT NULL DEFAULT 0
          CHECK (causal_ownership IN (0, 1)),
        enqueued_at       TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_queued_jobs_position
        ON queued_jobs(queue_position);
    `)
  },

  // Migration 44: persist which manager owns terminal recovery for each jobs
  // row. Before this boundary QueueManager swept every RUNNING row, including
  // LoopRunManager's backing rows, and recorded their already-accounted step
  // spend again as surface='job'. Existing loop rows are classified by their
  // durable loop_runs identity; every other historical job remains queue-owned.
  (db) => {
    const jobCols = (db.prepare(`PRAGMA table_info(jobs)`).all() as { name: string }[]).map((r) => r.name)
    if (!jobCols.includes('owner')) {
      db.exec(`
        ALTER TABLE jobs
        ADD COLUMN owner TEXT NOT NULL DEFAULT 'queue'
          CHECK (owner IN ('queue', 'loop'))
      `)
    }
    db.exec(`
      UPDATE jobs
         SET owner = 'loop',
             provider = COALESCE(
               jobs.provider,
               (SELECT loop_runs.provider FROM loop_runs WHERE loop_runs.id = jobs.id)
             )
       WHERE EXISTS (SELECT 1 FROM loop_runs WHERE loop_runs.id = jobs.id);
      CREATE INDEX IF NOT EXISTS idx_jobs_owner_status ON jobs(owner, status);
    `)
  },

  // Migration 45: crash-consistent loop terminal/accounting outboxes and
  // causal ownership for rail/ticket effects.  `loop_runs.ticket_ids_json`
  // replaces the old startup heuristic ("one active run means scope=all") with
  // the exact launch set.  The recovery tables intentionally have no FK to
  // jobs: terminal history is independently deletable while recovery effects
  // still have to finish.
  (db) => {
    const loopCols = (db.prepare(`PRAGMA table_info(loop_runs)`).all() as { name: string }[]).map((r) => r.name)
    if (!loopCols.includes('ticket_ids_json')) {
      db.exec(`ALTER TABLE loop_runs ADD COLUMN ticket_ids_json TEXT NOT NULL DEFAULT '[]'`)
    }
    if (!loopCols.includes('ticket_completion_status')) {
      db.exec(`
        ALTER TABLE loop_runs
        ADD COLUMN ticket_completion_status TEXT NOT NULL DEFAULT 'done'
          CHECK (ticket_completion_status IN ('done', 'on_review'))
      `)
    }
    if (!loopCols.includes('causal_ownership')) {
      db.exec(`
        ALTER TABLE loop_runs
        ADD COLUMN causal_ownership INTEGER NOT NULL DEFAULT 0
          CHECK (causal_ownership IN (0, 1))
      `)
    }

    db.exec(`
      CREATE TABLE IF NOT EXISTS loop_terminal_recovery (
        run_id             TEXT PRIMARY KEY,
        payload            TEXT NOT NULL,
        callback_completed INTEGER NOT NULL DEFAULT 0
          CHECK (callback_completed IN (0, 1)),
        created_at         TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS loop_step_recovery (
        run_id         TEXT NOT NULL,
        step_key       TEXT NOT NULL,
        invocation_id  TEXT NOT NULL UNIQUE,
        payload        TEXT NOT NULL,
        created_at     TEXT NOT NULL DEFAULT (datetime('now')),
        PRIMARY KEY (run_id, step_key)
      );
      CREATE INDEX IF NOT EXISTS idx_loop_step_recovery_run
        ON loop_step_recovery(run_id);

      CREATE TABLE IF NOT EXISTS rail_ticket_ownership (
        rail_index INTEGER NOT NULL,
        ticket_id  INTEGER NOT NULL,
        owner_id   TEXT NOT NULL,
        generation INTEGER NOT NULL DEFAULT 1,
        claimed_at TEXT NOT NULL DEFAULT (datetime('now')),
        PRIMARY KEY (rail_index, ticket_id)
      );
      CREATE INDEX IF NOT EXISTS idx_rail_ticket_owner
        ON rail_ticket_ownership(owner_id);

      CREATE TABLE IF NOT EXISTS ticket_outcome_ownership (
        ticket_id   INTEGER PRIMARY KEY,
        owner_id    TEXT NOT NULL,
        generation  INTEGER NOT NULL DEFAULT 1,
        claimed_at  TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_ticket_outcome_owner
        ON ticket_outcome_ownership(owner_id);

      -- Builds from the pre-owner WIP may already have captured loop backing
      -- rows in QueueManager's outbox, or even checkpointed the resulting
      -- surface='job' invocation.  Those rows are unambiguously wrong: a jobs
      -- id that is also a loop_runs id is exclusively loop-owned.
      DELETE FROM orphan_job_recovery
       WHERE job_id IN (SELECT id FROM loop_runs);
      DELETE FROM ai_invocations
       WHERE surface = 'job'
         AND EXISTS (
           SELECT 1 FROM loop_runs
            WHERE ai_invocations.surface_ref_id = loop_runs.id
               OR ai_invocations.surface_ref_id LIKE loop_runs.id || '#t%'
         );
    `)
  },

  // Migration 46: preserve every pre-spawn semantic override across restart.
  // Nullable provider/model/interactive encode "use the spawn-time default";
  // profile needs a separate presence bit because NULL itself means the
  // deliberate force-legacy selection when the bit is set.
  (db) => {
    const cols = new Set(
      (db.prepare(`PRAGMA table_info(queued_jobs)`).all() as { name: string }[])
        .map((row) => row.name),
    )
    if (!cols.has('provider')) {
      db.exec(`ALTER TABLE queued_jobs ADD COLUMN provider TEXT`)
    }
    if (!cols.has('model')) {
      db.exec(`ALTER TABLE queued_jobs ADD COLUMN model TEXT`)
    }
    if (!cols.has('profile_name')) {
      db.exec(`ALTER TABLE queued_jobs ADD COLUMN profile_name TEXT`)
    }
    if (!cols.has('profile_selection_set')) {
      db.exec(`
        ALTER TABLE queued_jobs
        ADD COLUMN profile_selection_set INTEGER NOT NULL DEFAULT 0
          CHECK (profile_selection_set IN (0, 1))
      `)
    }
    if (!cols.has('interactive')) {
      db.exec(`
        ALTER TABLE queued_jobs
        ADD COLUMN interactive INTEGER CHECK (interactive IN (0, 1))
      `)
    }

    if (!cols.has('causal_ownership')) {
      db.exec(`
        ALTER TABLE queued_jobs
        ADD COLUMN causal_ownership INTEGER NOT NULL DEFAULT 0
          CHECK (causal_ownership IN (0, 1))
      `)
    }

    const jobCols = new Set(
      (db.prepare(`PRAGMA table_info(jobs)`).all() as { name: string }[])
        .map((row) => row.name),
    )
    if (!jobCols.has('causal_ownership')) {
      db.exec(`
        ALTER TABLE jobs
        ADD COLUMN causal_ownership INTEGER NOT NULL DEFAULT 0
          CHECK (causal_ownership IN (0, 1))
      `)
    }
  },

  // Migration 47: crash recovery reads the bounded newest provider frontier;
  // this composite index avoids sorting/scanning an unbounded transcript while
  // the queue is fail-stopped during startup.
  (db) => {
    db.exec(`CREATE INDEX IF NOT EXISTS idx_events_job_seq ON events(job_id, seq)`)
  },

  // Migration 48: truthful Safe-PR settlement. Execution truth, delivery
  // readiness, continuation ownership and decision-operation ownership are
  // independent durable facts; the old decision/pr_state pair cannot explain
  // a successful run whose commit/ref/push later failed. Before enforcing the
  // intended one-active-generation-per-rail invariant, terminalize historical
  // duplicate rows deterministically (newest rowid wins) so an older iteration
  // can never resurface after the current one closes.
  (db) => {
    const cols = new Set(
      (db.prepare(`PRAGMA table_info(rail_pr_deliveries)`).all() as { name: string }[])
        .map((row) => row.name),
    )
    const add = (name: string, ddl: string): void => {
      if (!cols.has(name)) db.exec(`ALTER TABLE rail_pr_deliveries ADD COLUMN ${ddl}`)
    }
    add('implementation_outcome', `implementation_outcome TEXT NOT NULL DEFAULT 'unknown'`)
    add('delivery_outcome', `delivery_outcome TEXT NOT NULL DEFAULT 'unknown'`)
    add('status_code', `status_code TEXT`)
    add('status_detail', `status_detail TEXT`)
    add('delivery_sha', `delivery_sha TEXT`)
    add('is_continuation', `is_continuation INTEGER NOT NULL DEFAULT 0 CHECK (is_continuation IN (0, 1))`)
    add('supersedes_delivery_id', `supersedes_delivery_id TEXT`)
    add('operation', `operation TEXT`)
    add('operation_token', `operation_token TEXT`)
    add('operation_started_at_ms', `operation_started_at_ms INTEGER`)
    add('cleanup_warnings', `cleanup_warnings TEXT NOT NULL DEFAULT '[]'`)

    db.exec(`
      UPDATE rail_pr_deliveries
         SET implementation_outcome = CASE decision
           WHEN 'building' THEN 'running'
           WHEN 'implementation_failed' THEN 'failed'
           WHEN 'on_review' THEN 'succeeded'
           WHEN 'pr_draft' THEN 'succeeded'
           WHEN 'pr_ready' THEN 'succeeded'
           WHEN 'pr_failed' THEN 'succeeded'
           WHEN 'merged' THEN 'succeeded'
           ELSE implementation_outcome
         END
       WHERE implementation_outcome = 'unknown';

      UPDATE rail_pr_deliveries
         SET delivery_outcome = CASE decision
           WHEN 'building' THEN 'pending'
           WHEN 'implementation_failed' THEN 'not_started'
           WHEN 'on_review' THEN 'ready'
           WHEN 'pr_draft' THEN 'delivered'
           WHEN 'pr_ready' THEN 'delivered'
           WHEN 'pr_failed' THEN 'retryable_failure'
           WHEN 'merged' THEN 'delivered'
           ELSE delivery_outcome
         END
       WHERE delivery_outcome = 'unknown';

      UPDATE rail_pr_deliveries
         SET status_code = CASE decision
           WHEN 'building' THEN 'implementation_running'
           WHEN 'implementation_failed' THEN 'implementation_failed'
           WHEN 'on_review' THEN 'ready_for_review'
           WHEN 'pr_draft' THEN 'pr_draft_ready'
           WHEN 'pr_ready' THEN 'pr_ready'
           WHEN 'pr_failed' THEN 'delivery_failed'
           WHEN 'merged' THEN 'merged'
           ELSE status_code
         END
       WHERE status_code IS NULL;

      UPDATE rail_pr_deliveries
         SET decision = 'superseded',
             status_code = 'superseded',
             updated_at = datetime('now')
       WHERE decision NOT IN ('merged', 'discarded', 'superseded')
         AND rowid NOT IN (
           SELECT MAX(rowid)
             FROM rail_pr_deliveries
            WHERE decision NOT IN ('merged', 'discarded', 'superseded')
            GROUP BY rail_index
         );

      CREATE UNIQUE INDEX IF NOT EXISTS idx_rail_pr_deliveries_one_active_per_rail
        ON rail_pr_deliveries(rail_index)
        WHERE decision NOT IN ('merged', 'discarded', 'superseded');
    `)
  },

  // Migration 49: repair the exact legacy false-failure shape that motivated
  // the orthogonal lifecycle. Older settlement code could write
  // decision='implementation_failed' after every loop had durably succeeded,
  // solely because commit/ref delivery failed. Reclassify only rows whose full
  // run set is present and terminal; ambiguous rows remain conservative. This
  // migration also makes truthful no-change acknowledgement (`completed`) a
  // terminal generation for the one-active-per-rail invariant.
  (db) => {
    const legacyRows = db.prepare(`
      SELECT id, run_ids, branches
        FROM rail_pr_deliveries
       WHERE decision = 'implementation_failed'
    `).all() as Array<{ id: string; run_ids: string; branches: string }>

    const update = db.prepare(`
      UPDATE rail_pr_deliveries
         SET decision = 'pr_failed',
             implementation_outcome = ?,
             delivery_outcome = 'blocked',
             status_code = 'settlement_interrupted',
             status_detail = ?,
             branches = ?,
             updated_at = datetime('now')
       WHERE id = ? AND decision = 'implementation_failed'
    `)

    for (const row of legacyRows) {
      let runIds: string[] = []
      try {
        const parsed = JSON.parse(row.run_ids) as unknown
        if (Array.isArray(parsed)) {
          runIds = [...new Set(parsed.filter((value): value is string => typeof value === 'string' && value.length > 0))]
        }
      } catch { /* malformed legacy evidence stays conservative */ }
      if (runIds.length === 0) continue

      const placeholders = runIds.map(() => '?').join(',')
      const runs = db.prepare(`
        SELECT id, status, final_outcome
          FROM loop_runs
         WHERE id IN (${placeholders})
      `).all(...runIds) as Array<{ id: string; status: string; final_outcome: string | null }>
      if (runs.length !== runIds.length || runs.some((run) => run.status !== 'completed')) continue
      const outcomes = new Map(runs.map((run) => [run.id, run.final_outcome]))
      const succeeded = runIds.filter((runId) => outcomes.get(runId) === 'success').length
      if (succeeded === 0) continue

      let branches: unknown[] = []
      try {
        const parsed = JSON.parse(row.branches) as unknown
        if (Array.isArray(parsed)) branches = parsed
      } catch { /* retain an empty evidence set rather than malformed JSON */ }
      const repairedBranches = branches.map((value, index) => {
        if (!value || typeof value !== 'object') return value
        const unit = value as Record<string, unknown>
        const runId = runIds[index]
        const implementationSucceeded = runId ? outcomes.get(runId) === 'success' : succeeded === runIds.length
        return {
          ...unit,
          ...(runId ? { runId } : {}),
          implementationOutcome: implementationSucceeded ? 'succeeded' : 'failed',
          deliveryOutcome: implementationSucceeded ? 'blocked' : 'not_started',
          ...(implementationSucceeded ? { failureCode: 'settlement_interrupted' } : {}),
        }
      })
      update.run(
        succeeded === runIds.length ? 'succeeded' : 'partially_succeeded',
        'Recovered the successful implementation result from durable run logs; legacy delivery settlement was interrupted.',
        JSON.stringify(repairedBranches),
        row.id,
      )
    }

    db.exec(`
      DROP INDEX IF EXISTS idx_rail_pr_deliveries_one_active_per_rail;
      CREATE UNIQUE INDEX idx_rail_pr_deliveries_one_active_per_rail
        ON rail_pr_deliveries(rail_index)
        WHERE decision NOT IN ('completed', 'merged', 'discarded', 'superseded');
    `)
  },

  // Migration 50: terminal Safe-PR decisions and their ticket-file mutation
  // cross SQLite/JSON boundaries. Persist an idempotent outbox row in the same
  // transaction as the terminal decision so a crash can never leave tickets
  // parked on_review with no legal action left to replay.
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS rail_pr_ticket_effects (
        delivery_id        TEXT PRIMARY KEY,
        ticket_ids         TEXT NOT NULL,
        causal_owners      TEXT NOT NULL DEFAULT '{}',
        applied_ticket_ids TEXT,
        target_status      TEXT NOT NULL CHECK (target_status IN ('todo', 'done')),
        jira_action        TEXT NOT NULL CHECK (jira_action IN ('discard', 'merged', 'completed', 'refine', 'backlog')),
        pr_url             TEXT,
        attempts           INTEGER NOT NULL DEFAULT 0,
        last_error         TEXT,
        tickets_applied_at TEXT,
        jira_enqueued_at   TEXT,
        completed_at       TEXT,
        created_at         TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at         TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_rail_pr_ticket_effects_pending
        ON rail_pr_ticket_effects(completed_at)
        WHERE completed_at IS NULL;
    `)

    // Keep the migration restart-safe for development DBs that may have run an
    // earlier migration-50 draft before these phase columns were added. Shipped
    // migrations remain atomic, but additive guards make local upgrade testing
    // deterministic as well.
    const effectCols = new Set(
      (db.prepare(`PRAGMA table_info(rail_pr_ticket_effects)`).all() as { name: string }[])
        .map((row) => row.name),
    )
    if (!effectCols.has('applied_ticket_ids')) {
      db.exec(`ALTER TABLE rail_pr_ticket_effects ADD COLUMN applied_ticket_ids TEXT`)
    }
    if (!effectCols.has('tickets_applied_at')) {
      db.exec(`ALTER TABLE rail_pr_ticket_effects ADD COLUMN tickets_applied_at TEXT`)
    }
    if (!effectCols.has('jira_enqueued_at')) {
      db.exec(`ALTER TABLE rail_pr_ticket_effects ADD COLUMN jira_enqueued_at TEXT`)
    }
    if (!effectCols.has('causal_owners')) {
      db.exec(`ALTER TABLE rail_pr_ticket_effects ADD COLUMN causal_owners TEXT NOT NULL DEFAULT '{}'`)
    }
  },

  // Migration 51: a development build briefly shipped migration 50 without
  // phase columns and with a CHECK that allowed only discard/merged. A DB that
  // already records version 50 will never rerun its edited body, so rebuild the
  // table once, preserve every row, and install the complete action contract.
  // Migration 52 owns the causal historical backfill after both schemas exist.
  (db) => {
    const table = db.prepare(`
      SELECT sql FROM sqlite_master
       WHERE type = 'table' AND name = 'rail_pr_ticket_effects'
    `).get() as { sql: string | null } | undefined

    const createFullTable = (name: string): void => {
      db.exec(`
        CREATE TABLE ${name} (
          delivery_id        TEXT PRIMARY KEY,
          ticket_ids         TEXT NOT NULL,
          causal_owners      TEXT NOT NULL DEFAULT '{}',
          applied_ticket_ids TEXT,
          target_status      TEXT NOT NULL CHECK (target_status IN ('todo', 'done')),
          jira_action        TEXT NOT NULL CHECK (jira_action IN ('discard', 'merged', 'completed', 'refine', 'backlog')),
          pr_url             TEXT,
          attempts           INTEGER NOT NULL DEFAULT 0,
          last_error         TEXT,
          tickets_applied_at TEXT,
          jira_enqueued_at   TEXT,
          completed_at       TEXT,
          created_at         TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at         TEXT NOT NULL DEFAULT (datetime('now'))
        )
      `)
    }

    if (!table) {
      createFullTable('rail_pr_ticket_effects')
    } else {
      const cols = new Set(
        (db.prepare(`PRAGMA table_info(rail_pr_ticket_effects)`).all() as { name: string }[])
          .map((row) => row.name),
      )
      const sql = table.sql ?? ''
      const complete = ['causal_owners', 'applied_ticket_ids', 'tickets_applied_at', 'jira_enqueued_at']
        .every((column) => cols.has(column)) &&
        ['completed', 'refine', 'backlog'].every((action) => sql.includes(`'${action}'`))

      if (!complete) {
        db.exec(`DROP TABLE IF EXISTS rail_pr_ticket_effects_v51`)
        createFullTable('rail_pr_ticket_effects_v51')
        const value = (column: string, fallback: string): string => cols.has(column) ? column : fallback
        db.exec(`
          INSERT INTO rail_pr_ticket_effects_v51 (
            delivery_id, ticket_ids, causal_owners, applied_ticket_ids, target_status,
            jira_action, pr_url, attempts, last_error, tickets_applied_at,
            jira_enqueued_at, completed_at, created_at, updated_at
          )
          SELECT
            ${value('delivery_id', "''")},
            ${value('ticket_ids', "'[]'")},
            ${value('causal_owners', "'{}'")},
            ${value('applied_ticket_ids', 'NULL')},
            ${value('target_status', "'todo'")},
            ${value('jira_action', "'backlog'")},
            ${value('pr_url', 'NULL')},
            ${value('attempts', '0')},
            ${value('last_error', 'NULL')},
            ${value('tickets_applied_at', 'NULL')},
            ${value('jira_enqueued_at', 'NULL')},
            ${value('completed_at', 'NULL')},
            ${value('created_at', "datetime('now')")},
            ${value('updated_at', "datetime('now')")}
          FROM rail_pr_ticket_effects;

          DROP TABLE rail_pr_ticket_effects;
          ALTER TABLE rail_pr_ticket_effects_v51 RENAME TO rail_pr_ticket_effects;
        `)
      }
    }

    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_rail_pr_ticket_effects_pending
        ON rail_pr_ticket_effects(completed_at)
        WHERE completed_at IS NULL
    `)
  },

  // Migration 52: bind every ticket effect to the SQLite ticket-generation
  // owner that created it. Historical terminal rows are backfilled only when
  // their run_ids still own the ticket; an old merge/discard can therefore
  // never mutate a newer iteration merely because it is also on_review.
  (db) => {
    // Some development builds recorded migration 45 before its ownership
    // table was added. Repair that incomplete historical shape before the
    // causal backfill so one damaged project DB cannot prevent app startup.
    db.exec(`
      CREATE TABLE IF NOT EXISTS ticket_outcome_ownership (
        ticket_id   INTEGER PRIMARY KEY,
        owner_id    TEXT NOT NULL,
        generation  INTEGER NOT NULL DEFAULT 1,
        claimed_at  TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_ticket_outcome_owner
        ON ticket_outcome_ownership(owner_id);
    `)
    const cols = new Set(
      (db.prepare(`PRAGMA table_info(rail_pr_ticket_effects)`).all() as { name: string }[])
        .map((row) => row.name),
    )
    if (!cols.has('causal_owners')) {
      db.exec(`ALTER TABLE rail_pr_ticket_effects ADD COLUMN causal_owners TEXT NOT NULL DEFAULT '{}'`)
    }
    backfillTerminalRailPrTicketEffects(db)
  },

  // Migration 53: an allocation rollback is the one legal way a previously
  // superseded delivery can become active again. Persist the failed replacement
  // id on the restored predecessor so clients can distinguish that explicit
  // rollback from an ordinary stale non-terminal replay.
  (db) => {
    const cols = new Set(
      (db.prepare(`PRAGMA table_info(rail_pr_deliveries)`).all() as { name: string }[])
        .map((row) => row.name),
    )
    if (!cols.has('restored_from_delivery_id')) {
      db.exec(`ALTER TABLE rail_pr_deliveries ADD COLUMN restored_from_delivery_id TEXT`)
    }
  },

  // Migration 54: automatic worktree release quarantines authenticated overlay
  // roots instead of deleting them. Persist the bounded archive locations so
  // recovery remains discoverable after restart and card refresh.
  (db) => {
    const cols = new Set(
      (db.prepare(`PRAGMA table_info(rail_pr_deliveries)`).all() as { name: string }[])
        .map((row) => row.name),
    )
    if (!cols.has('safety_archives')) {
      db.exec(`ALTER TABLE rail_pr_deliveries ADD COLUMN safety_archives TEXT NOT NULL DEFAULT '[]'`)
    }
  },

  // Migration 55: Agent Studio history belongs to a provider-native role
  // catalog. The same logical custom role id can validly exist for Claude and
  // Kimi in one project; keying history only by agent_name mixed bodies and
  // version counters across those catalogs. Legacy rows predate provider-aware
  // Studio and therefore belong to Claude.
  (db) => {
    const versionCols = new Set(
      (db.prepare(`PRAGMA table_info(agent_versions)`).all() as { name: string }[])
        .map((row) => row.name),
    )
    if (!versionCols.has('provider')) {
      db.exec(`
        ALTER TABLE agent_versions RENAME TO agent_versions_v54;
        CREATE TABLE agent_versions (
          id           INTEGER PRIMARY KEY AUTOINCREMENT,
          provider     TEXT    NOT NULL DEFAULT 'claude',
          agent_name   TEXT    NOT NULL,
          version      INTEGER NOT NULL,
          body         TEXT    NOT NULL,
          created_at   INTEGER NOT NULL,
          UNIQUE (provider, agent_name, version)
        );
        INSERT INTO agent_versions (id, provider, agent_name, version, body, created_at)
          SELECT id, 'claude', agent_name, version, body, created_at
            FROM agent_versions_v54;
        DROP TABLE agent_versions_v54;
        CREATE INDEX idx_agent_versions_provider_name
          ON agent_versions(provider, agent_name);
      `)
    }

    const testCols = new Set(
      (db.prepare(`PRAGMA table_info(agent_tests)`).all() as { name: string }[])
        .map((row) => row.name),
    )
    if (!testCols.has('provider')) {
      db.exec(`ALTER TABLE agent_tests ADD COLUMN provider TEXT NOT NULL DEFAULT 'claude'`)
    }
    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_agent_tests_provider_name
        ON agent_tests(provider, agent_name)
    `)
  },

  // Migration 56: nontech-review-experience Wave 1 — two additive nullable
  // JSON columns on rail_pr_deliveries. `spec_snapshot` freezes each covered
  // ticket's title/description/labels at LAUNCH so the review packet renders
  // what the user actually asked (the live store can be edited mid-run).
  // `settle_evidence` persists the deterministic settle-time harvest (the
  // VERIFICATION sentinel, the verify step's output tail, the reviewer's
  // confidence-score.json) captured BEFORE worktree release — the packet's
  // proof sections survive worktree teardown. NULL on legacy rows = honest
  // "not captured". Additive + idempotent (guarded by PRAGMA table_info).
  (db) => {
    const cols = (db.prepare(`PRAGMA table_info(rail_pr_deliveries)`).all() as { name: string }[])
      .map((r) => r.name)
    if (!cols.includes('spec_snapshot')) {
      db.exec(`ALTER TABLE rail_pr_deliveries ADD COLUMN spec_snapshot TEXT`)
    }
    if (!cols.includes('settle_evidence')) {
      db.exec(`ALTER TABLE rail_pr_deliveries ADD COLUMN settle_evidence TEXT`)
    }
  },

  // Migration 57: nontech-review-experience Wave 3 — revision metadata on the
  // NEW delivery generation a revision creates. `revision_note` is the user's
  // one-sentence instruction (so packet v2 can show what was asked to change)
  // and `revision_of` points at the generation being revised. Deliberately NOT
  // a new `decision` value: an unknown decision makes older clients drop the
  // whole PR card, and the shipped generation/supersession model already
  // expresses "a newer attempt replaced the previous one". Additive +
  // idempotent; NULL on every pre-existing row and on ordinary launches.
  (db) => {
    const cols = (db.prepare(`PRAGMA table_info(rail_pr_deliveries)`).all() as { name: string }[])
      .map((r) => r.name)
    if (!cols.includes('revision_note')) {
      db.exec(`ALTER TABLE rail_pr_deliveries ADD COLUMN revision_note TEXT`)
    }
    if (!cols.includes('revision_of')) {
      db.exec(`ALTER TABLE rail_pr_deliveries ADD COLUMN revision_of TEXT`)
    }
  },

  // Migration 58: premium-milestone-progress — server-durable milestone launch
  // chains. One row per sequential "Launch Milestone": the chunk plan, the
  // chunk in flight (rail / runs / delivery), the branch the next chunk stacks
  // on, and a CAS status. The partial unique index enforces ONE non-terminal
  // chain per milestone. Additive; nothing else references it.
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS milestone_launch_chains (
        id                   TEXT PRIMARY KEY,
        milestone_n          INTEGER NOT NULL,
        milestone_id         TEXT NOT NULL,
        mode                 TEXT NOT NULL,
        chunks               TEXT NOT NULL DEFAULT '[]',
        next_chunk           INTEGER NOT NULL DEFAULT 0,
        current_rail_index   INTEGER,
        current_run_ids      TEXT NOT NULL DEFAULT '[]',
        current_delivery_id  TEXT,
        integration_branch   TEXT,
        head_branch          TEXT,
        status               TEXT NOT NULL DEFAULT 'running',
        pause_reason         TEXT,
        launched             TEXT NOT NULL DEFAULT '[]',
        last_run_outcome     TEXT,
        auto_advance         INTEGER NOT NULL DEFAULT 1,
        retry_chunk          INTEGER,
        created_at           TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at           TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_milestone_chains_active
        ON milestone_launch_chains(milestone_n) WHERE status IN ('running','waiting','paused','awaiting_approval');
      CREATE INDEX IF NOT EXISTS idx_milestone_chains_status ON milestone_launch_chains(status);
    `)
  },
  // Migration 59: coordinated repository execution and grouped delivery.
  migrateMultiRepoExecution,
  // Migration 60: repository-scoped provenance and code identity.
  migrateRepositoryProvenance,
  // Migration 61: version and evidence identity of recorded-change explanations.
  migrateFileStoryMetadata,
  // Migration 62: pr-follow-up-fixes — the frozen review follow-up scope a launch
  // was approved with (`follow_up`, JSON PrFollowUp: selected comments, required
  // outcomes, exclusions, verification, OpenSpec change name, id/version/hash).
  // Lives on the DELIVERY, never on the spec: a follow-up must not rewrite the
  // ticket description (Jira-synced on linked projects). Additive + idempotent;
  // NULL on every pre-existing row and on ordinary launches.
  (db) => {
    const cols = (db.prepare(`PRAGMA table_info(rail_pr_deliveries)`).all() as { name: string }[]).map((r) => r.name)
    if (!cols.includes('follow_up')) db.exec(`ALTER TABLE rail_pr_deliveries ADD COLUMN follow_up TEXT`)
  },
  // Migration 63: spec-addenda — the frozen identity (ticketId/id/kind/title/
  // hash) of the spec addenda a launch carried (`spec_addenda`, JSON
  // SpecAddendaSnapshotEntry[]). The addenda themselves live on the TICKET
  // (local-tickets.json, schema 1.4); the delivery only records which ones
  // this generation was briefed with, so the packet can report them and a
  // discard can reopen exactly those. Additive + idempotent; NULL when none.
  (db) => {
    const cols = (db.prepare(`PRAGMA table_info(rail_pr_deliveries)`).all() as { name: string }[]).map((r) => r.name)
    if (!cols.includes('spec_addenda')) db.exec(`ALTER TABLE rail_pr_deliveries ADD COLUMN spec_addenda TEXT`)
  },
  // Migration 64: frozen Core definition launches and restart/fork provenance.
  // Historical runs stay NULL (legacy); no graph is silently migrated to v2.
  (db) => {
    const cols = new Set((db.prepare('PRAGMA table_info(loop_runs)').all() as { name: string }[]).map(row => row.name))
    for (const [name, type] of Object.entries({ run_request_json: 'TEXT', engine_version: 'INTEGER', fork_of: 'TEXT',
      runtime_metadata_json: 'TEXT', runtime_status_json: 'TEXT', core_revision: 'INTEGER', core_event_cursor: 'INTEGER',
      fork_cut_json: 'TEXT', restart_reason: 'TEXT' })) {
      if (!cols.has(name)) db.exec(`ALTER TABLE loop_runs ADD COLUMN ${name} ${type}`)
    }
    db.exec('CREATE INDEX IF NOT EXISTS idx_loop_runs_fork_of ON loop_runs(fork_of)')
  },
  // Migration 65: definition execution claims — the synchronous admission guard
  // that keeps a v2 run and its forks from writing to one shared worktree at the
  // same time. A row is a LIVE owner, never a paused run: settlement, cancel and
  // restart reconciliation delete it. Additive + idempotent.
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS definition_execution_claims (
        run_id                 TEXT PRIMARY KEY,
        owner                  TEXT NOT NULL,
        repository_mounts_json TEXT NOT NULL,
        claimed_at             TEXT NOT NULL DEFAULT (datetime('now')),
        heartbeat_at           TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_definition_execution_claims_owner ON definition_execution_claims(owner);
    `)
  },
  // Migration 66: observed legacy launches, independent of release eligibility.
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS legacy_launch_events (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL CHECK (kind IN ('legacy_loop_traversal','queue_manager_slash','merge_back')),
        project_id TEXT NOT NULL,
        run_id TEXT,
        at TEXT NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_legacy_launch_identity ON legacy_launch_events(kind, run_id) WHERE run_id IS NOT NULL;
      CREATE INDEX IF NOT EXISTS idx_legacy_launch_at ON legacy_launch_events(at);
    `)
  },
  // Migration 67: original isolated-delivery continuation, admitted before Core starts.
  (db) => {
    db.exec(`
      CREATE TABLE definition_delivery_settlements (
        delivery_id TEXT NOT NULL REFERENCES rail_pr_deliveries(id),
        run_id TEXT NOT NULL,
        project_id TEXT NOT NULL,
        snapshot_json TEXT NOT NULL,
        result_json TEXT,
        provenance_recorded INTEGER NOT NULL DEFAULT 0 CHECK(provenance_recorded IN (0,1)),
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        PRIMARY KEY (delivery_id, run_id)
      );
      CREATE INDEX idx_definition_delivery_run ON definition_delivery_settlements(run_id);
    `)
  },
  // Migration 68: durable fork admission and transfer of settlement ownership.
  (db) => {
    db.exec(`
      CREATE TABLE definition_fork_operations (
        project_id TEXT NOT NULL,
        source_run_id TEXT NOT NULL REFERENCES loop_runs(id),
        request_id TEXT NOT NULL,
        child_run_id TEXT NOT NULL UNIQUE,
        request_json TEXT NOT NULL,
        result_json TEXT,
        adopted INTEGER NOT NULL DEFAULT 0 CHECK(adopted IN (0,1)),
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        PRIMARY KEY (project_id, source_run_id, request_id)
      );
      CREATE UNIQUE INDEX idx_definition_fork_adopted_source ON definition_fork_operations(source_run_id) WHERE adopted=1;
      ALTER TABLE definition_delivery_settlements ADD COLUMN superseded_by TEXT;
    `)
  },
  // Migration 69: durable runtime-history expiration, independent of UI dismissal.
  // The token identifies owned quarantine for restart-safe cleanup; historical
  // job/loop accounting remains in its original tables.
  (db) => {
    db.exec(`
      CREATE TABLE runtime_retention_policy (
        id INTEGER PRIMARY KEY CHECK(id=1),
        days INTEGER CHECK(days IS NULL OR (days BETWEEN 1 AND 3650))
      );
      CREATE TABLE runtime_retention_records (
        run_id TEXT PRIMARY KEY,
        expired_at TEXT NOT NULL,
        disposition TEXT NOT NULL CHECK(disposition IN ('settled','discarded')),
        previous_status TEXT NOT NULL,
        quarantine_token TEXT NOT NULL UNIQUE,
        summary_json TEXT NOT NULL
      );
    `)
  },
  // Migration 70: the Batch rail mode was removed — `implement` already runs
  // every rail ticket in one aggregate run. Stored batch rails become implement.
  (db) => {
    db.exec(`UPDATE rails SET mode='implement' WHERE mode IN ('batch-implement','batch')`)
  },

  // Migration 71: source-bound rail relaunch. NULL preserves historical rows;
  // new attempts freeze their admitted launch options before agent execution.
  (db) => {
    for (const table of ['rail_pr_deliveries', 'loop_runs']) {
      const columns = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]
      if (!columns.some(column => column.name === 'launch_config_json')) db.exec(`ALTER TABLE ${table} ADD COLUMN launch_config_json TEXT`)
    }
  },

  // Migration 72: delivery-decision-times — first-write-wins ISO instants of
  // the review lifecycle on each delivery: when it became reviewable
  // (`on_review_at`), first received a human decision (`decided_at`), was
  // published for review (`published_at`) and merged (`merged_at`). None of
  // them is derivable exactly from existing columns (`updated_at` moves on any
  // later patch), so historical rows stay NULL — unknown, never zero.
  // Additive + idempotent; self-contained so parallel appends cannot collide.
  (db) => {
    const columns = new Set((db.prepare('PRAGMA table_info(rail_pr_deliveries)').all() as { name: string }[]).map(column => column.name))
    for (const name of ['on_review_at', 'decided_at', 'published_at', 'merged_at']) {
      if (!columns.has(name)) db.exec(`ALTER TABLE rail_pr_deliveries ADD COLUMN ${name} TEXT`)
    }
  },

  // Migration 73: agent actions audit log (what each run read, wrote, ran,
  // called over MCP or fetched). Targets only — never file contents or
  // environment values. Retention is a project setting (default 30 days).
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS agent_actions (
        id      INTEGER PRIMARY KEY,
        run_id  TEXT NOT NULL,
        job_id  TEXT,
        role    TEXT NOT NULL,
        kind    TEXT NOT NULL CHECK(kind IN ('read','write','exec','mcp','network')),
        target  TEXT NOT NULL,
        hash    TEXT,
        ts      TEXT NOT NULL,
        source  TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_agent_actions_run ON agent_actions(run_id, ts);
      CREATE INDEX IF NOT EXISTS idx_agent_actions_ts ON agent_actions(ts);
    `)
  },

  // Migration 74: Intent mode (server/modules/flow). One row per Intent; it owns its
  // worktree until a rail adopts it (the adoption inserts the rail_worktrees row
  // and sets state='handed_off' in one transaction). `ticket_id` is NULL only
  // while the start saga has not created the placeholder spec: the row is the
  // saga's durable anchor, and the partial unique index arbitrates concurrent
  // starts (at most one active or paused Intent per conversation).
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS flow_sessions (
        id              TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        ticket_id       INTEGER,
        state           TEXT NOT NULL CHECK (state IN ('active','paused','handed_off','delivered','discarded','needs-review')),
        branch          TEXT,
        worktree_path   TEXT,
        base_sha        TEXT,
        head_sha        TEXT,
        core_session_id TEXT,
        rail_index      INTEGER,
        delivery_id     TEXT,
        step            TEXT CHECK (step IS NULL OR step IN ('start:ticket','start:worktree','start:session','handoff:freeze','handoff:launch')),
        created_at      TEXT NOT NULL,
        updated_at      TEXT NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_flow_sessions_open_conversation
        ON flow_sessions(conversation_id) WHERE state IN ('active','paused');
      CREATE INDEX IF NOT EXISTS idx_flow_sessions_conversation ON flow_sessions(conversation_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_flow_sessions_ticket ON flow_sessions(ticket_id);
    `)
  },

  // Migration 75: Intent settlement effects (Intent -> Spec, arch section 4.6).
  // One row per durable effect, keyed `flow:<flowId>:<kind>`; executed in
  // `seq` order with attempts/backoff and replayed at startup. A failure
  // never blocks the delivery.
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS flow_effects (
        effect_key      TEXT PRIMARY KEY,
        flow_id         TEXT NOT NULL,
        kind            TEXT NOT NULL CHECK (kind IN ('rewrite-spec','jira-create','jira-review')),
        seq             INTEGER NOT NULL,
        status          TEXT NOT NULL CHECK (status IN ('pending','done','skipped','failed')),
        attempts        INTEGER NOT NULL DEFAULT 0,
        last_error      TEXT,
        note            TEXT,
        next_attempt_at TEXT,
        created_at      TEXT NOT NULL,
        updated_at      TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_flow_effects_flow ON flow_effects(flow_id, seq);
      CREATE INDEX IF NOT EXISTS idx_flow_effects_pending ON flow_effects(status) WHERE status = 'pending';
      CREATE INDEX IF NOT EXISTS idx_flow_sessions_delivery ON flow_sessions(delivery_id);
    `)
  },

  // Migration 76: spec triage (launch-triage). Each rail launch records the
  // loop the triage recommended and the loop actually launched, so loop
  // economics can compute triage accuracy (matched / total). NULL on history.
  (db) => {
    const cols = new Set((db.prepare(`PRAGMA table_info(rail_pr_deliveries)`).all() as { name: string }[]).map((r) => r.name))
    if (!cols.has('recommended_loop')) db.exec(`ALTER TABLE rail_pr_deliveries ADD COLUMN recommended_loop TEXT`)
    if (!cols.has('chosen_loop')) db.exec(`ALTER TABLE rail_pr_deliveries ADD COLUMN chosen_loop TEXT`)
  },

  // Migration 77: architect clarifications on Jira (feedback-2026-10 task 3.2).
  // One row per clarifications comment Desktop posted on a linked issue (the
  // questions a run paused on, or the assumptions it proceeded with). The poll
  // imports later human replies on that issue as `clarification` addenda;
  // `imported_comment_ids` keeps the import idempotent across restarts.
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS jira_clarification_threads (
        id                   TEXT PRIMARY KEY,
        run_id               TEXT NOT NULL,
        ticket_id            INTEGER NOT NULL,
        jira_issue_id        TEXT NOT NULL,
        kind                 TEXT NOT NULL CHECK (kind IN ('questions','assumptions')),
        marker               TEXT NOT NULL,
        state                TEXT NOT NULL CHECK (state IN ('open','answered','closed')),
        imported_comment_ids TEXT NOT NULL DEFAULT '[]',
        created_at           TEXT NOT NULL,
        updated_at           TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_jira_clarification_threads_open ON jira_clarification_threads(state, created_at);
    `)
  },

  // Migration 78: Back to Intent (feedback-2026-10 Intent → Spec repair). When a
  // Intent → Spec delivery stopped with requested changes and its worktree went
  // back to the Intent, the review the agent must address in its NEXT turn.
  // Cleared once a turn delivered it (or the Intent is handed off again).
  (db) => {
    const cols = new Set((db.prepare('PRAGMA table_info(flow_sessions)').all() as Array<{ name: string }>).map((c) => c.name))
    if (!cols.has('return_briefing')) db.exec('ALTER TABLE flow_sessions ADD COLUMN return_briefing TEXT')
  },

  // Migration 79: the OpenSpec change ids this Intent's own Intent → Spec runs
  // derived (JSON array, most recent last). A returned worktree still carries
  // that active change: the next freeze allows it and the next run re-derives
  // it in place instead of creating another.
  (db) => {
    const cols = new Set((db.prepare('PRAGMA table_info(flow_sessions)').all() as Array<{ name: string }>).map((c) => c.name))
    if (!cols.has('derived_changes')) db.exec('ALTER TABLE flow_sessions ADD COLUMN derived_changes TEXT')
  },

  // Migration 80: the project repository an Intent session runs in (workspace projects
  // and multi-repository projects). NULL ⇒ the primary repository at the
  // project root, exactly as every Intent before it.
  (db) => {
    const cols = new Set((db.prepare('PRAGMA table_info(flow_sessions)').all() as Array<{ name: string }>).map((c) => c.name))
    if (!cols.has('repository_id')) db.exec('ALTER TABLE flow_sessions ADD COLUMN repository_id TEXT')
  },

  // Migration 81: a real `closed` Intent state. Closing a needs-review Intent keeps
  // its branch (nothing is released), which `discarded` (worktree and branch
  // removed) misrepresented. SQLite cannot alter a CHECK constraint, so the
  // table is rebuilt with every row, column and index preserved (flow_sessions
  // has no triggers and no foreign keys). Rows closed before this migration
  // stay `discarded`: nothing durable tells them apart.
  (db) => {
    const cols = new Set((db.prepare('PRAGMA table_info(flow_sessions)').all() as Array<{ name: string }>).map((c) => c.name))
    if (cols.size === 0) return
    const value = (column: string): string => (cols.has(column) ? column : 'NULL')
    db.exec(`
      DROP TABLE IF EXISTS flow_sessions_v81;
      CREATE TABLE flow_sessions_v81 (
        id              TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        ticket_id       INTEGER,
        state           TEXT NOT NULL CHECK (state IN ('active','paused','handed_off','delivered','discarded','closed','needs-review')),
        branch          TEXT,
        worktree_path   TEXT,
        base_sha        TEXT,
        head_sha        TEXT,
        core_session_id TEXT,
        rail_index      INTEGER,
        delivery_id     TEXT,
        step            TEXT CHECK (step IS NULL OR step IN ('start:ticket','start:worktree','start:session','handoff:freeze','handoff:launch')),
        created_at      TEXT NOT NULL,
        updated_at      TEXT NOT NULL,
        return_briefing TEXT,
        derived_changes TEXT,
        repository_id   TEXT
      );
      INSERT INTO flow_sessions_v81 (id, conversation_id, ticket_id, state, branch, worktree_path, base_sha, head_sha,
        core_session_id, rail_index, delivery_id, step, created_at, updated_at, return_briefing, derived_changes, repository_id)
      SELECT id, conversation_id, ticket_id, state, branch, worktree_path, base_sha, head_sha,
        core_session_id, rail_index, delivery_id, step, created_at, updated_at,
        ${value('return_briefing')}, ${value('derived_changes')}, ${value('repository_id')}
      FROM flow_sessions ORDER BY rowid;
      DROP TABLE flow_sessions;
      ALTER TABLE flow_sessions_v81 RENAME TO flow_sessions;
      CREATE UNIQUE INDEX IF NOT EXISTS idx_flow_sessions_open_conversation
        ON flow_sessions(conversation_id) WHERE state IN ('active','paused');
      CREATE INDEX IF NOT EXISTS idx_flow_sessions_conversation ON flow_sessions(conversation_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_flow_sessions_ticket ON flow_sessions(ticket_id);
      CREATE INDEX IF NOT EXISTS idx_flow_sessions_delivery ON flow_sessions(delivery_id);
    `)
  },

  // Migration 82: where an Intent session's spec came from. 'existing' ⇒ the person's own
  // spec started in Intent (restored on discard, never deleted; its original
  // content is kept as a comment before the settlement rewrites it). NULL ⇒
  // the Intent's placeholder spec, exactly as every Intent before it.
  (db) => {
    const cols = new Set((db.prepare('PRAGMA table_info(flow_sessions)').all() as Array<{ name: string }>).map((c) => c.name))
    if (!cols.has('spec_origin')) db.exec("ALTER TABLE flow_sessions ADD COLUMN spec_origin TEXT CHECK (spec_origin IS NULL OR spec_origin IN ('placeholder','existing'))")
  },

  // Migration 83: rail_pr_deliveries.local_stash — JSON LocalStashRecord of the
  // user's own uncommitted changes that "Integrate locally" saved as a git stash
  // (by commit sha) before advancing the target branch. Durable so a restart
  // between stash and restore re-applies them; NULL on every other delivery.
  (db) => {
    const cols = new Set((db.prepare('PRAGMA table_info(rail_pr_deliveries)').all() as Array<{ name: string }>).map((c) => c.name))
    if (!cols.has('local_stash')) db.exec('ALTER TABLE rail_pr_deliveries ADD COLUMN local_stash TEXT')
  },

  // Migration 84: loop_runs.failure_diagnosis — JSON FailureDiagnosis of a run
  // that ended failed / blocked / stalled (Core's contract 5.8 classification,
  // or the one Desktop derived from its own signals). NULL for every other run
  // and for runs that finished before this column; readers re-derive then.
  (db) => {
    const cols = new Set((db.prepare('PRAGMA table_info(loop_runs)').all() as Array<{ name: string }>).map((c) => c.name))
    if (!cols.has('failure_diagnosis')) db.exec('ALTER TABLE loop_runs ADD COLUMN failure_diagnosis TEXT')
  },

  // Migration 85: loop_runs.run_cap_usd — the per-run soft cap ("pause and ask
  // at $X") the run was launched with, as raised or waived on a resume. NULL ⇒
  // never set (the project/app default applies); 0 ⇒ explicitly no cap for
  // this run. Persisted so a restart keeps the choice the person made.
  (db) => {
    const cols = new Set((db.prepare('PRAGMA table_info(loop_runs)').all() as Array<{ name: string }>).map((c) => c.name))
    if (!cols.has('run_cap_usd')) db.exec('ALTER TABLE loop_runs ADD COLUMN run_cap_usd REAL')
  },

  // Migration 86: job-log search (CD6). An FTS5 trigram index over job
  // commands, loop names, phase titles and failure-diagnosis kind/detail —
  // never raw token streams (see db/job-search.ts). The index is derived data:
  // this migration creates it and runs the idempotent backfill; settle/phase
  // events keep it current afterwards.
  (db) => {
    createJobSearchSchema(db)
    rebuildJobSearchIndex(db)
  },

  // Migration 87: Freestyle stopped being a rail mode (it is a gallery loop
  // now). A rail still stored as `freestyle` (or its pre-rename spelling
  // `ultracode`) folds to `implement`; tickets, profile and engine stay.
  // Jobs and loop runs that already ran in that mode are history and untouched.
  (db) => {
    db.exec("UPDATE rails SET mode = 'implement' WHERE mode IN ('freestyle', 'ultracode')")
  },

  // Migration 88: host-task dispatches (pr-ci-loop, Core capability hostTasks).
  // A definition run paused on a MACHINE interrupt is resolved by a Desktop
  // handler; the dispatch is persisted before the handler acts and its result
  // before Core is resumed, so a restart between the effect and the resume
  // replays the recorded result instead of repeating the effect.
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS host_task_dispatches (
        run_id       TEXT NOT NULL,
        interrupt_id TEXT NOT NULL,
        task         TEXT NOT NULL,
        status       TEXT NOT NULL CHECK (status IN ('running', 'resolved')),
        attempts     INTEGER NOT NULL DEFAULT 0,
        result_json  TEXT,
        created_at   TEXT NOT NULL,
        updated_at   TEXT NOT NULL,
        PRIMARY KEY (run_id, interrupt_id)
      )
    `)
  },

  // Migration 89: per-mission resource history. A server-side recorder samples a
  // mission's CPU/memory/process totals while it works so the Resources popover
  // can show the whole run after a reload or restart. Rows belong to the
  // conversation and go with it (ON DELETE CASCADE); the recorder caps each
  // conversation's rows, so this table stays small.
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS mission_resource_samples (
        conversation_id TEXT    NOT NULL REFERENCES chat_conversations(id) ON DELETE CASCADE,
        at              INTEGER NOT NULL,
        cpu_percent     REAL    NOT NULL,
        memory_bytes    INTEGER NOT NULL,
        process_count   INTEGER NOT NULL,
        PRIMARY KEY (conversation_id, at)
      ) WITHOUT ROWID
    `)
  },

  // Migration 90: Agent Mode conversations live in the desktop database, not in
  // chat_conversations. Keep their samples in the owning project's database too,
  // without a cross-database foreign key. Preserve cleanup for project chats.
  (db) => {
    db.exec(`
      CREATE TABLE mission_resource_samples_v90 (
        conversation_id TEXT NOT NULL,
        at INTEGER NOT NULL,
        cpu_percent REAL NOT NULL,
        memory_bytes INTEGER NOT NULL,
        process_count INTEGER NOT NULL,
        PRIMARY KEY (conversation_id, at)
      ) WITHOUT ROWID;
      INSERT INTO mission_resource_samples_v90 SELECT * FROM mission_resource_samples;
      DROP TABLE mission_resource_samples;
      ALTER TABLE mission_resource_samples_v90 RENAME TO mission_resource_samples;
      CREATE TRIGGER mission_resource_samples_chat_delete
      AFTER DELETE ON chat_conversations
      BEGIN
        DELETE FROM mission_resource_samples WHERE conversation_id = OLD.id;
      END;
    `)
  },

  // Migration 91: PR CI admissions. A mission asks to repair the CI of a PR that
  // has no Specrails delivery; the host freezes the validated target here (never
  // in workflow text). One row per project + repository + PR number: preparing
  // again refreshes the row, so repeated requests cannot duplicate offers or runs.
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS pr_ci_admissions (
        id                     TEXT PRIMARY KEY,
        project_id             TEXT NOT NULL,
        repository_id          TEXT NOT NULL,
        repository_path        TEXT NOT NULL,
        pr_number              INTEGER NOT NULL,
        pr_url                 TEXT NOT NULL,
        head_branch            TEXT NOT NULL,
        head_sha               TEXT,
        base_branch            TEXT NOT NULL,
        origin_conversation_id TEXT,
        state                  TEXT NOT NULL DEFAULT 'offered',
        run_id                 TEXT,
        reason                 TEXT,
        pushes                 INTEGER,
        rounds                 INTEGER,
        worktree_path          TEXT,
        created_at             TEXT NOT NULL,
        updated_at             TEXT NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_pr_ci_admissions_target
        ON pr_ci_admissions(project_id, repository_id, pr_number);
      CREATE INDEX IF NOT EXISTS idx_pr_ci_admissions_run
        ON pr_ci_admissions(project_id, run_id) WHERE run_id IS NOT NULL;
    `)
  },

  // Migration 92: freeze an explicit milestone execution engine for every rail,
  // including checkpoint resume, retries and startup recovery. NULL is legacy.
  (db) => {
    db.exec('ALTER TABLE milestone_launch_chains ADD COLUMN engine_config TEXT')
  },

  // Migration 93: the AI reading of why a failed job stopped (one per job,
  // replaced when its log, language or prompt version changes).
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS job_failure_analyses (
        job_id      TEXT PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE,
        input_hash  TEXT NOT NULL,
        language    TEXT NOT NULL,
        provider    TEXT NOT NULL,
        model       TEXT,
        analysis    TEXT NOT NULL,
        created_at  TEXT NOT NULL
      )
    `)
  },

  // Migration 94: price the Core runtime calls recorded without a cost. Codex and
  // Gemini report usage but no native cost, and Core v2 rows kept it NULL; the
  // recorder now estimates from the rate card, so estimate the history the same
  // way (flagged estimated). Rows without a known model or price stay NULL.
  (db) => {
    const rows = db.prepare(`
      SELECT id, provider, model, tokens_in, tokens_out, tokens_cache_read, tokens_cache_create
      FROM ai_invocations
      WHERE surface = 'loop' AND id LIKE 'core:%' AND total_cost_usd IS NULL AND model IS NOT NULL
    `).all() as Array<{ id: string; provider: string; model: string; tokens_in: number | null; tokens_out: number | null; tokens_cache_read: number | null; tokens_cache_create: number | null }>
    const update = db.prepare('UPDATE ai_invocations SET total_cost_usd = ?, total_cost_usd_estimated = 1 WHERE id = ?')
    for (const row of rows) {
      const cost = estimateCostUsd(row.provider, row.model, {
        tokens_in: row.tokens_in ?? undefined, tokens_out: row.tokens_out ?? undefined,
        tokens_cache_read: row.tokens_cache_read ?? undefined, tokens_cache_create: row.tokens_cache_create ?? undefined,
      })
      if (cost !== null) update.run(cost, row.id)
    }
  },

  // Migration 95: re-attribute Core v1 'agent-runtime' / 'per-role' rows to their
  // real phases, providers and models where the stored Core events prove it,
  // and drop the deterministic completion check's $0 non-invocation rows.
  reattributeCoreV1Invocations,

  // Migration 96: how each continued attempt of a run chain came to be (the
  // remedy, the step it continued from, the guidance sent, whether Specrails
  // continued on its own). One row per continuation: a fork records the new
  // attempt, a resume in place records the same run again.
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS run_continuations (
        id             INTEGER PRIMARY KEY AUTOINCREMENT,
        run_id         TEXT NOT NULL,
        source_run_id  TEXT NOT NULL,
        remedy         TEXT NOT NULL,
        mode           TEXT NOT NULL,
        from_step      TEXT,
        cause          TEXT,
        guidance       TEXT,
        automatic      INTEGER NOT NULL DEFAULT 0 CHECK (automatic IN (0, 1)),
        created_at     TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_run_continuations_run ON run_continuations(run_id);
      CREATE INDEX IF NOT EXISTS idx_run_continuations_source ON run_continuations(source_run_id);
    `)
  },

  // Migration 97: loop_runs.held_ms — the time a run spent held (waiting on a
  // question or approval, a restart, a provider limit or the budget), summed
  // at each resume. The run window's elapsed time excludes it, so a resumed
  // run does not count the hours it waited as work.
  (db) => {
    const cols = new Set((db.prepare('PRAGMA table_info(loop_runs)').all() as Array<{ name: string }>).map((c) => c.name))
    if (!cols.has('held_ms')) db.exec('ALTER TABLE loop_runs ADD COLUMN held_ms INTEGER NOT NULL DEFAULT 0')
  },

  // Migration 98: mobile_test_runs — what a "Test in Mobile Device" run builds and where it ran
  // (server/modules/tapflow). The host tasks of the run read their target from here: Core's host-task
  // interrupt carries only the run id.
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS mobile_test_runs (
        run_id           TEXT PRIMARY KEY,
        project_id       TEXT NOT NULL,
        platforms        TEXT NOT NULL,
        target_path      TEXT NOT NULL,
        target_kind      TEXT NOT NULL CHECK (target_kind IN ('review', 'checkout')),
        delivery_id      TEXT,
        conversation_id  TEXT,
        state            TEXT NOT NULL DEFAULT 'running' CHECK (state IN ('running', 'launched', 'failed')),
        artifacts        TEXT NOT NULL DEFAULT '[]',
        result           TEXT,
        created_at       TEXT NOT NULL,
        updated_at       TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_mobile_test_runs_delivery ON mobile_test_runs(delivery_id);
    `)
  },

  // Migration 99: mobile_test_runs for runs started by hand (Loops ▸ Test in Mobile Device): the target
  // may be a branch (built in a temporary worktree, `target_kind = 'branch'`), and `devices` keeps the
  // device the person chose per platform (JSON, null = Tapflow picks). SQLite cannot widen a CHECK in
  // place: the table is rebuilt with its rows.
  (db) => {
    const cols = new Set((db.prepare('PRAGMA table_info(mobile_test_runs)').all() as Array<{ name: string }>).map((c) => c.name))
    if (cols.has('devices')) return
    db.exec(`
      CREATE TABLE mobile_test_runs_v2 (
        run_id           TEXT PRIMARY KEY,
        project_id       TEXT NOT NULL,
        platforms        TEXT NOT NULL,
        target_path      TEXT NOT NULL,
        target_kind      TEXT NOT NULL CHECK (target_kind IN ('review', 'checkout', 'branch')),
        delivery_id      TEXT,
        conversation_id  TEXT,
        state            TEXT NOT NULL DEFAULT 'running' CHECK (state IN ('running', 'launched', 'failed')),
        artifacts        TEXT NOT NULL DEFAULT '[]',
        result           TEXT,
        created_at       TEXT NOT NULL,
        updated_at       TEXT NOT NULL,
        devices          TEXT
      );
      INSERT INTO mobile_test_runs_v2 (run_id, project_id, platforms, target_path, target_kind, delivery_id, conversation_id, state, artifacts, result, created_at, updated_at)
        SELECT run_id, project_id, platforms, target_path, target_kind, delivery_id, conversation_id, state, artifacts, result, created_at, updated_at FROM mobile_test_runs;
      DROP TABLE mobile_test_runs;
      ALTER TABLE mobile_test_runs_v2 RENAME TO mobile_test_runs;
      CREATE INDEX IF NOT EXISTS idx_mobile_test_runs_delivery ON mobile_test_runs(delivery_id);
    `)
  },

  // Migration 100: mobile_test_runs.target_kind 'intent' — a mission agent runs the app of its Intent
  // session's worktree (MCP mobile_test, target mission). Rebuilt like 99 when the CHECK lacks it.
  (db) => {
    const table = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'mobile_test_runs'").get() as { sql: string } | undefined
    if (!table || table.sql.includes("'intent'")) return
    db.exec(`
      CREATE TABLE mobile_test_runs_v3 (
        run_id           TEXT PRIMARY KEY,
        project_id       TEXT NOT NULL,
        platforms        TEXT NOT NULL,
        target_path      TEXT NOT NULL,
        target_kind      TEXT NOT NULL CHECK (target_kind IN ('review', 'checkout', 'branch', 'intent')),
        delivery_id      TEXT,
        conversation_id  TEXT,
        state            TEXT NOT NULL DEFAULT 'running' CHECK (state IN ('running', 'launched', 'failed')),
        artifacts        TEXT NOT NULL DEFAULT '[]',
        result           TEXT,
        created_at       TEXT NOT NULL,
        updated_at       TEXT NOT NULL,
        devices          TEXT
      );
      INSERT INTO mobile_test_runs_v3 SELECT run_id, project_id, platforms, target_path, target_kind, delivery_id, conversation_id, state, artifacts, result, created_at, updated_at, devices FROM mobile_test_runs;
      DROP TABLE mobile_test_runs;
      ALTER TABLE mobile_test_runs_v3 RENAME TO mobile_test_runs;
      CREATE INDEX IF NOT EXISTS idx_mobile_test_runs_delivery ON mobile_test_runs(delivery_id);
      CREATE INDEX IF NOT EXISTS idx_mobile_test_runs_conversation ON mobile_test_runs(conversation_id);
    `)
  },

  // Migration 101: mobile_flow_results — the last outcome of each app flow (`.tapflow/flows/<file>`) a run
  // of `tapflow flow run` reported (server/modules/tapflow/adapters/flows.ts). The flows themselves live in
  // the repository; only their last result is Specrails'.
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS mobile_flow_results (
        project_id  TEXT NOT NULL,
        file        TEXT NOT NULL,
        status      TEXT NOT NULL CHECK (status IN ('passed', 'failed', 'skipped')),
        detail      TEXT,
        run_id      TEXT NOT NULL,
        at          TEXT NOT NULL,
        PRIMARY KEY (project_id, file)
      );
    `)
  },

  // Migration 102: mobile_test_suite_runs — runs of the app's own tests (XCTest, Gradle, Flutter, Jest) a mission
  // or a person started (server/modules/tapflow/adapters/mobile-tests.ts): the suites' results as JSON.
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS mobile_test_suite_runs (
        run_id          TEXT PRIMARY KEY,
        project_id      TEXT NOT NULL,
        conversation_id TEXT,
        target_path     TEXT NOT NULL,
        platforms       TEXT NOT NULL,
        scopes          TEXT NOT NULL,
        state           TEXT NOT NULL CHECK (state IN ('running', 'passed', 'failed', 'error')),
        suites          TEXT NOT NULL DEFAULT '[]',
        detail          TEXT,
        created_at      TEXT NOT NULL,
        updated_at      TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_mobile_test_suite_runs_conversation ON mobile_test_suite_runs(conversation_id);
    `)
  },

  // Migration 103: mobile_test_runs.options — what the person chose for one run (JSON, null = nothing):
  // `temporarySigning`, an Android debug build signed with Specrails' own temporary key
  // (server/modules/tapflow/android-signing.ts).
  (db) => {
    const cols = new Set((db.prepare('PRAGMA table_info(mobile_test_runs)').all() as Array<{ name: string }>).map((c) => c.name))
    if (!cols.has('options')) db.exec('ALTER TABLE mobile_test_runs ADD COLUMN options TEXT')
  },

  // Migration 104: an Intent across several repositories (server/modules/intent/domain.ts):
  // `companions` (JSON) — the other repositories' worktrees on the Intent's branch;
  // `launch_order` (JSON) — which repositories' pull requests must merge before others.
  (db) => {
    const cols = new Set((db.prepare('PRAGMA table_info(flow_sessions)').all() as Array<{ name: string }>).map((c) => c.name))
    if (!cols.has('companions')) db.exec('ALTER TABLE flow_sessions ADD COLUMN companions TEXT')
    if (!cols.has('launch_order')) db.exec('ALTER TABLE flow_sessions ADD COLUMN launch_order TEXT')
  },
  // Migration 105: review-time local conflict recovery attempts and their verification evidence.
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS delivery_conflict_recoveries (
        attempt_id TEXT PRIMARY KEY,
        delivery_id TEXT NOT NULL REFERENCES rail_pr_deliveries(id) ON DELETE CASCADE,
        repository_id TEXT NOT NULL,
        original_commit TEXT NOT NULL,
        base_commit TEXT NOT NULL,
        phase TEXT NOT NULL,
        candidate_commit TEXT,
        verification_run_id TEXT,
        unresolved_paths TEXT NOT NULL DEFAULT '[]',
        failure_reason TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_delivery_conflict_recoveries_delivery ON delivery_conflict_recoveries(delivery_id);
    `)
  },

  // Migration 106: pr_ci_admissions.overlay_excludes — the worktree-relative paths the overlay
  // linked into a mission-origin PR CI worktree (JSON array). Its push must leave them out, as a
  // delivery-backed run does with its settlement snapshot's `overlayExcludes`.
  (db) => {
    const cols = new Set((db.prepare('PRAGMA table_info(pr_ci_admissions)').all() as Array<{ name: string }>).map((c) => c.name))
    if (!cols.has('overlay_excludes')) db.exec('ALTER TABLE pr_ci_admissions ADD COLUMN overlay_excludes TEXT')
  },

  // Migration 107: per-attempt run facts for the loop scorecard (docs/internals/loop-scorecard.md).
  // Every loop_runs row is one attempt:
  //  - `lineage_id` / `attempt_number`: the attempts of one piece of work (a Continue fork, or a
  //    relaunch of the same loop for the same tickets before a success) share a lineage.
  //  - `active_ms`: time a Core process of THIS attempt was alive (NULL = not measured: older rows
  //    and the legacy engine); `active_since_ms` marks an invocation still open.
  //  - `end_node_id`: the last node the attempt reached; `failure_code` / `failure_class` /
  //    `failure_actor`: the typed terminal cause when Core supplied one (never guessed from text).
  //  - `evidence_flags`: JSON array qualifying a success (accepted with open findings, flaky pass,
  //    unverified, carried receipt). Empty = a clean delivery. Reserved here; later phases fill it.
  // Existing rows are backfilled conservatively: a lineage is a fork_of chain, nothing else.
  // `loop_run_attempts` is the read model for dashboards and benchmarks: one row per attempt,
  // never an inherited duration.
  (db) => {
    const cols = new Set((db.prepare('PRAGMA table_info(loop_runs)').all() as Array<{ name: string }>).map((c) => c.name))
    if (cols.size === 0) return
    for (const [name, type] of Object.entries({
      lineage_id: 'TEXT', attempt_number: 'INTEGER', active_ms: 'INTEGER', active_since_ms: 'INTEGER',
      end_node_id: 'TEXT', failure_code: 'TEXT', failure_class: 'TEXT', failure_actor: 'TEXT',
      evidence_flags: "TEXT NOT NULL DEFAULT '[]'",
    })) if (!cols.has(name)) db.exec(`ALTER TABLE loop_runs ADD COLUMN ${name} ${type}`)
    db.exec(`
      WITH RECURSIVE chain(id, root) AS (
        SELECT id, id FROM loop_runs WHERE fork_of IS NULL OR fork_of NOT IN (SELECT id FROM loop_runs)
        UNION
        SELECT child.id, chain.root FROM loop_runs AS child JOIN chain ON child.fork_of = chain.id
      )
      UPDATE loop_runs SET lineage_id = (SELECT root FROM chain WHERE chain.id = loop_runs.id) WHERE lineage_id IS NULL;
      UPDATE loop_runs SET lineage_id = id WHERE lineage_id IS NULL;
      UPDATE loop_runs SET attempt_number = (
        SELECT COUNT(*) FROM loop_runs AS other
         WHERE other.lineage_id = loop_runs.lineage_id
           AND (other.started_at < loop_runs.started_at OR (other.started_at = loop_runs.started_at AND other.id <= loop_runs.id))
      ) WHERE attempt_number IS NULL;
      CREATE INDEX IF NOT EXISTS idx_loop_runs_lineage ON loop_runs(lineage_id, attempt_number);
      DROP VIEW IF EXISTS loop_run_attempts;
      CREATE VIEW loop_run_attempts AS
        SELECT id AS run_id, project_id, loop_id, loop_name, provider, model, reasoning_effort,
               lineage_id, attempt_number, fork_of, status, final_outcome, started_at, finished_at,
               COALESCE(held_ms, 0) AS held_ms,
               COALESCE(active_ms, MAX(0, CAST(ROUND((julianday(COALESCE(finished_at, started_at)) - julianday(started_at)) * 86400000) AS INTEGER) - COALESCE(held_ms, 0))) AS active_ms,
               active_ms IS NOT NULL AS active_measured,
               end_node_id, failure_code, failure_class, failure_actor, evidence_flags,
               total_cost_usd, total_tokens
          FROM loop_runs;
    `)
  },

  // Migration 108: delegated plan steps (server/modules/delegation): one row per step an
  // orchestrator (an Intent session, later a run) handed to Specrails. The step runs as a loop run
  // (`run_id`) in its own worktree on a step branch cut from the parent snapshot `base_sha`; its
  // result commit `result_sha` is integrated back into the parent's working tree. `needs`, `files`,
  // `verify`, `result` (verification, files, diffstat, cost by role), `integration` and `error` are
  // JSON. `attempt` counts retries of the same step.
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS delegated_steps (
        id            TEXT PRIMARY KEY,
        parent_kind   TEXT NOT NULL CHECK (parent_kind IN ('intent', 'run')),
        parent_id     TEXT NOT NULL,
        conversation_id TEXT,
        plan_step     TEXT NOT NULL,
        brief         TEXT NOT NULL,
        role          TEXT NOT NULL DEFAULT 'builder',
        files         TEXT NOT NULL DEFAULT '[]',
        verify        TEXT,
        budget_usd    REAL,
        needs         TEXT NOT NULL DEFAULT '[]',
        integrate     TEXT NOT NULL DEFAULT 'auto',
        base_sha      TEXT,
        branch        TEXT,
        worktree_path TEXT,
        run_id        TEXT,
        state         TEXT NOT NULL,
        result_sha    TEXT,
        result        TEXT,
        integration   TEXT,
        summary       TEXT,
        cost_usd      REAL,
        slot_wait_s   REAL NOT NULL DEFAULT 0,
        error         TEXT,
        attempt       INTEGER NOT NULL DEFAULT 1,
        created_at    TEXT NOT NULL,
        updated_at    TEXT NOT NULL,
        started_at    TEXT,
        finished_at   TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_delegated_steps_parent ON delegated_steps(parent_kind, parent_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_delegated_steps_run ON delegated_steps(run_id) WHERE run_id IS NOT NULL;
      CREATE INDEX IF NOT EXISTS idx_delegated_steps_state ON delegated_steps(state);
      CREATE INDEX IF NOT EXISTS idx_delegated_steps_conversation ON delegated_steps(conversation_id) WHERE conversation_id IS NOT NULL;
    `)
  },

  // Migration 109 (versions follow array position):
  // a run's last event time (`MAX(timestamp)` per job: the hold's `since` in readRunHolds, held time,
  // the run ledger) becomes one index seek instead of a walk over every event of the run, which grew
  // with the run (63k events: ~8,400 pages). Guarded: only where the events table has both columns.
  (db) => {
    const cols = new Set((db.prepare(`PRAGMA table_info(events)`).all() as { name: string }[]).map((row) => row.name))
    if (cols.has('job_id') && cols.has('timestamp')) db.exec(`CREATE INDEX IF NOT EXISTS idx_events_job_timestamp ON events(job_id, timestamp)`)
  },

  // Migration 110 (versions follow array position):
  // the commands of the project that were accepted on this computer (server/modules/accepted-commands), each by its hash.
  (db) => { db.exec('CREATE TABLE IF NOT EXISTS accepted_commands (hash TEXT PRIMARY KEY, accepted_at TEXT NOT NULL)') },

  // Migration 111 (versions follow array position):
  // the history of each Spec (specs/runtime/spec-history.ts). `spec_histories` is one per card, told apart from another
  // that had the same number by when the card was created; `uid` is its name in a cloud profile and `ticket_id` is NULL
  // while its Spec is not here. `spec_changes.computer` is '' for this one. `content` is compressed.
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS spec_histories (
        id              INTEGER PRIMARY KEY,
        ticket_id       INTEGER,
        card_created_at TEXT,
        uid             TEXT,
        known           TEXT,
        arrived         TEXT,
        forgotten       TEXT NOT NULL DEFAULT '[]',
        cleared         TEXT NOT NULL DEFAULT '{}',
        older           INTEGER NOT NULL DEFAULT 0,
        gone            INTEGER NOT NULL DEFAULT 0,
        revision        INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_spec_histories_ticket ON spec_histories(ticket_id);
      CREATE INDEX IF NOT EXISTS idx_spec_histories_uid ON spec_histories(uid);
      CREATE TABLE IF NOT EXISTS spec_changes (
        history_id    INTEGER NOT NULL,
        id            TEXT NOT NULL,
        computer      TEXT NOT NULL DEFAULT '',
        computer_name TEXT NOT NULL DEFAULT '',
        at            TEXT NOT NULL,
        actor         TEXT NOT NULL,
        via           TEXT NOT NULL,
        op            TEXT NOT NULL,
        changed       TEXT NOT NULL DEFAULT '[]',
        ref           TEXT,
        from_id       TEXT,
        content       BLOB,
        told          TEXT,
        defines       INTEGER NOT NULL DEFAULT 0,
        forgotten     INTEGER NOT NULL DEFAULT 0,
        UNIQUE (history_id, id)
      );
    `)
  },

  // Migration 112 (versions follow array position):
  // the connection to Jira (it holds a credential) and the runs of mobile apps are no longer part of Specrails. They are
  // emptied, not dropped: an earlier Desktop opened on the same data reads them. A card that came from an issue stays.
  (db) => {
    for (const table of ['jira_clarification_threads', 'jira_outbox', 'jira_links', 'jira_connection', 'mobile_test_runs', 'mobile_flow_results', 'mobile_test_suite_runs']) db.exec(`DELETE FROM ${table}`)
  },
]

export function applyMigrations(db: DbInstance): void {
  // Ensure the migrations table exists (migration 1 creates it, but we need
  // it before we can read from it)
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version     INTEGER PRIMARY KEY,
      applied_at  TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `)

  applyNumberedMigrations(db, MIGRATIONS)
}
