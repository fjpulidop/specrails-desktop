// Android signing help on a failed Test in Mobile Device run (OpenSpec change
// `explain-missing-android-signing-file`): what the project's build script reads for
// its signing, the guided setup that writes that file, and a run signed with
// Specrails' temporary key. The values of the form are sent once and kept nowhere.
import { getApiBase } from '../../../lib/api'

/** What a failed build recorded about the project's signing (names only, never a value). */
export interface RunSigning {
  config: string
  /** The properties file the build script reads, relative to the working copy. */
  file: string
  exists: boolean
  keys: Array<{ role: string; name: string }>
  readsEnv: boolean
  doc: { file: string; line: number } | null
  keystoreMissing: boolean
  /** A temporary key can stand in for this run. */
  temporary: boolean
}

export function parseRunSigning(raw: unknown): RunSigning | null {
  if (!raw || typeof raw !== 'object') return null
  const value = raw as Record<string, unknown>
  if (typeof value.config !== 'string' || typeof value.file !== 'string' || !Array.isArray(value.keys)) return null
  const doc = value.doc && typeof value.doc === 'object' ? value.doc as { file?: unknown; line?: unknown } : null
  return {
    config: value.config, file: value.file, exists: value.exists === true, readsEnv: value.readsEnv === true,
    keystoreMissing: value.keystoreMissing === true, temporary: value.temporary === true,
    keys: (value.keys as unknown[]).flatMap((key) => {
      const entry = key && typeof key === 'object' ? key as { role?: unknown; name?: unknown } : null
      return entry && typeof entry.role === 'string' && typeof entry.name === 'string' ? [{ role: entry.role, name: entry.name }] : []
    }),
    doc: doc && typeof doc.file === 'string' && typeof doc.line === 'number' ? { file: doc.file, line: doc.line } : null,
  }
}

/** The installed app a failed install named: removing it lets the app install. */
export interface RunInstallConflict { kind: 'duplicate-permission' | 'signature'; package: string; device: string; permission: string | null }

export function parseRunInstallConflict(raw: unknown): RunInstallConflict | null {
  if (!raw || typeof raw !== 'object') return null
  const value = raw as Record<string, unknown>
  if (typeof value.package !== 'string' || typeof value.device !== 'string') return null
  return { kind: value.kind === 'signature' ? 'signature' : 'duplicate-permission', package: value.package, device: value.device, permission: typeof value.permission === 'string' ? value.permission : null }
}

/** The locked device a failed launch named: what opens its window. */
export interface RunLockedDevice { id: string; name: string; platform: 'ios' | 'android'; sessionId: string; buildId: number }

export function parseRunLockedDevice(raw: unknown): RunLockedDevice | null {
  if (!raw || typeof raw !== 'object') return null
  const value = raw as Record<string, unknown>
  if (typeof value.id !== 'string' || typeof value.name !== 'string' || typeof value.sessionId !== 'string' || typeof value.buildId !== 'number') return null
  return { id: value.id, name: value.name, platform: value.platform === 'ios' ? 'ios' : 'android', sessionId: value.sessionId, buildId: value.buildId }
}

/** The guided setup can write the file: the script names the key of the keystore path and the file is absent. */
export const canSetUpSigning = (signing: RunSigning): boolean => !signing.exists && signing.keys.some((key) => key.role === 'storeFile')

export interface SigningValues { keystorePath: string; storePassword: string; keyAlias: string; keyPassword: string }

async function post<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const data = await res.json().catch(() => ({})) as T & { error?: unknown; code?: unknown }
  if (!res.ok) {
    const error = new Error(typeof data.error === 'string' ? data.error : `HTTP ${res.status}`) as Error & { code?: string }
    if (typeof data.code === 'string') error.code = data.code
    throw error
  }
  return data
}

/** Starts a run with the target of a failed one; resolves to the new run's id. */
export async function runMobileTestAgain(projectId: string, runId: string, options: { temporarySigning?: boolean; uninstall?: string } = {}): Promise<string> {
  return (await post<{ runId: string }>(`${getApiBase(projectId)}/mobile-test/runs/${encodeURIComponent(runId)}/again`, options)).runId
}

/** Writes the signing file the run's project reads (the server checks the keystore first). */
export async function setUpRunSigning(projectId: string, runId: string, values: SigningValues): Promise<void> {
  await post<{ ok: boolean }>(`${getApiBase(projectId)}/mobile-test/runs/${encodeURIComponent(runId)}/signing`, values)
}
