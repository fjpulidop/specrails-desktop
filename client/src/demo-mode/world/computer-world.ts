/**
 * The computer under the app: the agents installed on it, the engine that builds, and what runs.
 *
 * It has used Specrails for a while and is not busy: only an agent at work takes something of it.
 */
import { packages } from '../../../../scripts/assemble-bundled-core.lock.json'
import type { AppResourceCategory, AppResourcesSnapshot } from '../../features/background/lib/app-resources-api'
import type { MissionResourcesSnapshot, ResourceSample } from '../../features/background/lib/mission-resources-api'
import { buildWorld } from './build-world'
import type { Route } from './demo-server'
import { missionWorld } from './mission-world'
import { projectWorld } from './project-world'
import { specWorld } from './spec-world'

/** The coding agents of this computer: every screen that looks for them finds these. */
export const AGENTS = [{ id: 'claude', displayName: 'Claude Code', version: '2.1.0' }, { id: 'codex', displayName: 'Codex', version: '0.80.0' }]
const CORES = 10
const MB = 1_048_576
const HISTORY = 60

/** What was seen each time it was looked at, for the lines of the last minutes. */
let samples: ResourceSample[] = []

const total = (list: ReadonlyArray<{ cpuPercent: number; memoryBytes: number; processCount: number }>) => ({
  cpuPercent: Math.round(list.reduce((sum, item) => sum + item.cpuPercent, 0) * 10) / 10,
  memoryBytes: list.reduce((sum, item) => sum + item.memoryBytes, 0), processCount: list.reduce((sum, item) => sum + item.processCount, 0),
})
/** An agent at work: its numbers move a little between two looks, as they do on any computer. */
function agentAtWork(index: number) {
  const wave = Math.sin(Date.now() / 4_000 + index * 2)
  return { cpuPercent: Math.round((3.4 + wave * 1.3) * 10) / 10, memoryBytes: Math.round((312 + wave * 14) * MB), processCount: 3 }
}
const agentName = (provider: string): string => AGENTS.find(agent => agent.id === provider)?.displayName ?? provider

function appResources(): AppResourcesSnapshot {
  const agents = missionWorld.activeTurns().flatMap((id, index) => {
    const mission = missionWorld.get(id)
    if (!mission) return []
    const project = projectWorld.list().find(item => item.id === mission.pinned_project_id)
    return [{ label: mission.title ?? agentName(mission.provider), chatId: id, ...(project ? { projectId: project.id, projectName: project.name } : {}), ...agentAtWork(index) }]
  })
  const categories: AppResourceCategory[] = [
    ...(agents.length ? [{ id: 'missions' as const, ...total(agents), items: agents }] : []),
    { id: 'server', cpuPercent: 0.3, memoryBytes: 184 * MB, processCount: 1, items: [] },
  ]
  const totals = total(categories), measuredAt = Date.now()
  samples = [...samples, { at: measuredAt, ...totals }].slice(-HISTORY)
  return { measuredAt, supported: true, totals, categories, history: samples, cpuCores: CORES }
}

/** The checkout a mission works in: the one of the Spec it builds. */
function checkoutOf(conversationId: string): string | undefined {
  const record = specWorld.ofConversation(conversationId)
  return record?.state === 'building' || record?.state === 'delivered' ? buildWorld.facts(record).repositories?.[0]?.path : undefined
}
function missionResources(id: string): MissionResourcesSnapshot {
  const mission = missionWorld.get(id), path = checkoutOf(id)
  const entries = mission && missionWorld.busy(id) ? [{ id: `agent-${id}`, kind: 'agent-session' as const, label: agentName(mission.provider), pid: 4_812, running: true, ...agentAtWork(0) }] : []
  return { sampledAt: Date.now(), supported: true, entries, totals: total(entries), worktree: path ? { path, disk: { status: 'not-scanned' } } : null, cpuCores: CORES }
}

/** The engine that builds, the one this version of the app comes with: when it was last looked at moves with "check now". */
const ENGINE = packages['node_modules/specrails-core'].version
let checkedAt = 0
const engine = () => ({
  available: true, currentVersion: ENGINE, bundledVersion: ENGINE, latestVersion: ENGINE, updateAvailable: false, updating: false, lastCheckedAt: checkedAt,
  autoUpdate: { enabled: true, active: true, inactiveReason: null, waitingForIdle: false, lastError: null },
})

export const computerWorld = {
  reset(now = Date.now()): void { samples = []; checkedAt = now - 2 * 3_600_000 },
  detected: () => ({ detected: AGENTS.map(({ id }) => id), providers: Object.fromEntries(AGENTS.map(agent => [agent.id, { ...agent, installed: true, executable: true, authState: 'authenticated', usable: true }])) }),
}

export const computerRoutes: Route[] = [
  ['GET', '/api/providers/detected', computerWorld.detected],
  ['GET', '/api/core-update/status', engine],
  ['POST', '/api/core-update/(?:check|update)', () => { checkedAt = Date.now(); return engine() }],

  ['GET', '/api/resources', appResources],
  ['GET', '/api/resources/ports', () => ({ supported: true, scannedAt: Date.now(), ports: [], leases: [] })],
  // No work of its projects takes turns for something only one can use at a time.
  ['GET', '/api/execution-slots', () => ({ available: true, classes: [] })],
  ['GET', '/api/projects/[^/]+/missions/([^/]+)/resources', ([id]) => missionResources(id!)],
  ['POST', '/api/projects/[^/]+/missions/([^/]+)/resources/worktree-scan', () => ({ disk: { status: 'done', bytes: 164 * MB, scannedAt: Date.now() } })],

  ['GET', '/api/diagnostics/crashes', () => ({ available: true, acknowledgedThroughMs: 0, notices: [] })],
  ['GET', '/api/diagnostics/stalls', () => ({ thresholdMs: 200, sampling: true, sinceMs: checkedAt, total: 0, longestMs: 0, recent: [] })],
]
