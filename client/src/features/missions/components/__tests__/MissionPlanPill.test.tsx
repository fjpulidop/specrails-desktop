import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '../../../../test-utils'
import { MissionPlanPill, latestPlan, parseMissionPlanRow } from '../MissionPlanPill'
import { emitDelegatedStepChanged, type DelegatedStepView } from '../../lib/delegated-steps-api'

const planRow = (steps: Array<[string, string]>, title: string | null = null) => ({
  role: 'system',
  content: JSON.stringify({ kind: 'mission-plan', title, steps: steps.map(([content, status]) => ({ content, status })), source: 'todo-tool', at: '2026-11-28T16:00:00Z' }),
})

describe('MissionPlanPill', () => {
  it('reads only plan rows and keeps the latest one', () => {
    expect(parseMissionPlanRow('{"kind":"mobile-test-offer"}')).toBeNull()
    expect(parseMissionPlanRow('{"kind":"mission-plan","steps":[]}')).toBeNull()
    const messages = [planRow([['Old', 'completed']]), { role: 'assistant', content: 'mission-plan in prose' }, planRow([['New', 'in_progress']])]
    expect(latestPlan(messages)?.steps).toEqual([{ id: null, content: 'New', status: 'in_progress', helpers: [] }])
    expect(latestPlan([{ role: 'user', content: 'hi' }])).toBeNull()
  })

  it('[spec:mission-plan/pill] is absent without a plan, and shows the progress and each step\'s state on hover', async () => {
    const { container, rerender } = render(<MissionPlanPill messages={[{ role: 'user', content: 'Build it' }]} />)
    expect(container).toBeEmptyDOMElement()
    rerender(<MissionPlanPill messages={[planRow([['Read the screen', 'completed'], ['Add the login form', 'in_progress'], ['Write the tests', 'pending']], 'Login')]} />)
    const pill = screen.getByTestId('agent-composer-plan')
    expect(pill).toHaveTextContent('1/3')
    expect(pill).toHaveAccessibleName('Work plan: 1 of 3 steps done')
    fireEvent.focus(pill)
    const plan = await screen.findByTestId('mission-plan')
    expect(plan).toHaveTextContent('Login')
    expect(plan).toHaveTextContent('1 of 3')
    expect(plan).toHaveTextContent('Now: Add the login form')
    expect([...plan.querySelectorAll('li')].map((li) => li.getAttribute('data-status'))).toEqual(['completed', 'in_progress', 'pending'])
  })

  it('says when every step is done', async () => {
    render(<MissionPlanPill messages={[planRow([['A', 'completed'], ['B', 'completed']])]} />)
    fireEvent.focus(screen.getByTestId('agent-composer-plan'))
    expect(await screen.findByText('All steps done.')).toBeInTheDocument()
  })
})

