/** Deleting the whole account from a computer: the cloud forgets everything, each computer keeps what it had, and nothing that only the cloud had is lost in silence. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { bindMissionHomes } from '../../agents/runtime/mission-home'
import { build, code, moveChain, plain, settle, spec, state, title, told, twoComputers, type Atlas } from '../__fixtures__/atlas'
import { letIn, testComputer, type TestComputer } from '../__fixtures__/computers'
import { ALL_FEATURES, startFakeCloud, type FakeCloud } from '../__fixtures__/fake-cloud'
import { phone } from '../__fixtures__/phones'
import type { JsonObject, OrderRequest } from '../domain/contract'
import { refusalOf } from './refusal'

const M = '11111111-1111-4111-8111-111111111111', DELETE = 'DELETE /v1/account'
let server: FakeCloud, atlas: Atlas, mac: TestComputer, pc: TestComputer
beforeEach(async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined); vi.spyOn(console, 'error').mockImplementation(() => undefined)
  server = startFakeCloud({ features: [...ALL_FEATURES] }); atlas = await twoComputers(server); ({ mac, pc } = atlas)
  server.requests.length = 0
})
afterEach(() => { for (const { cloud } of [mac, pc]) void cloud.stop(); vi.restoreAllMocks(); bindMissionHomes(null) })

const refusal = (work: Promise<unknown>): Promise<unknown> => work.then(() => 'ok', error => { const { code: why, details } = refusalOf(error) ?? { code: String(error) }; return details ? [why, ...details] : why })
const remove = (of = mac, { name = 'ana', without }: { name?: string; without?: string[] } = {}): Promise<unknown> => refusal(of.cloud.deleteAccount(name, without))
/** How many of each thing the cloud has. */
const kept = (): number[] => [server.data.accounts, server.data.devices, server.data.profiles, server.data.recovery, server.data.orders].map(({ size }) => size)
const NOTHING = [0, 0, 0, 0, 0]
const times = (): number => server.requests.filter(request => request === DELETE).length
const who = ({ cloud, identity }: TestComputer): unknown[] => [cloud.view().session, cloud.view().signInError, identity.read() === null]
const idOf = ({ identity }: TestComputer): string => identity.read()!.device.id

