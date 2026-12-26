import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

let wsHandler: ((msg: unknown) => void) | null = null
vi.mock('../../../../hooks/useSharedWebSocket', () => ({
  useSharedWebSocket: () => ({
    registerHandler: (_id: string, fn: (msg: unknown) => void) => { wsHandler = fn },
    unregisterHandler: () => { wsHandler = null },
    connectionStatus: 'connected',
  }),
}))

import { MissionNetworkWaitCard } from '../MissionNetworkWaitCard'
import { AgentMissionHealthLine, parseMissionHealthRow } from '../AgentMissionHealthLine'
import { latestLostRowIds, parseNetworkWaitRow } from '../../lib/network-wait'
import { AgentAutomaticTurn } from '../AgentAutomaticTurn'

const ROW = parseNetworkWaitRow(JSON.stringify({ kind: 'mission-network-wait', status: 'lost', key: 'network:c1:1', provider: 'claude', reason: "API Error: Can't reach the API server", since: '2026-12-13T07:28:21.000Z', at: '2026-12-13T07:28:21.000Z' }))!
const WAIT = { key: 'network:c1:1', since: '2026-12-13T07:28:21.000Z', deadline: '2026-12-13T07:58:21.000Z', provider: 'claude', reason: "API Error: Can't reach the API server", mode: 'auto', paused: false, nextProbeAt: '2026-12-13T07:29:01.000Z', probes: 2, resumes: 0, queued: 2 }

function routeFetch(wait: unknown, after: unknown = null) {
  const calls: Array<{ method: string; body: unknown }> = []
  global.fetch = vi.fn().mockImplementation((_url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    calls.push({ method, body: init?.body ? JSON.parse(String(init.body)) : null })
    return Promise.resolve({ ok: true, status: 200, json: async () => ({ wait: method === 'POST' ? after : wait }) })
  }) as never
  return calls
}

beforeEach(() => { wsHandler = null })

describe('MissionNetworkWaitCard', () => {
  it('says the mission continues by itself, counts the held messages and offers retry, pause and stop', async () => {
    const calls = routeFetch(WAIT, { ...WAIT, paused: true, nextProbeAt: null })
    render(<MissionNetworkWaitCard row={ROW} conversationId="c1" />)
    expect(await screen.findByText('Connection to Claude lost')).toBeTruthy()
    expect(screen.getByText(/continues by itself when the network is back/)).toBeTruthy()
    expect(screen.getByTestId('mission-network-wait-held').textContent).toBe('2 messages held until it continues')
    const said = screen.getByText(WAIT.reason)
    expect(said).not.toBeVisible()
    fireEvent.click(screen.getByText('Technical details'))
    expect(said).toBeVisible()
    fireEvent.click(screen.getByTestId('mission-network-wait-pause'))
    await waitFor(() => expect(screen.getByText(/Waiting is paused/)).toBeTruthy())
    expect(calls.at(-1)).toEqual({ method: 'POST', body: { action: 'pause' } })
    expect(screen.getByTestId('mission-network-wait-wait')).toBeTruthy()
  })

  it('becomes one quiet line once the mission no longer waits (pushed over the WebSocket)', async () => {
    routeFetch(WAIT)
    render(<MissionNetworkWaitCard row={ROW} conversationId="c1" />)
    await screen.findByTestId('mission-network-wait-resume')
    act(() => wsHandler?.({ type: 'agent_network_wait', conversationId: 'c1', wait: null }))
    await waitFor(() => expect(screen.getByTestId('mission-network-wait').getAttribute('data-live')).toBe('false'))
    expect(screen.queryByTestId('mission-network-wait-resume')).toBeNull()
  })

  it('asks the person once the wait ran out', async () => {
    routeFetch({ ...WAIT, mode: 'manual', nextProbeAt: null })
    render(<MissionNetworkWaitCard row={ROW} conversationId="c1" />)
    expect(await screen.findByText('Waiting ended. Retry when the network is back.')).toBeTruthy()
    expect(screen.getByTestId('mission-network-wait-wait')).toBeTruthy()
  })

  it('is live on its outage\'s last "lost" row only: a failed resume moves it after that turn', async () => {
    routeFetch({ ...WAIT, mode: 'manual', nextProbeAt: null, resumes: 1 })
    const row = (id: string, content: Record<string, unknown>) => ({ id, role: 'system', content: JSON.stringify(content) })
    const lost = { kind: 'mission-network-wait', status: 'lost', key: 'network:c1:1', provider: 'claude' }
    const latest = latestLostRowIds([
      row('a', lost), row('b', { kind: 'mission-network-wait', status: 'resumed', key: 'network:c1:1', by: 'person' }),
      { id: 'c', role: 'assistant', content: "API Error: Can't reach the API server" }, row('d', { ...lost, attempt: 1 }),
      row('e', { ...lost, key: 'network:c1:9' }), { id: 'f', role: 'user', content: '{"kind":"mission-network-wait","status":"lost","key":"x"}' },
    ])
    expect([...latest].sort()).toEqual(['d', 'e'])
    render(<MissionNetworkWaitCard row={ROW} conversationId="c1" latest={false} />)
    await waitFor(() => expect(screen.getByTestId('mission-network-wait').getAttribute('data-live')).toBe('false'))
    expect(screen.queryByTestId('mission-network-wait-resume')).toBeNull()
  })

  it('tells how the wait ended in the history', () => {
    const resumed = parseMissionHealthRow(JSON.stringify({ kind: 'mission-network-wait', status: 'resumed', key: 'k', provider: 'claude', by: 'network', attempt: 1, at: '2026-12-13T07:31:00.000Z' }))!
    render(<AgentMissionHealthLine row={resumed} />)
    expect(screen.getByText('Connection back · continued')).toBeTruthy()
    expect(parseMissionHealthRow(JSON.stringify({ kind: 'mission-network-wait', status: 'lost', key: 'k' }))).toBeNull()
  })
  it('names the turn it continues with as resuming after the outage (true whoever continued it)', () => {
    render(<AgentAutomaticTurn content="[Specrails] Your turn stopped…" contextRefs={[{ kind: 'failure-briefing', id: 'network:c1:1:resume:1', label: 'Continued after the connection came back', token: '', metadata: { automatic: true } } as never]} />)
    expect(screen.getByText('Automatic turn · Resumes after the outage')).toBeTruthy()
  })
})
