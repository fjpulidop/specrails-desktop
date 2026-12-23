import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { bindMissionHomes } from '../../agents/runtime/mission-home'
import type { JsonObject } from '../domain/contract'
import * as atlas from '../__fixtures__/atlas'
import { another, build, chain, code, settle } from '../__fixtures__/atlas'
import type { MemoryProject, TestComputer } from '../__fixtures__/computers'
import { startFakeCloud, type FakeCloud } from '../__fixtures__/fake-cloud'
import type { MemoryMissions } from '../__fixtures__/memory-missions'

const M = '11111111-1111-4111-8111-111111111111', N = '22222222-2222-4222-8222-222222222222'
let server: FakeCloud, warned: ReturnType<typeof vi.spyOn>
beforeEach(() => { server = startFakeCloud(); warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined); vi.spyOn(console, 'error').mockImplementation(() => undefined) })
afterEach(() => { vi.restoreAllMocks(); bindMissionHomes(null) })

const isWrite = (request: string): boolean => /^POST .*\/changes$/.test(request)
const missionsOf = (project: MemoryProject): MemoryMissions => project.missions!
const refusal = (work: Promise<unknown>): Promise<unknown> => work.then(() => 'ok', (error: { code: string; details?: string[] }) => [error.code, ...error.details ?? []])
/** The mission M was opened on the Mac, and the PC has read it. */
async function shared(): Promise<atlas.Atlas & { here: MemoryMissions; there: MemoryMissions }> {
  const all = await atlas.twoComputers(server), here = missionsOf(all.onMac), there = missionsOf(all.onPc)
  here.add(M, 'Hello')
  await settle(all.mac, all.pc)
  return { ...all, here, there }
}
/** A Spec with its mission, being built on the Mac. */
async function building({ mac, pc, onMac }: { mac: TestComputer; pc: TestComputer; onMac: MemoryProject }, spec = 15, mission = M): Promise<void> {
  onMac.edit(spec, document => { document.mission = mission })
  await mac.cloud.ownership('atlas').claim({ spec })
  build(onMac, spec)
  await settle(mac, pc)
}

describe('which computer has a mission', () => {
  it('is on one at a time, and goes to the one where the person continues it', async () => {
    const { mac, pc, here, there } = await shared()
    expect([here.homeOf(M), there.homeOf(M), there.texts(M)]).toEqual([null, 'Mac', ['Hello']])
    await pc.cloud.continueMission(M)
    expect([there.homeOf(M), pc.missionNews]).toEqual([null, [`taken ${M}`]])
    there.say(M, 'From the PC')
    await settle(pc, mac)
    expect([here.homeOf(M), here.texts(M), mac.missionNews]).toEqual(['PC', ['From the PC', 'Hello'], [`lost ${M}`]])
    // And back.
    await mac.cloud.continueMission(M)
    await settle(mac, pc)
    expect([here.homeOf(M), there.homeOf(M), mac.missionNews, pc.missionNews]).toEqual([null, 'Mac', [`lost ${M}`, `taken ${M}`], [`taken ${M}`, `lost ${M}`]])
  })
  it('needs nothing when it is already here, also without a connection, and two presses are one', async () => {
    const { mac, pc, there } = await shared()
    server.offline = true
    expect([await refusal(mac.cloud.continueMission(M)), mac.missionNews]).toEqual(['ok', []])
    server.offline = false
    expect(await Promise.all([refusal(pc.cloud.continueMission(M)), refusal(pc.cloud.continueMission(M))])).toEqual(['ok', 'ok'])
    expect([there.homeOf(M), pc.missionNews]).toEqual([null, [`taken ${M}`]])
    expect(await refusal(pc.cloud.continueMission(N))).toEqual(['not_found'])
  })
  it('changes nothing without a connection, or signed out', async () => {
    const { pc, there } = await shared()
    server.offline = true
    expect([await code(pc.cloud.continueMission(M)), there.homeOf(M)]).toEqual([expect.stringContaining('unexpected CloudUnreachable'), 'Mac'])
    server.offline = false
    await pc.cloud.signOut(false)
    expect([await refusal(pc.cloud.continueMission(M)), pc.missionNews]).toEqual([['signed_out'], []])
  })
  it('stays with the one that got there first, and says which', async () => {
    const { mac, pc, cloudId, here, there } = await shared(), { computer: tower, project } = await another('Tower', server, mac, cloudId), far = missionsOf(project)
    await settle(pc)
    // The Tower goes on with it when the PC has already looked, and not yet said it.
    let passed = 0
    pc.before = async request => { if (isWrite(request) && !passed++) await tower.cloud.continueMission(M) }
    expect(await refusal(pc.cloud.continueMission(M))).toEqual(['mission-elsewhere', 'Tower'])
    pc.before = null
    await settle(mac, tower, pc)
    expect([here.homeOf(M), there.homeOf(M), far.homeOf(M), pc.missionNews.includes(`taken ${M}`), tower.missionNews]).toEqual(['Tower', 'Tower', null, false, [`taken ${M}`]])
  })
  it('loses nothing of what was said there meanwhile', async () => {
    const { mac, pc, here, there } = await shared()
    server.offline = true
    here.say(M, 'Said on a train')
    await mac.cloud.sync()
    server.offline = false
    await pc.cloud.continueMission(M)
    there.say(M, 'Said on the PC')
    await settle(pc, mac, pc)
    for (const missions of [here, there]) expect(missions.texts(M)).toEqual(['Hello', 'Said on a train', 'Said on the PC'])
    expect([here.homeOf(M), there.homeOf(M), mac.missionNews]).toEqual(['PC', null, [`lost ${M}`]])
  })
  it('ends on one side or the other, whatever request fails or the app is closed in between', async () => {
    for (const when of ['before', 'after'] as const) for (let step = 0; step < 7; step++) {
      server = startFakeCloud()
      const { mac, pc, here, onPc } = await shared()
      let left = step
      const stop = vi.spyOn(server.requests, 'push').mockImplementation((...names: string[]) => { if (left-- === 0) server.failNext(when, { times: 1 }); return Array.prototype.push.apply(server.requests, names) })
      const answer = await pc.cloud.continueMission(M).then(() => 'ok', () => 'failed'), first = missionsOf(onPc).homeOf(M)
      stop.mockRestore()
      // While nobody knows whether it got there, nothing can be said in it; without an answer it is not this computer's.
      expect([when, step, answer, first]).toEqual([when, step, answer, answer === 'ok' ? null : expect.stringMatching(/^(coming|Mac)$/)])
      pc.restart()
      await settle(pc, mac)
      const homes = [here.homeOf(M), missionsOf(onPc).homeOf(M)]
      expect([when, step, homes]).toEqual([when, step, first === 'Mac' ? [null, 'Mac'] : ['PC', null]])
      expect(pc.missionNews).toEqual(first === 'Mac' ? [] : [`taken ${M}`])
    }
  }, 60_000)
  it('goes on with a mission of a computer that is not in the account any more', async () => {
    const { mac, pc, there } = await shared()
    await pc.cloud.removeComputer(mac.cloud.computers.here()!)
    await settle(pc)
    await pc.cloud.continueMission(M)
    expect([there.homeOf(M), there.texts(M)]).toEqual([null, ['Hello']])
  })
})