describe('deleting the account', () => {
  it('leaves nothing in the cloud, and everything on each computer, which goes on with it as its own', async () => {
    const { onMac, onPc, pcProject } = atlas, there = pc.cloud.ownership(pcProject), here = mac.cloud.ownership('atlas')
    onPc.said.add(M, 'Hello'); await mac.cloud.recoveryKept(await mac.cloud.createRecovery()); await phone(server)
    await here.claim({ spec: 15 }); build(onMac, 15); await there.claim({ chain: 'K1' }); build(onPc, 16); await settle(mac, pc)
    const before = [title(onMac, 15), title(onMac, 16), plain(onPc)]
    expect([mac, pc].map(({ cloud }) => cloud.view().account)).toEqual([{ name: 'ana', canDelete: true }, { name: 'ana', canDelete: true }])
    expect(await remove()).toBe('ok')
    expect([kept(), who(mac), mac.cloud.view().projects]).toEqual([NOTHING, ['out', undefined, true], []])
    // What it was building is its own, and what the other one was building stops here until the person starts it.
    expect([here.builds({ spec: 15 }), state(onMac, 15), state(onMac, 16), JSON.stringify(onMac.spec(16)!.record), await code(here.claim({ spec: 17 }))]).toEqual([true, 'building', 'stopped', expect.stringContaining('PC'), 'ok'])
    // The other one learns of it when it asks. It says so, and keeps its keys as when it is removed.
    await pc.cloud.sync()
    expect([who(pc), there.builds({ spec: 16 }), await code(there.confirm({ spec: 16 })), pc.lost, mac.lost]).toEqual([['out', 'signed_out', false], true, 'ok', [], []])
    expect([title(onMac, 15), title(onMac, 16), plain(onPc), onMac.said.texts(M), onPc.said.texts(M)]).toEqual([...before, ['Hello'], ['Hello']])
    // Nobody asks for anything any more.
    server.requests.length = 0
    await settle(mac, pc); mac.restart(); await settle(mac)
    expect([server.requests, who(mac)]).toEqual([[], ['out', undefined, true]])
  })
  it('lets the same person begin again, with all that each computer has', async () => {
    const { onMac, onPc } = atlas
    await remove(); await pc.cloud.sync()
    await mac.signIn()
    expect([mac.cloud.view().session, mac.cloud.view().profiles, mac.cloud.view().projects]).toEqual(['in', [], []])
    await mac.cloud.share('atlas', await mac.cloud.createProfile('Again'))
    await pc.signIn(); await letIn(mac, pc); await settle(pc, mac)
    expect(pc.cloud.view().projects).toMatchObject([{ name: 'atlas', projectId: null }])
    onMac.edit(15, document => { document.record.title = 'Fifteen, again' }); await settle(mac, pc)
    expect([title(onMac, 15), title(onPc, 15)]).toEqual(['Fifteen, again', 'Fifteen'])
  })
  it('leaves the missions of the other computers here, for the person to go on with them', async () => {
    const { onMac, onPc } = atlas, N = '22222222-2222-4222-8222-222222222222'
    onPc.said.add(M, 'From the PC'); onMac.said.add(N, 'From the Mac'); await settle(pc, mac)
    expect([onMac.said.homeOf(M), onPc.said.homeOf(N)]).toEqual(['PC', 'Mac'])
    expect([await remove(), onMac.said.homeOf(M), mac.missionNews]).toEqual(['ok', null, [`taken ${M}`]])
    // The other one only hears that it is not in the account any more. It may be let in again, so it waits for the person to say it.
    await pc.cloud.sync()
    expect([who(pc)[1], pc.cloud.view().putOut, onPc.said.homeOf(N), told(pc, N)]).toEqual(['signed_out', true, 'Mac', []])
    pc.restart(); await pc.cloud.sync()
    expect([await code(pc.cloud.continueMission(N)), onPc.said.homeOf(N), onPc.said.texts(N), pc.missionNews]).toEqual(['ok', null, ['From the Mac'], [`taken ${N}`]])
  })
  it('a mission gone on with on a computer that was only removed is of that one if it comes back, with what both said', async () => {
    const { onMac, onPc } = atlas
    onMac.said.add(M, 'From the Mac'); await settle(mac, pc)
    await mac.cloud.removeComputer(idOf(pc)); await pc.cloud.sync()
    await pc.cloud.continueMission(M); onPc.said.say(M, 'Later, from the PC'); onMac.said.say(M, 'Later, from the Mac')
    await pc.signIn(); await letIn(mac, pc); await settle(mac, pc)
    expect([onPc.said.homeOf(M), onMac.said.homeOf(M), onPc.said.texts(M).sort(), onMac.said.texts(M).sort()]).toEqual([null, 'PC', ...Array(2).fill(['From the Mac', 'Later, from the Mac', 'Later, from the PC'])])
  })
  it('stops a chain that another computer was moving, with its name', async () => {
    const { onMac, onPc, pcProject } = atlas
    await pc.cloud.ownership(pcProject).claim({ chain: 'K1' }); moveChain(onPc, 'K1', { state: 'running' }); build(onPc, 16); await settle(pc, mac)
    const chain = (): JsonObject => onMac.documents.get('chain/K1') as JsonObject
    expect([chain().state, state(onMac, 16)]).toEqual(['running', 'building'])
    expect([await remove(), chain().state, JSON.stringify(chain()), state(onMac, 16)]).toEqual(['ok', 'held', expect.stringContaining('PC'), 'stopped'])
  })
  it('asks for the name of the person, as they write it', async () => {
    expect([await remove(mac, { name: 'eva' }), await remove(mac, { name: '' }), times(), kept()[0]]).toEqual(['name_differs', 'name_differs', 0, 1])
    expect(await remove(mac, { name: ' @Ana ' })).toBe('ok')
  })
  it('is for who is in, where the cloud knows how to', async () => {
    const third = testComputer('Mini', server)
    expect(await remove(third)).toBe('signed_out')
    await third.signIn()
    expect([await remove(third), third.cloud.view().account]).toEqual(['waiting', { name: 'ana' }])
    server.features = ALL_FEATURES.filter(feature => feature !== 'account'); await mac.cloud.sync(); mac.clock += 61_000; await mac.cloud.sync()
    expect([await remove(), mac.cloud.view().account, times(), kept()[0]]).toEqual(['account_unsupported', { name: 'ana' }, 0, 1])
    await third.cloud.stop()
  })
  it('asked for twice at once, it is once', async () => {
    expect([await Promise.all([remove(), remove()]), times()]).toEqual([['ok', 'ok'], 1])
  })
})

