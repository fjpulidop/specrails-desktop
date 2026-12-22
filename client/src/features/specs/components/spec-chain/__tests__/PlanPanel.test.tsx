import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import '../../../../../lib/i18n'
import { PlanPanel } from '../PlanPanel'
import { chainOf, member } from './chain-fixtures'

vi.mock('../ChainCard', () => ({ ChainCard: ({ onOpenSpec }: { onOpenSpec: (id: number) => void }) => <button type="button" onClick={() => onOpenSpec(13)}>pick 13</button> }))
vi.mock('../../spec-panel/SpecPanel', () => ({ SpecPanel: ({ specId }: { specId: number }) => <p data-testid="shown">{specId}</p> }))

const plan = (id: string, states: [number, 'intent' | 'saved' | 'building'][], over = {}) => <PlanPanel projectId="p" conversationId="c" chain={chainOf({ id, members: states.map(([spec, state]) => member(spec, state)), current: states[0]![0], ...over })} />
const shown = () => screen.getByTestId('shown').textContent

describe('the plan of a conversation', () => {
  it('stays on an Intent once it is saved, and goes to the next one only when asked', () => {
    const { rerender } = render(plan('K1', [[11, 'saved'], [12, 'intent'], [13, 'intent']]))
    expect(shown()).toBe('12')
    expect(screen.queryByTestId('plan-next-intent')).toBeNull()
    rerender(plan('K1', [[11, 'saved'], [12, 'saved'], [13, 'intent']]))
    expect(shown()).toBe('12')
    expect(screen.getByTestId('plan-next-intent')).toHaveTextContent('Next Intent: #13 Spec 13')
    fireEvent.click(screen.getByTestId('plan-next-intent'))
    expect(shown()).toBe('13')
  })

  it('shows how it ended when the panel was closed while Auto Check went on', () => {
    render(plan('K2', [[11, 'intent'], [12, 'intent']])).unmount()
    render(plan('K2', [[11, 'saved'], [12, 'intent']]))
    expect(shown()).toBe('11')
  })

  it('offers an Intent left before the one in view, and nothing once all are saved', () => {
    const { rerender } = render(plan('K3', [[11, 'intent'], [13, 'intent']]))
    fireEvent.click(screen.getByText('pick 13'))
    rerender(plan('K3', [[11, 'intent'], [13, 'saved']]))
    expect(screen.getByTestId('plan-next-intent')).toHaveTextContent('#11')
    rerender(plan('K3', [[11, 'saved'], [13, 'saved']]))
    expect(screen.queryByTestId('plan-next-intent')).toBeNull()
  })

  it('goes along with Auto Check through the plan, and offers nothing else meanwhile', () => {
    const { rerender } = render(plan('K5', [[11, 'intent'], [12, 'intent']], { autoCheck: { state: 'running', startedAt: '', total: 2, done: 0, current: 11, left: [] } }))
    rerender(plan('K5', [[11, 'saved'], [12, 'intent']], { autoCheck: { state: 'running', startedAt: '', total: 2, done: 1, current: 12, left: [] } }))
    expect(shown()).toBe('12')
    rerender(plan('K5', [[11, 'saved'], [12, 'saved']], { autoCheck: { state: 'done', startedAt: '', total: 2, done: 2, left: [] } }))
    expect(shown()).toBe('12')
    expect(screen.queryByTestId('plan-next-intent')).toBeNull()
  })

  it('follows the Spec being built once the chain runs', () => {
    const { rerender } = render(plan('K4', [[11, 'intent'], [12, 'saved']]))
    rerender(plan('K4', [[11, 'saved'], [12, 'building']], { state: 'running', current: 12 }))
    expect(shown()).toBe('12')
  })
})