describe('MissionPlanPill: parallel steps and the Specrails overlay', () => {
  const v2 = (steps: Array<Record<string, unknown>>) => ({ role: 'system', content: JSON.stringify({ kind: 'mission-plan', v: 2, title: 'La vagoneta', steps, source: 'specrails', at: '2026-12-12T10:00:00Z' }) })

  it('shows several steps in progress, review and blocked, and small helper chips per step', async () => {
    render(<MissionPlanPill messages={[v2([
      { id: 's1', content: 'Postures', status: 'completed' },
      { id: 's2', content: 'Minecart', status: 'in_progress', agentStatus: 'pending', helpers: [
        { kind: 'subagent', id: 'a1', label: 'Build the cart', state: 'running' },
        { kind: 'subagent', id: 'a2', label: 'Rails', state: 'done' },
        { kind: 'subagent', id: 'a3', label: 'Wheels', state: 'running' },
        { kind: 'subagent', id: 'a4', label: 'Sparks', state: 'running' },
        { kind: 'subagent', id: 'a5', label: 'Stopped', state: 'cancelled' },
      ] },
      { id: 's3', content: 'Lighting', status: 'in_progress' },
      { id: 's4', content: 'Sounds', status: 'review', helpers: [{ kind: 'subagent', id: 'b1', label: 'Jump sounds', state: 'done' }] },
      { id: 's5', content: 'Score', status: 'blocked', helpers: [{ kind: 'step', id: 'd1', label: 'Score', state: 'blocked' }] },
      { id: 's6', content: 'Credits', status: 'pending' },
    ])]} />)
    const pill = screen.getByTestId('agent-composer-plan')
    expect(pill).toHaveTextContent('1/6')
    expect(screen.getByTestId('agent-composer-plan-blocked')).toBeInTheDocument()
    fireEvent.focus(pill)
    const plan = await screen.findByTestId('mission-plan')
    expect([...plan.querySelectorAll('li')].map((li) => li.getAttribute('data-status'))).toEqual(['completed', 'in_progress', 'in_progress', 'review', 'blocked', 'pending'])
    expect(screen.getByTestId('mission-plan-now')).toHaveTextContent('Now: Minecart · Lighting')
    expect(screen.getByTestId('mission-plan-attention')).toHaveTextContent('1 step to review · 1 blocked')
    const notes = screen.getAllByTestId('mission-plan-step-note').map((note) => note.textContent)
    expect(notes).toEqual(['Its helpers finished: the agent checks it next.', "Blocked: it needs the agent's attention."])
    // Chips: sub-agents only (delegated steps keep their own line), live first in the row order, three at most, cancelled ones hidden.
    const minecart = plan.querySelectorAll('li')[1]!
    const chips = [...minecart.querySelectorAll('[data-testid="mission-plan-helper"]')]
    expect(chips.map((chip) => chip.getAttribute('data-state'))).toEqual(['running', 'done', 'running'])
    expect(chips[0]).toHaveTextContent('Build the cart')
    expect(chips[0]).toHaveTextContent('working')
    expect(minecart).toHaveTextContent('+1')
    expect(plan.querySelectorAll('li')[4]!.querySelector('[data-testid="mission-plan-helper"]')).toBeNull()
  })

  it('places a delegated step on the plan step the server linked, even when its text differs', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ steps: [{ id: 'd1', step: '[step 2] cart physics', state: 'running', runId: 'r1', result: { verification: null, diffstat: null, costUsd: null }, integration: null, error: null }] }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    try {
      render(<MissionPlanPill projectId="p1" conversationId="c1" messages={[v2([{ id: 's1', content: 'Postures', status: 'pending' }, { id: 's2', content: 'Minecart', status: 'in_progress', helpers: [{ kind: 'step', id: 'd1', label: 'cart physics', state: 'running' }] }])]} />)
      await waitFor(() => expect(fetchMock).toHaveBeenCalled())
      fireEvent.focus(screen.getByTestId('agent-composer-plan'))
      const line = await screen.findByText(/Delegated · running/)
      expect(line.closest('li')).toHaveTextContent('Minecart')
      expect(screen.queryByTestId('mission-plan-delegated-other')).toBeNull()
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('MissionPlanPill delegated steps', () => {
  afterEach(() => { vi.unstubAllGlobals() })
  const step = (overrides: Partial<DelegatedStepView>): DelegatedStepView => ({
    id: 's1', step: 'Add the login form', state: 'running', runId: 'r1',
    result: { verification: null, diffstat: null, costUsd: null }, integration: null, error: null, ...overrides,
  })

  it('lists the delegated steps no plan step carries once each (the latest attempt), in a region of their own that scrolls apart from the plan', async () => {
    const attempts = [
      step({ id: 'a1', step: '[step 1] Format and vocabulary', state: 'failed' }),
      step({ id: 'a2', step: '[step 1]  Format and  vocabulary', state: 'integrated', integration: { outcome: 'clean', files: ['a.ts'] }, result: { verification: 'passed', diffstat: { files: 1, additions: 3, deletions: 0 }, costUsd: null } }),
      step({ id: 'b1', step: '[step 4] Generator and a long sentence about everything it must build', state: 'failed' }),
    ]
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ steps: attempts }), { status: 200 })))
    render(<MissionPlanPill projectId="p1" conversationId="c1" messages={[planRow([['Read the screen', 'completed'], ['Write the guide', 'in_progress']])]} />)
    fireEvent.focus(screen.getByTestId('agent-composer-plan'))
    const other = await screen.findByTestId('mission-plan-delegated-other')
    // Two steps, not three rows: the retried one shows where it ended.
    expect(within(other).getAllByRole('listitem')).toHaveLength(2)
    expect(other).toHaveTextContent('Delegated · integrated · 1 file')
    expect(other).not.toHaveTextContent('Delegated · failed[step 1]')
    // The plan and the others each scroll on their own; the head of the panel stays put.
    expect(screen.getByTestId('mission-plan-steps').className).toContain('overflow-y-auto')
    expect(within(other).getByRole('list').className).toContain('overflow-y-auto')
    expect(screen.getByTestId('mission-plan').className).toContain('min-h-0')
  })

  it('shows a delegated step quietly on its plan step and follows it live', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ steps: [step({}), step({ id: 's2', step: 'Not in the plan', state: 'conflicts', integration: { outcome: 'conflicts', files: ['a.ts'], conflicts: ['a.ts', 'b.ts'] } })] }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    render(<MissionPlanPill projectId="p1" conversationId="c1" messages={[planRow([['Read the screen', 'completed'], ['Add the login form', 'in_progress']])]} />)
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toContain('/api/projects/p1/delegated-steps?conversationId=c1')
    fireEvent.focus(screen.getByTestId('agent-composer-plan'))
    const line = await screen.findByText(/Delegated · running/)
    expect(line).toHaveAttribute('data-state', 'running')
    expect(screen.getByTestId('mission-plan-delegated-other')).toHaveTextContent('Not in the plan')
    expect(screen.getByTestId('mission-plan-delegated-other')).toHaveTextContent('Delegated · conflicts · 2 files')
    act(() => emitDelegatedStepChanged({ projectId: 'p1', conversationId: 'c1', step: step({ state: 'integrated', integration: { outcome: 'clean', files: ['a.ts'] }, result: { verification: 'passed', diffstat: { files: 1, additions: 3, deletions: 0 }, costUsd: 0.4 } }) }))
    expect(await screen.findByText(/Delegated · integrated · 1 file$/)).toBeInTheDocument()
    // Another mission's step never shows here.
    act(() => emitDelegatedStepChanged({ projectId: 'p1', conversationId: 'c9', step: step({ id: 's9', step: 'Elsewhere' }) }))
    expect(screen.queryByText('Elsewhere')).toBeNull()
  })

  it('reads nothing without a project', () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    render(<MissionPlanPill messages={[planRow([['A', 'pending']])]} />)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
