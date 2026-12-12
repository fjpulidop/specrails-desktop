// Steps the mission's Intent delegated (server/modules/delegation, `/delegated-steps`): each one runs in
// its own worktree, is verified and integrated back. The Plan pill shows them quietly on their plan step.
import { useCallback, useEffect, useRef, useState } from 'react'
import { API_ORIGIN } from '../../../lib/origin'

export type DelegatedStepState = 'queued' | 'preparing' | 'running' | 'verifying' | 'ready' | 'integrating' | 'integrated' | 'conflicts' | 'failed' | 'budget_exhausted' | 'cancelled'

export interface DelegatedStepView {
  id: string
  step: string
  state: DelegatedStepState
  runId: string | null
  result: { verification: string | null; diffstat: { files: number; additions: number; deletions: number } | null; costUsd: number | null }
  integration: { outcome: string; files: string[]; conflicts?: string[] } | null
  error: { code: string; message: string } | null
}

/** The mission's delegated steps, or null when they could not be read (keep what is shown). */
export async function fetchDelegatedSteps(projectId: string, conversationId: string): Promise<DelegatedStepView[] | null> {
  try {
    const res = await fetch(`${API_ORIGIN}/api/projects/${encodeURIComponent(projectId)}/delegated-steps?conversationId=${encodeURIComponent(conversationId)}`)
    if (!res.ok) return null
    const body = await res.json().catch(() => ({})) as { steps?: DelegatedStepView[] }
    return Array.isArray(body.steps) ? body.steps : []
  } catch { return null }
}

/** A step changed: the server's `delegation.step`, re-emitted on the window by the mission chat's WebSocket handler. */
export const DELEGATED_STEP_EVENT = 'specrails:delegated-step'
export interface DelegatedStepChanged { projectId: string; conversationId: string; step: DelegatedStepView }

export function emitDelegatedStepChanged(detail: DelegatedStepChanged): void {
  try { window.dispatchEvent(new CustomEvent<DelegatedStepChanged>(DELEGATED_STEP_EVENT, { detail })) } catch { /* non-DOM */ }
}

/** The mission's delegated steps, kept current from the WebSocket (no polling). Empty without a project. */
export function useDelegatedSteps(projectId: string | null | undefined, conversationId: string | null | undefined): DelegatedStepView[] {
  const [steps, setSteps] = useState<DelegatedStepView[]>([])
  const key = useRef('')
  key.current = `${projectId ?? ''}:${conversationId ?? ''}`
  const load = useCallback(async () => {
    if (!projectId || !conversationId) return
    const asked = `${projectId}:${conversationId}`
    const listed = await fetchDelegatedSteps(projectId, conversationId)
    if (listed && key.current === asked) setSteps(listed)
  }, [projectId, conversationId])
  useEffect(() => { setSteps([]); void load() }, [load])
  useEffect(() => {
    if (!projectId || !conversationId) return
    const onChanged = (event: Event) => {
      const msg = (event as CustomEvent<DelegatedStepChanged>).detail
      if (msg?.projectId !== projectId || msg.conversationId !== conversationId || !msg.step?.id) return
      setSteps((current) => current.some((step) => step.id === msg.step.id)
        ? current.map((step) => step.id === msg.step.id ? msg.step : step)
        : [...current, msg.step])
    }
    window.addEventListener(DELEGATED_STEP_EVENT, onChanged)
    return () => window.removeEventListener(DELEGATED_STEP_EVENT, onChanged)
  }, [projectId, conversationId])
  return steps
}
