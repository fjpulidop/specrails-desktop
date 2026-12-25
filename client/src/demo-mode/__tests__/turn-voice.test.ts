import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { onBroadcast } from '../world/live'
import { missionWorld, newMission, type TurnStage } from '../world/mission-world'

const mission = 'demo-mission'

describe('a turn of the demo', () => {
  let told: Array<Record<string, unknown>>
  let deaf: () => void
  beforeEach(() => {
    missionWorld.reset({ pace: 0 })
    missionWorld.add(newMission(mission, 'Orders', '2026-12-25T10:00:00.000Z'), [])
    told = []
    deaf = onBroadcast(message => { told.push(message) })
  })
  afterEach(() => { deaf(); missionWorld.reset() })

  const play = async (reply: (stage: TurnStage) => Promise<void>): Promise<void> => {
    missionWorld.person(mission, 'What do we sell?', undefined, reply)
    while (missionWorld.busy(mission)) await new Promise(resolve => { setTimeout(resolve, 1) })
  }

  it('is told as the server tells one: each thing said, and the work between them, on its own', async () => {
    await play(async stage => {
      await stage.say('I look at the notes first.')
      await stage.tool({ tool: 'Read', input: 'orders.ts' })
      await stage.tool({ tool: 'Read', input: 'orders.ts' })
      await stage.tool({ tool: 'Bash', input: 'npm test', output: '12 passed' })
      await stage.say('Olives, and the tests pass.')
      await stage.say('Shall I go on?')
    })
    const [person, first, work, second, last] = missionWorld.messages(mission)
    expect([person, first, second, last].map(row => [row!.role, row!.content])).toEqual([
      ['user', 'What do we sell?'], ['assistant', 'I look at the notes first.'], ['assistant', 'Olives, and the tests pass.'], ['assistant', 'Shall I go on?'],
    ])
    expect(JSON.parse(work!.content)).toMatchObject({ kind: 'turn-work', calls: 3, running: 0, did: [{ do: 'read', n: 1 }, { do: 'run', n: 1 }], endedAt: expect.any(String) as string })
    expect(new Set([first, work, second, last].map(row => row!.core_turn_id)).size).toBe(1)
    expect(new Set([first, work, second, last].map(row => row!.id)).size).toBe(4)

    // What was heard while it went on, put together by offsets, is what stays written.
    const heard = new Map<string, string>()
    for (const { type, messageId, offset, delta } of told) {
      if (type !== 'agent_stream') continue
      expect(offset).toBe((heard.get(messageId as string) ?? '').length)
      heard.set(messageId as string, (heard.get(messageId as string) ?? '') + (delta as string))
    }
    expect([...heard]).toEqual([first, second, last].map(row => [row!.id, row!.content]))
    expect(told.filter(({ type }) => type === 'agent_message').map(({ message }) => message)).toEqual([first, work, second, last])
    expect(told.filter(({ type }) => type === 'agent_tool' || type === 'agent_tool_result').every(({ workId }) => workId === work!.id)).toBe(true)
    expect(told.find(({ type }) => type === 'agent_done')).toMatchObject({ messageId: last!.id, fullText: 'I look at the notes first.\n\nOlives, and the tests pass.\n\nShall I go on?' })
  })

  it('begins with the words of the person, also on a screen where they were not written', async () => {
    const reply = (stage: TurnStage): Promise<void> => stage.say('Olives.')
    missionWorld.person(mission, 'What do we sell?', undefined, reply, { by_order: 'phone' })
    missionWorld.person(mission, 'And to whom?', 'q1', reply, { by_order: 'phone' })
    while (missionWorld.busy(mission)) await new Promise(resolve => { setTimeout(resolve, 1) })
    const [first, second] = missionWorld.messages(mission).filter(({ role }) => role === 'user')
    expect(told[0]).toMatchObject({ type: 'agent_input_started', queueId: null, messageId: first!.id, text: 'What do we sell?', timestamp: first!.created_at, byOrder: 'phone' })
    expect(told.find(({ type }) => type === 'agent_dequeued')).toMatchObject({ queueId: 'q1', messageId: second!.id, text: 'And to whom?', byOrder: 'phone' })
  })

  it('can be read in the middle: what is written, and what is being said or done', async () => {
    const seen: Array<ReturnType<typeof missionWorld.snapshot>> = []
    await play(async stage => {
      await stage.say('First.')
      const reading = stage.tool({ tool: 'Grep', input: 'price' })
      seen.push(missionWorld.snapshot(mission))
      await reading
      const saying = stage.say('One two three')
      seen.push(missionWorld.snapshot(mission))
      await saying
    })
    expect(seen[0]!.messages.map(({ content }) => content)).toEqual(['What do we sell?', 'First.'])
    expect(seen[0]!.live).toMatchObject({ isStreaming: true, streamingText: '', turn: { piece: { kind: 'work', work: { calls: 1, running: 1 }, now: { tool: 'Grep', do: 'search', input: 'price' } } } })
    expect(seen[1]!.live).toMatchObject({ isStreaming: true, streamingText: 'One', turn: { piece: { kind: 'said' } } })
    expect(missionWorld.snapshot(mission)!.live).toEqual({ isStreaming: false, streamingText: '' })
  })

  it('that the person stops keeps what it said and did, and says that it was stopped', async () => {
    await play(async stage => {
      await stage.tool({ tool: 'Read', input: 'orders.ts' })
      const running = stage.tool({ tool: 'Bash', input: 'npm test' })
      missionWorld.abort(mission)
      await running
    })
    const [, work, end] = missionWorld.messages(mission).map(({ content, core_turn_id }) => ({ turn: core_turn_id, row: content.startsWith('{') ? JSON.parse(content) as Record<string, unknown> : {} }))
    expect(work!.row).toMatchObject({ kind: 'turn-work', calls: 2, running: 0, did: [{ do: 'read', n: 1 }, { do: 'run', n: 1 }] })
    expect(end).toEqual({ turn: work!.turn, row: { kind: 'turn-end', turnId: work!.turn, status: 'stopped', code: 'stopped', startedAt: expect.any(String) as string, endedAt: expect.any(String) as string } })
    // As the server tells it: the turn is over, and then how it ended.
    expect(told.slice(-2)).toMatchObject([{ type: 'agent_done' }, { type: 'agent_system_row', messageId: missionWorld.messages(mission)[2]!.id, kind: 'turn-end', status: 'stopped' }])
  })

  describe('on another computer', () => {
    beforeEach(() => { missionWorld.add({ ...newMission(mission, 'Orders', '2026-12-25T10:00:00.000Z'), elsewhere: { computerId: 'laptop', name: '' } }, []) })
    const written = (): string[] => missionWorld.messages(mission).map(({ content }) => content.startsWith('{') ? (JSON.parse(content) as { kind: string }).kind : content)
    const playUntil = async (cut: () => void): Promise<string[]> => {
      let before: string[] = []
      await play(async stage => {
        const saying = stage.say('I look at the notes.')
        expect(written()).toEqual(['What do we sell?'])
        await saying
        expect(written()).toEqual(['What do we sell?', 'I look at the notes.'])
        await stage.tool({ tool: 'Read', input: 'orders.ts' })
        await stage.say('Olives.')
        before = written()
        const reading = stage.tool({ tool: 'Read', input: 'prices.ts' })
        cut()
        await reading
      })
      expect(before).toEqual(['What do we sell?', 'I look at the notes.', 'turn-work', 'Olives.'])
      return written().slice(before.length)
    }

    it('comes a piece at a time, each once it is over, and is stopped there when it goes on here', async () => {
      expect(await playUntil(() => missionWorld.move(mission, null))).toEqual(['turn-work', 'turn-end'])
      expect(new Set(told.map(({ type }) => type))).toEqual(new Set(['agent_conversation_changed']))
    })

    it('that is not in the account any more is not heard of', async () => {
      expect(await playUntil(() => missionWorld.abort(mission, { unheard: true }))).toEqual([])
    })
  })
})
