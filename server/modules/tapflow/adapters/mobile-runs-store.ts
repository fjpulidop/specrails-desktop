/** `mobile_test_runs` (project database, migrations 98-100): the target and outcome of each Test in Mobile Device run. */
import type { DbInstance } from '../../../db'
import type { MobilePlatform, MobileStack } from '../mobile-project'

export interface MobileTestRun {
  runId: string
  projectId: string
  platforms: MobilePlatform[]
  targetPath: string
  /** `branch`: a temporary worktree of a branch, removed when the run ends; `intent`: a mission's Intent worktree. */
  targetKind: 'review' | 'checkout' | 'branch' | 'intent'
  deliveryId: string | null
  conversationId: string | null
  state: 'running' | 'launched' | 'failed'
  /** `js`: a React Native or Expo app's JavaScript (Metro serves it). */
  artifacts: Array<{ platform: MobilePlatform; path: string; js?: { stack: 'expo' | 'react-native'; root: string }; source?: { stack: MobileStack; root: string } }>
  result: Record<string, unknown> | null
  /** The device chosen per platform (Tapflow device id); absent = Tapflow picks. */
  devices: Partial<Record<MobilePlatform, string>>
  createdAt: string
}

interface Row {
  run_id: string; project_id: string; platforms: string; target_path: string; target_kind: MobileTestRun['targetKind']
  delivery_id: string | null; conversation_id: string | null; state: MobileTestRun['state']; artifacts: string; result: string | null
  devices: string | null; created_at: string
}

const toRun = (row: Row): MobileTestRun => ({
  runId: row.run_id, projectId: row.project_id, platforms: JSON.parse(row.platforms), targetPath: row.target_path, targetKind: row.target_kind,
  deliveryId: row.delivery_id, conversationId: row.conversation_id, state: row.state, artifacts: JSON.parse(row.artifacts), result: row.result ? JSON.parse(row.result) : null,
  devices: row.devices ? JSON.parse(row.devices) : {}, createdAt: row.created_at,
})

export function createMobileRunsStore(db: DbInstance) {
  const now = () => new Date().toISOString()
  /**
   * A run still `running` whose loop already ended (refused at start, cancelled, a restart mid-run) never gets
   * a handler to settle it: it is failed here with the loop's own reason, so nothing waits on it forever.
   */
  const settleOrphan = (row: Row): Row => {
    if (row.state !== 'running') return row
    try {
      const loop = db.prepare('SELECT status, final_outcome, failure_diagnosis FROM loop_runs WHERE id = ?').get(row.run_id) as { status: string; final_outcome: string | null; failure_diagnosis: string | null } | undefined
      if (!loop || (!loop.final_outcome && !['completed', 'failed', 'cancelled', 'stopped'].includes(loop.status))) return row
      let detail: unknown = null
      try { detail = loop.failure_diagnosis ? (JSON.parse(loop.failure_diagnosis) as { detail?: unknown }).detail : null } catch { /* not JSON */ }
      const result = JSON.stringify({ detail: typeof detail === 'string' && detail.trim() ? detail.trim().slice(0, 1000) : 'The mobile test stopped before the app was running; the run log has the details.' })
      db.prepare("UPDATE mobile_test_runs SET state = 'failed', result = ?, updated_at = ? WHERE run_id = ? AND state = 'running'").run(result, now(), row.run_id)
      return { ...row, state: 'failed', result }
    } catch { return row }
  }

  return {
    create(run: Pick<MobileTestRun, 'runId' | 'projectId' | 'platforms' | 'targetPath' | 'targetKind' | 'deliveryId' | 'conversationId'> & { devices?: MobileTestRun['devices'] }): void {
      const devices = run.devices && Object.keys(run.devices).length ? JSON.stringify(run.devices) : null
      db.prepare(`INSERT INTO mobile_test_runs (run_id, project_id, platforms, target_path, target_kind, delivery_id, conversation_id, devices, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(run.runId, run.projectId, JSON.stringify(run.platforms), run.targetPath, run.targetKind, run.deliveryId, run.conversationId, devices, now(), now())
    },
    get(runId: string): MobileTestRun | null {
      const row = db.prepare('SELECT * FROM mobile_test_runs WHERE run_id = ?').get(runId) as Row | undefined
      return row ? toRun(settleOrphan(row)) : null
    },
    /** The mission's runs, newest first (bounded): its devices and live runs for Resources. */
    listForConversation(conversationId: string, limit = 20): MobileTestRun[] {
      return (db.prepare('SELECT * FROM mobile_test_runs WHERE conversation_id = ? ORDER BY created_at DESC LIMIT ?').all(conversationId, limit) as Row[]).map((row) => toRun(settleOrphan(row)))
    },
    /** Conversations with a run still building or installing (the resource recorder samples them). */
    runningConversations(): string[] {
      return (db.prepare("SELECT DISTINCT conversation_id FROM mobile_test_runs WHERE state = 'running' AND conversation_id IS NOT NULL").all() as Array<{ conversation_id: string }>).map((row) => row.conversation_id)
    },
    latestForDelivery(deliveryId: string): MobileTestRun | null {
      const row = db.prepare('SELECT * FROM mobile_test_runs WHERE delivery_id = ? ORDER BY created_at DESC LIMIT 1').get(deliveryId) as Row | undefined
      return row ? toRun(row) : null
    },
    setArtifacts(runId: string, artifacts: MobileTestRun['artifacts']): void {
      db.prepare('UPDATE mobile_test_runs SET artifacts = ?, updated_at = ? WHERE run_id = ?').run(JSON.stringify(artifacts), now(), runId)
    },
    finish(runId: string, state: 'launched' | 'failed', result: Record<string, unknown>): void {
      db.prepare('UPDATE mobile_test_runs SET state = ?, result = ?, updated_at = ? WHERE run_id = ?').run(state, JSON.stringify(result), now(), runId)
    },
  }
}
export type MobileRunsStore = ReturnType<typeof createMobileRunsStore>
