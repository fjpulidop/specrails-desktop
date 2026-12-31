import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const getWorkCalls = vi.hoisted(() => vi.fn())
vi.mock('../../lib/agent-api', async (original) => ({ ...await original<object>(), getWorkCalls }))
const seen = vi.hoisted(() => ({ calls: [] as unknown[] }))
vi.mock('../../hooks/useAgentLive', () => ({ usePieceCalls: () => seen.calls }))

import type { ToolCallView } from '../../lib/tool-activity'
import type { TurnWork } from '../../lib/turn-work'
import { MissionStatusLine } from '../MissionStatusLine'
import { TurnEndLine, TurnWorkLine } from '../TurnLines'

const AT = '2026-12-25T10:00:00.000Z'
const work = (some: Partial<TurnWork> = {}): TurnWork => ({ kind: 'turn-work', turnId: 't1', startedAt: AT, endedAt: null, calls: 1, running: 1, failed: 0, asked: 0, did: [], ...some })
const call = (id: string, some: Partial<ToolCallView> = {}): ToolCallView => ({ id, tool: 'Bash', do: 'run', input: '{"command":"npm test"}', at: AT, ...some })
const line = (some: Partial<TurnWork>, isLive = true) => <TurnWorkLine id="w1" conversationId="c1" work={work(some)} isLive={isLive} />

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(AT), toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  seen.calls = []
  getWorkCalls.mockReset()
})
afterEach(() => { vi.useRealTimers() })

describe('what the agent did, in a line', () => {
  it('says what runs, on what, and for how long from its second second on', () => {
    seen.calls = [call('one')]
    render(line({}))
    const row = screen.getByTestId('agent-tool-row')
    expect(row).toHaveTextContent('Terminal')
    expect(row).toHaveTextContent('npm test')
    expect(row).not.toHaveTextContent('1s')
    act(() => { vi.advanceTimersByTime(2_000) })
    expect(row).toHaveTextContent('2s')
  })

  it('is the same line when the call ends, with what was done, what failed and what asked for permission', () => {
    seen.calls = [call('one'), call('two', { do: 'read', tool: 'Read', input: '{"file_path":"/repo/a.ts"}' })]
    const { rerender } = render(line({ calls: 2, running: 2 }))
    const row = screen.getByRole('button')
    expect(row).toHaveTextContent('Reading')
    expect(row).toHaveTextContent('+1')
    seen.calls = [call('one', { output: 'ok' }), call('two', { output: 'no', isError: true })]
    rerender(line({ calls: 4, running: 0, failed: 1, asked: 1, did: [{ do: 'run', n: 1 }, { do: 'edit', n: 2, added: 12, removed: 3 }], endedAt: '2026-12-25T10:00:34.000Z' }))
    expect(screen.getByRole('button')).toBe(row)
    expect(row).toHaveTextContent('Ran 1 command · edited 2 files +12 −3 · 1 asked for your OK · 1 failed · 34s')
    expect(row).toHaveAttribute('data-testid', 'agent-turn-tools')
  })

  it('has colour only for what failed: the lines that were changed are as quiet as the rest', () => {
    render(line({ calls: 3, running: 0, failed: 1, did: [{ do: 'edit', n: 2, added: 41, removed: 12 }, { do: 'run', n: 1 }], endedAt: AT }))
    const row = screen.getByTestId('agent-turn-tools')
    expect(row).toHaveTextContent('Edited 2 files +41 −12 · ran 1 command · 1 failed')
    expect([...row.querySelectorAll('[class*="text-accent-"], [class*="text-destructive"]')].map(({ textContent }) => textContent)).toEqual([' · 1 failed'])
  })

  it('does not say that something runs when its turn is over', () => {
    seen.calls = [call('one')]
    render(line({}, false))
    expect(screen.getByTestId('agent-turn-tools')).toHaveTextContent('Used 1 tool')
  })

  it('opens nothing where nobody has its calls', () => {
    render(line({ running: 0, did: [{ do: 'read', n: 3 }], calls: 3, endedAt: AT }, false))
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.getByTestId('agent-turn-tools')).toHaveTextContent('Read 3 files')
  })

  it('reads the calls it has not seen, keeps the ones it has as they are, and says so when they cannot be read', async () => {
    vi.useRealTimers()
    seen.calls = [call('two', { output: 'heard here' })]
    getWorkCalls.mockResolvedValueOnce([call('one', { output: 'from the journal' }), call('two', { output: 'cut' })])
    const view = render(line({ calls: 2, running: 0, did: [{ do: 'run', n: 2 }], endedAt: AT, canOpen: true }))
    fireEvent.click(screen.getByRole('button', { expanded: false }))
    await waitFor(() => expect(screen.getByText('from the journal')).toBeInTheDocument())
    expect(screen.getByText('heard here')).toBeInTheDocument()
    expect(getWorkCalls).toHaveBeenCalledExactlyOnceWith('c1', 'w1')
    view.unmount()

    seen.calls = []
    getWorkCalls.mockRejectedValueOnce(new Error('gone'))
    render(line({ calls: 2, running: 0, did: [{ do: 'run', n: 2 }], endedAt: AT, canOpen: true }))
    fireEvent.click(screen.getByRole('button', { expanded: false }))
    expect(await screen.findByRole('alert')).toBeInTheDocument()
  })

  it('leaves to their card the sub-agents that have one: at work, over and opened, with the time that was also theirs', async () => {
    const apart = (some: Partial<TurnWork>) => <TurnWorkLine id="w1" conversationId="c1" work={work({ canOpen: true, ...some })} isLive hasAgentsCard />
    const sub = call('sub', { do: 'agent', tool: 'Agent', input: '{"description":"Read the prices"}' })
    seen.calls = [call('one'), sub]
    const { rerender } = render(apart({ calls: 2, running: 2, agents: { calls: 1, running: 1, failed: 0 } }))
    expect(screen.getByTestId('agent-tool-row').textContent).toBe('Terminalnpm test')
    seen.calls = [call('one', { output: 'ok' }), sub]
    rerender(apart({ calls: 2, running: 1, did: [{ do: 'run', n: 1 }], agents: { calls: 1, running: 1, failed: 0 } }))
    expect(screen.getByTestId('agent-turn-tools').textContent).toBe('Ran 1 command')
    seen.calls = []
    rerender(apart({ calls: 3, running: 0, failed: 1, did: [{ do: 'run', n: 1 }, { do: 'agent', n: 2 }], agents: { calls: 2, running: 0, failed: 1 }, endedAt: '2026-12-25T10:00:34.000Z' }))
    expect(screen.getByTestId('agent-turn-tools').textContent).toBe('Ran 1 command')
    vi.useRealTimers()
    getWorkCalls.mockResolvedValueOnce([sub, call('one', { output: 'from the journal' }), { ...sub, id: 'other' }])
    fireEvent.click(screen.getByTestId('agent-turn-tools'))
    expect(await screen.findByText('from the journal')).toBeInTheDocument()
    expect(within(screen.getByTestId('agent-turn-tool-calls')).getAllByTestId('agent-tool-row')).toHaveLength(1)
    fireEvent.click(screen.getByTestId('agent-turn-tools'))
  })

  it('opens the next group that runs as the person left the last one', () => {
    seen.calls = [call('one')]
    const first = render(line({}))
    fireEvent.click(screen.getByRole('button', { expanded: false }))
    first.unmount()
    const second = render(line({}))
    fireEvent.click(screen.getByRole('button', { expanded: true }))
    second.unmount()
    render(line({}))
    expect(screen.getByRole('button', { expanded: false })).toBeInTheDocument()
  })
})

