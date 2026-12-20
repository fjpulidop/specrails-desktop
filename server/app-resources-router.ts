import type { Router } from 'express'
import type { DbInstance } from './db'
import { projectHomeDir } from './install-config-path'
import type { ProjectRegistry } from './project-registry'
import { listBackgroundProcesses } from './transient-children'
import { getAgentChatManager } from './modules/missions/runtime/agent-chat-registry'
import type { AppResourceRoot } from './modules/terminals/domain/app-resources'
import type { ProcessSample } from './modules/terminals/domain/mission-resources'
import { createAppResourcesSampler, logicalCores } from './modules/terminals/runtime/app-resources'
import { cacheProcessTableReader, createProcessTableReader, type ProcessTableReader } from './modules/terminals/runtime/resource-sampler'
import { getTerminalManager } from './modules/terminals/runtime/terminal-manager'
import { attributeListeners, type AttributedListener, type RunPortLease } from './modules/terminals/domain/run-ports'
import { listeningPorts, type ListenerReader } from './modules/terminals/runtime/listening-ports'
import { runPortLeases } from './modules/terminals/runtime/run-port-leases'
import { readSpecWorkspace } from './modules/harness/runtime/spec-workspace'
import { listSpecRecords } from './modules/specs/runtime/spec-record-store'
import { shutdownTapflowDevice, tapflowRoots, withDeviceFootprints } from './modules/tapflow'
import fs from 'node:fs'

type Registry = Pick<ProjectRegistry, 'listContexts' | 'getProjectRow' | 'desktopDb'>

const LIVE_BACKGROUND = new Set(['starting', 'running', 'stopping'])

function titleOf(db: DbInstance | undefined, id: string): { title: string | null; pinned: string | null } {
  try {
    const row = db?.prepare('SELECT title, pinned_project_id FROM agent_conversations WHERE id = ?').get(id) as { title: string | null; pinned_project_id: string | null } | undefined
    return { title: row?.title ?? null, pinned: row?.pinned_project_id ?? null }
  } catch {
    return { title: null, pinned: null }
  }
}

/** Every process tree with a known owner, in attribution priority: agent sessions, background processes,
 * terminals, Tapflow. */
export function listAppResourceRoots(registry: Registry, table: ProcessSample[]): AppResourceRoot[] {
  const roots: AppResourceRoot[] = []
  const projectName = (id: string | null | undefined) => (id ? registry.getProjectRow(id)?.name : undefined)

  const agents = getAgentChatManager()
  for (const chatId of agents?.activeConversationIds() ?? []) {
    const { title, pinned } = titleOf(registry.desktopDb, chatId)
    for (const pid of agents?.getProcessPids(chatId, table) ?? []) {
      roots.push({ category: 'missions', label: title ?? '', pid, chatId, projectId: pinned ?? undefined, projectName: projectName(pinned) })
    }
  }
  for (const p of listBackgroundProcesses()) {
    // Work Specrails runs and reports itself (the app's own tests) has a process only while a step of it runs.
    if (!LIVE_BACKGROUND.has(p.status) || (p.observed && !p.pid)) continue
    roots.push({ category: 'background', label: p.command, pid: p.pid, chatId: p.chatId || undefined, projectId: p.projectId, projectName: projectName(p.projectId) })
  }
  for (const t of getTerminalManager().listProcessRoots()) {
    roots.push({ category: 'terminals', label: t.name, pid: t.pid, projectId: t.projectId, projectName: projectName(t.projectId) })
  }
  // Tapflow (supervised or the person's own) and its booted devices; nothing when no Tapflow runs.
  for (const root of tapflowRoots(table)) {
    roots.push({ category: 'tapflow', label: root.label, pid: root.pid, ...(root.deviceId ? { deviceId: root.deviceId } : {}) })
  }
  return roots
}

/** The Spec a checkout belongs to, for labels. */
interface PortSpec {
  projectId: string
  projectName: string
  specId: number
  branch: string
}

interface RunPortsSnapshot {
  /** False when listeners cannot be read on this platform; leases are still listed. */
  supported: boolean
  scannedAt: number
  ports: Array<Omit<AttributedListener, 'owner'> & { worktreePath: string | null; assigned: { start: number; end: number } | null; spec: PortSpec | null }>
  leases: Array<{ worktreePath: string; start: number; end: number; spec: PortSpec | null }>
}

