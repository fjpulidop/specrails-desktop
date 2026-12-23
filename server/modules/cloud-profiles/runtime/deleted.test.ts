/** What the person took away, and a server that goes back to a copy from before: it stays away, and nothing else goes with it. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { deleteAgentConversation } from '../../agents/runtime/agent-store'
import { another, chain, differences, settle, spec, title, twoComputers, type Atlas } from '../__fixtures__/atlas'
import { FAKE_LIMITS, startFakeCloud, type FakeCloud } from '../__fixtures__/fake-cloud'
import type { MemoryProject, TestComputer } from '../__fixtures__/computers'
import { idOf } from '../__fixtures__/missions'
import { LIMITS, type JsonObject, type LocalName } from '../domain/contract'
import { missionDeletedForGood } from './mission-files'

let server: FakeCloud, atlas: Atlas, mac: TestComputer, pc: TestComputer
beforeEach(async () => { vi.spyOn(console, 'warn').mockImplementation(() => undefined); server = startFakeCloud(); atlas = await twoComputers(server); ({ mac, pc } = atlas) })
const copyOf = (): FakeCloud['data'] => structuredClone(server.data), goBackTo = (copy: FakeCloud['data']): void => { Object.assign(server.data, structuredClone(copy)) }
const listed = ({ cloud }: TestComputer): string[] => cloud.view().projects.map(({ name }) => name)
const news = ({ cloud }: TestComputer): string[] => cloud.view().recent.map(({ code }) => code)
const inStep = ({ cloud }: TestComputer): unknown => { const { state, pending } = cloud.view().profiles[0]!.sync; return { state, pending } }
const SYNCED = { state: 'synced', pending: 0 }

describe('a project that was taken out of the cloud', () => {
  const TALK = idOf('talk'), SPENT: LocalName = `spend/${idOf('mac')}/2026-12`, HISTORY: LocalName = `history/${idOf('one')}/${idOf('mac')}`
  let beta: MemoryProject, id: string
  /** On the Mac, another project with something of every kind. The PC gets to know it. */
  async function shareBeta(): Promise<void> {
    beta = mac.addProject('beta')
    beta.set('spec/1', spec(1, 'One')); beta.set('spec/2', spec(2, 'Two')); beta.set('chain/K1', chain('K1', 'Steps', [2, 1]))
    for (const name of ['settings', 'rules', 'instructions']) beta.set(name, { [name]: 'Of the Mac' })
    beta.set(SPENT, { computer: idOf('mac'), ledgers: {} }); beta.set(HISTORY, { lines: [] })
    beta.said.add(TALK, 'Hello')
    id = await mac.cloud.share('beta', atlas.profile); await settle(pc)
  }
  const says = (): unknown => [...[...beta.documents.keys()].sort(), ...beta.said.texts(TALK), mac.missions.row(TALK)?.deleted_at]
  const WHOLE = ['chain/K1', HISTORY, 'instructions', 'rules', 'settings', 'spec/1', 'spec/2', SPENT, 'Hello', null]
  const isOut = (...computers: TestComputer[]): void => {
    expect([mac, pc, ...computers].map(computer => [listed(computer), inStep(computer)])).toEqual([mac, pc, ...computers].map(() => [['atlas'], SYNCED]))
    // While there is no room, it is also told that missions do not fit.
    expect([says(), news(mac).filter(code => code !== 'missions_out')]).toEqual([WHOLE, ['removed']])
  }

  it('keeps everything on the computer that had not heard, also what could not be sent again', async () => {
    const before = copyOf(); await shareBeta()
    beta.edit(1, ({ card }) => { card.notes = 'x'.repeat(LIMITS.recordBytes) })
    await pc.cloud.remove(id); goBackTo(before); await settle(mac, pc)
    isOut()
  })
  it('and when what it is had changed there since the copy', async () => {
    await shareBeta(); const before = copyOf()
    await pc.cloud.remove(id); goBackTo(before)
    beta.addRepository('docs'); await settle(mac, pc)
    isOut()
  })
  it('and hears it as soon as it is said again', async () => {
    await shareBeta(); const before = copyOf()
    atlas.onMac.edit(15, ({ record }) => { record.title = 'After the copy' }); await mac.cloud.sync()
    await pc.cloud.remove(id); goBackTo(before); await settle(pc); await mac.cloud.sync()
    isOut()
  })
  it('and when it goes up again in two parts, and who took it out looks in between', async () => {
    const before = copyOf(), many = LIMITS.batchRecords + 20
    await shareBeta(); for (let more = 3; more <= many; more++) beta.set(`spec/${more}`, spec(more, `Number ${more}`)); await settle(mac, pc)
    await pc.cloud.remove(id); goBackTo(before)
    let parts = 0
    mac.before = async request => { if (/^POST .*changes/.test(request) && ++parts === 2) await pc.cloud.sync() }
    await settle(mac, pc)
    for (let more = 3; more <= many; more++) { expect(title(beta, more)).toBe(`Number ${more}`); beta.set(`spec/${more}`, null) }
    expect(parts).toBeGreaterThan(1)
    isOut()
  })
  it('and while there is no room to say that it is out', async () => {
    const before = copyOf(); await shareBeta()
    await pc.cloud.remove(id); goBackTo(before)
    for (let more = 0; more < 6; more++) { server.limits.profileRecords = server.data.profiles.get(atlas.profile)!.records.size + 1; await settle(mac, pc); expect(says()).toEqual(WHOLE) }
    server.limits.profileRecords = FAKE_LIMITS.profileRecords; for (const computer of [mac, pc]) computer.restart()
    await settle(mac, pc)
    isOut()
  })
  it.each(['from before it was there', 'where it was'].flatMap(copy => ['Mac PC Mini', 'Mac Mini PC', 'PC Mac Mini', 'PC Mini Mac', 'Mini Mac PC', 'Mini PC Mac'].map(order => [copy, order])))('whoever comes first, the one who had it, the one who took it out or one who had only heard (a copy %s, %s)', async (copy, order) => {
    const { computer: mini } = await another('Mini', server, mac, atlas.cloudId), before = copyOf(); await shareBeta(); const after = copyOf()
    await pc.cloud.remove(id); await settle(mini)
    goBackTo(copy === 'where it was' ? after : before)
    await settle(...order!.split(' ').map(name => [mac, pc, mini].find(computer => computer.name === name)!))
    isOut(mini)
  })
})