describe('how a turn ended, and what it does now', () => {
  it('says that the person stopped it quietly, and a failure in its colour, with the words of the provider folded under it', () => {
    const { unmount } = render(<TurnEndLine end={{ kind: 'turn-end', turnId: 't1', status: 'stopped', code: 'stopped', startedAt: AT, endedAt: '2026-12-25T10:01:05.000Z' }} />)
    const end = screen.getByTestId('agent-turn-end')
    expect(end).toHaveTextContent('You stopped it · 1m 5s')
    expect(end.querySelector('p .text-destructive')).toBeNull()
    unmount()
    render(<TurnEndLine end={{ kind: 'turn-end', turnId: 't1', status: 'failed', code: 'not_started', provider: 'codex', detail: 'spawn codex ENOENT' }} />)
    expect(screen.getByText('Codex could not be started')).toHaveClass('text-destructive')
    const said = screen.getByText('spawn codex ENOENT')
    expect(said).not.toBeVisible()
    fireEvent.click(screen.getByText('Technical details'))
    expect(said).toBeVisible()
  })

  it('puts the time after the words of a failure that are a sentence, which has its own full stop', () => {
    render(<TurnEndLine end={{ kind: 'turn-end', turnId: 't1', status: 'failed', code: 'other', startedAt: AT, endedAt: '2026-12-25T10:00:05.000Z' }} />)
    expect(screen.getByTestId('agent-turn-end').querySelector('p')!.textContent).toBe('The agent turn failed. 5s')
  })

  it('counts the time of the turn from its first second, and nothing while nobody sees it', () => {
    render(<MissionStatusLine status="thinking" since={AT} />)
    const status = screen.getByTestId('agent-activity-chip')
    expect(status.textContent).toMatch(/^Thinking\W*$/)
    act(() => { vi.advanceTimersByTime(3_000) })
    expect(status).toHaveTextContent('3s')
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    act(() => { document.dispatchEvent(new Event('visibilitychange')) })
    expect(vi.getTimerCount()).toBe(0)
    Object.defineProperty(document, 'hidden', { configurable: true, value: false })
    act(() => { vi.setSystemTime(new Date('2026-12-25T10:00:09.000Z')); document.dispatchEvent(new Event('visibilitychange')) })
    expect(status).toHaveTextContent('9s')
  })
})
