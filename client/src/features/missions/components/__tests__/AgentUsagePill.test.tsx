import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'

const getMissionUsage = vi.fn()
vi.mock('../../lib/mission-usage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/mission-usage')>()
  return { ...actual, getMissionUsage: (...args: unknown[]) => getMissionUsage(...args) }
})

import type { AgentContextUsage } from '../../lib/agent-api'
import { formatCompactTokens } from '../../lib/format-tokens'
import { hasUsage, isMissionUsage, type AgentUsageEntry, type MissionUsage } from '../../lib/mission-usage'
import { AgentUsagePill, usageHeadline } from '../AgentUsagePill'

const tokens = (inputTokens: number | null, cacheReadTokens: number | null, cacheWriteTokens: number | null, outputTokens: number | null) => ({ inputTokens, cacheReadTokens, cacheWriteTokens, outputTokens })
const agent = (overrides: Partial<AgentUsageEntry>): AgentUsageEntry => ({
  id: 'x', role: 'subagent', coreSessionId: 'c1', parentId: null, flowId: null, description: null, agentType: 'general-purpose', planStep: null,
  provider: 'claude', model: 'claude-haiku-4-5', state: 'done', tokens: tokens(0, 0, 0, 0), processedTokens: 0, itemized: 'full',
  costUsd: null, costEstimated: false, context: null, toolUses: null, durationMs: null, startedAt: null, ...overrides,
})

/** The recorded Claude session's figures (Core 5.26 fixtures), as the server reads them. */
const usage = (overrides: Partial<MissionUsage> = {}): MissionUsage => ({
  conversationId: 'c1', flowId: null, measuredAt: '2026-12-13T10:00:00.000Z',
  totals: { tokens: tokens(82, 206_925, 34_540, 1_501), processedTokens: 36_123, allTokens: 243_048, costUsd: 0.0798575, costEstimated: false, unpricedTurns: 0 },
  mainContext: { usedTokens: 33_590, windowTokens: 200_000, percent: 17, level: 'normal', model: 'claude-haiku-4-5' },
  agents: [
    agent({ id: 'main', role: 'main', agentType: null, tokens: tokens(38, 118_555, 11_204, 650), processedTokens: 11_892, costUsd: 0.03, costEstimated: true, state: 'background', context: { usedTokens: 33_590, windowTokens: 200_000, percent: 17, level: 'normal', model: 'claude-haiku-4-5' } }),
    agent({ id: 'bg', description: 'Run the build', tokens: tokens(44, 88_370, 23_336, null), processedTokens: 23_380, itemized: 'prompt-only', costUsd: 0.0498, costEstimated: true, state: 'running', context: { usedTokens: 160_000, windowTokens: 200_000, percent: 80, level: 'warning', model: 'claude-haiku-4-5' } }),
    agent({ id: 'cx', role: 'delegated', description: 'Sound design', provider: 'codex', model: 'gpt-6.1-sol', tokens: tokens(3_000, 6_000, null, 800), processedTokens: 3_800, costUsd: 0.42 }),
    agent({ id: 'unitemized', role: 'unitemized', agentType: null, provider: null, model: null, tokens: tokens(0, 0, 0, 851), processedTokens: 851 }),
  ],
  counts: { subagents: 2, running: 1, listed: 2 },
  coverage: { tokens: 'complete', notes: [] },
  billing: [{ provider: 'claude', billing: 'plan', plan: 'Max' }],
  headline: 'tokens',
  ...overrides,
})

const snapshot = (overrides: Partial<AgentContextUsage> = {}): AgentContextUsage => ({
  provider: 'claude', model: 'claude-sonnet-4-5', usedTokens: 18_600, windowTokens: 200_000, percent: 9, source: 'response', measuredAt: '2026-11-18T10:00:00.000Z', ...overrides,
})

const open = () => fireEvent.click(screen.getByTestId('agent-usage'))

