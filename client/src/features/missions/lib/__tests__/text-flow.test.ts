import { describe, expect, it, vi } from 'vitest'
import { createTextFlow, type TextFlow } from '../text-flow'

const FRAME = 16
/** Every frame from `from` on until nothing moves; when it stopped. */
function play(flow: TextFlow, from: number, each: (now: number) => void = () => {}): number {
  let now = from
  while (flow.isMoving()) {
    now += FRAME
    flow.advance(now)
    each(now)
    if (now - from > 20_000) throw new Error('it never ends')
  }
  return now
}
const words = (count: number): string => Array.from({ length: count }, (_, i) => `word${i}`).join(' ')

describe('how what the agent says and does comes out', () => {
  it('brings a large text out little by little, and stops the time when it is out', () => {
    const flow = createTextFlow(() => {})
    const text = words(300)
    const steps: number[] = []
    let last = 0
    flow.grew('a', text, 0, 0)
    const end = play(flow, 0, () => {
      const seen = flow.seen('a')!
      expect(text.startsWith(seen)).toBe(true)
      expect(seen.length).toBeGreaterThanOrEqual(last)
      steps.push(seen.length - last)
      last = seen.length
    })
    expect(flow.seen('a')).toBe(text)
    expect(end).toBeLessThanOrEqual(1_016)
    expect(Math.max(...steps)).toBeLessThanOrEqual(45)
    expect(flow.isMoving()).toBe(false)
  })

  it('goes on as it was when the text ends, without the spaces of its end', () => {
    const flow = createTextFlow(() => {})
    flow.grew('a', 'One two three four \n', 0, 0)
    flow.advance(FRAME * 4)
    const before = flow.seen('a')!
    flow.closed('a', 'One two three four', FRAME * 4)
    expect(flow.seen('a')).toBe(before)
    play(flow, FRAME * 4)
    // It is out: whoever draws it takes it from its row.
    expect(flow.seen('a')).toBeUndefined()
  })

  it('puts at once in its place a text that ended as another one', () => {
    const flow = createTextFlow(() => {})
    flow.grew('a', 'One two three four', 0, 0)
    flow.advance(100)
    expect(flow.seen('a')).toBe('One two ')
    flow.closed('a', 'Something else', 100)
    expect(flow.seen('a')).toBeUndefined()
    expect(flow.isMoving()).toBe(false)
  })

  it('goes on from what was there already', () => {
    const flow = createTextFlow(() => {})
    flow.grew('a', 'Already there and more', 'Already there'.length, 0)
    expect(flow.seen('a')).toBe('Already there')
    expect(flow.waiting().size).toBe(0)
  })

  it('keeps what comes behind a text until that text is out, in its order', () => {
    const flow = createTextFlow(() => {})
    flow.grew('said', words(100), 0, 0)
    flow.advance(100)
    flow.closed('said', words(100), 100)
    flow.came('work', 100)
    flow.grew('next', 'And then this', 0, 110)
    expect([...flow.waiting()]).toEqual(['work', 'next'])
    const order: string[] = []
    play(flow, 110, () => { for (const id of ['work', 'next']) if (!flow.waiting().has(id) && !order.includes(id)) order.push(id) })
    expect(order).toEqual(['work', 'next'])
    expect(flow.seen('next')).toBe('And then this')
  })

  it('does not keep what comes when nothing is coming out', () => {
    const flow = createTextFlow(() => {})
    flow.came('work', 0)
    expect(flow.waiting().size).toBe(0)
    expect(flow.isMoving()).toBe(false)
  })

  it('shows whole all that is before something that has waited a second', () => {
    const flow = createTextFlow(() => {})
    let now = 0
    for (let i = 0; i < 8; i++) {
      flow.grew(`t${i}`, words(300), 0, now)
      flow.closed(`t${i}`, words(300), now)
    }
    while (now < 1_000) flow.advance(now += FRAME)
    expect([...flow.waiting()].filter((id) => id !== 't7')).toEqual([])
    expect(play(flow, now) - now).toBeLessThanOrEqual(1_016)
  })

  it('does not draw a text before there is something to read in it', () => {
    const flow = createTextFlow(() => {})
    flow.grew('a', '## Title\n\nAnd its text', 0, 0)
    expect([...flow.waiting()]).toEqual(['a'])
    let drawnAs = ''
    play(flow, 0, () => { if (!drawnAs && !flow.waiting().has('a')) drawnAs = flow.seen('a')! })
    expect(drawnAs.trim()).toBe('## Title')
  })

  it('shows whole words as they come when there is to be no motion, and the last one when no more comes', () => {
    const flow = createTextFlow(() => {})
    flow.grew('a', 'Read the no', 0, 0, true)
    expect(flow.seen('a')).toBe('Read the ')
    expect(flow.isMoving()).toBe(false)
    flow.grew('a', 'Read the notes first.', 11, 50, true)
    expect(flow.seen('a')).toBe('Read the notes ')
    flow.rest()
    expect(flow.seen('a')).toBe('Read the notes first.')
    flow.closed('a', 'Read the notes first.', 700)
    expect(flow.seen('a')).toBeUndefined()
  })

  it('shows all of it at once when it is asked to, and tells of each text', () => {
    const seen = vi.fn()
    const flow = createTextFlow(seen)
    flow.grew('a', words(300), 0, 0)
    flow.closed('a', words(300), 0)
    flow.came('work', 0)
    flow.finish()
    expect(seen).toHaveBeenCalledWith('a')
    expect(flow.waiting().size).toBe(0)
    expect(flow.isMoving()).toBe(false)
    expect(flow.seen('a')).toBeUndefined()
  })
})
