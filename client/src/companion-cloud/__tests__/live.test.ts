/** When a phone has a direct line with a computer, how long it waits for it, and when it lets it go. */
import { gzipSync } from 'zlib'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createLive, type LiveDeps } from '../live'
import { ANSWER, createLines, OFFER, PASS } from './lines'

beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] }); vi.spyOn(console, 'warn').mockReturnValue() })
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })
const after = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms)
function world(over: Partial<LiveDeps> = {}, lines = createLines()) {
  const around = { hidden: false, there: ['studio'] }, told = { frames: [] as unknown[], replies: [] as unknown[], news: 0, cut: [] as string[], changed: 0 }
  const ask = vi.fn(over.ask ?? (async () => ({ sdp: ANSWER, pass: PASS })))
  const live = createLive({
    offer: lines.offer, now: Date.now, isHidden: () => around.hidden, there: () => around.there,
    reply: (from, said) => void told.replies.push([from, said.body]), frame: (_from, frame) => void told.frames.push(frame), news: () => void told.news++, cut: from => void told.cut.push(from), changed: () => void told.changed++, ...over, ask,
  })
  return { live, lines, around, told, ask }
}

describe('opening a line', () => {
  it('asks the computer for it, and says the word that only it was told before anything else', async () => {
    const { live, lines, ask, told } = world()
    live.watch(['m1'])
    live.bring()
    await after(1)
    expect(ask).toHaveBeenCalledWith('studio', OFFER)
    expect([lines.last().accepted, lines.last().said, live.all(), told.changed]).toEqual([ANSWER, [{ t: 'hello', pass: PASS }, { t: 'watch', missions: ['m1'] }], ['studio'], 1])
  })
  it('is not done twice, nor while nobody sees the page', async () => {
    const { live, lines, around } = world()
    around.hidden = true
    live.bring()
    await after(60_000)
    expect(lines.all).toHaveLength(0)
    around.hidden = false
    live.bring(); live.bring()
    await after(1)
    live.bring()
    expect(lines.all).toHaveLength(1)
  })
  it('is left for later, each time a little more, when the computer does not answer', async () => {
    const { live, lines } = world({ ask: async () => null })
    live.bring()
    for (const [wait, tries] of [[1, 1], [5_000, 2], [15_000, 3], [60_000, 4], [60_000, 4], [240_000, 5]] as const) { await after(wait + 20); expect(lines.all).toHaveLength(tries) }
    expect(lines.all.every(({ isClosed }) => isClosed)).toBe(true)
  })
  it('is given up when it does not connect, and nothing stays open', async () => {
    const lines = createLines(), { live, told } = world({}, lines)
    lines.isDeaf = true
    live.bring()
    await after(14_900)
    expect(lines.last().isClosed).toBe(false)
    await after(200)
    expect([lines.last().isClosed, live.all(), told.changed]).toEqual([true, [], 0])
  })
  it('is not tried without knowing where this phone is', async () => {
    const { live, ask } = world({}, createLines({ knowsWhere: false }))
    live.bring()
    await after(1)
    expect(ask).not.toHaveBeenCalled()
  })
  it('takes no more than some tries in an hour, however many times the phone wakes up', async () => {
    const { live, lines } = world({ ask: async () => null })
    for (let n = 0; n < 60; n++) { live.awake(); await after(1_000) }
    expect(lines.all).toHaveLength(40)
    await after(3_600_000)
    expect(lines.all.length).toBeGreaterThan(40)
  })
  it('is had with three computers at most', async () => {
    const { live, around } = world()
    around.there = ['a', 'b', 'c', 'd']
    live.bring()
    await after(1)
    expect(live.all()).toEqual(['a', 'b', 'c'])
  })
})

