import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAttentionCenter, type AttentionEvent } from '../../../../lib/attention/attention-center'
import { DEFAULT_ATTENTION_PREFS } from '../../../../lib/attention/attention-policy'
import { quietHours } from '../../../../lib/attention/quiet'
import { scheduleStore } from '../../lib/schedule-store'
import type { ScheduleView, Telling } from '../../lib/view'
import { useTellings } from '../useTellings'

const now = Date.now(), iso = (ms: number): string => new Date(now + ms).toISOString(), HOUR = 3_600_000
const none = { needsYou: 0, ready: 0, waiting: 0, working: 0, paused: 0, delivered: 0, mergeable: 0, stopped: 0, behind: 0, missed: 0 }
const night = (id: string, to = iso(-60_000)): Telling => ({ id, kind: 'night', night: '2026-12-26', from: iso(-8 * HOUR), to, counts: { ...none, delivered: 2 }, byHand: none, first: null, gap: null })
let view: Partial<ScheduleView>, told: string[][], answers: boolean
/** The server, as it says it each time it is asked. */
async function reads(next: Partial<ScheduleView>): Promise<void> { view = next; await act(() => scheduleStore.refresh()) }
function open() {
  const notify = vi.fn(async (_event: unknown) => true), center = createAttentionCenter({ prefs: async () => structuredClone(DEFAULT_ATTENTION_PREFS), focus: async () => ({ appFocused: false, label: null }), notify, toast: vi.fn(), burstMs: 0 })
  const dispatch = vi.spyOn(center, 'dispatch')
  renderHook(() => useTellings(center), { wrapper: ({ children }: { children: ReactNode }) => <MemoryRouter>{children}</MemoryRouter> })
  return { notify, sent: () => dispatch.mock.calls.map(([event]: [AttentionEvent]) => event.key) }
}

beforeEach(() => {
  told = []; answers = true; view = { groups: [], quiet: null, tell: [] }
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method !== 'POST') return new Response(JSON.stringify({ at: iso(0), ...view }), { status: 200 })
    told.push((JSON.parse(String(init.body)) as { ids: string[] }).ids)
    return answers ? new Response('{}', { status: 200 }) : new Response('{"error":"away"}', { status: 503 })
  }))
})
afterEach(async () => { view = { groups: [], quiet: null, tell: [] }; await act(() => scheduleStore.refresh()); vi.unstubAllGlobals(); quietHours.set(null) })

describe('what the server says is still to be told', () => {
  it('is told once, and the server hears it', async () => {
    const { sent, notify } = open()
    await reads({ groups: [], tell: [night('n1')] }); await reads({ groups: [], tell: [night('n1')] })
    await waitFor(() => expect(notify).toHaveBeenCalledTimes(1))
    expect([sent(), told]).toEqual([['schedule:n1'], [['n1']]])
  })
  it('is answered again when the server did not hear it, and the person is not told twice', async () => {
    const { notify } = open(); answers = false
    await reads({ groups: [], tell: [night('n2')] }); await waitFor(() => expect(told).toEqual([['n2']]))
    answers = true; await act(async () => { await Promise.resolve() })
    await reads({ groups: [], tell: [night('n2')] })
    await waitFor(() => expect(told).toEqual([['n2'], ['n2']])); expect(notify).toHaveBeenCalledTimes(1)
  })
  it('is answered and not told when it is of another day', async () => {
    const { sent } = open()
    await reads({ groups: [], tell: [night('n3', iso(-25 * HOUR))] }); await waitFor(() => expect(told).toEqual([['n3']]))
    expect(sent()).toEqual([])
  })
  it('leaves said when the night is quiet, for the rest of the app', async () => {
    open(); await reads({ groups: [], tell: [], quiet: { from: iso(-HOUR), to: iso(HOUR) } })
    expect(quietHours.until(now)).toBe(now + HOUR)
    await reads({ groups: [], tell: [], quiet: null }); expect(quietHours.until(now)).toBeNull()
  })
})
