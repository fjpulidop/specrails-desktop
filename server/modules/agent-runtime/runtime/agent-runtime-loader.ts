/**
 * Finding the Core package Desktop is paired with and asking it what it can
 * do. Core is reached as a process of its own (`node <cli> api`): it is ESM,
 * Desktop ships both CJS and a packaged sidecar, and an ordinary Node process
 * is the one boundary that works the same in every build.
 */
import { execFileSync } from 'node:child_process'
import { dirname } from 'node:path'
import { resolveCoreNodeRuntime } from '../../../core-node-runtime'
import { findCoreAgentRuntimeCli } from '../../../core-runtime-entry'
import { windowsSpawnEnv } from '../../../util/win-spawn'
import { runtimeEntryFingerprint } from './agent-runtime-package'

export { findCoreAgentRuntimeCli, findCoreAgentRuntimeEntry } from '../../../core-runtime-entry'

/** What `runtime api` answers. Desktop reads the capability map; a Core may say more. */
interface RuntimeApi {
  type: 'runtime-api'
  apiVersion: 1
  coreVersion?: string
  /** What this Core can do, by name; each is a positive version number. */
  capabilities?: Record<string, number>
}

interface CoreAgentRuntimeModule {
  api: RuntimeApi
}

/** The probe's answer is stable for a package's content: one process per package revision, not one per question. */
const apiProbeCache = new Map<string, { fingerprint: string; api: RuntimeApi }>()
export function resetCoreAgentRuntimeApiCache(): void { apiProbeCache.clear() }

export async function loadCoreAgentRuntime(): Promise<CoreAgentRuntimeModule> {
  const cli = findCoreAgentRuntimeCli()
  if (!cli) throw new Error('Core is unavailable: the package Desktop is paired with was not found. Build or bundle a compatible specrails-core release.')
  const fingerprint = runtimeEntryFingerprint(cli)
  const cached = apiProbeCache.get(cli)
  if (cached?.fingerprint === fingerprint) return { api: cached.api }
  const api = JSON.parse(execFileSync(resolveCoreNodeRuntime(), [cli, 'api'], {
    cwd: dirname(cli), env: windowsSpawnEnv(process.env), encoding: 'utf8',
    timeout: 15_000, maxBuffer: 2 * 1024 * 1024, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
  })) as RuntimeApi
  if (!api || typeof api !== 'object' || api.type !== 'runtime-api' || api.apiVersion !== 1) {
    throw new Error('Incompatible Core agent runtime API; expected version 1. Update the paired Core bundle.')
  }
  if (api.capabilities !== undefined && (!api.capabilities || typeof api.capabilities !== 'object' || Array.isArray(api.capabilities) || Object.values(api.capabilities).some(value => !Number.isSafeInteger(value) || value < 1))) throw new Error('Core returned malformed runtime capabilities')
  apiProbeCache.set(cli, { fingerprint, api })
  return { api }
}