describe('a line that is open', () => {
  async function opened(over: Partial<LiveDeps> = {}) { const all = world(over); all.live.bring(); await after(1); all.lines.last().said.length = 0; return all }

  it('is asked now and then whether it is there, and opened again at once when it is not', async () => {
    const { live, lines, told } = await opened()
    await after(61_000)
    expect(lines.last().said.filter(({ t }) => t === 'ping')).toHaveLength(6)
    expect(live.all()).toEqual(['studio'])
    lines.isDeaf = true
    await after(16_100)
    expect([lines.all[0]!.isClosed, told.cut]).toEqual([true, ['studio']])
    lines.isDeaf = false
    await after(20_000)
    expect(live.all()).toEqual(['studio'])
  })
  it('is asked sooner while somebody waits for what went over it', async () => {
    const { live, lines, told } = await opened(), there = live.order('studio', 'o1', 'sealed')
    lines.last().tell({ t: 'got', id: 'o1' })
    await there
    await after(2_100)
    expect(lines.last().said.filter(({ t }) => t === 'ping')).toHaveLength(1)
    lines.isDeaf = true
    await after(7_000)
    expect(told.cut).toEqual(['studio'])
  })
  it('is not, once it is known how that ended', async () => {
    const { live, lines } = await opened(), there = live.order('studio', 'o1', 'sealed')
    lines.last().tell({ t: 'reply', id: 'o1', body: 'sealed too', final: true })
    expect(await there).toBe(true)
    await after(9_000)
    expect(lines.last().said.filter(({ t }) => t === 'ping')).toHaveLength(0)
  })
  it('is asked often while a mission is on the screen', async () => {
    const { live, lines, told } = await opened()
    live.watch(['m1'])
    await after(8_100)
    expect(lines.last().said.filter(({ t }) => t === 'ping').length).toBeGreaterThanOrEqual(3)
    expect(told.cut).toEqual([])
    lines.isDeaf = true
    await after(9_000)
    expect(told.cut).toEqual(['studio'])
  })
  it('is asked at once when the browser is not sure of it', async () => {
    const { lines, told } = await opened()
    lines.last().doubt()
    await after(1_600)
    expect(told.cut).toEqual([])
    lines.isDeaf = true
    lines.last().doubt()
    await after(1_600)
    expect(told.cut).toEqual(['studio'])
  })
  it('has to say something at once when the phone wakes up', async () => {
    const { live, lines, around } = await opened()
    around.hidden = true
    live.asleep()
    await after(3_000)
    around.hidden = false
    live.awake()
    await after(1_600)
    expect(lines.all).toHaveLength(1)
    lines.isDeaf = true
    live.awake()
    await after(1_400)
    expect(live.all()).toEqual(['studio'])
    await after(200)
    lines.isDeaf = false
    await after(5_100)
    expect([lines.all.length, live.all()]).toEqual([2, ['studio']])
  })
  it('is left when its computer is not to be had any more, and the computer is told', async () => {
    const { live, lines, around } = await opened()
    around.there = []
    live.bring()
    expect([lines.last().said, lines.last().isClosed, live.all()]).toEqual([[{ t: 'bye' }], true, []])
    await after(600_000)
    expect(lines.all).toHaveLength(1)
  })
  it('ends when its computer says so', async () => {
    const { live, lines, told } = await opened()
    lines.last().tell({ t: 'bye' })
    expect([live.all(), told.cut]).toEqual([[], ['studio']])
  })
  it('carries an order, and says whether its computer has it', async () => {
    const { live, lines, told } = await opened()
    const there = live.order('studio', 'o1', 'sealed')
    lines.last().tell({ t: 'got', id: 'o1' })
    expect(await there).toBe(true)
    lines.last().tell({ t: 'reply', id: 'o1', body: 'sealed too', final: true })
    expect(told.replies).toEqual([['studio', 'sealed too']])
    const late = live.order('studio', 'o2', 'sealed')
    await after(3_000)
    expect(await late).toBe(false)
    const cut = live.order('studio', 'o3', 'sealed')
    lines.last().cut()
    expect(await cut).toBe(false)
    expect(await live.order('studio', 'o4', 'sealed')).toBe(false)
  })
  it('reads, also what comes compressed, and does not wait long for it', async () => {
    vi.useRealTimers()
    const all = world(), { live, lines } = all
    live.bring()
    await vi.waitFor(() => expect(live.all()).toEqual(['studio']))
    const what = { profile: 'p', project: 'x', slug: 's', tool: 'specrails_missions', args: {} }, answers = [{ json: { ok: true } }, { packed: gzipSync('{"long":"one"}').toString('base64') }, { packed: 'not that' }], asOf = lines.last().says
    lines.last().says = said => { if (said.t === 'read') lines.last().tell({ t: 'answer', n: said.n, status: 200, ...answers.shift()! }); else asOf(said) }
    expect([await live.read('studio', what), await live.read('studio', what), await live.read('studio', what), await live.read('laptop', what)]).toEqual([{ status: 200, json: { ok: true } }, { status: 200, json: { long: 'one' } }, null, null])
    live.stop()
  })
  it('tells what happens in the missions, and that there is something more in the copy', async () => {
    const { live, lines, told } = await opened()
    live.watch(['m2'])
    lines.last().tell({ t: 'frame', frame: { type: 'mission.updated' } })
    lines.last().tell({ t: 'news' })
    expect([lines.last().said, told.frames, told.news]).toEqual([[{ t: 'watch', missions: ['m2'] }], [{ type: 'mission.updated' }], 1])
  })
  it('leaves nothing behind when the page closes', async () => {
    const { live, lines } = await opened()
    live.stop(); live.bring(); live.awake()
    await after(600_000)
    expect([lines.all.length, lines.last().isClosed, vi.getTimerCount()]).toEqual([1, true, 0])
  })
})
