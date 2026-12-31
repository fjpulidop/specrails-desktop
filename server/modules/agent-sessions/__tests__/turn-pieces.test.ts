import { describe, expect, it } from 'vitest'

import { initialProjection, reduceEnvelope, type ProjectionOp, type ProjectionState } from '../domain/projection'
import type { SessionEvent, SessionEventEnvelope, Usage } from '../domain/protocol'
import { boundary, callEnded, callStarted, ended, newTurn, pictured, said, thought, type PieceChange, type TurnPieces } from '../domain/turn-pieces'
import type { TurnWork } from '../domain/turn-work'

type Move =
  | ['say', string, string?]
  | ['think', string]
  | ['call', string, string, unknown?]
  | ['back', string, ('done' | 'failed' | 'asked')?]
  | ['picture', string]
  | ['read']
  | ['end', string, boolean?]

const lineOf = ({ did, failed, erred, asked, running }: TurnWork): string => `[${did.map(({ do: kind, n, added, removed }) => `${kind} ${n}${added ? ` +${added}` : ''}${removed ? ` -${removed}` : ''}`).join(', ')}${failed ? ` failed ${failed}` : ''}${erred ? ` erred ${erred}` : ''}${asked ? ` asked ${asked}` : ''}${running ? ` running ${running}` : ''}]`

/** The rows of the conversation as they end up: a call that ends late writes its own again. */
function rowsOf(changes: readonly PieceChange[]): string[] {
  const rows = new Map<number, string>()
  for (const change of changes) {
    if (change.change === 'closed') rows.set(change.piece.index, 'work' in change ? lineOf(change.work) : 'image' in change.piece ? `(${change.piece.image!.imageId})` : (change.piece as { text: string }).text)
    if (change.change === 'worked' && change.closed) rows.set(change.piece.index, lineOf(change.work))
  }
  expect([...rows.keys()].sort((a, b) => a - b)).toEqual([...rows.keys()])
  return [...rows.values()]
}

function play(moves: Move[]): { turn: TurnPieces; changes: PieceChange[] } {
  let turn = newTurn('t', '2026-12-25T03:00:00.000Z')
  const changes: PieceChange[] = []
  moves.forEach((move, index) => {
    const at = new Date(Date.UTC(2026, 11, 25, 3) + (index + 1) * 1000).toISOString()
    const step = (): [TurnPieces, PieceChange[]] => {
      switch (move[0]) {
        case 'say': return said(turn, { delta: move[1], messageId: move[2] ?? null, at })
        case 'think': return thought(turn, { text: move[1], at })
        case 'call': return callStarted(turn, { id: move[1], tool: move[2], input: move[3] ?? {}, at })
        case 'back': return callEnded(turn, { id: move[1], state: move[2] ?? 'done', at })
        case 'picture': return pictured(turn, { image: { imageId: move[1], path: `/tmp/${move[1]}.png`, mimeType: 'image/png', prompt: null }, at })
        case 'read': return boundary(turn, at)
        case 'end': return ended(turn, { text: move[1], isCompleted: move[2] ?? true, at })
      }
    }
    const [next, more] = step()
    turn = next
    changes.push(...more)
  })
  return { turn, changes }
}

