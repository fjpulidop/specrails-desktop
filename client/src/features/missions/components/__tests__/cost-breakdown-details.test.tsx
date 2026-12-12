import { describe, expect, it } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'

import { CostBreakdownDetails } from '../CostBreakdownDetails'
import { hasCostDetails, type CostBreakdown, type CostMetrics } from '../../lib/mission-cost'

const subagent = (index: number, costUsd: number | null) => ({
  subagentId: `a${index}`, parentId: null, description: `Helper ${index}`, agentType: 'general-purpose', planTitle: 'Las dunas',
  planStep: index < 3 ? 'The anthill' : null, costUsd, estimated: true, tokens: 1000 * index, calls: index, delegated: null,
})
const breakdown: CostBreakdown = {
  attributed: { turns: 45, reportedUsd: 643.57, ownUsd: 207.45, subagentsUsd: 436.12, billedSubagentsUsd: 0, estimated: true },
  subagents: [subagent(1, 38.43), subagent(2, 28.75), subagent(3, 25.65), subagent(4, 22.79), subagent(5, 21.5), subagent(6, 3), subagent(7, null)],
  planSteps: [{ title: 'Las dunas', step: 'The anthill', costUsd: 67.18, estimated: true, subagents: 2 }, { title: null, step: null, costUsd: 72.94, estimated: true, subagents: 4 }],
}
const metrics: CostMetrics = {
  apiCalls: 2597, avgContextTokensPerCall: 202_193, compactions: { count: 6, reported: 0, detected: 6, estimated: true },
  completedPlanSteps: 78, costPerCompletedStepUsd: 7.894, replyLatency: { samples: 34, medianMs: 388_500, p90Ms: 4_528_700 },
}

describe('CostBreakdownDetails', () => {
  it('splits the billed cost into own turns and estimated sub-agent shares, and says what is not split', () => {
    render(<CostBreakdownDetails costUsd={660} breakdown={breakdown} metrics={metrics} />)
    expect(screen.getByTestId('cost-details-own')).toHaveTextContent("Agent's own turns≈ $207.45")
    expect(screen.getByTestId('cost-details-subagents')).toHaveTextContent('Sub-agents≈ $436.12')
    expect(screen.getByTestId('cost-details-unsplit')).toHaveTextContent('Not split (earlier turns)$16.43')
    expect(screen.getByTestId('cost-details-hint')).toHaveTextContent('Estimated split')
  })

  it('lists the costliest sub-agents (priced only) and the plan steps they ran in', () => {
    render(<CostBreakdownDetails costUsd={643.57} breakdown={breakdown} metrics={null} />)
    expect(screen.queryByTestId('cost-details-unsplit')).toBeNull()
    expect(screen.getAllByTestId('cost-details-subagent')).toHaveLength(5)
    fireEvent.click(screen.getByRole('button', { name: '1 more' }))
    const rows = screen.getAllByTestId('cost-details-subagent')
    expect(rows).toHaveLength(6)
    expect(within(rows[0]).getByText('Helper 1')).toHaveAttribute('title', 'Helper 1 — The anthill')
    expect(rows[5]).toHaveTextContent('≈ $3.00')
    const steps = screen.getAllByTestId('cost-details-step')
    expect(steps.map((step) => step.textContent)).toEqual(['The anthill≈ $67.18', 'No plan step≈ $72.94'])
    expect(screen.queryByTestId('cost-details-metrics')).toBeNull()
  })

  it('shows the efficiency metrics in words, with unknowns as a dash', () => {
    const { rerender } = render(<CostBreakdownDetails costUsd={615.75} breakdown={null} metrics={metrics} />)
    const panel = screen.getByTestId('cost-details-metrics')
    expect(panel).toHaveTextContent('Context per request202.2k tokens')
    expect(panel).toHaveTextContent('Compactions6 (detected)')
    expect(panel).toHaveTextContent('Cost per completed step$7.89 · 78 steps')
    expect(panel).toHaveTextContent('Time to replymedian 6m 29s · p90 1h 15m')
    rerender(<CostBreakdownDetails costUsd={0} breakdown={null} metrics={{ ...metrics, apiCalls: null, avgContextTokensPerCall: null, costPerCompletedStepUsd: null, compactions: { count: 0, reported: 0, detected: 0, estimated: false }, replyLatency: { samples: 0, medianMs: null, p90Ms: null } }} />)
    expect(screen.getByTestId('cost-details-metrics')).toHaveTextContent('Context per request—Compactions0Cost per completed step—Time to reply—')
  })

  it('says quietly when the split is being estimated or covers only part of the cost', () => {
    const attribution = { billedUsd: 660, attributedUsd: 643.57, unattributedUsd: 16.43, unledgeredUsd: 0, rebuiltTurns: 45, uncheckedSessions: 0, rebuild: null }
    const { rerender } = render(<CostBreakdownDetails costUsd={660} breakdown={{ ...breakdown, attribution: { ...attribution, status: 'rebuilding', rebuild: { state: 'running', sessions: 7, done: 3, rebuiltTurns: 20 } } }} metrics={null} />)
    expect(screen.getByTestId('cost-details-attribution')).toHaveTextContent('Estimating the split…')
    expect(screen.getByTestId('cost-details-unsplit')).toHaveTextContent('$16.43')
    rerender(<CostBreakdownDetails costUsd={660} breakdown={{ ...breakdown, attribution: { ...attribution, status: 'partial' } }} metrics={null} />)
    expect(screen.getByTestId('cost-details-attribution')).toHaveTextContent('Partial split: some earlier turns have no session history to split.')
    // Complete: no note and nothing unsplit, even when the turns report more than the ledger billed.
    rerender(<CostBreakdownDetails costUsd={600} breakdown={{ ...breakdown, attribution: { ...attribution, status: 'complete', unattributedUsd: 0, unledgeredUsd: 43.57 } }} metrics={null} />)
    expect(screen.queryByTestId('cost-details-attribution')).toBeNull()
    expect(screen.queryByTestId('cost-details-unsplit')).toBeNull()
  })

  it('has nothing to say without attributed turns or measurements', () => {
    const empty: CostBreakdown = { attributed: { turns: 0, reportedUsd: 0, ownUsd: 0, subagentsUsd: 0, billedSubagentsUsd: 0, estimated: false }, subagents: [], planSteps: [] }
    expect(hasCostDetails(empty, { ...metrics, apiCalls: null, completedPlanSteps: 0, replyLatency: { samples: 0, medianMs: null, p90Ms: null } })).toBe(false)
    expect(hasCostDetails(undefined, undefined)).toBe(false)
    expect(hasCostDetails(breakdown, undefined)).toBe(true)
  })
})
