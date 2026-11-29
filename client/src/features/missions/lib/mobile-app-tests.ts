// The app's own tests (OpenSpec change `add-mobile-app-tests`): start a run from a card.
// Server: server/modules/tapflow/adapters/http.ts (`/mobile-test/tests`).
import { API_ORIGIN } from '../../../lib/origin'

/** Starts the app's tests in the mission's working copy: ok with the run id, or the reason (empty when unknown). */
export async function runAppTests(projectId: string, input: { conversationId: string | null; platforms?: Array<'ios' | 'android'>; unitOnly?: boolean; scopes?: Array<'unit' | 'device' | 'lint'> }): Promise<{ ok: true; runId: string } | { ok: false; error: string }> {
  try {
    const res = await fetch(`${API_ORIGIN}/api/projects/${encodeURIComponent(projectId)}/mobile-test/tests/run`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...(input.conversationId ? { conversationId: input.conversationId } : {}), ...(input.platforms?.length ? { platforms: input.platforms } : {}), ...(input.unitOnly ? { scopes: ['unit'] } : input.scopes?.length ? { scopes: input.scopes } : {}) }),
    })
    const body = await res.json().catch(() => ({})) as { runId?: string; error?: string }
    return res.ok && body.runId ? { ok: true, runId: body.runId } : { ok: false, error: body.error ?? '' }
  } catch { return { ok: false, error: '' } }
}