describe('a turn as the pieces it is made of', () => {
  const cases: Array<[string, Move[], string[]]> = [
    ['one answer', [['say', 'Hello'], ['say', ' there.'], ['end', 'Hello there.']], ['Hello there.']],
    ['text, work, text: three pieces', [['say', 'I will look.'], ['call', '1', 'Read', { file_path: '/a' }], ['back', '1'], ['say', '\n\nIt is there.'], ['end', 'It is there.']], ['I will look.', '[read 1]', 'It is there.']],
    ['calls that follow one another are one line, files counted once', [['call', '1', 'Read', { file_path: '/a' }], ['call', '2', 'Read', { file_path: '/a' }], ['back', '1'], ['back', '2'], ['call', '3', 'Bash', { command: 'ls' }], ['back', '3', 'failed'], ['say', 'Done.'], ['end', 'Done.']], ['[read 1, run 1 erred 1]', 'Done.']],
    ['a note that introduces a call was said; a thought was not', [['think', 'Hm, prices or notes?'], ['say', 'Prices first.'], ['think', 'Reading the prices.'], ['call', '1', 'Read', { file_path: '/p' }], ['back', '1'], ['think', 'All good.'], ['say', 'All fine.'], ['end', 'All fine.']], ['Prices first.', 'Reading the prices.', '[read 1]', 'All fine.']],
    ['of two thoughts, only the one right before the call', [['think', 'Hm.'], ['think', 'Reading.'], ['call', '1', 'Read'], ['back', '1'], ['end', '']], ['Reading.', '[read 1]']],
    ['a note cut before it was finished is not shown', [['think', 'This part of the response was interrupted before it finished.'], ['call', '1', 'Read'], ['back', '1'], ['end', '']], ['[read 1]']],
    ['a note without a call after it is forgotten', [['say', 'Done.'], ['think', 'Nothing else to do.'], ['end', 'Done.']], ['Done.']],
    ['two messages with nothing in between, told apart by their ids', [['say', 'First.', 'm1'], ['say', 'Second.', 'm2'], ['end', 'Second.']], ['First.', 'Second.']],
    ['the parts of one message stay together', [['say', 'Fir', 'm1'], ['think', 'Hm.'], ['say', 'st.', 'm1'], ['end', 'First.']], ['First.']],
    ['the same without ids stays one', [['say', 'First.'], ['say', '\n\nSecond.'], ['end', 'Second.']], ['First.\n\nSecond.']],
    ['empty lines say nothing', [['call', '1', 'Grep'], ['back', '1'], ['say', '\n\n'], ['call', '2', 'Grep'], ['back', '2'], ['end', '']], ['[search 2]']],
    ['the empty lines go and the indentation stays', [['call', '1', 'Grep'], ['back', '1'], ['say', '\n \n    code\n'], ['end', 'code']], ['[search 1]', '    code']],
    ['a message of the person read half way', [['say', 'Working on it'], ['say', ' now.'], ['call', '1', 'Edit', { file_path: '/a', old_string: 'one\ntwo', new_string: 'one\nthree\nfour' }], ['read'], ['call', '2', 'Edit', { file_path: '/b', old_string: '', new_string: 'x' }], ['back', '2'], ['back', '1'], ['say', 'Changed as you say.'], ['end', 'Changed as you say.']], ['Working on it now.', '[edit 1 +2 -1]', '[edit 1 +1]', 'Changed as you say.']],
    ['a message of the person read while it writes', [['say', 'One thi'], ['read'], ['say', 'As you say.'], ['end', 'As you say.']], ['One thi', 'As you say.']],
    ['a call that ends after its line was closed', [['call', '1', 'Bash'], ['say', 'It is building.'], ['back', '1'], ['say', ' Built.'], ['end', 'It is building. Built.']], ['[run 1]', 'It is building. Built.']],
    ['stopped in the middle of a call and of a sentence', [['say', 'Let me'], ['call', '1', 'Bash'], ['say', 'Meanwhile, th'], ['end', 'Let me\n\nMeanwhile, th', false]], ['Let me', '[run 1]', 'Meanwhile, th']],
    ['stopped while two calls run: over, not failed', [['call', '1', 'Bash'], ['call', '2', 'Read', { file_path: '/a' }], ['end', '', false]], ['[run 1, read 1]']],
    ['what only moves the plan draws no line and joins nothing', [['say', 'A plan.'], ['call', '1', 'TodoWrite'], ['back', '1'], ['say', '\n\nStarting.'], ['end', 'Starting.']], ['A plan.', 'Starting.']],
    ['nothing was streamed: what it says at the end is the answer', [['end', 'You have used 3 dollars.']], ['You have used 3 dollars.']],
    ['the end says more than what was streamed', [['say', 'Half of'], ['end', 'Half of the answer.']], ['Half of the answer.']],
    ['the same after an empty line', [['say', 'Half of\n'], ['end', 'Half of the answer.']], ['Half of the answer.']],
    ['the end says something of before: nothing is repeated', [['say', 'Look.'], ['think', 'Now the other.'], ['call', '1', 'Read'], ['back', '1'], ['end', 'Look.']], ['Look.', 'Now the other.', '[read 1]']],
    ['the end says the last part of a message that was already closed', [['say', 'First. ', 'm1'], ['say', 'And last.', 'm1'], ['call', '1', 'Read'], ['back', '1'], ['end', 'And last.']], ['First. And last.', '[read 1]']],
    ['all of it joined, as a provider without a last message tells it', [['say', 'One.'], ['call', '1', 'Read'], ['back', '1'], ['say', 'Two.'], ['end', 'One.\n\nTwo.']], ['One.', '[read 1]', 'Two.']],
    ['all of it joined when only the first part was streamed: the rest follows', [['say', 'One.'], ['call', '1', 'Read'], ['back', '1'], ['end', 'One.\n\nTwo.']], ['One.', '[read 1]', 'Two.']],
    ['all of it joined, when the last thing begins as the first one did', [['say', 'Let me look at the prices.'], ['think', 'The notes first.'], ['call', '1', 'Read'], ['back', '1'], ['say', 'Let me look'], ['end', 'Let me look at the prices.\n\nLet me look']], ['Let me look at the prices.', 'The notes first.', '[read 1]', 'Let me look']],
    ['cut when it had said the same twice: the end does not go inside the last one', [['say', 'Still running.'], ['call', '1', 'Read'], ['back', '1'], ['say', '\n\nStill running.'], ['end', 'Still running.\n\nStill running.', false]], ['Still running.', '[read 1]', 'Still running.']],
    ['cut in a sentence that begins as the first one did', [['say', 'Let me look at the opening hours.', 'm1'], ['call', '1', 'Read'], ['back', '1'], ['say', '\n\nLet me', 'm2'], ['end', 'Let me look at the opening hours.\n\nLet me', false]], ['Let me look at the opening hours.', '[read 1]', 'Let me']],
    ['cut, and the end knows only the sentences that were whole', [['say', 'I will look at the opening hours.'], ['call', '1', 'Read'], ['back', '1'], ['say', '\n\nI will'], ['end', 'I will look at the opening hours.', false]], ['I will look at the opening hours.', '[read 1]', 'I will']],
    ['a last answer that was not streamed and ends as what was said before', [['say', 'Done.'], ['call', '1', 'Bash'], ['back', '1'], ['end', 'All tests pass. Done.']], ['Done.', '[run 1]', 'All tests pass. Done.']],
    ['empty lines between a note and its call', [['say', 'Prices first.'], ['think', 'Reading the prices.'], ['say', '\n\n'], ['call', '1', 'Read'], ['back', '1'], ['think', 'And the notes.'], ['say', '\n'], ['call', '2', 'Read'], ['back', '2'], ['end', '']], ['Prices first.', 'Reading the prices.', '[read 1]', 'And the notes.', '[read 1]']],
    ['held until the person agrees is not a failure', [['call', '1', 'mcp__specrails__specrails_specs'], ['back', '1', 'asked'], ['say', 'Shall I?'], ['end', 'Shall I?']], ['[app 1 asked 1]', 'Shall I?']],
    ['a picture keeps its place, once', [['call', '1', 'imageGeneration'], ['back', '1'], ['picture', 'p1'], ['picture', 'p1'], ['say', 'Here it is.'], ['end', 'Here it is.']], ['[tool 1]', '(p1)', 'Here it is.']],
    ['after a picture, an answer that was not streamed', [['picture', 'p1'], ['end', 'Here it is.']], ['(p1)', 'Here it is.']],
    ['nothing at all', [['end', '']], []],
  ]
  it.each(cases)('%s', (_name, moves, expected) => {
    const { turn, changes } = play(moves)
    expect(rowsOf(changes)).toEqual(expected)
    expect(turn).toMatchObject({ open: null, note: null, unfinished: [] })
  })

  it('what grew, put together, is what was closed, with no hole and nothing twice', () => {
    for (const [name, moves] of cases) {
      const grown = new Map<number, string>()
      for (const change of play(moves).changes) {
        if (change.change === 'grew') {
          const held = grown.get(change.piece.index) ?? ''
          expect(change.offset, name).toBeLessThanOrEqual(held.length)
          grown.set(change.piece.index, held.slice(0, change.offset) + change.delta)
          expect(change.piece.text, name).toBe(grown.get(change.piece.index))
        }
        if (change.change === 'closed' && change.piece.kind === 'said' && !change.piece.image) expect(grown.get(change.piece.index)?.trimEnd(), name).toBe(change.piece.text)
      }
    }
  })

  it('everything in the same instant: no two pieces begin at once, and they keep their order', () => {
    const at = '2026-12-25T03:00:00.000Z'
    let turn = newTurn('t', at)
    const begun: string[] = []
    for (const step of [
      (t: TurnPieces) => said(t, { delta: 'One.', at }),
      (t: TurnPieces) => thought(t, { text: 'A note.', at }),
      (t: TurnPieces) => callStarted(t, { id: '1', tool: 'Read', input: {}, at, seq: 7 }),
      (t: TurnPieces) => callEnded(t, { id: '1', state: 'done' as const, at, seq: 9 }),
      (t: TurnPieces) => said(t, { delta: 'Two.', at }),
      (t: TurnPieces) => ended(t, { text: 'Two.', isCompleted: true, at }),
    ]) {
      const [next, changes] = step(turn)
      turn = next
      for (const change of changes) {
        if (change.change !== 'closed') continue
        begun.push(change.piece.startedAt)
        if (change.piece.kind === 'work') expect(change.piece.seq).toEqual([7, 9])
      }
    }
    expect(begun).toEqual(['00', '01', '02', '03'].map((ms) => `2026-12-25T03:00:00.0${ms}Z`))
  })

  it('a clock that goes back does not move a piece before the one it follows', () => {
    let turn = newTurn('t', '2026-12-25T03:00:05.000Z')
    const [first] = said(turn, { delta: 'One.', at: '2026-12-25T03:00:06.000Z' })
    ;[turn] = callStarted(first, { id: '1', tool: 'Read', input: {}, at: '2026-12-25T03:00:01.000Z' })
    expect(turn.open?.startedAt).toBe('2026-12-25T03:00:06.001Z')
  })
})