describe('what only the cloud has', () => {
  it('is brought before it goes, also what is published while that is being done', async () => {
    const { onMac, onPc } = atlas
    onPc.edit(15, document => { document.record.title = 'Fifteen, from the PC' }); await pc.cloud.sync()
    onPc.edit(16, document => { document.record.title = 'Sixteen, from the PC' })
    let asked = 0
    mac.before = async request => { if (request === 'GET /v1/me' && !asked++) await pc.cloud.sync() }
    expect([await remove(), title(onMac, 15), title(onMac, 16), kept()]).toEqual(['ok', 'Fifteen, from the PC', 'Sixteen, from the PC', NOTHING])
  })
  it('without a connection nothing is deleted, and everything goes on when it is back', async () => {
    const { onMac, onPc } = atlas
    onPc.edit(15, document => { document.record.title = 'Fifteen, from the PC' }); await pc.cloud.sync()
    server.offline = true
    expect([await remove(), who(mac)]).toEqual(['offline', ['in', undefined, false]])
    server.offline = false
    expect(kept()[0]).toBe(1)
    await settle(mac, pc)
    expect([title(onMac, 15), mac.cloud.view().profiles[0]!.sync.state]).toEqual(['Fifteen, from the PC', 'synced'])
  })
  it('is told by its name when it cannot come, and nothing is deleted until the person knows', async () => {
    const { profile, onMac, onPc } = atlas
    pc.addProject('web'); pc.addProject('blog'); await pc.cloud.share('web', profile); await pc.cloud.share('blog', profile)
    expect([await remove(), await remove(mac, { without: ['web'] }), times(), kept()[0], who(mac)[0]]).toEqual([['not_all_here', 'blog', 'web'], ['not_all_here', 'blog', 'web'], 0, 1, 'in'])
    // Nothing was stopped meanwhile.
    onPc.edit(15, document => { document.record.title = 'Still in step' }); await settle(pc, mac)
    expect(title(onMac, 15)).toBe('Still in step')
    expect([await remove(mac, { without: ['web', 'blog'] }), kept()]).toEqual(['ok', NOTHING])
  })
  it('is also what the files could not take, what waits for the person to choose, and what does not open', async () => {
    const { onMac, onPc, profile } = atlas, write = onPc.write.bind(onPc)
    onMac.edit(15, document => { document.card.priority = 'high' }); onPc.edit(15, document => { document.card.priority = 'low' })
    await settle(mac, pc)
    expect([pc.cloud.view().conflicts.length, await remove(pc)]).toEqual([1, ['not_all_here', 'atlas']])
    await pc.cloud.resolve(pc.cloud.view().conflicts[0]!.id, 'in-force')
    onPc.write = (local, ...rest) => { if (local === 'spec/16') throw new Error('the disk is full'); write(local, ...rest) }
    onMac.edit(16, document => { document.record.title = 'Sixteen, from the Mac' }); await mac.cloud.sync()
    expect(await remove(pc)).toEqual(['not_all_here', 'atlas'])
    onPc.write = write; pc.clock += 61_000; await settle(pc, mac)
    onMac.edit(17, document => { document.record.title = 'Seventeen, from the Mac' }); await mac.cloud.sync()
    ;[...server.data.profiles.get(profile)!.records.values()].sort((a, b) => b.seq - a.seq)[0]!.body = Buffer.from('nothing').toString('base64')
    expect(await remove(pc)).toEqual(['not_all_here', 'Personal'])
    expect([times(), kept()[0]]).toEqual([0, 1])
  })
  it('is also a project whose files are lost here, are from before or cannot be read', async () => {
    const { onMac, cloudId } = atlas, whole = onMac.documents.size, all = onMac.read.bind(onMac)
    onMac.documents.clear(); onMac.boardRevision = 0
    expect([await remove(), kept()[0]]).toEqual([['not_all_here', 'atlas'], 1])
    // What the cloud has brings it back.
    await mac.cloud.leave(cloudId); await mac.cloud.open(cloudId, { projectId: 'atlas' })
    expect([onMac.documents.size, title(onMac, 15)]).toEqual([whole, 'Fifteen'])
    onMac.read = () => { throw new Error('the folder is not there') }
    expect([await remove(), kept()[0]]).toEqual([['not_all_here', 'atlas'], 1])
    onMac.read = all
    expect([await remove(), kept()]).toEqual(['ok', NOTHING])
  })
  it('a change that waits for the person goes on waiting, on whatever computer it is', async () => {
    const { onMac, onPc } = atlas
    onMac.edit(15, document => { document.card.priority = 'high' }); onPc.edit(15, document => { document.card.priority = 'low' })
    await settle(mac, pc)
    expect(await remove()).toBe('ok')
    pc.restart(); await pc.cloud.sync()
    const [conflict, ...others] = pc.cloud.view().conflicts
    expect([who(pc)[0], conflict?.other, others]).toEqual(['out', 'low', []])
    await pc.cloud.resolve(conflict!.id, 'other')
    expect([onPc.spec(15)!.card.priority, pc.cloud.view().conflicts]).toEqual(['low', []])
  })
  it('waits for one project that is being opened, and what is asked to be opened meanwhile waits for it', async () => {
    const { profile } = atlas
    const cloudId = (mac.addProject('web'), await mac.cloud.share('web', profile)); mac.projects.get('web')!.set('settings', { budgets: { day: 7 } }); await settle(mac, pc)
    const { promise, resolve } = Promise.withResolvers<void>()
    pc.cloning = () => promise
    const opening = pc.cloud.open(cloudId, { destination: '/PC/web' })
    expect([await remove(pc), await remove(pc, { without: ['web'] }), kept()[0]]).toEqual(['opening', 'opening', 1])
    resolve(); await opening
    mac.addProject('blog'); const other = await mac.cloud.share('blog', profile); await pc.cloud.sync(); pc.cloning = null
    const going = remove(pc, { without: ['blog'] })
    expect([await code(pc.cloud.open(other, { destination: '/PC/blog' })), await going, kept(), pc.clones.length]).toEqual(['signed_out', 'ok', NOTHING, 2])
  })
  it('one that was being opened on another computer enters with what that one knew of it', async () => {
    const { profile } = atlas, web = mac.addProject('web')
    web.set('spec/1', spec(1, 'One')); const cloudId = await mac.cloud.share('web', profile); await settle(mac, pc)
    pc.cloning = async () => { await mac.cloud.deleteAccount('ana') }
    const here = await pc.cloud.open(cloudId, { destination: '/PC/web' })
    await pc.cloud.sync()
    expect([kept(), who(pc)[0], title(pc.projects.get(here)!, 1)]).toEqual([NOTHING, 'out', 'One'])
  })
  it('waits for a whole profile that is being opened', async () => {
    const { profile } = atlas
    mac.addProject('web'); await mac.cloud.share('web', profile); await pc.cloud.sync()
    const { promise, resolve } = Promise.withResolvers<void>()
    pc.cloning = () => promise
    pc.cloud.openProfile(profile, '/PC/code')
    expect([await remove(pc), kept()[0]]).toEqual(['opening', 1])
    resolve(); await vi.waitFor(() => expect(pc.cloud.view().opening?.running ?? false).toBe(false))
    expect([await remove(pc), kept()]).toEqual(['ok', NOTHING])
  })
})

