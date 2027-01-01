import { describe, expect, it } from 'vitest'
import { fireEvent, render, screen } from '../../../../test-utils'
import { latestPlan, parseMissionPlanRow } from '../../lib/mission-plan-row'
import { MissionPlanPill } from '../MissionPlanPill'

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
    expect(notes).toEqual(['Its helpers finished: the agent checks it next.', "Blocked: it needs the agent’s attention."])
    // Chips: sub-agents only, live first in the row order, three at most, cancelled ones hidden.
    const minecart = plan.querySelectorAll('li')[1]!
    const chips = [...minecart.querySelectorAll('[data-testid="mission-plan-helper"]')]
    expect(chips.map((chip) => chip.getAttribute('data-state'))).toEqual(['running', 'done', 'running'])
    expect(chips[0]).toHaveTextContent('Build the cart')
    expect(chips[0]).toHaveTextContent('working')
    expect(minecart).toHaveTextContent('+1')
    // A helper of a kind from before Specs (a delegated step) shows no chip.
    expect(plan.querySelectorAll('li')[4]!.querySelector('[data-testid="mission-plan-helper"]')).toBeNull()
  })
})

