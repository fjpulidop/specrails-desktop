import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '../../../../test-utils'

vi.mock('../../../../lib/api', () => ({ getApiBase: () => '/api/projects/p1' }))
vi.mock('../../../../hooks/useDesktop', () => ({
  useDesktop: () => ({ projects: [], activeProjectId: 'p1', setActiveProjectId: vi.fn() }),
}))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

import { GlobalSessionRenewalSection, ProjectSessionRenewalSection, withRenewal } from '../SessionRenewalSettingsSection'

let calls: Array<{ url: string; init?: RequestInit }>
function respond(app: unknown, project: unknown, ok = true) {
  calls = []
  global.fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init })
    if (!init?.method) return { ok: true, json: async () => (String(url).includes('/projects/') ? project : app) } as Response
    return { ok, status: ok ? 200 : 500, json: async () => ({}) } as Response
  }) as typeof fetch
}
const writes = () => calls.filter((call) => call.init?.method === 'PATCH' || call.init?.method === 'PUT').map((call) => ({ method: call.init!.method, body: JSON.parse(String(call.init!.body)) }))

beforeEach(() => vi.clearAllMocks())

describe('session renewal settings', () => {
  it('keeps only the changed keys (an empty override is null)', () => {
    expect(withRenewal(null, { atPercent: 50 })).toEqual({ atPercent: 50 })
    expect(withRenewal({ atPercent: 50 }, { atPercent: undefined })).toBeNull()
    expect(withRenewal({ mode: 'off' }, { atTokens: 300_000 })).toEqual({ mode: 'off', atTokens: 300_000 })
  })

  it('app: shows the defaults, saves a changed threshold as an override, and turns it off', async () => {
    respond({ sessionRenewal: null, sessionRenewalEffective: { mode: 'step-boundary', atPercent: 60, atTokens: 200_000 } }, {})
    render(<GlobalSessionRenewalSection />)
    const percent = await screen.findByTestId('session-renewal-percent', {}, { timeout: 10_000 })
    expect(percent).toHaveValue(60)
    expect(screen.getByTestId('session-renewal-tokens')).toHaveValue(200)
    fireEvent.change(percent, { target: { value: '45' } })
    fireEvent.blur(percent)
    await waitFor(() => expect(writes()).toEqual([{ method: 'PUT', body: { sessionRenewal: { atPercent: 45 } } }]), { timeout: 10_000 })
    // Back to the default: the override is cleared.
    fireEvent.change(percent, { target: { value: '60' } })
    fireEvent.blur(percent)
    await waitFor(() => expect(writes().at(-1)).toEqual({ method: 'PUT', body: { sessionRenewal: null } }), { timeout: 10_000 })
  })

  it('project: collapsed and silent by default (zero-config); opens when the project overrides it', async () => {
    respond({ sessionRenewal: null, sessionRenewalEffective: { mode: 'step-boundary', atPercent: 60, atTokens: 200_000 } }, { sessionRenewal: null })
    const { unmount } = render(<ProjectSessionRenewalSection />)
    const toggle = await screen.findByTestId('session-renewal-toggle', {}, { timeout: 10_000 })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByTestId('session-renewal-fields')).toBeNull()
    expect(writes()).toEqual([])
    unmount()

    respond({ sessionRenewal: { atTokens: 150_000 }, sessionRenewalEffective: { mode: 'step-boundary', atPercent: 60, atTokens: 150_000 } }, { sessionRenewal: { atPercent: 70 } })
    render(<ProjectSessionRenewalSection />)
    const tokens = await screen.findByTestId('session-renewal-tokens', {}, { timeout: 10_000 })
    // The app's own value shows where the project does not override it.
    expect(tokens).toHaveValue(150)
    expect(screen.getByTestId('session-renewal-percent')).toHaveValue(70)
    fireEvent.change(tokens, { target: { value: '300' } })
    fireEvent.blur(tokens)
    await waitFor(() => expect(writes()).toEqual([{ method: 'PATCH', body: { sessionRenewal: { atPercent: 70, atTokens: 300_000 } } }]), { timeout: 10_000 })
  })

  it('how a paused Intent resumes: from the handoff by default, the conversation on request (app), or as the app (project)', async () => {
    respond({ sessionRenewal: null, sessionRenewalEffective: { mode: 'step-boundary', atPercent: 60, atTokens: 200_000, resumeWith: 'handoff' } }, {})
    const { unmount } = render(<GlobalSessionRenewalSection />)
    const resume = await screen.findByTestId('session-renewal-resume', {}, { timeout: 10_000 })
    expect(resume).toHaveTextContent('Start from the handoff saved at pause')
    fireEvent.keyDown(resume, { key: 'ArrowDown' })
    fireEvent.click(await screen.findByRole('option', { name: 'Re-read the conversation' }))
    await waitFor(() => expect(writes()).toEqual([{ method: 'PUT', body: { sessionRenewal: { resumeWith: 'history' } } }]), { timeout: 10_000 })
    // Back to the default: the override is cleared.
    fireEvent.keyDown(screen.getByTestId('session-renewal-resume'), { key: 'ArrowDown' })
    fireEvent.click(await screen.findByRole('option', { name: 'Start from the handoff saved at pause' }))
    await waitFor(() => expect(writes().at(-1)).toEqual({ method: 'PUT', body: { sessionRenewal: null } }), { timeout: 10_000 })
    unmount()

    respond({ sessionRenewal: { resumeWith: 'history' }, sessionRenewalEffective: { mode: 'step-boundary', atPercent: 60, atTokens: 200_000, resumeWith: 'history' } }, { sessionRenewal: { resumeWith: 'handoff' } })
    render(<ProjectSessionRenewalSection />)
    const project = await screen.findByTestId('session-renewal-resume', {}, { timeout: 10_000 })
    expect(project).toHaveTextContent('Start from the handoff saved at pause')
    fireEvent.keyDown(project, { key: 'ArrowDown' })
    fireEvent.click(await screen.findByRole('option', { name: 'Same as the app' }))
    await waitFor(() => expect(writes()).toEqual([{ method: 'PATCH', body: { sessionRenewal: null } }]), { timeout: 10_000 })
  })

  it('reverts and reports when saving fails', async () => {
    respond({ sessionRenewal: null }, {}, false)
    render(<GlobalSessionRenewalSection />)
    const tokens = await screen.findByTestId('session-renewal-tokens', {}, { timeout: 10_000 })
    fireEvent.change(tokens, { target: { value: '120' } })
    fireEvent.blur(tokens)
    await waitFor(() => expect(toast.error).toHaveBeenCalled(), { timeout: 10_000 })
  })
})
