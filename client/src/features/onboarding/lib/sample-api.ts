import { API_ORIGIN } from '../../../lib/origin'
import { readSampleStatus, type SamplePreset, type SampleRecordView, type SampleStatus } from './sample-model'

const base = `${API_ORIGIN}/api/onboarding/sample`

export class SampleApiError extends Error {
  constructor(readonly code: string, message: string) {
    super(message)
    this.name = 'SampleApiError'
  }
}

async function failure(res: Response): Promise<SampleApiError> {
  let body: Record<string, unknown> = {}
  try { body = await res.json() as Record<string, unknown> } catch { /* no body */ }
  const code = typeof body.error === 'string' ? body.error : `http_${res.status}`
  const detail = typeof body.detail === 'string' ? body.detail : code
  return new SampleApiError(code, detail)
}

export async function fetchSampleStatus(opts: { refresh?: boolean; signal?: AbortSignal } = {}): Promise<SampleStatus | null> {
  const res = await fetch(`${base}${opts.refresh ? '?refresh=1' : ''}`, { signal: opts.signal })
  if (!res.ok) return null
  return readSampleStatus(await res.json())
}

interface CreateSampleArgs {
  locale: string
  /** Exact folder; omit to use the default parent folder (the server picks a free name). */
  path?: string
  parentDir?: string
}

export interface CreateSampleOutcome {
  reused: boolean
  project: { id: string; name: string; path: string }
  sample: SampleRecordView
}

export async function createSampleProject(args: CreateSampleArgs): Promise<CreateSampleOutcome> {
  const res = await fetch(base, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  })
  if (!res.ok) throw await failure(res)
  return await res.json() as CreateSampleOutcome
}

export async function removeSampleProject(deleteFolder: boolean): Promise<void> {
  const res = await fetch(`${base}${deleteFolder ? '?deleteFolder=1' : ''}`, { method: 'DELETE' })
  if (!res.ok) throw await failure(res)
}

type LaunchOutcome =
  | { ok: true }
  | { ok: false; code: 'over_budget' | 'failed'; detail?: string }

/**
 * Run the first spec: build it alone, on a rail, through the ordinary Spec
 * route (`POST /tickets/:id/build/start { mode: 'alone', engine }`), with the
 * agent the cost statement named; a spent limit answers 409 `daily_budget_exceeded`.
 */
export async function launchFirstSpec(projectId: string, specId: number, { provider, model }: Pick<SamplePreset, 'provider' | 'model'>): Promise<LaunchOutcome> {
  try {
    const res = await fetch(`${API_ORIGIN}/api/projects/${encodeURIComponent(projectId)}/tickets/${specId}/build/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'alone', engine: { provider, model } }),
    })
    if (res.ok) return { ok: true }
    let body: Record<string, unknown> = {}
    try { body = await res.json() as Record<string, unknown> } catch { /* no body */ }
    if (body.error === 'daily_budget_exceeded') return { ok: false, code: 'over_budget', detail: typeof body.detail === 'string' ? body.detail : undefined }
    return { ok: false, code: 'failed', detail: typeof body.detail === 'string' ? body.detail : typeof body.error === 'string' ? body.error : undefined }
  } catch {
    return { ok: false, code: 'failed' }
  }
}
