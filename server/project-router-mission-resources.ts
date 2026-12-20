import type { ProjectRoutesDeps } from './project-router-helpers'
import type { ProjectContext } from './project-registry'
import { listBackgroundProcesses } from './transient-children'
import { getAgentChatManager } from './modules/missions/runtime/agent-chat-registry'
import {
  findWorktreeRoots, measureRoots, totalEntries, withMachineCpu,
  type MissionResourceEntry, type MissionResourceRoot, type MissionResourceTotals, type ProcessSample,
} from './modules/terminals/domain/mission-resources'
import { createDiskScanner, createProcessTableReader, readDiskUsage } from './modules/terminals/runtime/resource-sampler'
import { logicalCores } from './modules/terminals/runtime/app-resources'
import { missionCheckout } from './modules/terminals/runtime/mission-checkout'
import {
  createMissionResourceHistoryStore, createMissionResourceRecorder,
  type MissionResourceHistoryStore,
} from './modules/terminals/runtime/mission-resource-history'
import type { DbInstance } from './db'

/** History points sent with each snapshot: enough for the popover chart. */
const HISTORY_POINTS = 300

const stores = new WeakMap<DbInstance, MissionResourceHistoryStore>()
/** One store (prepared statements) per project database; the key is the project's own connection. */
function historyStore(db: DbInstance): MissionResourceHistoryStore {
  let store = stores.get(db)
  if (!store) { store = createMissionResourceHistoryStore(db); stores.set(db, store) }
  return store
}

/** Called by desktop composition after permanent removal, for every open project. */
export function deleteMissionResourceHistory(c: ProjectContext, conversationId: string): void {
  historyStore(c.db).delete(conversationId)
}

/** Live attribution follows the current pin; retained history does not. */
function ownsMission(c: ProjectContext, chatId: string): boolean {
  const mission = c.desktopDb?.prepare('SELECT pinned_project_id FROM agent_conversations WHERE id = ?').get(chatId) as { pinned_project_id: string | null } | undefined
  return !mission || mission.pinned_project_id === c.project.id
}

/** The checkout of the Spec the mission is building, where its sub-agents and tools run; null when it builds none. */
function worktreeOf(c: ProjectContext, chatId: string): string | null {
  return ownsMission(c, chatId) ? missionCheckout(c.project, chatId)?.path ?? null : null
}

/** How long the recorder remembers a mission's checkout: it samples every few seconds, and finding it reads the project's Specs. */
const CHECKOUT_TTL_MS = 10_000

/** Everything the mission owns in `table`: its agent session, registered background processes and anything
 * launched in its checkout (sub-agents, tools). */
function measureMission(c: ProjectContext, chatId: string, table: ProcessSample[], checkoutOf: (chatId: string) => string | null = (id) => worktreeOf(c, id)): { entries: MissionResourceEntry[]; totals: MissionResourceTotals; worktreePath: string | null } {
  if (!ownsMission(c, chatId)) return { entries: [], totals: totalEntries([]), worktreePath: null }
  const roots: MissionResourceRoot[] = []
  for (const pid of new Set(getAgentChatManager()?.getProcessPids(chatId, table) ?? [])) roots.push({ id: `agent-session:${pid}`, kind: 'agent-session', label: 'Agent session', pid })
  for (const p of listBackgroundProcesses({ projectId: c.project.id, chatId })) {
    // Work Specrails runs and reports itself (the app's own tests) has a process only while a step of it runs.
    if (p.observed && !p.pid) continue
    roots.push({ id: `background-process:${p.processId}`, kind: 'background-process', label: p.command, pid: p.pid })
  }
  const worktreePath = checkoutOf(chatId)
  if (worktreePath) roots.push(...findWorktreeRoots(table, worktreePath, { windows: process.platform === 'win32' }))
  const entries = measureRoots(table, roots)
  return { entries, totals: totalEntries(entries), worktreePath }
}

/**
 * Starts the project's resource recorder: while a mission works it samples the mission's totals on a fixed
 * cadence and persists them, so the Resources popover shows the whole run even after a reload or restart.
 * Owned by the project context; the returned handle stops it with the project.
 */
export function startMissionResourceRecording(c: ProjectContext): { stop(): void } {
  const readProcessTable = createProcessTableReader()
  const store = historyStore(c.db)
  // The project's own conversations of earlier versions keep the history they recorded.
  const localConversation = c.db.prepare('SELECT 1 FROM chat_conversations WHERE id = ?')
  const desktopConversation = c.desktopDb.prepare('SELECT 1 FROM agent_conversations WHERE id = ?')
  // Do not filter by pin or deleted_at: moved missions and restorable trash keep history.
  const conversationExists = (id: string) => !!localConversation.get(id) || !!desktopConversation.get(id)
  store.prune(conversationExists)
  const checkouts = new Map<string, { at: number; path: string | null }>()
  const checkoutOf = (chatId: string): string | null => {
    const known = checkouts.get(chatId)
    if (known && Date.now() - known.at < CHECKOUT_TTL_MS) return known.path
    const path = worktreeOf(c, chatId)
    checkouts.set(chatId, { at: Date.now(), path })
    return path
  }
  const recorder = createMissionResourceRecorder({
    store,
    conversationExists,
    // The agent chat manager is shared by every project: keep only this project's conversations.
    listActiveConversations: () => [...new Set(getAgentChatManager()?.activeConversationIds(c.project.id) ?? [])],
    measure: async (conversationId) => {
      const table = await readProcessTable()
      return table && ownsMission(c, conversationId) ? measureMission(c, conversationId, table, checkoutOf).totals : null
    },
  })
  recorder.start()
  return { stop: () => recorder.stop() }
}

/** Read-only per-mission resource view: live CPU/memory by owned process tree, its recorded history,
 * the disk its checkout takes on demand. */
export function registerMissionResourceRoutes({ router, ctx }: ProjectRoutesDeps): void {
  const disk = createDiskScanner((dir) => readDiskUsage(dir))
  const readProcessTable = createProcessTableReader()

  const chatIdOf = (value: string) => value.trim()

  router.get('/:projectId/missions/:chatId/resources', async (req, res) => {
    const c = ctx(req)
    const chatId = chatIdOf(req.params.chatId)
    if (!chatId) { res.status(400).json({ error: 'chatId is required' }); return }
    const table = await readProcessTable()
    const measured = table ? measureMission(c, chatId, table) : null
    const worktreePath = measured?.worktreePath ?? worktreeOf(c, chatId)
    const entries = measured?.entries ?? []
    // Every CPU value out of the whole machine (0-100 %): the table measures each process against one core.
    const cores = logicalCores()
    res.json({
      sampledAt: Date.now(),
      supported: table !== null,
      entries: entries.map((entry) => withMachineCpu(entry, cores)),
      totals: withMachineCpu(measured?.totals ?? totalEntries(entries), cores),
      history: historyStore(c.db).list(chatId, HISTORY_POINTS).map((point) => withMachineCpu(point, cores)),
      cpuCores: cores,
      worktree: worktreePath ? { path: worktreePath, disk: disk.get(`${c.project.id}:${chatId}`) } : null,
    })
  })

  router.post('/:projectId/missions/:chatId/resources/worktree-scan', (req, res) => {
    const c = ctx(req)
    const chatId = chatIdOf(req.params.chatId)
    const worktreePath = chatId ? worktreeOf(c, chatId) : null
    if (!worktreePath) { res.status(404).json({ error: 'this mission has no worktree to measure' }); return }
    res.status(202).json({ disk: disk.start(`${c.project.id}:${chatId}`, worktreePath) })
  })
}