describe('a mission and the Spec it builds', () => {
  it('come together when the person continues the mission', async () => {
    const all = await shared(), { mac, pc, here, there, onPc, pcProject } = all
    await building(all)
    await pc.cloud.continueMission(M)
    expect([there.homeOf(M), pc.cloud.ownership(pcProject).builds({ spec: 15 }), onPc.spec(15).record.state]).toEqual([null, true, 'stopped'])
    await settle(mac, pc)
    expect([here.homeOf(M), mac.lost, mac.missionNews]).toEqual(['PC', [{ projectId: 'atlas', item: { spec: 15 }, computer: 'PC' }], [`lost ${M}`]])
  })
  it('come together when the person takes over the Spec, or its chain', async () => {
    const all = await shared(), { mac, pc, onMac, here, there, pcProject } = all
    here.add(N, 'The next one')
    onMac.edit(17, document => { document.mission = N })
    await mac.cloud.ownership('atlas').claim({ chain: 'K1' })
    onMac.set('chain/K1', { ...onMac.documents.get('chain/K1') as JsonObject, state: 'running' })
    await building(all, 16)
    await pc.cloud.takeOver(pcProject, { spec: 16 })
    expect([there.homeOf(M), there.homeOf(N)]).toEqual([null, null])
  })
  it('take the Spec and leave the mission when it cannot come, or when it builds something else there', async () => {
    const all = await shared(), { mac, pc, onMac, there, pcProject } = all
    await building(all)
    // The turn arrives, and what is published after it does not.
    pc.before = request => { if (isWrite(request) && there.homeOf(M) === 'coming') throw new Error('no network') }
    expect(await refusal(pc.cloud.takeOver(pcProject, { spec: 15 }))).toBe('ok')
    pc.before = null
    expect([pc.cloud.ownership(pcProject).builds({ spec: 15 }), there.homeOf(M), warned.mock.calls.length > 0]).toEqual([true, 'coming', true])
    await settle(pc, mac)
    expect(there.homeOf(M)).toBe(null)

    // On the Mac it has two Specs under way.
    missionsOf(onMac).add(N, 'Both')
    onMac.set('chain/K1', null)
    await building(all, 16, N); await building(all, 17, N)
    await pc.cloud.takeOver(pcProject, { spec: 16 })
    expect([pc.cloud.ownership(pcProject).builds({ spec: 16 }), there.homeOf(N)]).toEqual([true, 'Mac'])
    // Continuing the mission brings the other one as well.
    await pc.cloud.continueMission(N)
    expect([pc.cloud.ownership(pcProject).builds({ spec: 17 }), there.homeOf(N)]).toEqual([true, null])
  })
  it('come together when the Spec starts being built here', async () => {
    const { mac, pc, onMac, there, pcProject } = await shared()
    onMac.edit(15, document => { document.mission = M })
    onMac.set('chain/K2', chain('K2', 'Later', [15]))
    await settle(mac, pc)
    await pc.cloud.ownership(pcProject).claim({ spec: 15 })
    expect(there.homeOf(M)).toBe(null)
  })
})

describe('a project that leaves the cloud', () => {
  it('keeps its missions as of this computer, however it left', async () => {
    const ways: Array<[string, (all: atlas.Atlas) => Promise<unknown>]> = [
      ['left here', ({ pc, cloudId }) => pc.cloud.leave(cloudId)],
      ['taken out by another computer', async ({ mac, pc, cloudId }) => { await mac.cloud.remove(cloudId); await settle(pc) }],
      ['its profile deleted', async ({ mac, pc, profile }) => { await mac.cloud.deleteProfile(profile); await settle(pc) }],
    ]
    for (const [name, leave] of ways) {
      server = startFakeCloud()
      const all = await shared()
      await leave(all)
      expect([name, all.there.homeOf(M), all.there.texts(M), all.here.homeOf(M), all.pc.missionNews]).toEqual([name, null, ['Hello'], null, [`taken ${M}`]])
    }
  })
  it('does not free them for having signed out', async () => {
    const { pc, there } = await shared()
    await pc.cloud.signOut(false)
    await pc.cloud.sync()
    // Signed out nobody has a name.
    expect([there.homeOf(M), pc.missionNews]).toEqual(['', []])
  })
})
