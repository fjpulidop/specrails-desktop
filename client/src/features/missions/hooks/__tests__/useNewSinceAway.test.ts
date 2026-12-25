import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AgentMessage } from '../../lib/agent-api'
import { __resetNewSinceAway, firstNewRow, useNewSinceAway } from '../useNewSinceAway'

type Row = { id: string; role: string; content: string; conversation_id: string; context_refs?: AgentMessage['context_refs'] }
const row = (id: string, role = 'assistant', conversation = 'c1'): Row => ({ id, role, content: id, conversation_id: conversation })
const shows = () => true

let focused = true
beforeEach(() => {
  __resetNewSinceAway()
  focused = true
  vi.spyOn(document, 'hasFocus').mockImplementation(() => focused)
})
afterEach(() => { vi.restoreAllMocks() })

const leave = () => act(() => { focused = false; window.dispatchEvent(new Event('blur')) })
const comeBack = () => act(() => { focused = true; window.dispatchEvent(new Event('focus')) })

it('marks where the agent started writing while the app was in the background, and keeps the line', () => {
  const { result, rerender } = renderHook(({ rows }) => useNewSinceAway('c1', rows, shows), { initialProps: { rows: [row('u1', 'user'), row('a1')] } })
  expect(result.current).toBeNull()
  leave()
  rerender({ rows: [row('u1', 'user'), row('a1'), row('a2'), row('a3')] })
  expect(result.current).toBeNull()
  comeBack()
  expect(result.current).toBe('a2')
  // More arrives while the person is here: the line stays where it was.
  rerender({ rows: [row('u1', 'user'), row('a1'), row('a2'), row('a3'), row('a4')] })
  expect(result.current).toBe('a2')
})

it('marks nothing while the person is looking', () => {
  const { result, rerender } = renderHook(({ rows }) => useNewSinceAway('c1', rows, shows), { initialProps: { rows: [row('a1')] } })
  rerender({ rows: [row('a1'), row('a2')] })
  comeBack()
  expect(result.current).toBeNull()
})

it('clears the line once the person writes in the mission', () => {
  const { result, rerender } = renderHook(({ rows }) => useNewSinceAway('c1', rows, shows), { initialProps: { rows: [row('a1')] } })
  leave()
  rerender({ rows: [row('a1'), row('a2')] })
  comeBack()
  expect(result.current).toBe('a2')
  // What Specrails says to the agent is on their side too, and they have not written it.
  const said = { ...row('u2', 'user'), context_refs: [{ kind: 'system-briefing', id: 'rail:p1:7:ci:2::' }] as unknown as Row['context_refs'] }
  rerender({ rows: [row('a1'), row('a2'), said] })
  expect(result.current).toBe('a2')
  rerender({ rows: [row('a1'), row('a2'), said, row('u3', 'user')] })
  expect(result.current).toBeNull()
})

it('marks what arrived while another mission was open, once its messages load', () => {
  const first = renderHook(({ rows }) => useNewSinceAway('c1', rows, shows), { initialProps: { rows: [row('a1')] } })
  first.unmount() // the person opens another mission
  const back = renderHook(({ rows }) => useNewSinceAway('c1', rows, shows), { initialProps: { rows: [] as Row[] } })
  expect(back.result.current).toBeNull()
  back.rerender({ rows: [row('a1'), row('a2')] })
  expect(back.result.current).toBe('a2')
})

it('firstNewRow skips the person\'s own messages and rows the transcript does not show', () => {
  const rows = [row('a1'), row('u2', 'user'), row('s1', 'system'), row('a2')]
  expect(firstNewRow(rows, 'a1', (r) => r.role !== 'system')).toBe('a2')
  expect(firstNewRow(rows, 'gone', shows)).toBeNull()
})