function canonicalPath(value: string): string {
  try { return fs.realpathSync.native(value) } catch { return value }
}

/** The Spec of each leased checkout, by canonical path, across open projects. */
function specsByCheckout(registry: Registry, leases: readonly RunPortLease[]): Map<string, PortSpec> {
  const wanted = new Set(leases.map((lease) => lease.worktreePath))
  const out = new Map<string, PortSpec>()
  if (wanted.size === 0) return out
  for (const c of registry.listContexts()) {
    try {
      const projectHome = projectHomeDir(c.project.slug)
      for (const record of listSpecRecords(projectHome)) {
        for (const checkout of readSpecWorkspace(projectHome, record.id)?.repositories ?? []) {
          const key = wanted.has(checkout.path) ? checkout.path : canonicalPath(checkout.path)
          // The Specs of a chain share one checkout: the one being built names it, else the latest to use it.
          if (wanted.has(key) && (!out.has(key) || record.state === 'building')) out.set(key, { projectId: c.project.id, projectName: c.project.name, specId: record.id, branch: checkout.branch })
        }
      }
    } catch { /* a project whose Specs cannot be read names none */ }
  }
  return out
}

/** Listening ports of the Specs' checkouts: what each one serves, and who squats its block. */
async function snapshotRunPorts(registry: Registry, readListeners: ListenerReader, readProcessTable: ProcessTableReader): Promise<RunPortsSnapshot> {
  const leases = runPortLeases.list()
  const [scan, table] = await Promise.all([readListeners(), readProcessTable()])
  const specs = specsByCheckout(registry, leases)
  const owners = leases.map((lease) => ({ worktreePath: lease.worktreePath, lease }))
  const ports = attributeListeners(scan.listeners, table, owners).map(({ owner, ...listener }) => ({
    ...listener,
    worktreePath: owner?.worktreePath ?? null,
    assigned: owner?.lease ? { start: owner.lease.start, end: owner.lease.end } : null,
    spec: owner ? specs.get(owner.worktreePath) ?? null : null,
  }))
  return {
    supported: scan.supported,
    scannedAt: scan.scannedAt,
    ports,
    leases: leases.map((lease) => ({ worktreePath: lease.worktreePath, start: lease.start, end: lease.end, spec: specs.get(lease.worktreePath) ?? null })),
  }
}

export function registerAppResourceRoutes(router: Router, registry: Registry, options: { readProcessTable?: ProcessTableReader; serverPid?: number; listRoots?: (table: ProcessSample[]) => AppResourceRoot[]; readListeners?: ListenerReader; shutdownDevice?: typeof shutdownTapflowDevice } = {}): void {
  const readProcessTable = options.readProcessTable ?? cacheProcessTableReader(createProcessTableReader())
  const readListeners = options.readListeners ?? (() => listeningPorts.read())
  router.get('/resources/ports', async (_req, res) => {
    try {
      res.json(await snapshotRunPorts(registry, readListeners, readProcessTable))
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'ports unavailable' })
    }
  })
  const sampler = createAppResourcesSampler({
    // Simulator memory as physical footprint (RSS overcounts their shared memory several times).
    readProcessTable: options.readProcessTable ?? (async () => { const table = await readProcessTable(); return table && withDeviceFootprints(table) }),
    listRoots: options.listRoots ?? ((table) => listAppResourceRoots(registry, table)),
    serverPid: options.serverPid,
    cpuCores: logicalCores(),
  })
  // Shut down a simulator/emulator Tapflow runs (one with a leaking process): it boots again when something needs it.
  router.post('/resources/devices/:deviceId/shutdown', async (req, res) => {
    const deviceId = String(req.params.deviceId ?? '')
    if (!/^(?:[0-9A-Fa-f-]{36}|avd:[\w.-]{1,128})$/.test(deviceId)) { res.status(400).json({ error: 'Not a simulator or emulator id.' }); return }
    try {
      const table = await readProcessTable()
      const out = table ? await (options.shutdownDevice ?? shutdownTapflowDevice)(table, deviceId) : { ok: false as const, status: 503, error: 'The process table is not available.' }
      if (!out.ok) { res.status(out.status).json({ error: out.error }); return }
      res.json(out)
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'shutdown failed' })
    }
  })
  router.get('/resources', async (_req, res) => {
    try {
      res.json(await sampler.snapshot())
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'resources unavailable' })
    }
  })
}
