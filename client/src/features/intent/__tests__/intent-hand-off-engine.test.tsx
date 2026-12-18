import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react'
import type { ReactNode } from 'react'

// The Intent → Spec hand-off card runs on the Intent conversation's CURRENT engine.
const machine = vi.hoisted(() => ({ detected: ['claude', 'codex'] as string[] }))
vi.mock('../../providers/hooks/useProviderDetection', () => ({
  useProviderDetection: () => ({
    detected: machine.detected,
    providers: { claude: { id: 'claude', displayName: 'Claude Code' }, codex: { id: 'codex', displayName: 'Codex' } },
    loading: false,
  }),
}))
const chat = vi.hoisted(() => ({ conversation: { id: 'c1', title: null, provider: 'codex', model: 'gpt-6.1-sol', session_id: null, pinned_project_id: 'p1', tier_level: 1, reasoning_effort: 'medium', created_at: '', updated_at: '' } as Record<string, unknown> }))
vi.mock('../../missions/context/AgentChatContext', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../missions/context/AgentChatContext')>()
  return { ...actual, useAgentChat: () => ({ ...actual.useAgentChat(), messages: [], isStreaming: false, conversations: [chat.conversation], active: chat.conversation }) }
})
// A native select stands in for the Radix toolbar selector (jsdom cannot drive its portal).
vi.mock('../../missions/components/AgentToolbarSelector', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  AgentToolbarSelector: ({ label, value, options, onSelect, testId, disabled }: { label: string; value: string; options: { value: string; label: string }[]; onSelect: (v: string) => void; testId?: string; disabled?: boolean }) => (
    <select aria-label={label} data-testid={testId} value={value} disabled={disabled} onChange={(event) => onSelect(event.target.value)}>
      {options.map((option) => <option key={option.value} value={option.value}>{option.value}</option>)}
    </select>
  ),
}))
vi.mock('../../loops/lib/loops-api', () => ({ loopsApi: { list: vi.fn(async () => []) } }))
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), info: vi.fn(), success: vi.fn() }) }))
vi.mock('../../background/context/BackgroundProcessesContext', () => ({
  useBackgroundProcesses: () => ({ processes: [], history: [], historyLoading: false, historyError: null, refreshHistory: async () => {}, kill: async () => {} }),
}))

import { SharedWebSocketContext } from '../../../hooks/useSharedWebSocket'
import { IntentMissionsBridge } from '../components/IntentMissionsBridge'
import { AgentRunStrip } from '../../missions/components/AgentRunStrip'
import { resetLocalIntents } from '../../rails/lib/rail-launch-intents'
import { flowHandOffEngine } from '../lib/intent-engine'
import type { IntentSession } from '../lib/intent-api'

const flow = (over: Partial<IntentSession> = {}): IntentSession => ({
  id: 'f1', conversationId: 'c1', ticketId: 8, state: 'active', branch: 'feat/8-arkanoid', worktreePath: '/wt/f1/ticket-8',
  baseSha: 'a', headSha: 'b', railIndex: null, deliveryId: null, step: null, ...over,
})

const ws = { registerHandler: () => {}, unregisterHandler: () => {}, connectionStatus: 'connected' as const }
type Call = { url: string; method: string; body: Record<string, unknown> | null }
let calls: Call[]
/** What the Intent's pre-hand-off status endpoint answers (null: nothing ran). */
let specAnswer: Record<string, unknown> | null = null

function respond(status: number, body: unknown): Response {
  return { ok: status < 400, status, json: async () => body, clone() { return this } } as unknown as Response
}

beforeEach(() => {
  machine.detected = ['claude', 'codex']
  chat.conversation = { ...chat.conversation, provider: 'codex', model: 'gpt-6.1-sol', reasoning_effort: 'medium' }
  resetLocalIntents()
  calls = []
  specAnswer = null
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const url = String(input)
    const method = init?.method ?? 'GET'
    const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : null
    calls.push({ url, method, body })
    if (url.includes('/flow/f1/spec')) return respond(200, { spec: specAnswer })
    if (url.endsWith('/flow/availability')) return respond(200, { available: true, reason: 'ok', missing: [] })
    if (url.includes('/flow/by-conversation/')) return respond(200, { flow: flow() })
    if (url.endsWith('/flow/f1/hand-off')) return respond(202, { flow: flow({ state: 'handed_off', railIndex: 1, deliveryId: 'd1' }), loopRunIds: ['run-9'], deliveryId: 'd1' })
    // Something to hand off: the strip's Hand off waits (disabled) while no file changed.
    if (url.endsWith('/flow/f1/diff')) return respond(200, { branch: 'feat/8-arkanoid', baseSha: 'a', headSha: 'b', files: [{ path: 'src/game.ts', status: 'modified', additions: 4, deletions: 1 }], totals: { files: 1, additions: 4, deletions: 1 } })
    if (url.endsWith('/flow/f1/cost')) return respond(200, { flowId: 'f1', costUsd: 0, turns: 0, unpricedTurns: 0 })
    if (url.endsWith('/rails') && method === 'GET') return respond(200, { rails: [{ railIndex: 0, ticketIds: [3], mode: 'implement' }, { railIndex: 1, ticketIds: [], mode: 'implement' }], activeJobs: { 0: { jobId: 'j' } }, activeLoopRuns: {}, prDeliveries: {} })
    if (url.endsWith('/tickets') && method === 'GET') return respond(200, { tickets: [{ id: 8, title: 'Arkanoid power-ups', status: 'in_progress', labels: [] }] })
    if (url.endsWith('/repositories')) return respond(200, { repositories: [{ id: 'primary', projectId: 'p1', name: 'App', path: '/app', isPrimary: true, kind: 'git', integrationBranch: null, addedAt: '' }] })
    return respond(200, {})
  })
})

