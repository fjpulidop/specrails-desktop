import crypto from 'node:crypto'
/**
 * App flows for a project (and the mission asking): where they live, the list with last results, saving,
 * deleting and running. Shared by the HTTP routes and the in-app agent's MCP tool.
 */
import fs from 'node:fs'
import type { ProjectContext } from '../../../project-registry'
import { resolveProjectRepository } from '../../../project-repositories'
import { getMobileFlowsOutsideIntent } from '../../../desktop-db'
import { backgroundProcessHooks } from '../../terminals/runtime/background-process-service'
import { createFlows, createFlowsStore, latestLaunchedRun, runFlows, type FlowRunTarget, type FlowView, type FlowsDeps } from './flows'
import type { AppLogCapture } from './app-log-capture'
import { formatAppLogEntry, type AppLogEntry } from '../app-logs'
import type { MobilePlatform } from '../mobile-project'

export interface FlowsEnv extends FlowsDeps {
  /** Tapflow's runner, relay and token while Specrails runs Tapflow; null otherwise. */
  runTarget: () => Promise<FlowRunTarget | null>
  /**
   * The device is Tapflow's for the run: keep it booted (its window closing must not shut it down) until
   * `release`. Tapflow allows one session per device, and an open device window holds one.
   */
  holdDevice?: (deviceId: string) => { release: () => void }
  /** Tests: the runner's spawn. */
  spawnImpl?: Parameters<typeof runFlows>[0]['spawnImpl']
  /** The app's log on the device (`add-mobile-app-logs`): markers for the run, and a failed flow's excerpt. */
  appLogs?: Pick<AppLogCapture, 'mark' | 'liveOn' | 'read'>
}

/** Warnings and errors the app logged since entry `from` (its own, or any error), as lines for a flow's result. */
export function flowLogExcerpt(entries: readonly AppLogEntry[], from: number, platform: MobilePlatform, max = 20): string | null {
  const lines = entries
    .filter((entry) => entry.i >= from && (entry.k === 'crash' || (!entry.k && (entry.l === 'warning' || entry.l === 'error' || entry.l === 'fault') && (entry.own || entry.l !== 'warning'))))
    .slice(-max)
    .map((entry) => formatAppLogEntry(entry, platform).slice(11, 600))
  return lines.length ? lines.join('\n') : null
}

type Ctx = Pick<ProjectContext, 'db' | 'desktopDb' | 'project' | 'flow' | 'broadcast'>

/**
 * The working copy whose flows a mission sees: its ACTIVE Intent worktree (the agent writes there and the
 * flows go with its delivery), else the project's repository.
 */
export function flowsRoot(c: Pick<ProjectContext, 'project' | 'flow'>, conversationId?: string | null): { root: string; kind: 'intent' | 'repository' } {
  if (conversationId) {
    try {
      const flow = c.flow?.getByConversation(conversationId)
      if (flow && flow.state === 'active' && flow.step === null && flow.worktreePath && fs.existsSync(flow.worktreePath)) return { root: flow.worktreePath, kind: 'intent' }
    } catch { /* no Intent */ }
  }
  return { root: resolveProjectRepository(c.project).path, kind: 'repository' }
}

/** Why a flow may not be written here, or null: outside an active Intent only when Settings allows it. */
export const OUTSIDE_INTENT_ERROR = 'App flows are saved inside an Intent (Explore), so they go with its delivery. Outside an Intent they would land uncommitted on the checked-out branch: start an Intent to write flows, or allow it in Settings ▸ AI providers ▸ App flows outside Explore.'
function writeRefusal(c: Ctx, kind: 'intent' | 'repository'): string | null {
  return kind === 'repository' && !getMobileFlowsOutsideIntent(c.desktopDb) ? OUTSIDE_INTENT_ERROR : null
}

const device = (c: Ctx, message: { type: 'mobile_test.device_busy' | 'mobile_test.device_free'; deviceId: string; holdId: string }) => {
  try { c.broadcast({ ...message, projectId: c.project.id } as never) } catch { /* advisory */ }
}

const changed = (c: Ctx, conversationId?: string | null) => {
  try { c.broadcast({ type: 'mobile_flows.changed', projectId: c.project.id, ...(conversationId ? { conversationId } : {}) } as never) } catch { /* advisory */ }
}

