import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { bindMissionHomes } from '../../agents/runtime/mission-home'
import * as atlas from '../__fixtures__/atlas'
import { another, settle } from '../__fixtures__/atlas'
import type { TestComputer } from '../__fixtures__/computers'
import { ALL_FEATURES, startFakeCloud, type FakeCloud } from '../__fixtures__/fake-cloud'
import { PICTURE_LIMITS } from '../domain/pictures'

const M = '11111111-1111-4111-8111-111111111111', FROM_WINDOWS = 'C:\\Users\\Ana\\Mis juegos\\World 1.png'
let server: FakeCloud
beforeEach(() => { server = startFakeCloud({ features: [...ALL_FEATURES, 'pictures', 'shared_pictures'] }); vi.spyOn(console, 'warn').mockImplementation(() => undefined); vi.spyOn(console, 'error').mockImplementation(() => undefined) })
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); bindMissionHomes(null) })

/** GIFs, which these computers give as they are. */
const some = (fill: number) => ({ type: 'image/gif', content: new Uint8Array(20).fill(fill) })
const has = (computer: TestComputer, name: string, fill: number): void => { computer.pictureOf = (_mission, which) => which.name === name ? some(fill) : null }
/** Of the real clock: sealing is work of its own, which a slow computer does not finish between two ticks of the pretend one. */
const realTimeout = globalThis.setTimeout, aMoment = (): Promise<void> => new Promise(resolve => { realTimeout(resolve, 10) })
const projectOf = (computer: TestComputer): string => [...computer.projects.keys()][0]!
/** While somebody waits for a picture, the others look at what there is for them. `off`: those do not. */
async function seen(by: TestComputer, message: string, name: string, others: TestComputer[], size: 'small' | 'large' = 'small'): Promise<unknown> {
  let given: Awaited<ReturnType<TestComputer['cloud']['pictureElsewhere']>> | undefined
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  const asking = by.cloud.pictureElsewhere(projectOf(by), M, { message, name, nth: 0 }, size).then(answer => { given = answer })
  while (!given) {
    await vi.advanceTimersByTimeAsync(1_500)
    for (const one of others) { await one.cloud.sync(); await one.cloud.orders.idle() }
    // What is sealed takes a moment of its own.
    await aMoment()
  }
  await asking
  vi.useRealTimers()
  return given && 'why' in given ? given.why : given && [given.type, given.content[0]]
}
async function shared() {
  const all = await atlas.twoComputers(server), here = all.onMac.said, there = all.onPc.said
  here.add(M, 'Hello')
  await settle(all.mac, all.pc)
  const messageOf = (text: string): string => (all.mac.db.prepare('SELECT id FROM agent_messages WHERE content = ?').get(text) as { id: string }).id
  return { ...all, here, there, messageOf }
}

describe('a picture that another computer has', () => {
  it('is seen on this one, and only the first time it is asked for', async () => {
    const { mac, pc, messageOf } = await shared(), said = messageOf('Hello')
    has(mac, '/Users/ana/a.png', 7)
    expect(await seen(pc, said, '/Users/ana/a.png', [mac])).toEqual(['image/gif', 7])
    expect(server.data.pictures.size).toBe(0)
    mac.pictureOf = null
    expect(await seen(pc, said, '/Users/ana/a.png', [])).toEqual(['image/gif', 7])
    // Its own are not asked for by its mission.
    expect(await seen(pc, said, 'other.png', [mac])).toBe('not_there')
  })
  it('is seen both ways when the mission goes from one to the other', async () => {
    const { mac, pc, there, messageOf } = await shared(), first = messageOf('Hello')
    await pc.cloud.continueMission(M)
    there.say(M, 'From the PC')
    await settle(pc, mac)
    const second = messageOf('From the PC')
    has(mac, '/Users/ana/a.png', 1); has(pc, FROM_WINDOWS, 2)
    // Made on the PC, seen on the Mac; and what was made on the Mac before, on the PC that has the mission now.
    expect(await seen(mac, second, FROM_WINDOWS, [pc])).toEqual(['image/gif', 2])
    expect(await seen(pc, first, '/Users/ana/a.png', [mac])).toEqual(['image/gif', 1])
  })
  it('is found where it was made, though a third one has the mission', async () => {
    const { mac, pc, cloudId, messageOf } = await shared(), said = messageOf('Hello'), { computer: tower } = await another('Tower', server, mac, cloudId)
    await settle(mac, pc, tower)
    await tower.cloud.continueMission(M)
    await settle(tower, mac, pc)
    has(mac, 'a.png', 3)
    // The Mac let both of them in: the PC and the Tower only know each other if their letters were compared.
    expect(await seen(tower, said, 'a.png', [mac, pc])).toEqual(['image/gif', 3])
    expect(await seen(pc, said, 'a.png', [mac, tower])).toEqual(['image/gif', 3])
  })
  it('says why it is not seen: that one is off, the cloud or it are older, or there is no network', async () => {
    const { mac, pc, messageOf } = await shared(), said = messageOf('Hello')
    has(mac, 'a.png', 1)
    expect(await seen(pc, said, 'a.png', [])).toBe('computer_off')
    server.offline = true
    expect(await seen(pc, said, 'a.png', [])).toBe('offline')
    server.offline = false
    // A Specrails of before takes away without a word what a computer asks for.
    server.data.pictures.clear()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    const asking = pc.cloud.pictureElsewhere(projectOf(pc), M, { message: said, name: 'a.png', nth: 0 }, 'small')
    let answer: unknown; void asking.then(one => { answer = one })
    while (!answer) { await vi.advanceTimersByTimeAsync(1_500); server.data.pictures.clear(); await aMoment() }
    vi.useRealTimers()
    expect(answer).toEqual({ why: 'older' })
  })
  it('goes away with whoever signs out, and with its mission', async () => {
    const { mac, pc, messageOf } = await shared(), said = messageOf('Hello')
    has(mac, 'a.png', 1)
    await seen(pc, said, 'a.png', [mac]); pc.cloud.forgetPictures(M)
    expect(await seen(pc, said, 'a.png', [])).toBe('computer_off')
    await pc.cloud.signOut(false)
    expect(await seen(pc, said, 'a.png', [])).toBe('not_there')
  })
  it('comes with the others of its message', async () => {
    const { mac, pc, messageOf } = await shared(), said = messageOf('Hello')
    mac.pictureOf = (_mission, { nth }) => some(nth + 1)
    let sent = 0
    pc.before = async request => { if (request.startsWith('POST') && request.endsWith('/pictures')) sent++ }
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    let given: unknown[] | undefined
    void Promise.all(Array.from({ length: PICTURE_LIMITS.each }, (_, nth) => pc.cloud.pictureElsewhere(projectOf(pc), M, { message: said, name: 'a.png', nth }, 'small'))).then(all => { given = all })
    while (!given) { await vi.advanceTimersByTimeAsync(1_500); await mac.cloud.sync(); await mac.cloud.orders.idle(); await aMoment() }
    vi.useRealTimers()
    expect((given as Array<{ content: Uint8Array }>).map(({ content }) => content[0])).toEqual(Array.from({ length: PICTURE_LIMITS.each }, (_, nth) => nth + 1))
    expect(sent).toBe(1)
  })
})