describe('something that was deleted', () => {
  const TALK = idOf('talk')
  /** What there is of the three things on a computer. A mission that was deleted elsewhere is in the bin. */
  const there = (computer: TestComputer, project: MemoryProject): unknown[] => { const mission = computer.missions.row(TALK); return [title(project, 18), (project.documents.get('chain/K2') as JsonObject | undefined)?.name, mission?.deleted_at ? undefined : mission?.title] }
  const make = async (): Promise<void> => { const { onMac } = atlas; onMac.set('spec/18', spec(18, 'Eighteen')); onMac.set('chain/K2', chain('K2', 'Second', [18])); onMac.said.add(TALK, 'Hello'); await settle(mac, pc) }
  const change = async (): Promise<void> => {
    const { onMac } = atlas
    onMac.edit(18, ({ record }) => { record.title = 'Eighteen, better' }); onMac.set('chain/K2', { ...onMac.documents.get('chain/K2') as JsonObject, name: 'Second, better' }); mac.missions.set(TALK, { title: 'Better' })
    await settle(mac, pc)
  }
  const remove = async (): Promise<void> => { const { onMac } = atlas; onMac.set('chain/K2', null); onMac.set('spec/18', null); missionDeletedForGood(mac.db, TALK); deleteAgentConversation(mac.db, TALK); await mac.cloud.sync() }
  const GONE = [undefined, undefined, undefined]

  it.each([['before it was there', false], ['before it was changed', true]])('does not come back from a computer that had not heard of it (a copy from %s)', async (_, wasThere) => {
    const before = copyOf()
    await make(); const made = copyOf(); await change(); await remove()
    goBackTo(wasThere ? made : before); await settle(pc, mac)
    expect([there(mac, atlas.onMac), there(pc, atlas.onPc), differences(atlas.onMac, atlas.onPc)]).toEqual([GONE, GONE, []])
    expect([mac, pc].map(computer => [inStep(computer), computer.cloud.view().conflicts, news(computer)])).toEqual([[SYNCED, [], []], [SYNCED, [], []]])
  })
  it.each([['before it was there', false], ['before it was changed', true]])('nor when that one sends it just before the deletion goes again (a copy from %s)', async (_, wasThere) => {
    const before = copyOf()
    await make(); const made = copyOf(); await change(); await remove()
    goBackTo(wasThere ? made : before)
    let sent = 0
    mac.before = async request => { if (/^POST .*changes/.test(request) && !sent++) await pc.cloud.sync() }
    await mac.cloud.sync()
    expect([sent > 1, there(mac, atlas.onMac)]).toEqual([true, GONE])
    await settle(pc, mac)
    expect([there(mac, atlas.onMac), there(pc, atlas.onPc), mac.cloud.view().conflicts, pc.cloud.view().conflicts]).toEqual([GONE, GONE, [], []])
  })
  it.each([['has it open', false], ['had left the project', true]])('nor when that one is closed after finding out that the server went back, and %s', async (_, isClosed) => {
    const before = copyOf()
    await make(); if (isClosed) await pc.cloud.leave(atlas.cloudId)
    await remove()
    goBackTo(before); server.failNext('before', { path: /POST .*changes/ }); await pc.cloud.sync(); pc.restart()
    await mac.cloud.sync(); await settle(pc, mac)
    // Its own copy is of the project that it goes on with.
    expect([there(mac, atlas.onMac), there(pc, atlas.onPc)]).toEqual([GONE, isClosed ? ['Eighteen', 'Second', expect.any(String)] : GONE])
  })
  it('stays where somebody changed it without having heard', async () => {
    const before = copyOf()
    await make(); await remove()
    atlas.onPc.edit(18, ({ record }) => { record.title = 'Of the PC' }); goBackTo(before); await settle(pc, mac)
    expect([title(atlas.onMac, 18), title(atlas.onPc, 18)]).toEqual(['Of the PC', 'Of the PC'])
  })
})

