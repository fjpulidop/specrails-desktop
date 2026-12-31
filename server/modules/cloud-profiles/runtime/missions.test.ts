import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { bindMissionHomes } from '../../agents/runtime/mission-home'
import { GONE_AFTER_MS, type JsonObject } from '../domain/contract'
import * as atlas from '../__fixtures__/atlas'
import { another, build, chain, code, goOn, settle, told } from '../__fixtures__/atlas'
import type { MemoryProject, TestComputer } from '../__fixtures__/computers'
import { startFakeCloud, type FakeCloud } from '../__fixtures__/fake-cloud'
import type { ProjectMissions } from '../__fixtures__/missions'

const M = '11111111-1111-4111-8111-111111111111', N = '22222222-2222-4222-8222-222222222222'
let server: FakeCloud, warned: ReturnType<typeof vi.spyOn>
beforeEach(() => { server = startFakeCloud(); warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined); vi.spyOn(console, 'error').mockImplementation(() => undefined) })
afterEach(() => { vi.restoreAllMocks(); bindMissionHomes(null) })

const isWrite = (request: string): boolean => /^POST .*\/changes$/.test(request)
const missionsOf = (project: MemoryProject): ProjectMissions => project.said
const refusal = (work: Promise<unknown>): Promise<unknown> => work.then(() => 'ok', (error: { code: string; details?: string[] }) => [error.code, ...error.details ?? []])
/** The mission M was opened on the Mac, and the PC has read it. */
async function shared(): Promise<atlas.Atlas & { here: ProjectMissions; there: ProjectMissions }> {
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
  it('stays there when what was asked for never got to the cloud and that computer has gone on meanwhile', async () => {
    for (const isClosed of [false, true]) {
      server = startFakeCloud()
      const all = await shared(), { mac, pc, onMac, here, there, pcProject } = all
      pc.before = request => { if (isWrite(request) && there.homeOf(M) === 'coming') throw new Error('no network') }
      expect([await code(pc.cloud.continueMission(M)), there.homeOf(M)]).toEqual([expect.stringContaining('unexpected'), 'coming'])
      // On the Mac the person goes on, and a Spec starts being built in it.
      onMac.edit(15, document => { document.mission = M })
      await mac.cloud.ownership('atlas').claim({ spec: 15 })
      build(onMac, 15)
      here.say(M, 'Build it'); mac.missions.working.set(M, new Date().toISOString())
      await settle(mac)
      pc.before = null
      if (isClosed) pc.restart()
      await settle(pc, mac)
      expect([here.homeOf(M), there.homeOf(M), mac.missionNews, mac.lost, pc.missionNews]).toEqual([null, 'Mac', [], [], []])
      expect([mac.cloud.ownership('atlas').builds({ spec: 15 }), onMac.spec(15).record.state]).toEqual([true, 'building'])
      server.requests.length = 0
      await settle(pc, mac)
      expect(server.requests.filter(isWrite)).toEqual([])
      // Asked again it does come, with what is built in it.
      await goOn(pc, M)
      expect([there.homeOf(M), pc.cloud.ownership(pcProject).builds({ spec: 15 })]).toEqual([null, true])
    }
  })
  it('stays there when Specrails was closed before anything was sent', async () => {
    const { mac, pc, here, there } = await shared()
    pc.missions.set(M, { home_computer: pc.cloud.computers.here()! })
    expect(there.homeOf(M)).toBe('coming')
    pc.restart()
    await settle(pc, mac)
    expect([here.homeOf(M), there.homeOf(M), mac.missionNews, pc.missionNews]).toEqual([null, 'Mac', [], []])
  })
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
    await goOn(pc, M)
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
    await pc.cloud.takeOver(pcProject, { chain: 'K1' })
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
    await goOn(pc, N)
    expect([pc.cloud.ownership(pcProject).builds({ spec: 17 }), there.homeOf(N)]).toEqual([true, null])
  })
  it('continuing it takes what is built in it, and leaves alone a chain that was only planned in it', async () => {
    const all = await shared(), { mac, pc, onMac, onPc, here, there, pcProject } = all
    // Its two Specs were defined in M. The first one is built in a conversation of its own, as each of a chain is.
    here.add(N, 'Built here')
    onMac.edit(17, document => { document.mission = M })
    await mac.cloud.ownership('atlas').claim({ chain: 'K1' })
    atlas.moveChain(onMac, 'K1', { state: 'running' })
    await building(all, 16, N)
    mac.missions.working.set(N, new Date().toISOString())
    await settle(mac, pc)
    await pc.cloud.continueMission(M)
    await settle(pc, mac)
    expect([there.homeOf(M), here.homeOf(M), there.homeOf(N), mac.lost, mac.missionNews]).toEqual([null, 'PC', 'Mac', [], [`lost ${M}`]])
    expect([{ chain: 'K1' }, { spec: 16 }, { spec: 17 }].map(item => mac.cloud.ownership('atlas').builds(item))).toEqual([true, true, true])
    expect([onPc.spec(16).record.state, (onPc.documents.get('chain/K1') as JsonObject).state]).toEqual(['building', 'running'])
    // The one where it works brings the Spec, and the chain with it, and that is said before.
    expect([pc.cloud.comesWithMission(M), pc.cloud.comesWithMission(N)]).toEqual([[], [{ spec: 16, title: 'Sixteen', chain: { id: 'K1', name: 'First steps' } }]])
    await goOn(pc, N)
    await settle(pc, mac)
    expect([there.homeOf(N), pc.cloud.ownership(pcProject).builds({ chain: 'K1' }), onPc.spec(16).record.state, (onPc.documents.get('chain/K1') as JsonObject).state]).toEqual([null, true, 'stopped', 'held'])
  })
  it('takes nothing that the person was not told of, also what began before anything of it arrived here', async () => {
    for (const isOnItsWay of [false, true]) {
      server = startFakeCloud()
      const all = await shared(), { mac, pc, onMac, here, there, pcProject } = all, nothing = (): unknown[] => [mac.lost, mac.missionNews, there.homeOf(M), mac.cloud.ownership('atlas').builds({ chain: 'K1' }), onMac.spec(16).record.state]
      if (isOnItsWay) {
        pc.before = request => { if (isWrite(request) && there.homeOf(M) === 'coming') throw new Error('no network') }
        expect([await code(pc.cloud.continueMission(M)), there.homeOf(M)]).toEqual([expect.stringContaining('unexpected'), 'coming'])
        pc.before = null
      }
      // The PC has had no round since.
      here.say(M, 'Build it')
      await building({ ...all, pc: mac }, 16)
      expect(told(pc, M)).toEqual([])
      const comes = [{ spec: 16, title: 'Sixteen', chain: { id: 'K1', name: 'First steps' } }]
      await expect(pc.cloud.continueMission(M)).rejects.toMatchObject({ code: 'more_comes', details: ['Mac'], comes })
      await settle(mac, pc, mac)
      expect(nothing()).toEqual([[], [], 'Mac', true, 'building'])
      // The Spec is not all that comes: its chain does too.
      expect(await refusal(pc.cloud.continueMission(M, [{ spec: 16 }]))).toEqual(['more_comes', 'Mac'])
      expect(nothing()).toEqual([[], [], 'Mac', true, 'building'])
      expect(pc.cloud.comesWithMission(M)).toEqual(comes)
      await goOn(pc, M)
      expect([there.homeOf(M), pc.cloud.ownership(pcProject).builds({ chain: 'K1' })]).toEqual([null, true])
    }
  })
  it('the yes is still good when the chain is with its next Spec, or when what was told is over', async () => {
    const all = await shared(), { mac, pc, onMac, there, pcProject } = all
    onMac.edit(17, document => { document.mission = M })
    await building(all); await building(all, 16)
    const known = told(pc, M)
    expect(known).toEqual([{ spec: 15 }, { spec: 16, chain: 'K1' }])
    build(onMac, 15, 'closed'); build(onMac, 16, 'closed')
    await building({ ...all, pc: mac }, 17)
    await pc.cloud.continueMission(M, known)
    expect([there.homeOf(M), pc.cloud.ownership(pcProject).builds({ chain: 'K1' }), pc.cloud.ownership(pcProject).builds({ spec: 17 })]).toEqual([null, true, true])
  })
  it('what begins there while the first one is being taken stays, and the person is asked about it', async () => {
    const all = await shared(), { mac, pc, there, pcProject } = all
    await building(all)
    let taken = 0
    pc.before = async request => { if (request.endsWith('/takeover') && !taken++) await building({ ...all, pc: mac }, 16) }
    await expect(pc.cloud.continueMission(M, told(pc, M))).rejects.toMatchObject({ code: 'more_comes', comes: [{ spec: 16, chain: { id: 'K1' } }] })
    pc.before = null
    expect([taken > 0, there.homeOf(M), pc.cloud.ownership(pcProject).builds({ spec: 15 }), mac.cloud.ownership('atlas').builds({ chain: 'K1' })]).toEqual([true, 'Mac', true, true])
  })
  it('a Spec that joins a chain while it is being taken stays, and the person is asked about the chain', async () => {
    const all = await shared(), { mac, pc, onMac, there } = all, planned = onMac.documents.get('chain/K1')!
    onMac.set('chain/K1', null)
    await building(all, 16)
    const known = told(pc, M)
    expect(known).toEqual([{ spec: 16 }])
    // It looks at what there is twice: to compare it with what was told, and again before it asks for the turn.
    let looks = 0
    pc.before = async request => { if (/^GET .*\/changes/.test(request) && ++looks === 2) { onMac.set('chain/K1', planned); await mac.cloud.sync() } }
    await expect(pc.cloud.continueMission(M, known)).rejects.toMatchObject({ code: 'more_comes', details: ['Mac'], comes: [{ spec: 16, chain: { id: 'K1' } }] })
    pc.before = null
    expect([looks, there.homeOf(M), mac.lost, mac.cloud.ownership('atlas').builds({ spec: 16 }), mac.cloud.ownership('atlas').builds({ chain: 'K1' })]).toEqual([2, 'Mac', [], true, true])
    await goOn(pc, M)
    expect([there.homeOf(M), pc.cloud.ownership(all.pcProject).builds({ chain: 'K1' })]).toEqual([null, true])
  })
  it('it is known before what would come with one, and of a chain the Spec in hand', async () => {
    const all = await shared(), { mac, pc, onMac } = all, chained = { id: 'K1', name: 'First steps' }
    expect([mac.cloud.comesWithMission(M), pc.cloud.comesWithMission(M)]).toEqual([[], []])
    await building(all)
    expect([mac.cloud.comesWithMission(M), pc.cloud.comesWithMission(M)]).toEqual([[], [{ spec: 15, title: 'Fifteen' }]])
    // The Specs of the chain were defined in it too. One that waits its turn does not come.
    onMac.edit(17, document => { document.mission = M })
    await mac.cloud.ownership('atlas').claim({ chain: 'K1' })
    atlas.moveChain(onMac, 'K1', { state: 'running' })
    await building(all, 16)
    expect(pc.cloud.comesWithMission(M)).toEqual([{ spec: 15, title: 'Fifteen' }, { spec: 16, title: 'Sixteen', chain: chained }])
    build(onMac, 16, 'delivered')
    await building(all, 17)
    expect(pc.cloud.comesWithMission(M)).toEqual([{ spec: 15, title: 'Fifteen' }, { spec: 17, title: 'Seventeen', chain: chained }])
    // Without a connection too; signed out there is nobody to take it from.
    server.offline = true
    await pc.cloud.sync()
    expect(pc.cloud.comesWithMission(M)).toHaveLength(2)
    expect(() => pc.cloud.comesWithMission(N)).toThrow('not_found')
    server.offline = false
    await pc.cloud.signOut(false)
    expect(() => pc.cloud.comesWithMission(M)).toThrow('signed_out')
  })
  it('starting a Spec here never cuts what the other computer does in its mission', async () => {
    for (const [isSeen, home] of [[true, 'Mac'], [false, null]] as const) {
      server = startFakeCloud()
      const { mac, pc, onMac, there, pcProject } = await shared()
      onMac.edit(15, document => { document.mission = M })
      mac.missions.working.set(M, new Date().toISOString())
      await settle(mac, pc)
      // Not seen since: what it was doing then is not what it does now.
      if (!isSeen) pc.clock = GONE_AFTER_MS + 60_000
      await pc.cloud.ownership(pcProject).claim({ spec: 15 })
      expect([isSeen, pc.cloud.ownership(pcProject).builds({ spec: 15 }), there.homeOf(M)]).toEqual([isSeen, true, home])
      await settle(mac)
      expect(mac.missionNews).toEqual(isSeen ? [] : [`lost ${M}`])
    }
  })
  it('launching a chain here brings no mission, nor do the Specs that it goes on with', async () => {
    const { mac, pc, onMac, onPc, here, there, pcProject } = await shared()
    here.add(N, 'The next one')
    onMac.edit(16, document => { document.mission = M }); onMac.edit(17, document => { document.mission = N })
    await settle(mac, pc)
    const mine = pc.cloud.ownership(pcProject)
    await mine.claim({ chain: 'K1' })
    atlas.moveChain(onPc, 'K1', { state: 'running' })
    await mine.claim({ spec: 16 })
    await settle(pc, mac)
    expect([mine.builds({ chain: 'K1' }), mine.builds({ spec: 16 }), there.homeOf(M), there.homeOf(N), mac.missionNews]).toEqual([true, true, 'Mac', 'Mac', []])
    // One that waits stopped is started by the person: that one does go on in its own.
    build(onPc, 16, 'stopped')
    await mine.claim({ spec: 16 })
    expect([there.homeOf(M), there.homeOf(N)]).toEqual([null, 'Mac'])
  })
  it('taking a chain over brings the mission where it is built, and not one where the agent is on something else', async () => {
    const all = await shared(), { mac, pc, onMac, here, there, pcProject } = all, since = new Date().toISOString()
    here.add(N, 'The next one')
    onMac.edit(17, document => { document.mission = N })
    await mac.cloud.ownership('atlas').claim({ chain: 'K1' })
    atlas.moveChain(onMac, 'K1', { state: 'running' })
    await building(all, 16)
    mac.missions.working.set(M, since); mac.missions.working.set(N, since)
    await settle(mac, pc)
    await pc.cloud.takeOver(pcProject, { chain: 'K1' })
    expect([there.homeOf(M), there.homeOf(N)]).toEqual([null, 'Mac'])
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

describe('a mission that is put away on another computer', () => {
  const putAway = (computer: TestComputer): void => computer.missions.set(M, { archived_at: '2026-12-22 11:00:00' })
  const archived = (computer: TestComputer): boolean => computer.missions.row(M)!.archived_at !== null
  it('is known to be live there while its agent works, or a Spec is being built in it', async () => {
    const all = await shared(), { mac, pc, onMac } = all, live = (): boolean[] => [mac.cloud.isMissionLive(M), pc.cloud.isMissionLive(M)]
    expect(live()).toEqual([false, false])
    mac.missions.working.set(M, new Date().toISOString()); await settle(mac, pc)
    // What is live here is looked at by whoever has it here.
    expect(live()).toEqual([false, true])
    pc.clock = GONE_AFTER_MS + 60_000
    expect(live()).toEqual([false, false])
    pc.clock = 0
    mac.missions.working.clear(); await building(all)
    expect(live()).toEqual([false, true])
    // The same for what it was building: nobody would ever see it end.
    pc.clock = GONE_AFTER_MS + 60_000
    expect(live()).toEqual([false, false])
    pc.clock = 0
    build(onMac, 15, 'stopped'); await settle(mac, pc)
    expect([live(), pc.cloud.isMissionLive(N)]).toEqual([[false, false], false])
    build(onMac, 15); await settle(mac, pc)
    expect(live()).toEqual([false, true])
    await pc.cloud.removeComputer(mac.cloud.computers.here()!); await settle(pc)
    expect(pc.cloud.isMissionLive(M)).toBe(false)
  })
  it('stays where this computer is at work in it, is brought back for everybody, and both end quiet', async () => {
    for (const isWorking of [true, false]) {
      server = startFakeCloud()
      const all = await shared(), { mac, pc, onMac } = all
      if (isWorking) { mac.missions.working.set(M, new Date().toISOString()); await settle(mac, pc) } else await building(all)
      // Without a connection: nobody could tell the person.
      server.offline = true; putAway(pc); await pc.cloud.sync(); server.offline = false
      await pc.cloud.sync()
      await mac.cloud.sync()
      expect([isWorking, archived(mac)]).toEqual([isWorking, false])
      // What an agent does goes up when its mission has rested.
      mac.clock = 61_000
      await settle(mac, pc)
      expect([isWorking, archived(mac), archived(pc)]).toEqual([isWorking, false, false])
      server.requests.length = 0
      await settle(mac, pc)
      expect(server.requests.filter(isWrite)).toEqual([])
      // Once it is over it is put away as any other.
      mac.missions.working.clear()
      if (!isWorking) build(onMac, 15, 'stopped')
      await settle(mac, pc); putAway(pc); await settle(pc, mac)
      expect([isWorking, archived(mac), archived(pc)]).toEqual([isWorking, true, true])
    }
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
  it('stops the agent of one that goes on in another computer before it is only of this one, all in one step', async () => {
    const { mac, pc, cloudId, here } = await shared()
    mac.missions.working.set(M, new Date().toISOString()); await settle(mac, pc)
    // The Mac hears that it went on there, and that it was put away there, as it leaves.
    await goOn(pc, M); pc.missions.set(M, { archived_at: '2026-12-22 11:00:00' }); await pc.cloud.sync()
    expect([mac.missionNews, mac.missions.working.has(M)]).toEqual([[], true])
    await mac.cloud.leave(cloudId)
    expect([mac.missionNews, mac.missions.working.has(M), here.homeOf(M)]).toEqual([[`lost ${M}`, `taken ${M}`], false, null])
  })
  it('does not free them for having signed out', async () => {
    const { pc, there } = await shared()
    await pc.cloud.signOut(false)
    await pc.cloud.sync()
    // Signed out nobody has a name.
    expect([there.homeOf(M), pc.missionNews]).toEqual(['', []])
  })
})
