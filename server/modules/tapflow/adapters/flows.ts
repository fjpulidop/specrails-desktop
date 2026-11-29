/**
 * App flows on disk and on a device: list, read, save (validated by the installed Tapflow's own parser),
 * delete, and run with `tapflow flow run` against the build the last Test in Mobile Device put on a device.
 *
 * Where: the mission's ACTIVE Intent worktree (the agent writes there, the flows travel with its
 * delivery), else the project's repository. Each run shows in the mission's Processes (an observed process
 * with the runner's output) and records each flow's last result (`mobile_flow_results`, migration 101).
 */
import { spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import type { DbInstance } from '../../../db'
import { registerObservedProcess, type BackgroundProcessHooks } from '../../../transient-children'
import { FLOWS_DIR, MAX_FLOW_BYTES, MAX_FLOWS, flowFileName, isFlowFile, parseJUnitResults, summarizeFlow, withDescription, withName, type FlowSummary } from '../flows'
import { createMobileRunsStore } from './mobile-runs-store'

export interface FlowResult { status: 'passed' | 'failed' | 'skipped'; detail: string | null; runId: string; at: string }
export type FlowView = FlowSummary & { lastResult: FlowResult | null; updatedAt: string | null }

export interface FlowsDeps {
  /** Tapflow's own flow parser (`@tapflowio/flow-runner` parseFlow) when installed: `null` when it is not. */
  loadParser: () => Promise<((yaml: string, file: string) => unknown) | null>
}

/** Tapflow's parser from the managed install (version-matched with the runner), or null. */
export function managedFlowParser(toolsDir: string): FlowsDeps['loadParser'] {
  let cached: Promise<((yaml: string, file: string) => unknown) | null> | null = null
  return () => {
    cached ??= (async () => {
      const entry = path.join(toolsDir, 'node_modules', '@tapflowio', 'flow-runner', 'dist', 'index.js')
      if (!fs.existsSync(entry)) return null
      try {
        const mod = await import(/* @vite-ignore */ pathToFileURL(entry).href) as { parseFlow?: (yaml: string, file: string) => unknown }
        return typeof mod.parseFlow === 'function' ? mod.parseFlow : null
      } catch { return null }
    })()
    return cached
  }
}

const dirOf = (root: string) => path.join(root, FLOWS_DIR)

/** The flow file inside `root` (never outside it), or null. */
function fileIn(root: string, file: string): string | null {
  if (!isFlowFile(file)) return null
  const dir = path.resolve(dirOf(root))
  const abs = path.resolve(dir, file)
  return path.dirname(abs) === dir ? abs : null
}

export function createFlowsStore(db: DbInstance) {
  return {
    results(projectId: string): Map<string, FlowResult> {
      const rows = db.prepare('SELECT file, status, detail, run_id, at FROM mobile_flow_results WHERE project_id = ?').all(projectId) as Array<{ file: string; status: FlowResult['status']; detail: string | null; run_id: string; at: string }>
      return new Map(rows.map((row) => [row.file, { status: row.status, detail: row.detail, runId: row.run_id, at: row.at }]))
    },
    record(projectId: string, file: string, result: FlowResult): void {
      db.prepare(`INSERT INTO mobile_flow_results (project_id, file, status, detail, run_id, at) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(project_id, file) DO UPDATE SET status = excluded.status, detail = excluded.detail, run_id = excluded.run_id, at = excluded.at`)
        .run(projectId, file, result.status, result.detail, result.runId, result.at)
    },
    forget(projectId: string, file: string): void {
      db.prepare('DELETE FROM mobile_flow_results WHERE project_id = ? AND file = ?').run(projectId, file)
    },
  }
}

export function createFlows(deps: FlowsDeps) {
  return {
    /** The flows under `root`, by name, each with what it does and its last result. */
    list(root: string, results: Map<string, FlowResult>): FlowView[] {
      let entries: string[] = []
      try { entries = fs.readdirSync(dirOf(root)) } catch { return [] }
      return entries.filter(isFlowFile).slice(0, MAX_FLOWS).flatMap((file) => {
        const abs = fileIn(root, file)
        if (!abs) return []
        try {
          const stat = fs.statSync(abs)
          if (!stat.isFile() || stat.size > MAX_FLOW_BYTES) return []
          return [{ ...summarizeFlow(file, fs.readFileSync(abs, 'utf8')), lastResult: results.get(file) ?? null, updatedAt: stat.mtime.toISOString() }]
        } catch { return [] }
      }).sort((a, b) => a.name.localeCompare(b.name))
    },

    read(root: string, file: string): { file: string; yaml: string } | null {
      const abs = fileIn(root, file)
      if (!abs || !fs.existsSync(abs)) return null
      return { file, yaml: fs.readFileSync(abs, 'utf8') }
    },

    /**
     * Creates or overwrites a flow: the YAML is checked with Tapflow's own parser (else for YAML and steps),
     * gets its name and description, and is written atomically. Returns the file, or the reason it was refused.
     */
    async save(root: string, input: { name: string; yaml: string; description?: string | null }): Promise<{ ok: true; file: string; created: boolean } | { ok: false; error: string }> {
      const file = flowFileName(input.name)
      if (!file) return { ok: false, error: 'A flow needs a name (letters or digits).' }
      if (Buffer.byteLength(input.yaml) > MAX_FLOW_BYTES) return { ok: false, error: 'The flow is too large.' }
      const text = withDescription(withName(input.yaml, input.name.trim()), input.description ?? null)
      const parser = await deps.loadParser()
      if (parser) {
        try { parser(text, file) } catch (err) { return { ok: false, error: `Tapflow would not run this flow: ${(err as Error).message.replace(/^undefined:\s*/, '')}` } }
      } else {
        const summary = summarizeFlow(file, text)
        if (summary.error) return { ok: false, error: summary.error }
      }
      const abs = fileIn(root, file)!
      fs.mkdirSync(path.dirname(abs), { recursive: true })
      const created = !fs.existsSync(abs)
      const temp = `${abs}.${crypto.randomBytes(4).toString('hex')}.tmp`
      fs.writeFileSync(temp, text)
      fs.renameSync(temp, abs)
      return { ok: true, file, created }
    },

    delete(root: string, file: string): boolean {
      const abs = fileIn(root, file)
      if (!abs || !fs.existsSync(abs)) return false
      fs.rmSync(abs)
      return true
    },
  }
}

/** What a flow run needs from Tapflow (null when it is not set up by Specrails). */
export interface FlowRunTarget { nodePath: string; tapflowCli: string; port: number; token: string }

/** The build and device of the latest launched Test in Mobile Device: the mission's, else the project's. */
export function latestLaunchedRun(db: DbInstance, conversationId: string | null): { runId: string; buildId: number; device: string; deviceId: string | null; platform: string } | null {
  const store = createMobileRunsStore(db)
  const runs = conversationId ? store.listForConversation(conversationId) : []
  const candidates = runs.length ? runs : (db.prepare("SELECT run_id FROM mobile_test_runs WHERE state = 'launched' ORDER BY created_at DESC LIMIT 20").all() as Array<{ run_id: string }>).map((row) => store.get(row.run_id)).filter((run): run is NonNullable<typeof run> => Boolean(run))
  for (const run of candidates) {
    if (run.state !== 'launched') continue
    const device = (Array.isArray(run.result?.devices) ? run.result.devices as Array<{ name?: unknown; id?: unknown; buildId?: unknown; platform?: unknown }> : [])[0]
    if (device && typeof device.buildId === 'number' && typeof device.name === 'string') return { runId: run.runId, buildId: device.buildId, device: device.name, deviceId: typeof device.id === 'string' ? device.id : null, platform: String(device.platform ?? '') }
  }
  return null
}

/**
 * Runs flows with `tapflow flow run` against a build already on Tapflow, as an observed process of the
 * mission (its output in Processes). Resolves when the runner exits with each flow's outcome.
 */
export function runFlows(input: {
  target: FlowRunTarget; root: string; files: string[]; buildId: number; device: string
  projectId: string; chatId: string | null; hooks: BackgroundProcessHooks
  onResults: (results: ReturnType<typeof parseJUnitResults>, runId: string) => void
  spawnImpl?: typeof spawn
  /** While Tapflow says the device is busy (its window letting go of it), retry this long. */
  busyRetryMs?: number
  retryDelayMs?: number
}): { runId: string; done: Promise<void> } {
  const runId = crypto.randomUUID()
  const junit = path.join(os.tmpdir(), `specrails-flows-${runId}.xml`)
  const files = input.files.map((file) => path.join(FLOWS_DIR, file))
  const args = [input.target.tapflowCli, 'flow', 'run', ...files, '--relay', `ws://127.0.0.1:${input.target.port}`, '--build', String(input.buildId), '--device', input.device, '--junit', junit]
  const watch = input.chatId ? registerObservedProcess({ projectId: input.projectId, chatId: input.chatId, label: `Tapflow flows · ${input.files.length} on ${input.device}`, cwd: input.root }, input.hooks) : null
  const retryUntil = Date.now() + (input.busyRetryMs ?? 45_000)
  const done = new Promise<void>((resolve) => {
    let settled = false
    const attempt = () => {
      let busy = false
      // The token goes by environment, never on the command line (visible to every process).
      const child = (input.spawnImpl ?? spawn)(input.target.nodePath, args, { cwd: input.root, env: { ...process.env, TAPFLOW_TOKEN: input.target.token }, stdio: ['ignore', 'pipe', 'pipe'] })
      if (child.pid) watch?.setPid(child.pid)
      const feed = (source: 'stdout' | 'stderr') => (chunk: Buffer) => {
        for (const line of chunk.toString('utf8').split('\n')) {
          if (!line.trim()) continue
          if (/is busy \(another session is active\)/i.test(line)) busy = true
          watch?.appendLine(line, source)
        }
      }
      child.stdout?.on('data', feed('stdout'))
      child.stderr?.on('data', feed('stderr'))
      child.on('error', (err) => finish(null, err.message))
      child.on('close', (code) => {
        // The device's window is still letting go of its session: wait and run again. Tapflow writes an empty
        // report when it ran nothing, so "nothing ran" is a report without test cases.
        let reported = 0
        try { reported = parseJUnitResults(fs.readFileSync(junit, 'utf8')).length } catch { /* no report */ }
        if (busy && code !== 0 && reported === 0 && Date.now() < retryUntil) {
          fs.rmSync(junit, { force: true })
          watch?.appendLine('The device is still open in its window; waiting for it to be free…', 'stdout')
          setTimeout(attempt, input.retryDelayMs ?? 3_000)
          return
        }
        finish(code)
      })
    }
    const finish = (code: number | null, error?: string) => {
      if (settled) return
      settled = true
      let results: ReturnType<typeof parseJUnitResults> = []
      try { results = parseJUnitResults(fs.readFileSync(junit, 'utf8')) } catch { /* no report */ }
      fs.rmSync(junit, { force: true })
      input.onResults(results, runId)
      const failed = results.filter((result) => result.status === 'failed').length
      const summary = results.length ? `${results.length - failed} of ${results.length} flows passed.` : (error ?? `tapflow flow run exited with ${code ?? 'no code'} and no report.`)
      watch?.setPid(0)
      watch?.appendLine(summary, failed || !results.length ? 'stderr' : 'stdout')
      watch?.finish(code === 0 ? 'exited' : 'failed', code === 0 ? undefined : summary)
      resolve()
    }
    attempt()
  })
  return { runId, done }
}
