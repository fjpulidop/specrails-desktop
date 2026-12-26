import { describe, expect, it, vi } from 'vitest'
import type { SessionEvent, SessionEventEnvelope } from '../../agent-sessions'
import { readWorkCalls } from './turn-work-calls'

type Body = SessionEvent extends infer Event ? Event extends SessionEvent ? Omit<Event, 'at'> : never : never
const at = (seq: number): string => `2026-12-25T10:00:${String(seq).padStart(2, '0')}.000Z`
const began = (toolUseId: string, name: string, input: unknown): Body => ({ type: 'turn.tool', turnId: 't1', toolUseId, name, phase: 'started', input }) as Body
const over = (toolUseId: string, name: string, output: string, isError = false): Body => ({ type: 'turn.tool', turnId: 't1', toolUseId, name, phase: 'completed', output, ...(isError ? { isError } : {}) }) as Body
const says = (delta: string): Body => ({ type: 'turn.output', turnId: 't1', channel: 'text', delta }) as Body

/** A journal that is read `size` events at a time. */
function journal(bodies: Body[], size = 500) {
  const events = bodies.map((body, index): SessionEventEnvelope => ({ sessionId: 's', seq: index + 1, event: { ...body, at: at(index + 1) } as SessionEvent }))
  return vi.fn(async (afterSeq: number) => {
    const rest = events.filter(({ seq }) => seq > afterSeq)
    return { events: rest.slice(0, size), hasMore: rest.length > size }
  })
}

const TURN = [
  says('I look.'),
  began('a', 'Read', { file_path: '/repo/a.ts' }),
  began('b', 'Bash', { command: 'npm test' }),
  over('b', 'Bash', '1 failed', true),
  over('a', 'Read', 'const a = 1'),
  says('It fails.'),
  began('c', 'Edit', { file_path: '/repo/a.ts' }),
  over('c', 'Edit', 'ok'),
]

describe('the calls of a group', () => {
  it.each([500, 2, 1])('are its own, whole and in their order, however many events are read at a time (%i)', async (size) => {
    const read = journal(TURN, size)
    expect(await readWorkCalls(read, { first: 2, last: 5, count: 2 })).toEqual([
      { id: 'a', tool: 'Read', do: 'read', input: '{"file_path":"/repo/a.ts"}', output: 'const a = 1', at: at(2), doneAt: at(5) },
      { id: 'b', tool: 'Bash', do: 'run', input: '{"command":"npm test"}', output: '1 failed', isError: true, at: at(3), doneAt: at(4) },
    ])
    expect(read.mock.calls[0]).toEqual([1])
  })

  it('of the one that is open are the ones that have begun, with what has come back of them', async () => {
    expect(await readWorkCalls(journal([...TURN.slice(0, 4)]), { first: 2, last: null, count: 2 })).toEqual([
      expect.objectContaining({ id: 'a' }), expect.objectContaining({ id: 'b', output: '1 failed' }),
    ])
    const [first] = await readWorkCalls(journal(TURN.slice(0, 3)), { first: 2, last: null, count: 1 })
    expect(first).not.toHaveProperty('output')
    // It closed while it was being read: what comes after is of another group.
    expect((await readWorkCalls(journal(TURN), { first: 2, last: null, count: 2 })).map(({ id }) => id)).toEqual(['a', 'b'])
  })

  it('do not show as an error, nor say, what its program tells the agent of the ones that a stop cut', async () => {
    const events = [began('a', 'Bash', { command: 'npm test' }), over('a', 'Bash', "The user doesn't want to proceed with this tool use. STOP what you are doing.", true)]
    expect(await readWorkCalls(journal(events), { first: 1, last: 2, count: 1 })).toEqual([{ id: 'a', tool: 'Bash', do: 'run', input: '{"command":"npm test"}', output: '', at: at(1), doneAt: at(2) }])
  })

  it('do not count what only moves the plan, nor the same call twice', async () => {
    const events = [began('p', 'TodoWrite', { todos: [] }), over('p', 'TodoWrite', 'ok'), began('a', 'Read', { file_path: 'a' }), began('a', 'Read', { file_path: 'a' }), over('a', 'Read', 'ok')]
    expect((await readWorkCalls(journal(events), { first: 1, last: 5, count: 1 })).map(({ id }) => id)).toEqual(['a'])
  })

  it('have the whole of a long input beside its preview', async () => {
    const content = 'x'.repeat(5_000)
    const [call] = await readWorkCalls(journal([began('a', 'Write', { file_path: 'a.ts', content })]), { first: 1, last: null, count: 1 })
    expect(call!.input).toHaveLength(1_000)
    expect(JSON.parse(call!.detail!)).toEqual({ file_path: 'a.ts', content })
  })

  it('are none when the journal has nothing of them', async () => {
    expect(await readWorkCalls(journal([]), { first: 1, last: 3, count: 1 })).toEqual([])
  })
})