describe('an answer that is lost', () => {
  it('is asked for again, and that nobody is known says that it was done', async () => {
    server.failNext('after', { path: /account/ })
    expect([await remove(), times(), kept(), who(mac)]).toEqual(['ok', 2, NOTHING, ['out', undefined, true]])
  })
  it.each(['later', 'opened again'])('twice, it is known at the next round: %s', async when => {
    atlas.onPc.said.add(M, 'From the PC'); await settle(pc, mac)
    server.failNext('after', { path: /account/ }); server.failNext('before', { path: /account/ })
    expect([await remove(), who(mac), kept()]).toEqual(['maybe_deleted', ['in', undefined, false], NOTHING])
    if (when === 'opened again') mac.restart()
    await mac.cloud.sync()
    expect(who(mac)).toEqual(['out', 'signed_out', true])
    // And what follows from it, too.
    expect(atlas.onMac.said.homeOf(M)).toBeNull()
  })
  it('twice, and asked for by the person once more, is said to be done', async () => {
    server.failNext('after', { path: /account/ }); server.failNext('before', { path: /account/ })
    expect([await remove(), await remove(), times(), kept(), who(mac)[0]]).toEqual(['maybe_deleted', 'ok', 2, NOTHING, 'out'])
  })
  it('twice, with a sign-out that was not done either, lets go of what the others had once it is known', async () => {
    const { onMac, onPc, pcProject } = atlas
    onPc.said.add(M, 'From the PC'); await pc.cloud.ownership(pcProject).claim({ spec: 15 }); build(onPc, 15); await settle(pc, mac)
    server.failNext('after', { path: /account/ }); server.failNext('before', { path: /account/ })
    expect(await remove()).toBe('maybe_deleted')
    server.failNext('before', { times: 50 })
    expect([await refusal(mac.cloud.signOut(false)), who(mac)[0], onMac.said.homeOf(M)]).toEqual(['offline', 'in', 'PC'])
    server.mend(); mac.restart(); await mac.cloud.sync()
    expect([who(mac)[0], onMac.said.homeOf(M), state(onMac, 15), JSON.stringify(onMac.spec(15)!.record)]).toEqual(['out', null, 'stopped', expect.stringContaining('PC')])
  })
  it('of something that never got there leaves everything as it was, and nobody asks for it again by itself', async () => {
    server.failNext('before', { path: /account/, times: 2 })
    expect([await remove(), times()]).toEqual(['maybe_deleted', 2])
    mac.restart(); await settle(mac, pc)
    expect([who(mac), who(pc), kept()[0], times()]).toEqual([['in', undefined, false], ['in', undefined, false], 1, 2])
    // By now it says something else: another computer removed this one.
    await pc.cloud.removeComputer(idOf(mac)); await mac.cloud.sync()
    expect(who(mac)).toEqual(['out', 'signed_out', false])
  })
  it('of something that never got there, and removed by another computer before asking, says that it may be either', async () => {
    server.failNext('before', { path: /account/, times: 2 })
    expect(await remove()).toBe('maybe_deleted')
    await pc.cloud.removeComputer(idOf(mac)); await mac.cloud.sync()
    expect([who(mac), kept()[0]]).toEqual([['out', 'signed_out', true], 1])
  })
  it('is not taken for one when another computer removed this one a moment before', async () => {
    mac.before = async request => { if (request === DELETE) { mac.before = null; await pc.cloud.removeComputer(idOf(mac)) } }
    expect([await remove(), who(mac), kept()[0]]).toEqual(['signed_out', ['out', 'signed_out', false], 1])
  })
  it('a clear no leaves everything as it was', async () => {
    server.failNext('broken', { path: /account/ })
    expect([await remove(), who(mac), kept()[0]]).toEqual(['server', ['in', undefined, false], 1])
    server.failNext('slow', { path: /account/, retryInMs: 30_000 })
    expect([await remove(), await remove(), times(), who(mac), kept()[0]]).toEqual(['slow_down', 'slow_down', 2, ['in', undefined, false], 1])
    mac.clock += 31_000
    expect([await remove(), kept()]).toEqual(['ok', NOTHING])
  })
  it('no moment for it is not one that was lost, and after one that was it says nothing of it', async () => {
    server.failNext('slow', { path: /account/ })
    expect([await remove(), mac.identity.read()!.deleting]).toEqual(['slow_down', undefined])
    mac.clock += 31_000
    server.failNext('after', { path: /account/ }); server.failNext('slow', { path: /account/ })
    expect([await remove(), mac.identity.read()!.deleting, kept()]).toEqual(['maybe_deleted', true, NOTHING])
    mac.clock += 31_000; await mac.cloud.sync()
    expect(who(mac)).toEqual(['out', 'signed_out', true])
  })
})

