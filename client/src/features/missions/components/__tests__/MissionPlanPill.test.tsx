import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '../../../../test-utils'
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
    expect(latestPlan(messages)?.steps).toEqual([{ content: 'New', status: 'in_progress' }])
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

describe('MissionPlanPill delegated steps', () => {
  afterEach(() => { vi.unstubAllGlobals() })
  const step = (overrides: Partial<DelegatedStepView>): DelegatedStepView => ({
    id: 's1', step: 'Add the login form', state: 'running', runId: 'r1',
    result: { verification: null, diffstat: null, costUsd: null }, integration: null, error: null, ...overrides,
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