function Providers({ children }: { children: ReactNode }) {
  return <SharedWebSocketContext.Provider value={ws}><IntentMissionsBridge>{children}</IntentMissionsBridge></SharedWebSocketContext.Provider>
}

async function openHandOff() {
  render(<Providers><AgentRunStrip conversationId="c1" projectId="p1" inline /></Providers>)
  fireEvent.click(await screen.findByTestId('flow-bar-hand-off'))
  return screen.findByTestId('flow-hand-off-card')
}

describe('Hand off while a pre-hand-off runs', () => {
  const running = (automatic: boolean) => ({
    enabled: true, state: 'syncing', step: { ref: 'step:p/s1', state: 'running', at: '2026-12-14T14:11:02.000Z' }, syncedAt: null, health: null, checking: true, checks: null, review: null, repositories: [],
    history: [{ ref: 'step:p/s1', kind: 'pre-hand-off', state: 'running', at: '2026-12-14T14:11:02.000Z', seconds: null, costUsd: null, checks: null, automatic }],
  })

  it('waits while the agent is checking the work, says why, and offers the way through', async () => {
    specAnswer = running(false)
    render(<Providers><AgentRunStrip conversationId="c1" projectId="p1" inline /></Providers>)
    const handOff = await screen.findByTestId('flow-bar-hand-off')
    // The strip disables its controls with aria-disabled (they stay focusable, with the reason attached).
    await waitFor(() => expect(handOff).toHaveAttribute('aria-disabled', 'true'))
    fireEvent.click(handOff)
    expect(screen.queryByTestId('flow-hand-off-card')).toBeNull()
    expect(screen.getByTestId('flow-bar-hand-off-reason')).toHaveTextContent('The agent is checking the work before the hand-off')
    // Never trapped: the hand-off gives the check up.
    fireEvent.click(screen.getByTestId('flow-bar-hand-off-anyway'))
    expect(await screen.findByTestId('flow-hand-off-card')).toBeInTheDocument()
  })

  it('a checkpoint Specrails started by itself never holds it', async () => {
    specAnswer = running(true)
    render(<Providers><AgentRunStrip conversationId="c1" projectId="p1" inline /></Providers>)
    const handOff = await screen.findByTestId('flow-bar-hand-off')
    await waitFor(() => expect(calls.some((call) => call.url.includes('/flow/f1/spec'))).toBe(true))
    expect(handOff).not.toHaveAttribute('aria-disabled', 'true')
    expect(screen.queryByTestId('flow-bar-hand-off-anyway')).toBeNull()
    fireEvent.click(handOff)
    expect(await screen.findByTestId('flow-hand-off-card')).toBeInTheDocument()
  })
})

describe('Intent → Spec hand-off engine default', () => {
  it('preselects the Codex conversation\'s engine and launches with its aiEngine/model/effort', async () => {
    const card = await openHandOff()
    await waitFor(() => expect(screen.getByTestId('rail-card-play')).toBeEnabled())
    expect(screen.queryByTestId('rail-card-hand-off-note')).toBeNull()
    expect(card).not.toHaveTextContent('Claude Code')
    await act(async () => { fireEvent.click(screen.getByTestId('rail-card-play')) })
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/flow/f1/hand-off'))).toBe(true))
    expect(calls.find((c) => c.url.endsWith('/flow/f1/hand-off'))!.body).toMatchObject({ railIndex: 1, loopId: 'factory:flow-spec', aiEngine: 'codex', model: 'gpt-6.1-sol', reasoningEffort: 'medium' })
  })

  it('falls back to the rail default with a note when the conversation\'s provider cannot run here', async () => {
    machine.detected = ['claude']
    await openHandOff()
    // The fallback changes what launches: it shows on the main line, visible
    // without opening "Change how".
    const note = await screen.findByTestId('rail-card-hand-off-note')
    expect(note).toHaveTextContent("Codex can't run the Intent hand-off on this machine")
    expect(note.closest('[data-testid="rail-card-hand-off-settings"]')).toBeNull()
    expect(note).toBeVisible()
    expect(screen.getByTestId('rail-card-hand-off-line')).not.toHaveTextContent('Codex')
    await waitFor(() => expect(screen.getByTestId('rail-card-play')).toBeEnabled())
    await act(async () => { fireEvent.click(screen.getByTestId('rail-card-play')) })
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/flow/f1/hand-off'))).toBe(true))
    expect(calls.find((c) => c.url.endsWith('/flow/f1/hand-off'))!.body).not.toMatchObject({ aiEngine: 'codex' })
  })
})

