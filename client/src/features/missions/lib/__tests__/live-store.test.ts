import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentLive, AgentMessage } from '../agent-api'
import { createLiveStore, type AgentConvLive, type LiveStore } from '../live-store'
import type { TurnWork } from '../turn-work'

const M = 'mission'
const AT = '2026-12-25T10:00:00.000Z'
const LONG = Array.from({ length: 200 }, (_, i) => `word${i}`).join(' ')

const work = (some: Partial<TurnWork> = {}): TurnWork => ({ kind: 'turn-work', turnId: 't1', startedAt: AT, endedAt: null, calls: 1, running: 1, failed: 0, asked: 0, did: [], ...some })
const said = (id: string, content: string, turn = 't1'): AgentMessage => ({ id, conversation_id: M, role: 'assistant', content, core_turn_id: turn, turn_origin: 'user', created_at: AT })
const workRow = (id: string, some: Partial<TurnWork> = {}): AgentMessage => ({ id, conversation_id: M, role: 'system', content: JSON.stringify(work({ endedAt: AT, running: 0, ...some })), core_turn_id: some.turnId ?? 't1', created_at: AT })
const text = (id: string, offset: number, delta: string, turnId = 't1', origin: 'user' | 'subagent' | 'system' = 'user') => ({ turnId, origin, id, startedAt: AT, offset, delta })
const calls = (id: string, some: Partial<TurnWork>, call: { id: string; tool?: string; output?: string } | null) => ({ turnId: 't1', origin: 'user' as const, id, startedAt: AT, work: work(some), call })
const running = (some: Partial<AgentLive> = {}): AgentLive => ({ isStreaming: true, streamingText: '', startedAt: AT, turn: { id: 't1', origin: 'user', startedAt: AT, piece: null }, background: null, ...some })