describe('something that was changed', () => {
  it.each([['open there', false], ['closed there', true]])('is not told as a conflict because another computer still had it as it was (%s)', async (_, isClosed) => {
    const { onMac, onPc, cloudId } = atlas, TALK = idOf('talk'), before = copyOf()
    onMac.set('spec/18', spec(18, 'Eighteen')); onMac.set('chain/K2', chain('K2', 'Second', [18])); onMac.set('rules', { of: 'the Mac' }); onMac.said.add(TALK, 'Hello'); await settle(mac, pc)
    if (isClosed) await pc.cloud.leave(cloudId)
    onMac.edit(18, ({ record }) => { record.title = 'Eighteen, better' }); onMac.set('chain/K2', { ...onMac.documents.get('chain/K2') as JsonObject, name: 'Second, better' }); onMac.set('rules', { of: 'the Mac', and: 'better' })
    mac.missions.set(TALK, { title: 'Better' }); await mac.cloud.sync()
    goBackTo(before); await settle(pc, mac)
    const says = (project: MemoryProject): unknown[] => [title(project, 18), (project.documents.get('chain/K2') as JsonObject).name, project.documents.get('rules')]
    expect([says(onMac), mac.missions.row(TALK)!.title]).toEqual([['Eighteen, better', 'Second, better', { of: 'the Mac', and: 'better' }], 'Better'])
    if (!isClosed) expect([says(onPc), pc.missions.row(TALK)!.title]).toEqual([says(onMac), 'Better'])
    expect([mac, pc].map(computer => [inStep(computer), computer.cloud.view().conflicts, news(computer)])).toEqual([[SYNCED, [], []], [SYNCED, [], []]])
  })
  it('stays on its computer when the project is no longer shared from there', async () => {
    const { onMac, onPc, cloudId } = atlas, before = copyOf()
    onMac.set('spec/18', spec(18, 'Eighteen')); await settle(mac, pc)
    await pc.cloud.leave(cloudId); onPc.edit(18, ({ record }) => { record.title = 'Of the PC' }); onPc.set('chain/K1', null)
    goBackTo(before); await settle(pc, mac)
    expect([title(onMac, 18), onMac.documents.has('chain/K1'), title(onPc, 18), onPc.documents.has('chain/K1')]).toEqual(['Eighteen', true, 'Of the PC', false])
  })
})

it('a profile that was deleted, and that the server has again, takes nothing from anybody nor puts anything in the projects', async () => {
  const { onMac, onPc } = atlas, before = copyOf(), all = [onMac, onPc].map(project => [...project.documents.keys()].sort())
  await pc.cloud.deleteProfile(atlas.profile); await settle(pc)
  goBackTo(before); await settle(mac, pc)
  onMac.edit(15, ({ record }) => { record.title = 'Of the Mac' }); await settle(mac, pc)
  expect([[onMac, onPc].map(project => [...project.documents.keys()].sort()), title(onPc, 15), pc.cloud.view().projects.map(({ projectId }) => projectId)]).toEqual([all, 'Fifteen', [null]])
})