describe('AgentUsagePill', () => {
  beforeEach(() => {
    getMissionUsage.mockReset()
    getMissionUsage.mockReturnValue(new Promise(() => undefined))
  })

  it('is hidden for a mission that has done nothing and measured nothing', () => {
    const { container } = render(<AgentUsagePill conversationId="c1" usage={null} />)
    expect(container).toBeEmptyDOMElement()
    expect(getMissionUsage).toHaveBeenCalledWith('c1')
  })

  it('leads with the tokens processed on a plan, and a bar of who processed them', () => {
    render(<AgentUsagePill conversationId="c1" usage={usage()} />)
    const pill = screen.getByTestId('agent-usage')
    expect(screen.getByTestId('agent-usage-label')).toHaveTextContent('36.1k')
    expect(pill).toHaveAttribute('data-level', 'normal')
    expect(pill).toHaveAccessibleName('Usage: 36.1k')
    expect(screen.getByTestId('agent-usage-bar').children).toHaveLength(4)
    // A push already arrived: nothing is read again.
    expect(getMissionUsage).not.toHaveBeenCalled()
  })

  it('leads with the cost when a provider bills per token', () => {
    render(<AgentUsagePill conversationId="c1" usage={usage({ headline: 'cost', billing: [{ provider: 'claude', billing: 'api', plan: null }] })} />)
    expect(screen.getByTestId('agent-usage-label')).toHaveTextContent('$0.08')
    open()
    expect(screen.getByTestId('agent-usage-cost')).toHaveTextContent('Cost $0.08')
  })

  it('warns from the main agent\'s memory, like the ring did (75% amber, 90% red)', () => {
    const { rerender } = render(<AgentUsagePill conversationId="c1" usage={usage({ mainContext: { usedTokens: 160_000, windowTokens: 200_000, percent: 80, level: 'warning', model: null } })} />)
    expect(screen.getByTestId('agent-usage')).toHaveAttribute('data-level', 'warning')
    expect(screen.getByTestId('agent-usage')).toHaveAccessibleName("Usage: 36.1k. The conversation of the agent at work fills 80% of its window")
    rerender(<AgentUsagePill conversationId="c1" usage={usage({ mainContext: { usedTokens: 184_000, windowTokens: 200_000, percent: 92, level: 'danger', model: null } })} />)
    expect(screen.getByTestId('agent-usage')).toHaveAttribute('data-level', 'danger')
    open()
    expect(screen.getByTestId('agent-usage-memory-note')).toHaveTextContent('compacts the context automatically')
    expect(screen.getByTestId('agent-session-renew-button')).toHaveAttribute('data-highlighted', 'true')
  })

  it('lists every agent with its work, a running sub-agent\'s own memory, and what was not itemized', () => {
    render(<AgentUsagePill conversationId="c1" usage={usage()} />)
    open()
    const rows = screen.getAllByTestId('agent-usage-row')
    expect(rows.map((row) => row.getAttribute('data-role'))).toEqual(['main', 'subagent', 'delegated', 'unitemized'])
    expect(rows[0]).toHaveTextContent('Main agent')
    expect(rows[0]).toHaveTextContent('running')
    expect(rows[1]).toHaveTextContent('Run the build')
    expect(rows[1]).toHaveTextContent('23.4k')
    expect(within(rows[1]!).getByTestId('agent-usage-row-memory')).toHaveTextContent('80%')
    expect(rows[2]).toHaveTextContent('on codex')
    expect(rows[2]).toHaveTextContent('$0.42')
    expect(rows[3]).toHaveTextContent('Not itemized')
    expect(screen.getByTestId('agent-usage-prompt-only')).toHaveTextContent('does not itemize each sub-agent\'s output')
    // The main agent's memory is the section below, never a row bar.
    expect(within(rows[0]!).queryByTestId('agent-usage-row-memory')).toBeNull()
  })

  it('says what each figure measures: new work by agent above, the size of the conversation below', () => {
    render(<AgentUsagePill conversationId="c1" usage={usage()} />)
    open()
    expect(screen.getByTestId('agent-usage-agents-hint')).toHaveTextContent('New work by each agent over the whole mission')
    expect(screen.getByTestId('agent-usage-memory-hint')).toHaveTextContent('not added to the totals above')
    // A server that does not say whose window it is: the plain title.
    expect(screen.getByTestId('agent-usage-memory-title')).toHaveTextContent('Conversation size now')
  })

  it('names the agent the conversation size belongs to, and shows the other agents\' own in their rows (an Intent at work)', () => {
    const intentWindow = { usedTokens: 166_484, windowTokens: 1_000_000, percent: 17, level: 'normal' as const, model: 'claude-opus-5-5' }
    const mainWindow = { usedTokens: 61_519, windowTokens: 1_000_000, percent: 6, level: 'normal' as const, model: 'claude-opus-5-5' }
    render(<AgentUsagePill conversationId="c1" usage={usage({
      mainContext: intentWindow, mainContextAgent: 'intent:f1',
      agents: [
        agent({ id: 'main', role: 'main', agentType: null, processedTokens: 67_100, context: mainWindow }),
        agent({ id: 'intent:f1', role: 'intent', agentType: null, flowId: 'f1', processedTokens: 216_400, context: intentWindow }),
      ],
    })} />)
    open()
    expect(screen.getByTestId('agent-usage-memory-title')).toHaveTextContent('Intent agent: conversation size now')
    expect(screen.getByTestId('agent-usage-memory-tokens')).toHaveTextContent('166.5k')
    const rows = screen.getAllByTestId('agent-usage-row')
    // The mission's own agent keeps its smaller conversation in its row; the Intent's is the section below, not repeated.
    expect(within(rows[0]!).getByTestId('agent-usage-row-memory')).toHaveTextContent('6%')
    expect(within(rows[1]!).queryByTestId('agent-usage-row-memory')).toBeNull()
  })

  it('says the plan covers the cost, and how the tokens split by kind', () => {
    render(<AgentUsagePill conversationId="c1" usage={usage()} />)
    open()
    expect(screen.getByTestId('agent-usage-tokens')).toHaveTextContent('36.1k tokens processed · +206.9k read from cache')
    expect(screen.getByTestId('agent-usage-cost')).toHaveTextContent('List-price value $0.08, included in your Max plan')
    expect(screen.getByTestId('agent-usage-kinds')).toHaveTextContent('Input 82 · cache written 34.5k · output 1.5k · cache read 206.9k')
  })

  it('names the plan as people read it (Ultra)', () => {
    render(<AgentUsagePill conversationId="c1" usage={usage({ billing: [{ provider: 'claude', billing: 'plan', plan: 'ultra' }] })} />)
    open()
    expect(screen.getByTestId('agent-usage-cost')).toHaveTextContent('List-price value $0.08, included in your Ultra plan')
  })

  it('names each provider\'s row when an agent worked on several, and a sub-agent\'s provider when its model is unknown', () => {
    render(<AgentUsagePill conversationId="c1" usage={usage({ agents: [
      agent({ id: 'intent:f1', role: 'intent', flowId: 'f1', provider: 'codex', model: 'gpt-6.3-astra', processedTokens: 40_900, state: 'running' }),
      agent({ id: 'intent:f1:claude', role: 'intent', flowId: 'f1', provider: 'claude', model: 'claude-opus-5-5', processedTokens: 11_997_604, costUsd: 270.82 }),
      agent({ id: 'old', description: 'Rhino boss', provider: 'claude', model: null, processedTokens: null, costUsd: 38.43, costEstimated: true }),
    ] })} />)
    open()
    const rows = screen.getAllByTestId('agent-usage-row')
    expect(rows[0]).toHaveTextContent('Intent agent · Codex')
    expect(rows[0]).toHaveTextContent('gpt-6.3-astra')
    expect(rows[1]).toHaveTextContent('Intent agent · Claude')
    expect(rows[1]).toHaveTextContent('claude-opus-5-5')
    expect(rows[2]).toHaveTextContent('Rhino boss')
    expect(rows[2]).toHaveTextContent('Claude · ≈ $38.43')
  })

  it('keeps the plain name when an agent worked on one provider only', () => {
    render(<AgentUsagePill conversationId="c1" usage={usage()} />)
    open()
    expect(screen.getAllByTestId('agent-usage-row')[0]).toHaveTextContent(/^Main agent/)
    expect(screen.getAllByTestId('agent-usage-row')[0]).not.toHaveTextContent('· Claude')
  })

  it('shows every sub-agent on request and folds them again', async () => {
    const folded = usage({ counts: { subagents: 40, running: 1, listed: 5 } })
    const all = usage({ counts: { subagents: 40, running: 1, listed: 40 }, measuredAt: '2026-12-13T10:00:01.000Z', agents: [...folded.agents, ...Array.from({ length: 3 }, (_, i) => agent({ id: `s${i}`, description: `Helper ${i}` }))] })
    getMissionUsage.mockResolvedValueOnce(all)
    render(<AgentUsagePill conversationId="c1" usage={folded} />)
    open()
    fireEvent.click(screen.getByTestId('agent-usage-show-all'))
    expect(getMissionUsage).toHaveBeenCalledWith('c1', { detail: true })
    await waitFor(() => expect(screen.getAllByTestId('agent-usage-row')).toHaveLength(7))
    fireEvent.click(screen.getByRole('button', { name: 'Show fewer' }))
    expect(screen.getAllByTestId('agent-usage-row')).toHaveLength(4)
  })

  it('names what the view could not cover', () => {
    render(<AgentUsagePill conversationId="c1" usage={usage({ coverage: { tokens: 'partial', notes: ['legacy-turns', 'unreported-subagents'] } })} />)
    open()
    expect(screen.getByTestId('agent-usage-note-legacy-turns')).toHaveTextContent('no per-agent total')
    expect(screen.getByTestId('agent-usage-note-unreported-subagents')).toHaveTextContent('reported no usage')
  })

  it('reads the mission once when no push arrived yet, and shows the conversation\'s own window meanwhile', async () => {
    getMissionUsage.mockResolvedValueOnce(usage())
    render(<AgentUsagePill conversationId="c1" usage={null} contextUsage={snapshot()} />)
    expect(screen.getByTestId('agent-usage-label')).toHaveTextContent('9%')
    await waitFor(() => expect(screen.getByTestId('agent-usage-label')).toHaveTextContent('36.1k'))
  })
})

describe('usage helpers', () => {
  it('accepts only the server\'s usage shape (an older Desktop or another answer is not one)', () => {
    expect(isMissionUsage(usage())).toBe(true)
    expect(isMissionUsage({ ok: true })).toBe(false)
    expect(isMissionUsage({ totals: { tokens: {} }, agents: 'x' })).toBe(false)
    expect(isMissionUsage(null)).toBe(false)
    expect(hasUsage({ conversation: {} } as unknown as MissionUsage)).toBe(false)
    expect(hasUsage(usage({ totals: { ...usage().totals, processedTokens: 0, allTokens: 0, costUsd: 0 }, mainContext: null }))).toBe(false)
  })

  it('formats the headline and tokens', () => {
    expect(usageHeadline(null)).toBeNull()
    expect(usageHeadline(usage({ totals: { ...usage().totals, processedTokens: 0 } }))).toBeNull()
    expect(usageHeadline(usage({ headline: 'cost', totals: { ...usage().totals, costEstimated: true } }))).toBe('≈ $0.08')
    expect(formatCompactTokens(18_612)).toBe('18.6k')
    expect(formatCompactTokens(1_000_000)).toBe('1M')
    expect(formatCompactTokens(999)).toBe('999')
  })
})