describe('live store', () => {
  let store: LiveStore
  let stop: () => void
  let isMotionReduced = false
  const missed = vi.fn<(id: string, left: AgentMessage | null) => void>()
  const live = (): AgentConvLive | undefined => store.get(M)
  beforeEach(() => {
    vi.useFakeTimers()
    isMotionReduced = false
    missed.mockClear()
    store = createLiveStore({ isMotionReduced: () => isMotionReduced })
    stop = store.start(missed)
  })
  afterEach(() => {
    stop()
    Object.defineProperty(document, 'hidden', { configurable: true, value: false })
    vi.useRealTimers()
  })
  const hide = (): void => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    document.dispatchEvent(new Event('visibilitychange'))
  }

  describe('what is heard of a turn', () => {
    it('begins with the message of the person and ends when it is told', () => {
      store.begin(M, AT)
      expect(live()).toMatchObject({ isStreaming: true, startedAt: AT, turn: null })
      store.hearText(M, text('a', 0, 'Hello'))
      expect(live()?.turn).toEqual({ id: 't1', origin: 'user', startedAt: AT, piece: { kind: 'said', id: 'a', startedAt: AT } })
      store.hearRow(M, said('a', 'Hello'))
      expect(live()?.turn?.piece).toBeNull()
      store.end(M, { turnId: 't1' })
      expect(live()).toBeUndefined()
      expect(missed).not.toHaveBeenCalled()
    })

    it('puts a text together by its offsets, whatever is repeated, late or out of order', () => {
      store.begin(M, AT)
      store.hearText(M, text('a', 0, 'One two '))
      store.hearText(M, text('a', 4, 'two three '))
      store.hearText(M, text('a', 0, 'One '))
      expect(store.textOf('a')).toBe('One two three ')
      expect(missed).not.toHaveBeenCalled()
      // Something is missing: it waits for it, and says so.
      store.hearText(M, text('a', 19, 'five'))
      store.hearText(M, text('a', 23, ' six'))
      expect(missed.mock.calls).toEqual([[M, null], [M, null]])
      expect(store.textOf('a')).toBe('One two three ')
      store.hearText(M, text('a', 14, 'four '))
      expect(missed).toHaveBeenCalledTimes(2)
      expect(store.textOf('a')).toBe('One two three four five six')
    })

    it('knows which text came whole, while it is written and once it has its row', () => {
      store.begin(M, AT)
      // Whole: nothing of it was told before its row, or all of it came faster than it is written out.
      store.hearRow(M, said('a', LONG))
      store.hearText(M, text('b', 0, LONG))
      expect(['a', 'b'].map(store.cameWhole)).toEqual([true, true])
      store.hearRow(M, said('b', LONG))
      store.hearText(M, text('c', 0, 'Bit by '))
      vi.advanceTimersByTime(400)
      store.hearText(M, text('c', 7, 'bit'))
      expect(['b', 'c'].map(store.cameWhole)).toEqual([true, false])
      store.hearRow(M, said('c', 'Bit by bit'))
      expect(store.cameWhole('c')).toBe(false)
      // Known from its middle on: nobody knows how it had come.
      store.adopt(M, { live: running({ streamingText: LONG, turn: { id: 't1', origin: 'user', startedAt: AT, piece: { kind: 'said', id: 'd', startedAt: AT } } }) }, store.mark())
      expect(store.cameWhole('d')).toBe(false)
    })

    it('knows the pictures that a text shows from the words that show them on, also when it has its row', () => {
      const picture = { id: 'p1', filename: 'a.png', storedName: 'p1', mimeType: 'image/png', size: 1, addedAt: AT, writtenAs: 'docs/a.png' }
      const drawn = vi.fn()
      store.begin(M, AT)
      store.subscribePiece('a', drawn)
      store.hearText(M, text('a', 0, 'Look: '))
      expect(store.picturesOf('a')).toBeUndefined()
      drawn.mockClear()
      store.hearText(M, { ...text('a', 6, '![A page](docs/a.png)'), attachments: [picture] })
      expect(drawn).toHaveBeenCalled()
      store.hearText(M, text('a', 27, ' and'))
      store.hearRow(M, said('a', 'Look: ![A page](docs/a.png) and'))
      expect(store.picturesOf('a')).toEqual([picture])
      // Whoever opens the mission in the middle of a text knows them by what it reads.
      store.adopt('other', { live: running({ streamingText: '![A page](docs/a.png)', turn: { id: 't9', origin: 'user', startedAt: AT, piece: { kind: 'said', id: 'z', startedAt: AT, attachments: [picture] } } }) }, store.mark())
      expect(store.picturesOf('z')).toEqual([picture])
    })

    it('changes nothing for what comes late of a piece that has its row, or of a turn that is over', () => {
      store.begin(M, AT)
      store.hearText(M, text('a', 0, 'Hello'))
      store.hearRow(M, said('a', 'Hello'))
      store.hearText(M, text('a', 5, ' again'))
      expect(store.textOf('a')).toBeUndefined()
      expect(live()?.turn?.piece).toBeNull()
      store.end(M, { turnId: 't1' })
      store.hearText(M, text('b', 0, 'Late'))
      store.hearCall(M, calls('w', {}, { id: 'c1', tool: 'Bash' }))
      expect(live()).toBeUndefined()
      // The next one is another turn.
      store.begin(M, AT)
      store.hearText(M, text('c', 0, 'New', 't2'))
      expect(live()?.turn).toMatchObject({ id: 't2', piece: { id: 'c' } })
    })

    it('takes away at once a text that was not of the agent, and hears no more of it', () => {
      store.begin(M, AT)
      store.hearText(M, text('a', 0, 'API Error: 529 Overloaded.'))
      store.withdraw(M, 'a')
      expect(store.textOf('a')).toBeUndefined()
      expect(live()).toMatchObject({ isStreaming: true, turn: { id: 't1', piece: null } })
      store.hearText(M, text('a', 26, ' Try again.'))
      expect(live()?.turn?.piece).toBeNull()
      // Heard before the text itself, which came by another way.
      store.withdraw(M, 'b')
      store.hearText(M, text('b', 0, 'API Error: 529 Overloaded.'))
      expect(live()?.turn?.piece).toBeNull()
      store.end(M, { turnId: 't1' })
      expect(live()).toBeUndefined()
      expect(missed).not.toHaveBeenCalled()
    })

    it('leaves on the screen a piece whose row did not come, when the turn goes on, ends or is another one', () => {
      store.begin(M, AT)
      store.hearText(M, text('a', 0, 'Half a thought'))
      store.hearCall(M, calls('w', {}, { id: 'c1', tool: 'Bash' }))
      expect(missed).toHaveBeenLastCalledWith(M, { id: 'a', conversation_id: M, role: 'assistant', content: 'Half a thought', core_turn_id: 't1', turn_origin: 'user', created_at: AT })
      expect(live()?.turn?.piece).toMatchObject({ kind: 'work', id: 'w' })
      store.hearText(M, text('b', 0, 'Another turn', 't2'))
      expect(missed).toHaveBeenLastCalledWith(M, expect.objectContaining({ id: 'w', role: 'system', core_turn_id: 't1' }))
      expect(live()).toMatchObject({ startedAt: AT, turn: { id: 't2', startedAt: AT, piece: { id: 'b' } } })
      store.end(M, { turnId: 't2' })
      expect(missed).toHaveBeenLastCalledWith(M, expect.objectContaining({ id: 'b', content: 'Another turn', core_turn_id: 't2' }))
      expect(missed).toHaveBeenCalledTimes(3)
      expect(live()).toBeUndefined()
    })

    it('hears the news of a turn that a read had told of before, and does not end another one with them', () => {
      // The read was ahead: the turn runs, and says something already.
      store.adopt(M, { live: running({ streamingText: 'Hi', turn: { id: 't2', origin: 'user', startedAt: AT, piece: { kind: 'said', id: 'b', startedAt: AT } } }) }, store.mark())
      store.end(M, { turnId: 't1' })
      store.end(M, { at: '2026-12-25T09:59:59.000Z' })
      store.begin(M, '2026-12-25T10:00:01.000Z')
      store.hearText(M, text('b', 2, ' there', 't2'))
      expect(live()).toMatchObject({ isStreaming: true, startedAt: AT, turn: { id: 't2', piece: { id: 'b' } } })
      expect(store.textOf('b')).toBe('Hi there')
      store.end(M, { at: '2026-12-25T10:00:02.000Z' })
      expect(live()).toBeUndefined()
    })

    it('takes the beginning that it did not hear from what it hears, so that the end is never before it', () => {
      // The window was busy: the last news of the turn and its end are heard together, some time after.
      vi.setSystemTime('2026-12-25T10:00:09.000Z')
      store.hearText(M, text('a', 6, 'there'))
      store.hearText(M, text('a', 0, 'Hello '))
      expect(live()).toMatchObject({ isStreaming: true, startedAt: AT, turn: { id: 't1', startedAt: AT } })
      store.end(M, { turnId: 't1', at: '2026-12-25T10:00:08.000Z' })
      expect(live()).toBeUndefined()
      store.hearCall(M, { ...calls('w', { turnId: 'own' }, { id: 'c1', tool: 'Bash' }), turnId: 'own', origin: 'system' })
      expect(live()?.background).toMatchObject({ id: 'own', startedAt: AT })
    })

    it('keeps the calls of each group, with what comes back of them, also when it comes late', () => {
      store.begin(M, AT)
      store.hearCall(M, calls('w', { calls: 1 }, { id: 'c1', tool: 'Read' }))
      store.hearCall(M, calls('w', { calls: 2, running: 2 }, { id: 'c2', tool: 'Bash' }))
      store.hearCall(M, calls('w', { calls: 2, running: 1 }, { id: 'c1', output: 'text' }))
      expect(live()?.turn?.piece).toMatchObject({ kind: 'work', id: 'w', work: { calls: 2, running: 1 } })
      store.hearRow(M, workRow('w', { calls: 2 }))
      store.hearCall(M, calls('w', { calls: 2, running: 0 }, { id: 'c2', output: 'late' }))
      expect(store.callsOf('w')).toEqual([{ id: 'c1', tool: 'Read', output: 'text' }, { id: 'c2', tool: 'Bash', output: 'late' }])
      expect(live()?.turn?.piece).toBeNull()
    })

    it('draws nothing for a call that only moves the plan', () => {
      store.begin(M, AT)
      store.hearCall(M, calls('w', { calls: 0, running: 0 }, null))
      expect(live()?.turn).toMatchObject({ id: 't1', piece: null })
      expect(store.callsOf('w')).toEqual([])
      store.end(M, { turnId: 't1' })
      expect(missed).not.toHaveBeenCalled()
    })

    it('keeps the turns that the agent runs on its own beside the one of the person', () => {
      store.beginBackground(M, { id: 'own', origin: 'subagent', startedAt: AT })
      store.hearText(M, text('b', 0, 'On my own', 'own', 'subagent'))
      expect(live()).toMatchObject({ isStreaming: false, turn: null, background: { id: 'own', piece: { id: 'b' } } })
      store.begin(M, AT)
      store.hearText(M, text('a', 0, 'For you'))
      expect(live()).toMatchObject({ isStreaming: true, turn: { id: 't1', piece: { id: 'a' } }, background: { id: 'own', piece: { id: 'b' } } })
      // A message steered into it runs there too: what tells is how it began, not of whom it is.
      store.hearRow(M, said('b', 'On my own', 'own'))
      store.endBackground(M, 'own')
      store.beginBackground(M, { id: 'steered', origin: 'user', startedAt: AT })
      store.hearText(M, text('c', 0, 'Yes', 'steered'))
      expect(live()).toMatchObject({ turn: { id: 't1' }, background: { id: 'steered', piece: { id: 'c' } } })
      store.endBackground(M, 'unknown')
      expect(live()).toMatchObject({ isStreaming: true, background: { id: 'steered' } })
    })

    it('tells the lists only of what changes for them, and each text only to who draws it', () => {
      const [all, own, one] = [vi.fn(), vi.fn(), vi.fn()]
      store.subscribe(all)
      store.subscribeId(M, own)
      store.subscribePiece('a', one)
      store.begin(M, AT)
      store.hearText(M, text('a', 0, 'Hello '))
      const before = [all.mock.calls.length, own.mock.calls.length]
      const calledOne = one.mock.calls.length
      store.hearText(M, text('a', 6, 'world '))
      store.hearText(M, text('a', 12, 'again'))
      expect([all.mock.calls.length, own.mock.calls.length]).toEqual(before)
      expect(one.mock.calls.length).toBe(calledOne + 2)
    })

    it('forgets a mission, and drops the ones with nothing left', () => {
      store.patch(M, (previous) => ({ ...previous, queued: [{ queueId: 'q', text: 'later' }] }))
      const before = store.snapshot()
      expect(before.get(M)?.queued).toHaveLength(1)
      store.patch(M, () => null)
      expect(store.snapshot().has(M)).toBe(false)
      expect(before.has(M)).toBe(true)
    })
  })

  describe('what a read says', () => {
    it('opens a mission in the middle of a turn as it is', () => {
      const asked = store.mark()
      store.adopt(M, { rows: [said('a', 'First.'), workRow('w')], live: running({ streamingText: 'And th', turn: { id: 't1', origin: 'user', startedAt: AT, piece: { kind: 'said', id: 'b', startedAt: AT } } }) }, asked)
      expect(live()).toMatchObject({ isStreaming: true, startedAt: AT, turn: { id: 't1', piece: { kind: 'said', id: 'b' } } })
      expect(store.textOf('b')).toBe('And th')
      store.hearText(M, text('b', 6, 'en this'))
      expect(store.textOf('b')).toBe('And then this')
    })

    it('puts what was heard while it was on its way after what it brings', () => {
      const asked = store.mark()
      store.hearText(M, text('b', 6, 'en '))
      // It runs, and what it says cannot be seen yet.
      expect(live()).toMatchObject({ isStreaming: true, turn: { id: 't1', piece: null } })
      store.hearText(M, text('b', 9, 'this'))
      store.adopt(M, { live: running({ streamingText: 'And then', startedAt: '2026-12-25T09:59:00.000Z', turn: { id: 't1', origin: 'user', startedAt: AT, piece: { kind: 'said', id: 'b', startedAt: AT } } }) }, asked)
      expect(store.textOf('b')).toBe('And then this')
      expect(live()).toMatchObject({ isStreaming: true, startedAt: '2026-12-25T09:59:00.000Z', turn: { piece: { id: 'b' } } })
    })

    it('never takes away what was heard after asking for it', () => {
      store.begin(M, AT)
      store.hearText(M, text('a', 0, 'Hello'))
      const asked = store.mark()
      store.hearText(M, text('a', 5, ' world'))
      const old = running({ streamingText: 'Hello', turn: { id: 't1', origin: 'user', startedAt: AT, piece: { kind: 'said', id: 'a', startedAt: AT } } })
      store.adopt(M, { live: old }, asked)
      expect(store.textOf('a')).toBe('Hello world')
      // Closed, and the next group of calls open: the piece that it says is open is not.
      store.hearRow(M, said('a', 'Hello world'))
      store.hearCall(M, calls('w', {}, { id: 'c1', tool: 'Bash' }))
      store.adopt(M, { live: old }, asked)
      expect(live()?.turn?.piece).toMatchObject({ kind: 'work', id: 'w' })
      expect(store.textOf('a')).toBeUndefined()
      // And the turn is over.
      store.hearRow(M, workRow('w'))
      store.end(M, { turnId: 't1' })
      store.adopt(M, { live: old }, asked)
      expect(live()).toBeUndefined()
    })

    it('goes on waiting for the beginning of a text when the answer is older than it', () => {
      store.begin(M, AT)
      store.hearCall(M, calls('w', {}, { id: 'c1', tool: 'Bash' }))
      const asked = store.mark()
      store.hearText(M, text('b', 6, 'en this'))
      store.adopt(M, { live: running({ turn: { id: 't1', origin: 'user', startedAt: AT, piece: { kind: 'work', id: 'w', startedAt: AT, work: work(), now: null } } }) }, asked)
      expect(live()?.turn?.piece).toMatchObject({ kind: 'work', id: 'w' })
      store.adopt(M, { rows: [workRow('w')], live: running({ streamingText: 'And th', turn: { id: 't1', origin: 'user', startedAt: AT, piece: { kind: 'said', id: 'b', startedAt: AT } } }) }, store.mark())
      expect(live()?.turn?.piece).toMatchObject({ kind: 'said', id: 'b' })
      expect(store.textOf('b')).toBe('And then this')
    })

    it('ends a turn that ended while nobody heard it, and brings the piece that is open now', () => {
      store.begin(M, AT)
      store.hearText(M, text('a', 0, 'Hello'))
      store.adopt(M, { rows: [said('a', 'Hello world')], live: running({ turn: { id: 't1', origin: 'user', startedAt: AT, piece: { kind: 'work', id: 'w', startedAt: AT, work: work({ calls: 3, running: 1 }), now: { toolId: 'c3', tool: 'Bash', input: '{"command":"npm test"}', startedAt: AT } } } }) }, store.mark())
      expect(live()?.turn?.piece).toMatchObject({ kind: 'work', id: 'w' })
      expect(store.callsOf('w')).toEqual([{ id: 'c3', tool: 'Bash', input: '{"command":"npm test"}', at: AT }])
      store.adopt(M, { rows: [said('a', 'Hello world'), workRow('w'), said('b', 'Done.')], live: { isStreaming: false, streamingText: '', turn: null, background: null } }, store.mark())
      expect(live()).toBeUndefined()
    })

    it('keeps the queue that was changed while it was on its way, with what it brings', () => {
      store.patch(M, (previous) => ({ ...previous, queued: [{ queueId: 'gone', text: 'gone' }] }))
      store.adopt(M, { queued: [{ queueId: 'q1', text: 'one' }] }, store.mark())
      expect(live()?.queued.map(({ queueId }) => queueId)).toEqual(['q1'])
      const asked = store.mark()
      store.patch(M, (previous) => ({ ...previous, queued: [...previous.queued, { queueId: 'q2', text: 'two' }] }))
      store.adopt(M, { queued: [{ queueId: 'q0', text: 'zero' }, { queueId: 'q1', text: 'one' }] }, asked)
      expect(live()?.queued.map(({ queueId }) => queueId)).toEqual(['q0', 'q1', 'q2'])
      // One that is in the conversation already waits no more, though nobody heard that it went.
      const gone: AgentMessage = { id: 'u0', conversation_id: M, role: 'user', content: 'zero', queue_id: 'q0', created_at: AT }
      store.adopt(M, { rows: [gone], queued: [{ queueId: 'q1', text: 'one' }] }, asked)
      expect(live()?.queued.map(({ queueId }) => queueId)).toEqual(['q1', 'q2'])
    })

    it('does not believe a read about a message that is on its way', () => {
      const sent = store.sending(M)
      store.begin(M, AT)
      store.patch(M, (previous) => ({ ...previous, queued: [{ queueId: 'q1', text: 'edited' }] }))
      const none = { live: { isStreaming: false, streamingText: '', turn: null, background: null }, queued: [{ queueId: 'q0', text: 'zero' }, { queueId: 'q1', text: 'one' }] }
      store.adopt(M, none, store.mark())
      expect(live()).toMatchObject({ isStreaming: true, queued: [{ queueId: 'q0' }, { queueId: 'q1', text: 'edited' }] })
      const asked = store.mark()
      sent()
      store.adopt(M, none, asked)
      expect(live()?.isStreaming).toBe(true)
      store.adopt(M, { ...none, queued: [] }, store.mark())
      expect(live()).toBeUndefined()
    })

    it('after a cut, ends in all missions the turns that do not run any more, and finds the ones that do', () => {
      store.begin('ended', AT)
      store.begin('newer', AT)
      store.beginBackground('own', { id: 'o', origin: 'system', startedAt: AT })
      const asked = store.mark()
      store.hearText('newer', text('n', 0, 'Heard since', 'tn'))
      expect(store.reconcile([{ id: 'found', live: { isStreaming: true, streamingText: 'Hi', startedAt: AT, turn: { id: 'tf', origin: 'user', startedAt: AT, piece: { kind: 'said', id: 'f', startedAt: AT } } }, queued: [{ queueId: 'q', text: 'later' }] }], asked)).toEqual(['ended'])
      expect([...store.snapshot()].filter(([, { isStreaming }]) => isStreaming).map(([id]) => id).sort()).toEqual(['found', 'newer'])
      // It says nothing of the turns that the agent runs on its own.
      expect(store.get('own')?.background).toMatchObject({ id: 'o' })
      expect(store.textOf('f')).toBe('Hi')
      expect(store.get('found')?.queued).toHaveLength(1)
    })
  })

  describe('on the screen', () => {
    let leave: () => void
    beforeEach(() => { leave = store.watch(M) })
    afterEach(() => leave())

    it('brings text out at its rhythm, and the end of the turn changes nothing of it', () => {
      store.begin(M, AT)
      store.hearText(M, text('a', 0, LONG))
      expect(live()?.waiting.has('a')).toBe(true)
      expect(store.textOf('a')).toBe('')
      vi.advanceTimersByTime(400)
      const seen = store.textOf('a')!
      expect(seen.length).toBeGreaterThan(300)
      expect(LONG.startsWith(seen)).toBe(true)
      expect(live()?.waiting.has('a')).toBe(false)
      store.hearRow(M, said('a', LONG))
      store.end(M, { turnId: 't1' })
      expect(store.textOf('a')).toBe(seen)
      vi.advanceTimersByTime(320)
      expect(live()).toMatchObject({ isStreaming: false, status: 'writing', since: AT })
      vi.advanceTimersByTime(380)
      expect(store.textOf('a')).toBeUndefined()
      expect(live()).toBeUndefined()
      expect(vi.getTimerCount()).toBe(0)
    })

    it('keeps the calls and the end of the turn until the text before them is out', () => {
      store.begin(M, AT)
      store.hearText(M, text('a', 0, LONG))
      store.hearRow(M, said('a', LONG))
      store.hearCall(M, calls('w', {}, { id: 'c1', tool: 'Bash' }))
      store.hearRow(M, { ...workRow('end'), content: '{"kind":"turn-end"}' })
      expect([...live()!.waiting]).toEqual(['a', 'w', 'end'])
      vi.advanceTimersByTime(710)
      // The status line does not wait: only for its word to have been read.
      expect(live()?.waiting.size).toBe(2)
      expect(live()?.status).toBe('working')
      vi.advanceTimersByTime(310)
      expect(live()?.waiting.size).toBe(0)
    })

    it('takes nothing off the screen when another turn begins to write', () => {
      const own = { turnId: 'own', origin: 'subagent' as const }
      store.begin(M, AT)
      store.beginBackground(M, { id: 'own', origin: 'subagent', startedAt: AT })
      store.hearCall(M, { ...calls('w', { turnId: 'own' }, { id: 'c1', tool: 'Read' }), ...own })
      store.hearText(M, text('a', 0, LONG))
      store.hearCall(M, { ...calls('w', { turnId: 'own', calls: 2 }, { id: 'c2', tool: 'Read' }), ...own })
      store.hearRow(M, workRow('w', { turnId: 'own', calls: 2 }))
      expect([...live()!.waiting]).toEqual(['a'])
      // Nor the beginning of a text, when the other one is coming out as it goes on.
      vi.advanceTimersByTime(1_100)
      store.hearText(M, { ...text('b', 0, LONG), ...own })
      vi.advanceTimersByTime(100)
      store.hearText(M, text('a', LONG.length, ' And more.'))
      expect(live()!.waiting.size).toBe(0)
      expect(store.textOf('a')).toBe(LONG)
      vi.advanceTimersByTime(1_300)
      expect(store.textOf('a')).toBe(`${LONG} And more.`)
    })

    it('sees whole what was coming out when the person writes, or when nobody is looking', () => {
      store.begin(M, AT)
      store.hearText(M, text('a', 0, LONG))
      store.showAll(M)
      expect(store.textOf('a')).toBe(LONG)
      store.hearText(M, text('a', LONG.length, ` ${LONG}`))
      expect(store.textOf('a')).toBe(LONG)
      hide()
      expect(store.textOf('a')).toBe(`${LONG} ${LONG}`)
      store.hearText(M, text('a', LONG.length * 2 + 1, ' more'))
      expect(store.textOf('a')).toBe(`${LONG} ${LONG} more`)
    })

    it('sees whole what a read brings, and does not touch what was coming out when it brings nothing new', () => {
      store.begin(M, AT)
      store.hearText(M, text('a', 0, LONG))
      vi.advanceTimersByTime(100)
      const seen = store.textOf('a')!
      const open = { id: 't1', origin: 'user' as const, startedAt: AT, piece: { kind: 'said' as const, id: 'a', startedAt: AT } }
      store.adopt(M, { live: running({ streamingText: LONG, turn: open }) }, store.mark())
      expect(store.textOf('a')).toBe(seen)
      store.adopt(M, { live: running({ streamingText: `${LONG} and more`, turn: open }) }, store.mark())
      expect(store.textOf('a')).toBe(`${LONG} and more`)
    })

    it('with less motion shows text as it comes, by whole words, and the last one when no more comes', () => {
      isMotionReduced = true
      store.begin(M, AT)
      vi.advanceTimersByTime(600)
      store.hearText(M, text('a', 0, 'Read the no'))
      // Not when something else has its time.
      vi.advanceTimersByTime(490)
      expect(store.textOf('a')).toBe('Read the ')
      vi.advanceTimersByTime(20)
      expect(store.textOf('a')).toBe('Read the no')
      store.hearText(M, text('a', 11, 'tes first.'))
      store.hearRow(M, said('a', 'Read the notes first.'))
      expect(store.textOf('a')).toBeUndefined()
    })

    it('says what the agent is doing, with the time of its turn', () => {
      store.begin(M, AT)
      expect(live()).toMatchObject({ status: 'thinking', since: AT })
      vi.advanceTimersByTime(3_000)
      store.hearText(M, text('a', 0, 'Short.'))
      expect(live()?.status).toBe('writing')
      vi.advanceTimersByTime(990)
      expect(live()?.status).toBe('writing')
      vi.advanceTimersByTime(20)
      expect(live()?.status).toBe('thinking')
      vi.advanceTimersByTime(1_000)
      store.hearCallComing(M)
      // The row of what it said before the call is not news of what it does now.
      store.hearRow(M, said('a', 'Short.'))
      expect(live()?.status).toBe('working')
      store.hearCall(M, calls('w', {}, { id: 'c1', tool: 'Bash' }))
      vi.advanceTimersByTime(45_010)
      expect(live()?.status).toBe('stillWorking')
      vi.advanceTimersByTime(1_000)
      store.hearCall(M, calls('w', { running: 0 }, { id: 'c1', output: '' }))
      expect(live()?.status).toBe('working')
      vi.advanceTimersByTime(1_010)
      expect(live()?.status).toBe('thinking')
      store.stop(M, true)
      expect(live()?.status).toBe('stopping')
      store.stop(M, false)
      vi.advanceTimersByTime(710)
      expect(live()?.status).toBe('thinking')
      store.stop(M, true)
      store.end(M)
      expect(live()).toBeUndefined()
    })

    it('keeps each word for long enough to be read, and says at once that it stops or that there is no connection', () => {
      const words: Array<string | null> = []
      const listen = store.subscribeId(M, () => { const word = live()?.status ?? null; if (word !== words[words.length - 1]) words.push(word) })
      store.begin(M, AT)
      vi.advanceTimersByTime(3_000)
      // Two calls and what it says between them, all within a second.
      store.hearCall(M, calls('w1', {}, { id: 'c1', tool: 'Read' }))
      vi.advanceTimersByTime(100)
      store.hearCall(M, calls('w1', { running: 0 }, { id: 'c1', output: '' }))
      store.hearRow(M, workRow('w1'))
      vi.advanceTimersByTime(100)
      store.hearText(M, text('a', 0, 'And now the rest.'))
      vi.advanceTimersByTime(100)
      store.hearCall(M, calls('w2', {}, { id: 'c2', tool: 'Read' }))
      vi.advanceTimersByTime(1_000)
      expect(words).toEqual(['thinking', 'working'])
      store.hearRetrying(M)
      expect(live()?.status).toBe('retrying')
      vi.advanceTimersByTime(100)
      store.stop(M, true)
      expect(live()?.status).toBe('stopping')
      // Nor does it stay when the turn is over.
      store.end(M)
      expect(words).toEqual(['thinking', 'working', 'retrying', 'stopping', null])
      listen()
    })

    it('says that a message is on its way when it takes long to get there, until it does', () => {
      const arrived = store.sending(M)
      store.begin(M, AT)
      vi.advanceTimersByTime(1_990)
      expect(live()?.status).toBe('thinking')
      vi.advanceTimersByTime(20)
      expect(live()?.status).toBe('sending')
      // Cut off, that is what has to be known.
      store.setCut(true)
      expect(live()?.status).toBe('retrying')
      store.setCut(false)
      vi.advanceTimersByTime(710)
      expect(live()?.status).toBe('sending')
      vi.advanceTimersByTime(710)
      arrived()
      expect(live()?.status).toBe('thinking')
    })

    it.each<[string, () => void]>([
      ['the server says that its turn runs', () => store.begin(M, AT)],
      ['something is heard of its turn', () => store.hearText(M, text('a', 0, 'Yes.'))],
      ['another window sent it', () => {}],
    ])('does not say that it is on its way when %s', (name, arrives) => {
      const arrived = name.startsWith('another') ? () => {} : store.sending(M)
      store.begin(M, AT)
      vi.advanceTimersByTime(1_000)
      arrives()
      vi.advanceTimersByTime(9_000)
      expect(live()?.status).toBe('thinking')
      arrived()
    })

    it('says that the provider is being tried again when a read tells of it, and what was heard since wins', () => {
      const lost = running({ turn: { id: 't1', origin: 'user', startedAt: AT, isRetrying: true, piece: null } })
      store.adopt(M, { live: lost }, store.mark())
      expect(live()?.status).toBe('retrying')
      vi.advanceTimersByTime(700)
      const asked = store.mark()
      store.heard(M)
      store.hearText(M, text('a', 0, 'Back.'))
      store.adopt(M, { live: lost }, asked)
      expect(live()?.status).toBe('writing')
      store.hearRetrying(M)
      store.adopt(M, { live: running() }, store.mark())
      vi.advanceTimersByTime(1_500)
      expect(live()?.status).toBe('thinking')
    })

    it('says that the connection was lost until it is back, and only in a mission where something runs', () => {
      store.setCut(true)
      expect(live()).toBeUndefined()
      store.begin(M, AT)
      expect(live()?.status).toBe('retrying')
      vi.advanceTimersByTime(700)
      store.setCut(false)
      expect(live()?.status).toBe('thinking')
      store.stop(M, true)
      store.setCut(true)
      expect(live()?.status).toBe('stopping')
    })

    it('goes on after being stopped and started again, as React does with an effect while developing', () => {
      stop()
      stop = store.start()
      store.begin(M, AT)
      store.hearText(M, text('a', 0, LONG))
      vi.advanceTimersByTime(1_100)
      expect(store.textOf('a')).toBe(LONG)
    })

    it('says nothing in a status line that nobody sees', () => {
      store.begin(M, AT)
      leave()
      expect(live()).toMatchObject({ isStreaming: true, status: null })
      expect(vi.getTimerCount()).toBe(0)
      leave = store.watch(M)
      expect(live()?.status).toBe('thinking')
    })
  })
})