describe('what is in hand', () => {
  it('ends first, and nothing more that another computer asks for is begun', async () => {
    const { onPc, pcProject } = atlas, { promise, resolve } = Promise.withResolvers<void>(), ask = (spec: number): Promise<unknown> => mac.cloud.orders.send({ to: idOf(pc), projectId: 'atlas', kind: 'spec.start', item: `spec/${spec}` } as OrderRequest)
    pc.clock = -1_000; pc.cloud.orders.accept(idOf(mac), true); pc.clock = 0
    pc.host.answer = async () => { await promise; await pc.cloud.ownership(pcProject).claim({ spec: 15 }); build(onPc, 15); return { status: 200 } }
    await ask(15); await pc.cloud.sync(); await vi.waitFor(() => expect(pc.host.calls).toHaveLength(1))
    const going = remove(pc)
    await ask(17); await mac.cloud.sync(); void pc.cloud.sync()
    await new Promise(done => setTimeout(done, 20))
    expect([times(), kept()[0]]).toEqual([0, 1])
    resolve()
    expect([await going, kept(), pc.host.calls.length, state(onPc, 15), state(onPc, 17), pc.cloud.ownership(pcProject).builds({ spec: 15 })]).toEqual(['ok', NOTHING, 1, 'building', 'saved', true])
  })
  it('a round of this computer or of another one does not break it, and it is over for both', async () => {
    const { onMac, onPc } = atlas
    onMac.edit(15, document => { document.record.title = 'Fifteen, from the Mac' }); onPc.edit(16, document => { document.record.title = 'Sixteen, from the PC' })
    const rounds = [mac.cloud.sync(), pc.cloud.sync()], going = remove()
    await Promise.all([...rounds, going, mac.cloud.sync(), pc.cloud.sync()]); await settle(mac, pc)
    expect([await going, kept(), who(mac)[0], who(pc)[0], title(onMac, 15), title(onPc, 16)]).toEqual(['ok', NOTHING, 'out', 'out', 'Fifteen, from the Mac', 'Sixteen, from the PC'])
  })
  it('something else that was asked for a moment before does not make it forget what the others had', async () => {
    const { onMac, onPc } = atlas, { promise, resolve } = Promise.withResolvers<void>()
    onPc.said.add(M, 'From the PC'); await settle(pc, mac)
    let renaming: Promise<unknown> | undefined
    mac.before = async request => {
      // The last thing that is asked before deleting it is what the others have.
      if (/changes/.test(request) && !renaming) renaming = refusal(mac.cloud.renameComputer(idOf(mac), 'Another name'))
      if (request.startsWith('PATCH')) await promise
    }
    const going = remove()
    await new Promise(done => setTimeout(done, 30)); resolve()
    expect([await going, await renaming, kept(), onMac.said.homeOf(M)]).toEqual(['ok', 'ok', NOTHING, null])
  })
  it('a build that is starting is told, and can be started again as one of this computer', async () => {
    const here = mac.cloud.ownership('atlas')
    mac.before = async request => { if (/acquire$/.test(request)) { mac.before = null; await pc.cloud.deleteAccount('ana') } }
    expect([await code(here.claim({ spec: 15 })), kept()]).toEqual(['cloud-not-ready', NOTHING])
    await mac.cloud.sync()
    expect([who(mac)[0], await code(here.claim({ spec: 15 }))]).toEqual(['out', 'ok'])
  })
})