export function createFlowsService(env: FlowsEnv) {
  const flows = createFlows(env)
  return {
    list(c: Ctx, conversationId?: string | null): { root: string; kind: 'intent' | 'repository'; writable: boolean; flows: FlowView[] } {
      const where = flowsRoot(c, conversationId)
      return { ...where, writable: writeRefusal(c, where.kind) === null, flows: flows.list(where.root, createFlowsStore(c.db).results(c.project.id)) }
    },
    read(c: Ctx, file: string, conversationId?: string | null) {
      return flows.read(flowsRoot(c, conversationId).root, file)
    },
    async save(c: Ctx, input: { name: string; yaml: string; description?: string | null }, conversationId?: string | null): Promise<{ ok: true; file: string; created: boolean } | { ok: false; error: string; code: 'invalid_flow' | 'outside_intent' }> {
      const where = flowsRoot(c, conversationId)
      const refused = writeRefusal(c, where.kind)
      if (refused) return { ok: false, error: refused, code: 'outside_intent' }
      const saved = await flows.save(where.root, input)
      const out = saved.ok ? saved : { ...saved, code: 'invalid_flow' as const }
      if (out.ok) { createFlowsStore(c.db).forget(c.project.id, out.file); changed(c, conversationId) }
      return out
    },
    delete(c: Ctx, file: string, conversationId?: string | null): { ok: true } | { ok: false; error: string; code: 'flow_not_found' | 'outside_intent' } {
      const where = flowsRoot(c, conversationId)
      const refused = writeRefusal(c, where.kind)
      if (refused) return { ok: false, error: refused, code: 'outside_intent' }
      if (!flows.delete(where.root, file)) return { ok: false, error: 'No such flow.', code: 'flow_not_found' }
      createFlowsStore(c.db).forget(c.project.id, file)
      changed(c, conversationId)
      return { ok: true }
    },

    /**
     * Runs the given flows (all when none) on the build and device of the latest launched Test in Mobile
     * Device of the mission (else of the project). Starts it and returns; the outcome lands in each flow's
     * last result, and the run's output in the mission's Processes.
     */
    async run(c: Ctx, input: { files?: string[]; conversationId?: string | null }): Promise<{ ok: true; runId: string; files: string[]; device: string } | { ok: false; status: number; error: string; code: string }> {
      const target = await env.runTarget()
      if (!target) return { ok: false, status: 409, error: 'Tapflow is off or not set up by Specrails. Turn it on in Plugins ▸ Tapflow.', code: 'tapflow_off' }
      const launched = latestLaunchedRun(c.db, input.conversationId ?? null)
      if (!launched) return { ok: false, status: 409, error: 'No app is installed on a device yet: run Test in Mobile Device first, then run the flows.', code: 'no_build' }
      const where = flowsRoot(c, input.conversationId)
      const all = flows.list(where.root, new Map())
      const wanted = input.files?.length ? all.filter((flow) => input.files!.includes(flow.file)) : all
      const runnable = wanted.filter((flow) => !flow.error)
      if (!runnable.length) return { ok: false, status: 404, error: all.length ? 'None of those flows exists or can run.' : 'This project has no flows yet (.tapflow/flows/).', code: 'no_flows' }
      const store = createFlowsStore(c.db)
      const byName = new Map(runnable.map((flow) => [flow.name, flow.file]))
      // An open device window holds the device's only session: the main window closes it for the run and
      // opens it again after (`mobile_test.device_busy` / `mobile_test.device_free`); the device stays booted.
      const hold = launched.deviceId ? env.holdDevice?.(launched.deviceId) : undefined
      // The app's log while the flows run: where they start in it, and a marker each side.
      const log = launched.deviceId ? env.appLogs?.liveOn(launched.deviceId) ?? null : null
      const names = runnable.map((flow) => flow.name)
      if (log && launched.deviceId) env.appLogs!.mark(launched.deviceId, `Flows started: ${names.join(', ')}`)
      const holdId = crypto.randomUUID()
      if (launched.deviceId) device(c, { type: 'mobile_test.device_busy', deviceId: launched.deviceId, holdId })
      const started = runFlows({
        target, root: where.root, files: runnable.map((flow) => flow.file), buildId: launched.buildId, device: launched.device,
        projectId: c.project.id, chatId: input.conversationId ?? null, hooks: backgroundProcessHooks(c.broadcast), spawnImpl: env.spawnImpl,
        onResults: (results, runId) => {
          const at = new Date().toISOString()
          if (log && launched.deviceId) env.appLogs!.mark(launched.deviceId, `Flows finished: ${results.map((result) => `${result.name} ${result.status}`).join(', ')}`)
          const session = log ? env.appLogs!.read(log.sessionId) : null
          const excerpt = session ? flowLogExcerpt(session.entries, log!.next, session.meta.platform) : null
          for (const result of results) {
            const file = byName.get(result.name)
            const detail = result.status === 'failed' && excerpt ? `${result.detail ?? 'The flow failed.'}\n\nThe app logged while the flows ran:\n${excerpt}` : result.detail
            if (file) store.record(c.project.id, file, { status: result.status, detail, runId, at })
          }
          changed(c, input.conversationId)
        },
      })
      void started.done.finally(() => {
        hold?.release()
        if (launched.deviceId) device(c, { type: 'mobile_test.device_free', deviceId: launched.deviceId, holdId })
      })
      return { ok: true, runId: started.runId, files: runnable.map((flow) => flow.file), device: launched.device }
    },
  }
}