describe('the pieces of a turn in the projection', () => {
  const usage: Usage = { inputTokens: 1, outputTokens: 1, cacheReadTokens: null, cacheWriteTokens: null, totalTokens: null, costUsd: 0.01, costEstimated: false, model: 'm' }
  const journal = (events: Array<Omit<SessionEvent, 'at'>>): SessionEventEnvelope[] => events.map((event, index) => ({ sessionId: 's1', seq: index + 1, event: { ...event, at: new Date(Date.UTC(2026, 11, 25) + index * 1000).toISOString() } as SessionEvent }))
  function project(envelopes: SessionEventEnvelope[], from: ProjectionState = initialProjection('s1')): { state: ProjectionState; ops: ProjectionOp[] } {
    let state = from
    const ops: ProjectionOp[] = []
    for (const envelope of envelopes) {
      const result = reduceEnvelope(state, envelope, { inPlace: true })
      if (result.status !== 'applied') throw new Error(result.status)
      state = result.state
      ops.push(...result.ops)
    }
    return { state, ops }
  }
  const failing = (error: string, text: string, heard: Array<Omit<SessionEvent, 'at'>>): PieceChange[] => piecesOf(project(journal([
    { type: 'turn.started', turnId: 't1', origin: 'user', inputIds: ['u1'] }, ...heard,
    { type: 'turn.completed', turnId: 't1', status: 'failed', text, error, usage },
  ])).ops)
  const piecesOf = (ops: ProjectionOp[]): PieceChange[] => ops.flatMap((op) => op.kind === 'turn.piece' ? [op.change] : [])
  const events = journal([
    { type: 'turn.started', turnId: 't1', origin: 'user', inputIds: ['u1'] },
    { type: 'input.state', inputId: 'u1', state: 'started', turnId: 't1' },
    { type: 'turn.output', turnId: 't1', channel: 'thinking', delta: 'Reading the notes.' },
    { type: 'turn.tool', turnId: 't1', toolUseId: 'a', name: 'Read', phase: 'started', input: { file_path: '/notes.md' } },
    { type: 'turn.tool', turnId: 't1', toolUseId: 'a', name: 'Read', phase: 'completed', output: '24 hours' },
    { type: 'turn.output', turnId: 't1', channel: 'text', delta: 'They say 24 ' },
    { type: 'turn.output', turnId: 't1', channel: 'text', delta: 'hours.' },
    { type: 'input.state', inputId: 'u2', state: 'queued' },
    { type: 'input.state', inputId: 'u2', state: 'started', turnId: 't1' },
    { type: 'turn.tool', turnId: 't1', toolUseId: 'b', name: 'mcp__specrails__specrails_specs', phase: 'started', input: { action: 'create' } },
    { type: 'turn.tool', turnId: 't1', toolUseId: 'b', name: 'mcp__specrails__specrails_specs', phase: 'completed', isError: true, output: '{"code":"confirmation_required"}' },
    { type: 'turn.output', turnId: 't1', channel: 'text', delta: 'Shall I?' },
    { type: 'turn.completed', turnId: 't1', status: 'completed', text: 'Shall I?', usage },
  ])

  it('come out in the order they happened, before the turn is closed', () => {
    const { ops, state } = project(events)
    expect(rowsOf(piecesOf(ops))).toEqual(['Reading the notes.', '[read 1]', 'They say 24 hours.', '[app 1 asked 1]', 'Shall I?'])
    expect(ops.at(-1)?.kind).toBe('turn.closed')
    expect(state.openTurn).toBeNull()
    // Only what the agent read in the middle ends what it was saying, not the message that opened the turn.
    expect(ops.findIndex((op) => op.kind === 'turn.piece')).toBeGreaterThan(ops.findIndex((op) => op.kind === 'input.state'))
  })

  it('are the same when the state is kept and taken up again at any event', () => {
    const whole = piecesOf(project(events).ops)
    for (let cut = 1; cut < events.length; cut++) {
      const first = project(events.slice(0, cut))
      const second = project(events.slice(cut), JSON.parse(JSON.stringify(first.state)) as ProjectionState)
      expect([...piecesOf(first.ops), ...piecesOf(second.ops)]).toEqual(whole)
    }
  })

  it('a turn that failed says why, not as something the agent said', () => {
    expect(failing('API Error: 529', 'API Error: 529', [])).toEqual([])
    expect(rowsOf(failing('API Error: 529', 'Half an answer', []))).toEqual(['Half an answer'])
  })

  it('what an older Core streams of the error is taken away again', () => {
    const error = 'API Error: Connection refused (ECONNREFUSED)'
    const alone = failing(error, error, [{ type: 'turn.output', turnId: 't1', channel: 'text', delta: error }])
    expect(alone.map(({ change }) => change)).toEqual(['grew', 'withdrawn'])
    expect(alone[1]!.piece).toEqual(expect.objectContaining({ index: 0, text: error }))
    // After something that it did.
    const after = failing(error, error, [
      { type: 'turn.output', turnId: 't1', channel: 'text', delta: 'I will read the notes.' },
      { type: 'turn.tool', turnId: 't1', toolUseId: 'a', name: 'Read', phase: 'started', input: { file_path: '/notes.md' } },
      { type: 'turn.tool', turnId: 't1', toolUseId: 'a', name: 'Read', phase: 'completed', output: '24 hours' },
      { type: 'turn.output', turnId: 't1', channel: 'text', delta: `\n\n${error}` },
    ])
    expect(rowsOf(after)).toEqual(['I will read the notes.', '[read 1]'])
    expect(after.at(-1)!.change).toBe('withdrawn')
  })

  it('what the agent had said right before the error of an older Core stays, without it', () => {
    const error = 'API Error: 529 Overloaded.'
    expect(rowsOf(failing(error, error, [
      { type: 'turn.output', turnId: 't1', channel: 'text', delta: 'The notes say 24' },
      { type: 'turn.output', turnId: 't1', channel: 'text', delta: `\n\n${error}` },
    ]))).toEqual(['The notes say 24'])
  })

  it('an answer that ends with the same words as the error is of the agent', () => {
    expect(rowsOf(failing('failed', 'The test failed', [{ type: 'turn.output', turnId: 't1', channel: 'text', delta: 'The test failed' }]))).toEqual(['The test failed'])
  })

  it('what comes of another turn does not touch the one that is open', () => {
    const { ops } = project(journal([
      { type: 'turn.started', turnId: 't1', origin: 'user', inputIds: ['u1'] },
      { type: 'turn.output', turnId: 't0', channel: 'text', delta: 'Late.' },
      { type: 'turn.tool-input', turnId: 't1', toolUseId: 'w', name: 'Write' },
      { type: 'turn.completed', turnId: 't1', status: 'completed', text: '', usage },
    ]))
    expect(piecesOf(ops)).toEqual([])
    expect(ops.find((op) => op.kind === 'turn.tool-input')).toEqual({ kind: 'turn.tool-input', turnId: 't1', origin: 'user', toolUseId: 'w', name: 'Write' })
  })
})