describe('Intent → Spec hand-off draft', () => {
  it('keeps the person\'s choices across "Not yet": reopening restores them and Launch sends them', async () => {
    await openHandOff()
    await waitFor(() => expect(screen.getByTestId('rail-card-play')).toBeEnabled())
    fireEvent.click(screen.getByTestId('rail-card-hand-off-how'))
    fireEvent.change(screen.getByTestId('rail-card-engine'), { target: { value: 'claude' } })
    await waitFor(() => expect(screen.getByTestId('rail-card-engine')).toHaveValue('claude'))
    fireEvent.click(screen.getByTestId('rail-card-dismiss'))
    await waitFor(() => expect(screen.getByTestId('mission-run-strip')).toHaveAttribute('data-flow-state', 'active'))
    fireEvent.click(screen.getByTestId('flow-bar-hand-off'))
    await screen.findByTestId('flow-hand-off-card')
    fireEvent.click(screen.getByTestId('rail-card-hand-off-how'))
    await waitFor(() => expect(screen.getByTestId('rail-card-engine')).toHaveValue('claude'))
    await waitFor(() => expect(screen.getByTestId('rail-card-play')).toBeEnabled())
    await act(async () => { fireEvent.click(screen.getByTestId('rail-card-play')) })
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/flow/f1/hand-off'))).toBe(true))
    expect(calls.find((c) => c.url.endsWith('/flow/f1/hand-off'))!.body).toMatchObject({ aiEngine: 'claude' })
  })
})

describe('Intent → Spec hand-off verification', () => {
  it('runs every check by default and leaves verification to CI only when the person ticks it', async () => {
    await openHandOff()
    await waitFor(() => expect(screen.getByTestId('rail-card-play')).toBeEnabled())
    fireEvent.click(screen.getByTestId('rail-card-hand-off-how'))
    const option = within(screen.getByTestId('flow-hand-off-verify-in-ci')).getByRole('checkbox')
    expect(option).not.toBeChecked()
    fireEvent.click(option)
    await act(async () => { fireEvent.click(screen.getByTestId('rail-card-play')) })
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/flow/f1/hand-off'))).toBe(true))
    expect(calls.find((c) => c.url.endsWith('/flow/f1/hand-off'))!.body).toMatchObject({ verifyInCi: true })
  })

  it('sends no verification choice when the option stays off', async () => {
    await openHandOff()
    await waitFor(() => expect(screen.getByTestId('rail-card-play')).toBeEnabled())
    await act(async () => { fireEvent.click(screen.getByTestId('rail-card-play')) })
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/flow/f1/hand-off'))).toBe(true))
    expect(calls.find((c) => c.url.endsWith('/flow/f1/hand-off'))!.body).not.toHaveProperty('verifyInCi')
  })
})

describe('flowHandOffEngine', () => {
  const conversation = { provider: 'codex', model: 'gpt-6.1-sol', reasoning_effort: 'high' }
  it('uses the conversation selection when usable (or while detection is pending)', () => {
    expect(flowHandOffEngine(conversation, ['codex'])).toEqual({ aiEngine: 'codex', model: 'gpt-6.1-sol', reasoningEffort: 'high', fallbackFrom: null })
    expect(flowHandOffEngine(conversation, [], true)).toMatchObject({ aiEngine: 'codex', fallbackFrom: null })
  })
  it('falls back to the rail default otherwise', () => {
    expect(flowHandOffEngine(conversation, ['claude'])).toEqual({ aiEngine: null, model: null, reasoningEffort: null, fallbackFrom: 'codex' })
    expect(flowHandOffEngine({ provider: 'roles', model: null, reasoning_effort: null }, ['claude'])).toMatchObject({ aiEngine: null, fallbackFrom: 'roles' })
    expect(flowHandOffEngine(null, ['claude'])).toEqual({ aiEngine: null, model: null, reasoningEffort: null, fallbackFrom: null })
  })
})
