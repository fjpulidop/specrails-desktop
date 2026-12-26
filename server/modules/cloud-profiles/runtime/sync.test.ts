/** The engine, by its rules: a turn for each thing, one failure of one thing, and nothing that disappears without being told. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { another, build, chain, code, differences, finish, moveChain, settle, spec, state, title, twoComputers, type Atlas } from '../__fixtures__/atlas'
import { FAKE_LIMITS, startFakeCloud, type FakeCloud } from '../__fixtures__/fake-cloud'
import { letIn, type TestComputer } from '../__fixtures__/computers'
import { LIMITS, type Json, type JsonObject } from '../domain/contract'

let server: FakeCloud, atlas: Atlas, mac: TestComputer, pc: TestComputer
beforeEach(async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined); vi.spyOn(console, 'error').mockImplementation(() => undefined)
  server = startFakeCloud(); atlas = await twoComputers(server); ({ mac, pc } = atlas)
})
const onServer = (): string[] => [...server.data.profiles.get(atlas.profile)!.claims.values()].flatMap(({ device }) => device ? [server.data.devices.get(device)!.name] : []).sort()
const status = (computer: TestComputer): { state: string; pending: number; problem?: { code: string; detail?: string } } => computer.cloud.view().profiles[0]!.sync
const told = (computer: TestComputer): Array<[string, string, Json]> => computer.cloud.view().conflicts.map(({ about, path, other }): [string, string, Json] => [about.key ?? about.kind, path.join('/'), other]).sort()
const here = () => mac.cloud.ownership('atlas'), there = () => pc.cloud.ownership(atlas.pcProject)
const goBackTo = (copy: FakeCloud['data']): void => { Object.assign(server.data, structuredClone(copy)) }
/** The Mac launches K1 and builds its first Spec. */
async function launched(): Promise<void> { await here().claim({ chain: 'K1' }); moveChain(atlas.onMac, 'K1', { state: 'running' }); build(atlas.onMac, 16); await settle(mac, pc) }

describe('a turn for each thing', () => {
  it('a chain is launched with the turn of every Spec it still has to build, or with none', async () => {
    const { onMac, onPc } = atlas
    await there().claim({ spec: 17 })
    await expect(here().claim({ chain: 'K1' })).rejects.toMatchObject({ code: 'built-elsewhere', details: ['PC', '17'] })
    expect([onServer(), here().builds({ chain: 'K1' }), here().builds({ spec: 16 })]).toEqual([['PC'], false, false])
    build(onPc, 17); await settle(pc, mac)
    // The chain that somebody is building a Spec of can only be moved there.
    await expect(here().claim({ chain: 'K1' })).rejects.toMatchObject({ code: 'built-elsewhere', details: ['PC'] })
    finish(onPc, 17); await settle(pc, mac)
    await launched()
    expect([there().elsewhere({ chain: 'K1' }), there().elsewhere({ spec: 16 }), there().elsewhere({ spec: 17 }), there().elsewhere({ spec: 15 }), onMac.checkouts.has('spec/16')]).toEqual(['Mac', 'Mac', null, null, true])
  })
  it('its next Spec goes on without a connection; anything else waits for one', async () => {
    await launched()
    server.offline = true
    finish(atlas.onMac, 16)
    expect([await code(here().claim({ spec: 17 })), await code(here().claim({ spec: 15 }))]).toEqual(['ok', 'cloud-offline'])
  })
  it('a Spec added to a chain that runs gets its turn in the next round, unless somebody is building it', async () => {
    await launched()
    moveChain(atlas.onMac, 'K1', { specs: [16, 17, 15] }); await settle(mac, pc)
    expect([there().elsewhere({ spec: 15 }), await code(there().claim({ spec: 15 }))]).toEqual(['Mac', 'built-elsewhere'])
    atlas.onPc.set('spec/18', spec(18, 'Eighteen')); await settle(pc, mac)
    await there().claim({ spec: 18 }); build(atlas.onPc, 18); await settle(pc, mac)
    moveChain(atlas.onMac, 'K1', { specs: [16, 17, 15, 18] }); await settle(mac, pc)
    expect([here().elsewhere({ spec: 18 }), await code(here().claim({ spec: 18 })), there().builds({ spec: 18 }), pc.lost]).toEqual(['PC', 'built-elsewhere', true, []])
  })
  it('two starts at once do not end each other, and what is never started is given back', async () => {
    const [one, other] = await Promise.all([here().claim({ spec: 15 }), here().claim({ spec: 15 })])
    mac.clock += 3_600_000
    one.abandon(); await settle(mac, pc)
    expect(there().elsewhere({ spec: 15 })).toBe('Mac')
    other.abandon(); await settle(mac, pc)
    expect([there().elsewhere({ spec: 15 }), onServer()]).toEqual([null, []])
    // What it was started for is over already: the turn is still there when whoever asked is told that it has it.
    finish(atlas.onMac, 15); const late = await here().claim({ spec: 15 })
    expect(onServer()).toEqual(['Mac'])
    late.abandon(); await settle(mac, pc)
    // Closed in between: that start died.
    await here().claim({ spec: 15 }); mac.restart(); await settle(mac, pc)
    expect(onServer()).toEqual([])
  })
  it('a start that is taken back before any round saw it under way gives its turn back, of a Spec and of a chain', async () => {
    await here().claim({ spec: 15 }); build(atlas.onMac, 15)
    const spec = await here().claim({ spec: 15 })
    build(atlas.onMac, 15, 'saved'); spec.abandon(); await settle(mac, pc)
    expect([there().elsewhere({ spec: 15 }), onServer()]).toEqual([null, []])
    await here().claim({ chain: 'K1' }); moveChain(atlas.onMac, 'K1', { state: 'running' })
    const plan = await here().claim({ chain: 'K1' })
    moveChain(atlas.onMac, 'K1', { state: 'draft' }); plan.abandon(); await settle(mac, pc)
    expect([there().elsewhere({ chain: 'K1' }), onServer()]).toEqual([null, []])
  })
  it('a turn that is being given back is not counted on until there is an answer', async () => {
    const { abandon } = await here().claim({ spec: 15 })
    abandon()
    server.failNext('after', { path: /release/ }); await mac.cloud.sync()
    // The server gave it back, and nobody here knows yet.
    server.offline = true
    expect([here().builds({ spec: 15 }), await code(here().claim({ spec: 15 }))]).toEqual([false, 'cloud-offline'])
  })
  it('the turn of a chain that never got to the cloud does not stay taken', async () => {
    atlas.onMac.set('chain/K1', null); await settle(mac, pc)
    server.limits.profileRecords = server.data.profiles.get(atlas.profile)!.records.size
    atlas.onPc.set('chain/K2', chain('K2', 'Of the PC', [15])); await there().claim({ spec: 15 }); build(atlas.onPc, 15); await settle(pc, mac)
    expect([onServer(), status(pc).problem]).toEqual([['PC', 'PC'], { code: 'full', detail: 'atlas K2' }])
    // Another computer's own, with that number, waits for it, and nothing else does.
    server.limits.profileRecords = FAKE_LIMITS.profileRecords
    atlas.onMac.set('chain/K2', chain('K2', 'Of the Mac', [])); atlas.onMac.edit(16, document => { document.record.title = 'It goes' }); await mac.cloud.sync()
    expect(status(mac)).toMatchObject({ pending: 1 }); expect(status(mac).problem).toBeUndefined()
    atlas.onPc.set('chain/K2', null); await settle(pc, mac)
    expect([onServer(), title(atlas.onPc, 16), (atlas.onPc.documents.get('chain/K2') as JsonObject).name]).toEqual([['PC'], 'It goes', 'Of the Mac'])
  })
  it('what it holds is its own after signing in again, and is taken back under who it is now', async () => {
    const { onMac, onPc } = atlas, who = (): string => mac.identity.read()!.device.id, before = who()
    await here().claim({ spec: 15 }); build(onMac, 15); await settle(mac, pc)
    const real = server.fetch, asked: string[] = []
    server.fetch = (input, init) => { asked.push(String(input)); return real(input, init) }
    await mac.cloud.signOut(false); await mac.signIn(); await letIn(pc, mac); await settle(mac, pc)
    // Whatever it knew, it is all read again.
    expect(asked.some(url => /changes\?since=0\b/.test(url))).toBe(true)
    expect([who() === before, [...server.data.profiles.get(atlas.profile)!.claims.values()].map(({ device }) => device).filter(Boolean)]).toEqual([false, [who()]])
    expect([await code(here().confirm({ spec: 15 })), mac.lost, onMac.checkouts.size]).toEqual(['ok', [], 1])
    finish(onMac, 15); await settle(mac, pc)
    expect([onServer(), state(onPc, 15)]).toEqual([[], 'closed'])
  })
  it('is not given back while what was done with it cannot be published', async () => {
    const { onMac, onPc } = atlas
    await here().claim({ spec: 15 }); build(onMac, 15); await settle(mac, pc)
    finish(onMac, 15); onMac.edit(15, document => { document.card.notes = 'x'.repeat(LIMITS.recordBytes) }); await settle(mac, pc)
    expect([status(mac).problem, onServer(), state(onPc, 15), there().elsewhere({ spec: 15 })]).toEqual([{ code: 'too_large', detail: 'atlas #15' }, ['Mac'], 'building', 'Mac'])
    onMac.edit(15, document => { delete document.card.notes }); await settle(mac, pc)
    expect([status(mac).problem, onServer(), state(onPc, 15)]).toEqual([undefined, [], 'closed'])
  })
  it('what is delivered is watched by whoever sees it first, and what nobody has can be taken', async () => {
    const copy = structuredClone(server.data)
    await here().claim({ spec: 15 }); build(atlas.onMac, 15, 'delivered'); await here().claim({ spec: 16 }); build(atlas.onMac, 16); await settle(mac, pc)
    // The server forgets who had them, and the Mac is not there to say it.
    mac.cloud.stop(); goBackTo(copy); await settle(pc)
    expect([there().builds({ spec: 15 }), there().builds({ spec: 16 }), there().elsewhere({ spec: 16 })]).toEqual([true, false, null])
    // Its chain is of nobody either, and comes with it.
    await expect(pc.cloud.takeOver(atlas.pcProject, { spec: 16 })).rejects.toMatchObject({ code: 'more_comes', details: [], comes: [{ spec: 16, chain: { id: 'K1' } }] })
    await pc.cloud.takeOver(atlas.pcProject, { chain: 'K1' })
    expect([state(atlas.onPc, 15), state(atlas.onPc, 16), there().builds({ spec: 16 })]).toEqual(['delivered', 'stopped', true])
  })
})

describe('with a server that asks to be left alone', () => {
  const REST = 30_000
  it.each([
    ['starting', 'what there is', /GET .*changes/, () => here().claim({ spec: 16 })], ['starting', 'its turn', /acquire/, () => here().claim({ spec: 16 })],
    ['delivering', 'its turn', /GET .*claims/, () => here().confirm({ spec: 15 })],
    ['taking over', 'what there is', /GET .*changes/, () => pc.cloud.takeOver(atlas.pcProject, { spec: 15 })], ['taking over', 'its turn', /takeover/, () => pc.cloud.takeOver(atlas.pcProject, { spec: 15 })],
  ])('%s is to be tried again in a moment, when it is asked for %s, and then it is done', async (what, _, path, work) => {
    const asks = what === 'taking over' ? pc : mac
    await here().claim({ spec: 15 }); build(atlas.onMac, 15); await settle(mac, pc)
    server.failNext('slow', { path, retryInMs: REST })
    await expect(work()).rejects.toMatchObject({ name: 'OwnershipError', code: 'cloud-slow-down', message: 'Too much has been asked of Specrails Cloud in a short time. Try again in a moment.' })
    // The same while it lasts, without asking the server.
    server.requests.length = 0; asks.clock += REST - 5_000
    expect([await code(work()), server.requests, onServer(), pc.took]).toEqual(['cloud-slow-down', [], ['Mac'], []])
    asks.clock += 10_000
    expect(await code(work())).toBe('ok')
    if (what === 'taking over') expect([onServer(), pc.took]).toEqual([['PC'], [{ projectId: atlas.pcProject, item: { spec: 15 }, computer: 'Mac' }]])
  })
})

describe('taking over, and losing a turn', () => {
  it.each(['before', 'after'] as const)('is finished by the rounds when it is cut %s it gets to the server', async when => {
    const { onMac, onPc, pcProject } = atlas
    await here().claim({ spec: 15 }); build(onMac, 15); await settle(mac, pc)
    server.failNext(when, { path: /takeover/ })
    expect(await code(pc.cloud.takeOver(pcProject, { spec: 15 }))).toBe('cloud-offline')
    // Until it is known, nobody goes on.
    expect(there().builds({ spec: 15 })).toBe(false)
    pc.restart(); await settle(mac, pc)
    expect(differences(onMac, onPc)).toEqual([])
    expect([state(onPc, 15), there().builds({ spec: 15 }), here().builds({ spec: 15 }), mac.lost.length, onMac.checkouts.size]).toEqual(when === 'after' ? ['stopped', true, false, 1, 0] : ['building', false, true, 0, 1])
  })
  it.each(['launched', 'a draft'])('takes nothing with one Spec of a chain that is under way there, %s: the whole chain has to be asked for', async how => {
    const { onMac, onPc, pcProject } = atlas, comes = [{ spec: 16, title: 'Sixteen', chain: { id: 'K1', name: 'First steps' } }]
    if (how === 'launched') await launched(); else { await here().claim({ spec: 16 }); build(onMac, 16) }
    await here().claim({ spec: 15 }); build(onMac, 15)
    // Of the draft, the PC has heard nothing yet.
    await mac.cloud.sync()
    if (how === 'a draft') expect([there().elsewhere({ spec: 16 }), there().elsewhere({ chain: 'K1' })]).toEqual([null, null])
    await expect(pc.cloud.takeOver(pcProject, { spec: 16 })).rejects.toMatchObject({ code: 'more_comes', details: ['Mac'], comes })
    await settle(mac, pc)
    expect([mac.lost, pc.took, here().builds({ chain: 'K1' }), here().builds({ spec: 16 }), there().elsewhere({ chain: 'K1' }), state(onMac, 16)]).toEqual([[], [], true, true, 'Mac', 'building'])
    // Told of the chain, all of it comes, and nothing else of that computer.
    await pc.cloud.takeOver(pcProject, { chain: 'K1' }); await settle(mac, pc)
    expect([there().builds({ chain: 'K1' }), there().builds({ spec: 16 }), here().builds({ spec: 15 })]).toEqual([true, true, true])
    expect([pc.took.map(({ item }) => item)[0], mac.lost.map(({ item }) => item)[0], state(onMac, 16), state(onPc, 16)]).toEqual([{ chain: 'K1' }, { chain: 'K1' }, 'stopped', 'stopped'])
    if (how === 'launched') expect([there().builds({ spec: 17 }), (onMac.documents.get('chain/K1') as JsonObject).state]).toEqual([true, 'held'])
    // What is here already is not asked about: there is nothing to take.
    expect(await code(pc.cloud.takeOver(pcProject, { spec: 16 }))).toBe('ok')
  })
  it('is finished for each Spec of a chain, also when the chain goes away before', async () => {
    await launched()
    const { onPc, pcProject } = atlas, write = onPc.edit.bind(onPc)
    onPc.edit = () => { throw new Error('the disk is full') }
    expect(await code(pc.cloud.takeOver(pcProject, { chain: 'K1' }))).toBe('cloud-not-ready')
    onPc.edit = write; onPc.set('chain/K1', null); await settle(pc, mac)
    expect([state(onPc, 16), state(atlas.onMac, 16), there().builds({ spec: 16 }), onServer()]).toEqual(['stopped', 'stopped', true, ['PC']])
  })
  it('is put in order once what the other one published last is in the files', async () => {
    const { onMac, onPc } = atlas
    await here().claim({ spec: 15 }); build(onMac, 15); await settle(mac, pc)
    // Delivered while the PC asks for it, and the disk of the PC is full.
    pc.before = async request => { if (!/takeover/.test(request)) return; pc.before = null; onMac.edit(15, document => { document.record.state = 'delivered' }); await mac.cloud.sync(); onPc.crashAtWrite = 0 }
    expect([await code(pc.cloud.takeOver(atlas.pcProject, { spec: 15 })), pc.took]).toEqual(['cloud-not-ready', []])
    onPc.crashAtWrite = null; pc.clock += 61_000; await settle(pc, mac)
    expect([state(onPc, 15), state(onMac, 15), pc.took.length, told(pc), onServer()]).toEqual(['delivered', 'delivered', 1, [], ['PC']])
  })
  it('is known as soon as the server says it, before anything of it is brought', async () => {
    await here().claim({ spec: 15 }); build(atlas.onMac, 15); await settle(mac, pc)
    await pc.cloud.takeOver(atlas.pcProject, { spec: 15 })
    let asked = false
    mac.before = request => { if (/claims/.test(request)) asked = true; else if (asked) server.offline = true }
    expect([here().builds({ spec: 15 }), await code(here().confirm({ spec: 15 })), here().builds({ spec: 15 }), here().elsewhere({ spec: 15 })]).toEqual([true, 'cloud-offline', false, 'PC'])
  })
  it('stops here however it was lost, once, and says how much of it was only here', async () => {
    const { onMac, onPc, pcProject } = atlas
    await here().claim({ spec: 15 }); build(onMac, 15); await settle(mac, pc)
    // Closed while the PC takes it, finishes it and gives it back.
    onMac.edit(15, document => { document.record.problem = 'Only on the Mac'; document.card.priority = 'high' })
    await pc.cloud.takeOver(pcProject, { spec: 15 }); finish(onPc, 15); await settle(pc)
    mac.restart(); await settle(mac, pc); mac.restart(); await settle(mac)
    expect([mac.lost, onMac.checkouts.size, onServer()]).toEqual([[{ projectId: 'atlas', item: { spec: 15 }, computer: 'PC' }], 0, []])
    expect(mac.cloud.view().recent).toMatchObject([{ code: 'taken', item: { spec: 15 }, computer: 'PC', kept: 2 }])
    expect([differences(onMac, onPc), state(onMac, 15), told(mac)]).toEqual([[], 'closed', [['15', 'card/priority', 'high'], ['15', 'record/problem', 'Only on the Mac']]])
  })
  it('is told each time it is lost, also when the server uses the same numbers again', async () => {
    const { onMac, onPc, pcProject } = atlas, copy = structuredClone(server.data), reopen = (): void => onMac.edit(15, document => { document.record.state = 'saved' })
    const lose = async (): Promise<void> => { await here().claim({ spec: 15 }); build(onMac, 15); await settle(mac, pc); await pc.cloud.takeOver(pcProject, { spec: 15 }); await settle(pc, mac) }
    await lose(); goBackTo(copy); await settle(mac, pc); finish(onPc, 15); await settle(pc, mac); reopen(); await settle(mac, pc)
    await lose()
    expect(mac.cloud.view().recent.map(({ code }) => code)).toEqual(['taken', 'taken'])
  })
  it('leaves what nobody has begun with whoever has the chain, when two take it over at once', async () => {
    await launched()
    const { computer: mini, projectId, project } = await another('Mini', server, mac, atlas.cloudId), taken = vi.fn()
    // The PC has the chain, and not its Specs yet.
    let requests = 0
    pc.before = async request => { if (/takeover/.test(request) && ++requests === 2) { pc.before = null; taken(await code(mini.cloud.takeOver(projectId, { chain: 'K1' }))) } }
    await code(pc.cloud.takeOver(atlas.pcProject, { chain: 'K1' })); await settle(mac, pc, mini)
    expect([taken.mock.calls, mini.cloud.ownership(projectId).builds({ chain: 'K1' }), mini.cloud.ownership(projectId).builds({ spec: 17 }), differences(atlas.onMac, project)]).toEqual([[['ok']], true, true, []])
  })
  it('while the project cannot be read, leaves nothing being built that nobody builds', async () => {
    const { onMac, onPc } = atlas, documents = onMac.documents
    await here().claim({ spec: 15 }); await settle(mac, pc)
    // It begins, and nothing of it gets to be published.
    build(onMac, 15); onMac.edit(15, document => { document.record.outcome = 'Only on the Mac' })
    const revision = onMac.boardRevision
    Object.assign(onMac, { documents: new Map(), boardRevision: 0 })
    await pc.cloud.takeOver(atlas.pcProject, { spec: 15 }); await settle(pc)
    onPc.edit(15, document => { document.card.priority = 'high' }); await settle(pc, mac)
    Object.assign(onMac, { documents, boardRevision: revision + 1 }); await settle(mac, pc)
    expect([state(onMac, 15), onMac.spec(15).card.priority, differences(onMac, onPc), onServer(), mac.lost.length]).toEqual(['saved', 'high', [], [], 1])
    expect(told(mac)).toEqual([['15', 'record/outcome', 'Only on the Mac'], ['15', 'record/state', 'building']])
  })
  it('is not said of a chain with only finished Specs here', async () => {
    const { onMac, onPc } = atlas
    await here().claim({ spec: 16 }); build(onMac, 16); await settle(mac, pc)
    // Its checkout stays on the disk.
    onMac.edit(16, document => { document.record.state = 'closed' }); await settle(mac, pc)
    await there().claim({ chain: 'K1' }); moveChain(onPc, 'K1', { state: 'running' }); await settle(pc, mac); build(onPc, 17); await settle(pc, mac)
    expect([mac.lost, mac.cloud.view().recent, there().builds({ spec: 17 })]).toEqual([[], [], true])
  })
  it('is tried again until its agents have stopped, and told once', async () => {
    const { onMac, onPc, pcProject } = atlas, forget = onMac.checkouts.delete.bind(onMac.checkouts)
    await here().claim({ spec: 15 }); build(onMac, 15); await settle(mac, pc)
    onMac.checkouts.delete = () => { throw new Error('the disk is full') }
    await pc.cloud.takeOver(pcProject, { spec: 15 }); await settle(mac)
    expect([mac.cloud.view().recent, onMac.checkouts.size, status(mac).problem]).toEqual([[], 1, { code: 'local', detail: 'atlas: #15 could not be stopped' }])
    onMac.checkouts.delete = forget; mac.clock += 61_000; await settle(mac, pc)
    expect([mac.cloud.view().recent, onMac.checkouts.size, status(mac).problem, differences(onMac, onPc)]).toMatchObject([[{ code: 'taken', item: { spec: 15 } }], 0, undefined, []])
  })
  it('stops here what was started while signed out and another computer has started too', async () => {
    await mac.cloud.signOut(false)
    await here().claim({ spec: 15 }); build(atlas.onMac, 15)
    await there().claim({ spec: 15 }); build(atlas.onPc, 15); await pc.cloud.sync()
    await mac.signIn(); await letIn(pc, mac); await settle(mac, pc)
    expect([mac.lost.length, atlas.onMac.checkouts.size, here().builds({ spec: 15 }), there().builds({ spec: 15 }), differences(atlas.onMac, atlas.onPc)]).toEqual([1, 0, false, true, []])
  })
  it('stops here what was started while this computer was not invited, and is told although it stopped by itself', async () => {
    const { onMac, onPc } = atlas, forget = onMac.checkouts.delete.bind(onMac.checkouts)
    for (const number of [15, 16]) { await there().claim({ spec: number }); build(onPc, number) }
    await settle(pc, mac)
    server.invited.delete('ana'); await mac.cloud.sync()
    expect([mac.cloud.view().session, await code(here().claim({ spec: 15 }))]).toEqual(['out', 'ok'])
    ;(await here().claim({ spec: 16 })).abandon()
    build(onMac, 15); onMac.checkouts.delete = () => false
    // Opened again, it is in as who it was: what it knew before going on by itself is not enough.
    server.invited.add('ana'); mac.restart(); await settle(mac)
    expect([mac.lost.length, told(mac), mac.cloud.view().recent, status(mac).problem]).toEqual([1, [], [], { code: 'local', detail: 'atlas: #15 could not be stopped' }])
    forget('spec/15'); mac.clock += 61_000; await settle(mac, pc)
    expect([mac.cloud.view().recent, status(mac).problem, [15, 16].map(spec => here().elsewhere({ spec })), pc.lost, differences(onMac, onPc)]).toMatchObject([[{ code: 'taken', item: { spec: 15 }, computer: 'PC' }], undefined, ['PC', 'PC'], [], []])
  })
  it('what another computer has is put back at once, and what was changed here is told and can be chosen later', async () => {
    const { onMac, onPc } = atlas
    await here().claim({ spec: 15 }); build(onMac, 15); await settle(mac, pc)
    onPc.edit(15, document => { document.record.problem = 'As the PC sees it' }); await pc.cloud.sync()
    expect([differences(onMac, onPc), status(pc).pending, status(pc).problem, told(pc)]).toEqual([[], 0, undefined, [['15', 'record/problem', 'As the PC sees it']]])
    const [conflict] = pc.cloud.view().conflicts
    expect(await code(pc.cloud.resolve(conflict!.id, 'other'))).toBe('built-elsewhere')
    finish(onMac, 15); await settle(mac, pc)
    expect(await code(pc.cloud.resolve(conflict!.id, 'other'))).toBe('ok'); await settle(pc, mac)
    expect(onMac.spec(15).record.problem).toBe('As the PC sees it')
  })
  it('what went on here while the project was out of the cloud is what counts, if nobody took it', async () => {
    const { onMac, onPc, cloudId, pcProject } = atlas
    await there().claim({ spec: 15 }); build(onPc, 15); await settle(pc, mac)
    await pc.cloud.leave(cloudId); finish(onPc, 15); await settle(pc, mac)
    expect([state(onMac, 15), here().elsewhere({ spec: 15 })]).toEqual(['building', 'PC'])
    await pc.cloud.open(cloudId, { projectId: pcProject }); await settle(pc, mac)
    expect([differences(onMac, onPc), state(onMac, 15), onServer(), told(pc)]).toEqual([[], 'closed', [], []])
  })
  it('and stops, if somebody did', async () => {
    const { onMac, onPc, cloudId, pcProject } = atlas
    await pc.cloud.leave(cloudId); build(onPc, 16); moveChain(onPc, 'K1', { state: 'running' })
    await launched()
    await pc.cloud.open(cloudId, { projectId: pcProject }); await settle(pc, mac)
    expect([differences(onMac, onPc), status(pc).problem, pc.lost.map(({ item }) => item), mac.lost, onPc.checkouts.size, there().elsewhere({ chain: 'K1' })]).toEqual([[], undefined, [{ chain: 'K1' }], [], 0, 'Mac'])
  })
})

describe('one failure is of one thing', () => {
  it('a project that cannot be read waits by itself', async () => {
    const { onMac, onPc, profile } = atlas, beta = mac.addProject('beta')
    beta.set('spec/1', spec(1, 'One')); const cloudId = await mac.cloud.share('beta', profile)
    await settle(pc); await pc.cloud.open(cloudId, { destination: '/PC/beta' }); await settle(mac, pc)
    const documents = beta.documents, revision = beta.boardRevision, onPcBeta = pc.projects.get('PC-beta')!
    beta.documents = new Map(); beta.boardRevision = 0
    onMac.edit(15, document => { document.record.title = 'From the Mac' }); onPc.edit(16, document => { document.record.title = 'From the PC' }); onPcBeta.edit(1, document => { document.record.title = 'One, better' })
    await settle(mac, pc)
    expect([differences(onMac, onPc), title(onMac, 16), title(onPc, 15), title(onPcBeta, 1), status(mac).problem]).toEqual([[], 'From the PC', 'From the Mac', 'One, better', { code: 'local', detail: 'beta: its board went back to an earlier copy' }])
    expect([await code(here().claim({ spec: 15 })), await code(mac.cloud.ownership('beta').claim({ spec: 1 }))]).toEqual(['ok', 'cloud-not-ready'])
    Object.assign(beta, { documents, boardRevision: revision + 1 }); await settle(mac, pc)
    expect([differences(beta, onPcBeta), title(beta, 1), status(mac).problem]).toEqual([[], 'One, better', undefined])
  })
  it('what is being taken and cannot be put in order here yet can still be changed, and the rest goes on', async () => {
    const { onMac, onPc, pcProject } = atlas, forget = onPc.checkouts.delete.bind(onPc.checkouts)
    await here().claim({ spec: 15 }); build(onMac, 15); await settle(mac, pc)
    onPc.checkouts.delete = () => { throw new Error('the disk is full') }
    await code(pc.cloud.takeOver(pcProject, { spec: 15 }))
    onPc.edit(15, ({ card, record }) => { card.title = 'Of the PC'; record.title = 'Of the PC' }); onPc.edit(17, document => { document.record.title = 'Another one' })
    await settle(pc, mac)
    expect([title(onMac, 15), title(onMac, 17), status(pc)]).toEqual(['Of the PC', 'Another one', { pending: 0, problem: { code: 'local', detail: 'atlas #15: the disk is full' }, state: 'attention', at: expect.any(String) }])
    onPc.checkouts.delete = forget; pc.clock += 61_000; await settle(pc, mac)
    expect([differences(onMac, onPc), state(onPc, 15), there().builds({ spec: 15 }), status(pc).problem]).toEqual([[], 'stopped', true, undefined])
  })
  it('a server that breaks with what is sent to it does not keep the rest from coming, nor what it did write from being known', async () => {
    const { onMac, onPc } = atlas, real = server.fetch, isWrite = (input: unknown, init?: RequestInit): boolean => init?.method === 'POST' && /changes/.test(String(input))
    const broken = (): Response => Response.json({ error: 'internal' }, { status: 500 }), later = (): void => { mac.clock += 61_000 }
    // It was written, and the person went on before anybody knew.
    let times = 0
    server.fetch = async (input, init) => { const answer = await real(input, init); return isWrite(input, init) && !times++ ? broken() : answer }
    onMac.edit(15, document => { document.record.title = 'One' }); await mac.cloud.sync(); onMac.edit(15, document => { document.record.title = 'Two' })
    later(); await settle(mac, pc)
    expect([title(onMac, 15), title(onPc, 15), told(mac), status(mac).pending]).toEqual(['Two', 'Two', [], 0])
    // It never is.
    server.fetch = async (input, init) => isWrite(input, init) && new Headers(init?.headers).get('authorization')?.includes(mac.identity.read()!.token) ? broken() : real(input, init)
    onMac.edit(15, document => { document.record.title = 'Three' }); await mac.cloud.sync()
    onPc.edit(16, document => { document.record.title = 'From the PC' }); await pc.cloud.sync()
    for (let time = 0; time < 3; time++) { later(); await mac.cloud.sync() }
    expect([title(onMac, 16), title(onMac, 15), title(onPc, 15)]).toEqual(['From the PC', 'Three', 'Two'])
    server.fetch = real; later(); await settle(mac, pc)
    expect([title(onPc, 15), differences(onMac, onPc), told(mac), told(pc)]).toEqual(['Three', [], [], []])
  })
  it('what the server breaks with is given up when the person undoes it', async () => {
    const { onMac, onPc } = atlas, real = server.fetch, { seq } = server.data.profiles.get(atlas.profile)!
    server.fetch = async (input, init) => init?.method === 'POST' && /changes/.test(String(input)) ? Response.json({ error: 'internal' }, { status: 500 }) : real(input, init)
    onMac.edit(15, document => { document.record.title = 'Undone' }); await mac.cloud.sync(); onMac.edit(15, document => { document.record.title = 'Fifteen' })
    mac.clock += 61_000; await mac.cloud.sync()
    server.fetch = real; mac.clock += 61_000; await settle(mac, pc)
    expect([server.data.profiles.get(atlas.profile)!.seq, title(onPc, 15), status(mac)]).toMatchObject([seq, 'Fifteen', { state: 'synced', pending: 0 }])
  })
  it.each(['breaks with everything', 'does not have the profile'])('what it wrote without an answer waits while the server %s: the person who went on is not told that it collided', async how => {
    const { onMac, onPc } = atlas, real = server.fetch
    onMac.edit(15, document => { document.record.title = 'One' }); server.failNext('after', { path: /POST .*changes/ }); await mac.cloud.sync(); onMac.edit(15, document => { document.record.title = 'Two' })
    server.fetch = async () => how === 'breaks with everything' ? Response.json({ error: 'internal' }, { status: 500 }) : Response.json({ error: 'not_found' }, { status: 404 })
    for (let time = 0; time < 4; time++) expect(await code(here().claim({ spec: 16 }))).toBe('cloud-not-ready')
    server.fetch = real; await settle(mac, pc)
    expect([title(onMac, 15), title(onPc, 15), told(mac), told(pc), status(mac).pending]).toEqual(['Two', 'Two', [], [], 0])
  })
  it.each(['is too large', 'does not fit in the profile'])('a chain waits for a Spec of its own that %s: its number may be of another one there', async how => {
    const { onMac, onPc } = atlas, large = how === 'is too large', body = spec(18, 'Of the Mac') as unknown as { card: JsonObject; record: JsonObject }
    if (!large) server.limits.profileRecords = server.data.profiles.get(atlas.profile)!.records.size
    onMac.set('spec/18', { ...body, card: { ...body.card, description: large ? 'x'.repeat(LIMITS.recordBytes) : '' } } as unknown as Json)
    moveChain(onMac, 'K1', { specs: [16, 17, 18] }); await settle(mac, pc)
    expect([(onPc.documents.get('chain/K1') as { specs?: unknown }).specs, status(mac)]).toMatchObject([[16, 17], { state: 'attention', pending: 2, problem: { code: large ? 'too_large' : 'full', detail: 'atlas #18' } }])
    server.limits.profileRecords = FAKE_LIMITS.profileRecords
    onPc.set('spec/18', spec(18, 'Of the PC')); await settle(pc, mac)
    if (large) onMac.set('spec/19', spec(19, 'Of the Mac'))
    mac.clock += 86_400_000; await settle(mac, pc)
    expect([differences(onMac, onPc), [18, 19].map(id => title(onPc, id)), (onPc.documents.get('chain/K1') as { specs?: unknown }).specs, status(mac)]).toMatchObject([[], ['Of the PC', 'Of the Mac'], [16, 17, 19], { state: 'synced', pending: 0 }])
  })
  it('what does not fit is told, the rest goes, and it is tried again after a while, whatever the clock says', async () => {
    const { onMac, onPc } = atlas
    server.limits.profileRecords = server.data.profiles.get(atlas.profile)!.records.size
    onMac.set('spec/18', spec(18, 'Eighteen')); onMac.edit(15, document => { document.record.title = 'It fits' }); onMac.set('spec/16', null)
    await settle(mac, pc)
    expect([title(onPc, 15), onPc.documents.has('spec/16'), status(mac)]).toMatchObject(['It fits', false, { state: 'attention', pending: 1, problem: { code: 'full', detail: 'atlas #18' } }])
    expect(await code(here().claim({ spec: 18 }))).toBe('cloud-not-ready')
    ;(await here().claim({ spec: 15 })).abandon(); await settle(mac)
    server.requests.length = 0; await mac.cloud.sync(); await mac.cloud.sync()
    expect(server.requests.filter(request => /changes/.test(request))).toEqual([])
    server.limits.profileRecords = FAKE_LIMITS.profileRecords; mac.clock -= 86_400_000; await settle(mac, pc)
    expect([title(onPc, 18), status(mac)]).toMatchObject(['Eighteen', { state: 'synced', pending: 0 }])
  })
  it('a number that something under way here has waits until it is over; then it takes another one', async () => {
    const { onMac, onPc } = atlas
    onMac.set('spec/18', spec(18, 'Of the Mac')); moveChain(onMac, 'K1', { specs: [16, 17, 18] }); await mac.cloud.sync()
    onPc.set('spec/18', spec(18, 'Of the PC')); build(onPc, 18); onPc.edit(15, document => { document.record.title = 'Fifteen, better' }); await settle(pc, mac)
    expect([title(onMac, 18), title(onPc, 18), title(onMac, 15), status(pc).problem]).toEqual(['Of the Mac', 'Of the PC', 'Fifteen, better', { code: 'number', detail: 'atlas #18' }])
    expect([there().builds({ spec: 18 }), await code(there().confirm({ spec: 18 })), onServer()]).toEqual([true, 'ok', []])
    // That the other one is built on the Mac says nothing of the one that is built here.
    await here().claim({ spec: 18 }); build(onMac, 18); await settle(mac, pc)
    expect([title(onPc, 18), pc.lost, told(pc), onPc.checkouts.has('spec/18'), there().builds({ spec: 18 }), onServer()]).toEqual(['Of the PC', [], [], true, true, ['Mac', 'Mac']])
    finish(onPc, 18); await settle(pc, mac)
    expect([differences(onMac, onPc), title(onPc, 18), title(onPc, 19), (onPc.documents.get('chain/K1') as JsonObject).specs, status(pc).problem]).toEqual([[], 'Of the Mac', 'Of the PC', [16, 17, 18], undefined])
  })
})

describe('a big project', () => {
  it('lets the app go on while it enters, and what is made meanwhile keeps its place', async () => {
    const { profile } = atlas, beta = mac.addProject('beta'), many = 120
    for (let id = 1; id <= many; id++) beta.set(`spec/${id}`, spec(id, `Number ${id}`))
    const cloudId = await mac.cloud.share('beta', profile), onPc = pc.addProject('beta')
    let seen = 0
    const look = (): void => {
      if (!onPc.documents.size) { setImmediate(look); return }
      seen = onPc.documents.size
      // The person writes a card with the next number, which is of something else in the cloud.
      onPc.set(`spec/${seen + 1}`, spec(seen + 1, 'Made meanwhile'))
    }
    setImmediate(look)
    await settle(pc); await pc.cloud.open(cloudId, { projectId: 'beta' }); await settle(pc, mac)
    expect(seen > 0 && seen < many).toBe(true)
    expect([differences(beta, onPc), title(beta, seen + 1), title(beta, many + 1), beta.documents.size, status(pc).problem]).toEqual([[], `Number ${seen + 1}`, 'Made meanwhile', many + 1, undefined])
  })
})

describe('a server that went back to a copy', () => {
  it('is noticed with the same number as before, and what was written on what this computer had enters as always', async () => {
    const { onMac, onPc } = atlas, copy = structuredClone(server.data)
    onMac.edit(15, document => { document.record.title = 'After the copy' }); await settle(mac, pc)
    const { seq } = server.data.profiles.get(atlas.profile)!
    goBackTo(copy)
    // Somebody writes in the new past until its number is the one the Mac knew.
    onPc.edit(16, document => { document.record.title = 'Later' }); await pc.cloud.sync()
    while (server.data.profiles.get(atlas.profile)!.seq < seq) { onPc.edit(16, document => { document.record.title = `${String(document.record.title)}.` }); await pc.cloud.sync() }
    await settle(mac, pc)
    expect([differences(onMac, onPc), title(onMac, 15), String(title(onMac, 16)).startsWith('Later'), told(mac)]).toEqual([[], 'After the copy', true, []])
  })
  it('does not get a batch that waited since before', async () => {
    const { onMac, onPc } = atlas, copy = structuredClone(server.data)
    onPc.edit(15, document => { document.record.problem = 'cobalt' }); await settle(pc, mac)
    onMac.edit(15, document => { document.card.assignee = 'ana' }); server.failNext('before', { path: /POST .*changes/ }); await mac.cloud.sync()
    goBackTo(copy)
    onPc.edit(15, document => { document.record.outcome = 'saffron' }); await pc.cloud.sync()
    await settle(mac, pc)
    const { record, card } = onPc.spec(15), kept = JSON.stringify([record, card, told(mac), told(pc)])
    expect(differences(onMac, onPc)).toEqual([])
    for (const text of ['cobalt', 'saffron', 'ana']) expect(kept).toContain(text)
  })
  it.each(['has just been made', 'waited since before'])('nor one that is on its way while it goes back, and that %s', async how => {
    const { onMac, onPc } = atlas, copy = structuredClone(server.data)
    onPc.edit(15, document => { document.record.problem = 'cobalt' }); await settle(pc, mac)
    onMac.edit(15, document => { document.card.assignee = 'ana' })
    if (how === 'waited since before') { server.failNext('before', { path: /POST .*changes/ }); await mac.cloud.sync() }
    // Its revision is by then the one of something that the Mac has never seen.
    mac.before = async request => { if (!/^POST .*changes/.test(request)) return; mac.before = null; goBackTo(copy); onPc.edit(15, document => { document.record.outcome = 'saffron' }); await pc.cloud.sync() }
    await mac.cloud.sync(); expect([mac.before, status(mac)]).toMatchObject([null, { state: 'synced', pending: 0 }]); await settle(mac, pc)
    const { record, card } = onPc.spec(15), kept = JSON.stringify([record, card, told(mac), told(pc)])
    expect(differences(onMac, onPc)).toEqual([])
    for (const text of ['cobalt', 'saffron', 'ana']) expect(kept).toContain(text)
  })
  it('does not give a turn that was seen before that: by its number, it is somebody else\'s', async () => {
    const { computer: mini, projectId, project } = await another('Mini', server, mac, atlas.cloudId), copy = structuredClone(server.data)
    await there().claim({ spec: 15 }); build(atlas.onPc, 15); await settle(pc, mac)
    // The person takes from the PC what by then is of the Mini.
    mac.before = async request => { if (!/takeover/.test(request)) return; mac.before = null; goBackTo(copy); await mini.cloud.ownership(projectId).claim({ spec: 15 }); build(project, 15); await mini.cloud.sync() }
    expect([await code(mac.cloud.takeOver('atlas', { spec: 15 })), mac.before]).toEqual(['cloud-not-ready', null])
    await settle(mac, mini, pc)
    expect([onServer(), mini.lost, here().elsewhere({ spec: 15 }), state(project, 15), pc.lost.map(({ computer }) => computer)]).toEqual([['Mini'], [], 'Mini', 'building', ['Mini']])
  })
  it.each(['is closed then', 'goes on'])('nor takes a turn back when what was done with it is no longer there, and this computer %s', async how => {
    const { onMac, onPc } = atlas
    await here().claim({ spec: 15 }); build(onMac, 15); await settle(mac, pc); const copy = structuredClone(server.data)
    // It is published, and lost before the turn is given back.
    mac.before = request => { if (!/release/.test(request)) return; goBackTo(copy); mac.before = how === 'goes on' ? null : () => { throw new TypeError('fetch failed') } }
    finish(onMac, 15); await mac.cloud.sync()
    if (how === 'goes on') expect([mac.before, status(mac), onServer()]).toMatchObject([null, { state: 'synced', pending: 0 }, []])
    else { await settle(pc); expect([onServer(), state(onPc, 15), await code(there().claim({ spec: 15 }))]).toEqual([['Mac'], 'building', 'built-elsewhere']) }
    mac.before = null; await settle(mac, pc)
    expect([onServer(), state(onPc, 15), differences(onMac, onPc), mac.lost, told(mac), told(pc)]).toEqual([[], 'closed', [], [], [], []])
  })
  it('gives a free turn whatever was known, because nothing starts before reading what there is', async () => {
    const { onMac, onPc } = atlas, copy = structuredClone(server.data)
    onMac.edit(15, document => { document.record.problem = 'cobalt' }); await settle(mac, pc)
    mac.before = async request => { if (!/acquire/.test(request)) return; mac.before = null; goBackTo(copy); onPc.edit(15, document => { document.record.outcome = 'saffron' }); await pc.cloud.sync() }
    await here().claim({ spec: 15 })
    expect([mac.before, onMac.spec(15).record, onServer(), await code(there().claim({ spec: 15 }))]).toMatchObject([null, { problem: 'cobalt', outcome: 'saffron' }, ['Mac'], 'built-elsewhere'])
    expect([differences(onMac, onPc), told(mac), told(pc)]).toEqual([[], [], []])
  })
  it('and then forward again tells what was written over the same thing in each of the two pasts', async () => {
    const { onMac, onPc } = atlas, before = structuredClone(server.data)
    onMac.edit(15, document => { document.record.problem = 'cobalt' }); await mac.cloud.sync(); const after = structuredClone(server.data)
    // An older copy than the one that was wanted: the PC writes on it, and never sees what the Mac did.
    mac.cloud.stop(); goBackTo(before)
    onPc.edit(15, document => { document.record.outcome = 'saffron' }); await settle(pc)
    goBackTo(after); await settle(pc); mac.restart(); await settle(mac, pc)
    const kept = JSON.stringify([onPc.spec(15).record, told(mac), told(pc)])
    expect(differences(onMac, onPc)).toEqual([])
    for (const text of ['cobalt', 'saffron']) expect(kept).toContain(text)
  })
  it('and then to what somebody had written before this computer did, over the same thing, tells it', async () => {
    const { onMac, onPc } = atlas, before = structuredClone(server.data)
    onPc.edit(15, document => { document.record.outcome = 'saffron' }); await pc.cloud.sync(); const ofThePc = structuredClone(server.data)
    // The Mac only knows another past, where it has written more, and later.
    goBackTo(before); for (const text of ['cobalt', 'cobalt blue']) { onMac.edit(15, document => { document.record.problem = text }); await mac.cloud.sync() }
    goBackTo(ofThePc); await settle(mac, pc)
    expect(differences(onMac, onPc)).toEqual([])
    const kept = JSON.stringify([onPc.spec(15).record, told(mac), told(pc)])
    for (const text of ['cobalt blue', 'saffron']) expect(kept).toContain(text)
  })
  it('is noticed although it went back between a write and its echo', async () => {
    const { onMac, onPc } = atlas, copy = structuredClone(server.data)
    let written = false
    mac.before = request => { if (/POST .*changes/.test(request)) written = true; else if (written) { goBackTo(copy); mac.before = null } }
    onMac.edit(15, document => { document.record.title = 'Written, and forgotten' }); await settle(mac, pc)
    expect([title(onMac, 15), title(onPc, 15), status(mac)]).toMatchObject(['Written, and forgotten', 'Written, and forgotten', { state: 'synced', pending: 0 }])
  })
  it.each(['a document', 'a turn'])('and while it was being brought, and that was cut: %s', async what => {
    const { onMac, onPc } = atlas, prepare = pc.db.prepare.bind(pc.db)
    await here().claim({ spec: 16 }); const copy = structuredClone(server.data)
    if (what === 'a turn') await here().claim({ spec: 17 }); else onMac.edit(15, document => { document.record.title = 'Since the copy' })
    await mac.cloud.sync()
    // It is all here, but not until where it had read.
    pc.db.prepare = ((sql: string) => { if (/SET seq/.test(sql)) throw new Error('the disk is full'); return prepare(sql) }) as typeof prepare
    await pc.cloud.sync()
    expect([title(onPc, 15), there().elsewhere({ spec: 17 }), status(pc).problem]).toEqual([...what === 'a turn' ? ['Fifteen', 'Mac'] : ['Since the copy', null], { code: 'local', detail: 'the disk is full' }])
    pc.db.prepare = prepare; goBackTo(copy)
    onPc.edit(15, document => { document.record.outcome = 'Of the PC' }); await pc.cloud.sync()
    expect([status(pc), there().elsewhere({ spec: 17 }), there().elsewhere({ spec: 16 })]).toMatchObject([{ state: 'synced', pending: 0 }, null, 'Mac'])
    const before = title(onPc, 15); await settle(mac, pc)
    expect([differences(onMac, onPc), title(onMac, 15), onMac.spec(15).record.outcome]).toEqual([[], before, 'Of the PC'])
  })
  it.each(['a document', 'a turn'])('and that was cut when the server came forward again: %s', async what => {
    const { onMac, onPc } = atlas, before = structuredClone(server.data), prepare = mac.db.prepare.bind(mac.db)
    if (what === 'a turn') await there().claim({ spec: 17 }); else onPc.write('spec/30', { ...structuredClone(onPc.spec(15)), uid: 'another' } as unknown as Json)
    await settle(pc, mac); const after = structuredClone(server.data)
    goBackTo(before)
    mac.db.prepare = ((sql: string) => { if (/SET seq/.test(sql)) throw new Error('the disk is full'); return prepare(sql) }) as typeof prepare
    await mac.cloud.sync(); expect(status(mac).problem).toEqual({ code: 'local', detail: 'the disk is full' })
    mac.db.prepare = prepare; goBackTo(after)
    onMac.edit(15, document => { document.record.outcome = 'Of the Mac' }); await mac.cloud.sync()
    expect([status(mac), here().elsewhere({ spec: 17 })]).toMatchObject([{ state: 'synced', pending: 0 }, what === 'a turn' ? 'PC' : null])
    await settle(pc, mac)
    expect([differences(onMac, onPc), onPc.spec(15).record.outcome, told(mac), told(pc)]).toEqual([[], 'Of the Mac', [], []])
  })
  it('and between a turn that was given and its echo', async () => {
    const copy = structuredClone(server.data)
    let given = false
    mac.before = request => { if (/claims/.test(request)) given = true; else if (given) { goBackTo(copy); mac.before = null } }
    await here().claim({ spec: 15 })
    expect([mac.before, onServer(), await code(there().claim({ spec: 15 }))]).toEqual([null, ['Mac'], 'built-elsewhere'])
  })
  it('is not given what the person had undone by then', async () => {
    const copy = structuredClone(server.data)
    // The only thing that the copy does not know is a turn that came and went.
    ;(await there().claim({ spec: 16 })).abandon(); await settle(pc, mac)
    atlas.onMac.edit(15, document => { document.record.title = 'Undone' }); server.failNext('before', { path: /POST .*changes/ }); await mac.cloud.sync()
    atlas.onMac.edit(15, document => { document.record.title = 'Fifteen' })
    goBackTo(copy); await settle(mac, pc)
    // Not one more change, whatever was sent to it.
    expect([server.data.profiles.get(atlas.profile)!.seq, title(atlas.onPc, 15), status(mac).state]).toEqual([copy.profiles.get(atlas.profile)!.seq, 'Fifteen', 'synced'])
  })
  it('and somebody wrote on it before this computer saw its own come back: what it had written is told', async () => {
    const { onMac, onPc } = atlas, copy = structuredClone(server.data), cutAfterWriting = (): void => { let written = false; mac.before = request => { if (/POST .*changes/.test(request)) written = true; else if (written) { server.offline = true; mac.before = null } } }
    cutAfterWriting(); onMac.edit(15, document => { document.record.outcome = 'Of the Mac' }); await mac.cloud.sync()
    server.offline = false; goBackTo(copy)
    // Its number, and the ones that follow, are of something else by now.
    onPc.edit(15, document => { document.record.title = 'Of the PC' }); await pc.cloud.sync(); onPc.edit(15, document => { document.card.notes = 'And more' }); await settle(pc, mac)
    expect([title(onMac, 15), differences(onMac, onPc), told(pc)]).toEqual(['Of the PC', [], []])
    expect(told(mac)).toContainEqual(['15', 'record/outcome', 'Of the Mac'])
    // On a server that did not go back, whoever wrote after it knew it.
    cutAfterWriting(); onMac.edit(16, document => { document.record.outcome = 'Of the Mac' }); await mac.cloud.sync()
    server.offline = false; await pc.cloud.sync(); onPc.edit(16, document => { document.record.outcome = 'Of both' }); await settle(pc, mac)
    expect([onMac.spec(16).record.outcome, differences(onMac, onPc), told(mac).filter(([spec]) => spec === '16'), told(pc)]).toEqual(['Of both', [], [], []])
  })
  it('does not take what a computer writes after it for what that one had written before, when it never knew that it arrived', async () => {
    const { onMac, onPc } = atlas, copy = structuredClone(server.data)
    await there().claim({ spec: 17 }); await settle(mac)
    onMac.edit(15, document => { document.record.problem = 'cobalt' }); server.failNext('after', { path: /POST .*changes/ }); await mac.cloud.sync()
    await pc.cloud.sync(); expect(onPc.spec(15).record.problem).toBe('cobalt')
    goBackTo(copy); mac.clock -= 3_600_000
    onMac.edit(15, document => { document.record.outcome = 'saffron' }); await settle(mac, pc)
    expect([onPc.spec(15).record, differences(onMac, onPc), told(mac), told(pc)]).toMatchObject([{ problem: 'cobalt', outcome: 'saffron' }, [], [], []])
  })
  it('gets again what it lost of a project that is not open here', async () => {
    const { onMac, onPc, cloudId } = atlas, copy = structuredClone(server.data)
    onMac.set('spec/18', spec(18, 'Eighteen')); onMac.edit(15, document => { document.record.title = 'After the copy' }); await settle(mac, pc)
    await pc.cloud.leave(cloudId); mac.cloud.stop()
    goBackTo(copy); await settle(pc)
    const { project } = await another('Mini', server, pc, cloudId)
    expect([title(project, 15), title(project, 18), title(onPc, 15)]).toEqual(['After the copy', 'Eighteen', 'After the copy'])
  })
  it('what another computer took from the copy is as that one has it, also in a project that this one had left', async () => {
    const { onMac, onPc, cloudId } = atlas, copy = structuredClone(server.data)
    await here().claim({ spec: 17 }); build(onMac, 17); onMac.edit(17, ({ record }) => { record.outcome = 'Only on the Mac' }); await settle(mac)
    await mac.cloud.leave(cloudId); goBackTo(copy)
    // The PC has the turn of all the chain, and has not begun this one.
    await there().claim({ chain: 'K1' }); moveChain(onPc, 'K1', { state: 'running' }); build(onPc, 16); await settle(pc, mac)
    expect(status(mac)).toMatchObject({ state: 'synced', pending: 0 })
    await mac.cloud.open(cloudId, { projectId: 'atlas' }); await settle(mac, pc)
    expect([differences(onMac, onPc), state(onMac, 17), status(mac).pending, here().elsewhere({ spec: 17 }), onMac.checkouts.has('spec/17')]).toEqual([[], 'saved', 0, 'PC', false])
    expect(told(mac)).toContainEqual(['17', 'record/outcome', 'Only on the Mac'])
  })
  it('is noticed between two pages of a reading: nothing of the copy is missed, and nothing of here is lost', async () => {
    server = startFakeCloud({ limits: { pageRecords: 3 } }); atlas = await twoComputers(server); ({ mac, pc } = atlas)
    const { onMac, onPc } = atlas, write = async (id: number, text: string): Promise<void> => { onMac.edit(id, ({ card, record }) => { card.title = text; record.title = text }); await mac.cloud.sync() }
    const between = (copy: FakeCloud['data'], page: number): void => { let pages = 0; pc.before = request => { if (/GET .*changes/.test(request) && ++pages === page) { pc.before = null; goBackTo(copy) } } }
    for (const id of [15, 16, 17]) await write(id, `${id} of the copy`)
    onMac.set('settings', { budgets: { day: 6 } }); await mac.cloud.sync()
    const copy = structuredClone(server.data)
    // It is not in the first page any more, and in the copy it is behind it.
    await write(15, 'Written later'); between(copy, 2); await settle(pc)
    expect([pc.before, title(onPc, 15), title(onPc, 16)]).toEqual([null, '15 of the copy', '16 of the copy'])
    // And again while it reads all of it, because the server has just gone back to another one.
    await settle(mac, pc); await write(15, 'Later still'); const later = structuredClone(server.data)
    await write(16, 'Lost'); await settle(pc); goBackTo(later)
    pc.before = request => { if (!/GET .*changes/.test(request)) return; pc.before = null; between(copy, 3) }
    await settle(pc)
    expect([pc.before, status(pc), title(onPc, 15)]).toMatchObject([null, { state: 'synced', pending: 0 }, 'Later still'])
    await settle(mac, pc)
    expect([differences(onMac, onPc), title(onMac, 16), status(mac), status(pc)]).toMatchObject([[], 'Lost', { state: 'synced' }, { state: 'synced' }])
  })
  it.each(['the turn was of this computer', 'the turn was of another one'])('and forward again does not leave in force what it said of a turn in between: %s', async said => {
    const { onMac, onPc, pcProject } = atlas, wasMine = said.endsWith('this computer')
    if (wasMine) { await here().claim({ spec: 15 }); build(onMac, 15) } else { await there().claim({ spec: 15 }); build(onPc, 15) }
    await settle(mac, pc); const before = structuredClone(server.data)
    if (wasMine) { await pc.cloud.takeOver(pcProject, { spec: 15 }); await there().claim({ spec: 15 }); build(onPc, 15) } else finish(onPc, 15)
    await settle(pc, mac); const after = structuredClone(server.data)
    // It is back just when the Mac asks for the turn, and forward before it asks anything else.
    mac.before = request => { if (/takeover|acquire/.test(request)) { mac.before = null; goBackTo(before) } }
    await code(wasMine ? mac.cloud.takeOver('atlas', { spec: 15 }) : here().claim({ spec: 15 }))
    expect([mac.before, onServer()]).toEqual([null, [wasMine ? 'Mac' : 'PC']])
    goBackTo(after); await settle(mac, pc)
    expect([here().builds({ spec: 15 }), here().elsewhere({ spec: 15 }), there().builds({ spec: 15 }), pc.lost]).toEqual([false, wasMine ? 'PC' : null, wasMine, []])
    expect(await code(here().claim({ spec: 15 }))).toBe(wasMine ? 'built-elsewhere' : 'ok')
  })
})

describe('nothing disappears, and nothing is twice', () => {
  it('what two computers bring back to a project where it was deleted is one thing', async () => {
    const { onMac, cloudId } = atlas, mini = await another('Mini', server, mac, cloudId)
    await pc.cloud.leave(cloudId); await mini.computer.cloud.leave(cloudId)
    onMac.set('spec/15', null); await settle(mac)
    await pc.cloud.open(cloudId, { projectId: atlas.pcProject }); await mini.computer.cloud.open(cloudId, { projectId: mini.projectId }); await settle(mac, pc, mini.computer)
    expect([differences(onMac, atlas.onPc), differences(onMac, mini.project), title(onMac, 18), [...onMac.documents.keys()].filter(name => name.startsWith('spec/')).sort()]).toEqual([[], [], 'Fifteen', ['spec/16', 'spec/17', 'spec/18']])
  })
  it('what each computer has under another number, after the server went back twice, is one thing', async () => {
    const { onMac, onPc, cloudId } = atlas, { computer: mini, project: onMini } = await another('Mini', server, mac, cloudId), copy = structuredClone(server.data)
    onPc.set('spec/18', spec(18, 'Of the PC')); await settle(pc, mac)
    goBackTo(copy)
    onMini.set('spec/18', spec(18, 'Of the Mini')); await mini.cloud.sync(); await mac.cloud.sync()
    expect([18, 19].map(id => title(onMac, id))).toEqual(['Of the Mini', 'Of the PC'])
    // The PC has not heard of it, and is the first one to come back.
    goBackTo(copy); await pc.cloud.sync(); await settle(mac, mini, pc)
    const titles = [...onMac.documents.keys()].filter(name => name.startsWith('spec/')).map(name => String(title(onMac, Number(name.slice(5)))))
    expect([differences(onMac, onPc), differences(onMac, onMini), titles.sort()]).toEqual([[], [], ['Fifteen', 'Of the Mini', 'Of the PC', 'Seventeen', 'Sixteen']])
  })
  it.each([['lower', 1], ['higher', -1]])('two Specs whose numbers changed places in another past are still two (the %s number comes first)', async (_, order) => {
    const { onMac, onPc } = atlas, neither = structuredClone(server.data)
    onPc.set('spec/18', spec(18, 'Of the PC')); await pc.cloud.sync()
    const first = structuredClone(server.data)
    goBackTo(neither); onMac.set('spec/18', spec(18, 'Of the Mac')); await mac.cloud.sync(); await pc.cloud.sync()
    goBackTo(first); await mac.cloud.sync()
    const both = (): unknown[] => [onMac, onPc].map(project => [18, 19, 20].map(id => title(project, id)))
    expect(both()).toEqual([['Of the PC', 'Of the Mac', undefined], ['Of the Mac', 'Of the PC', undefined]])
    // The PC only gets to know that neither is there. Then the Mac brings them back, each under the number it has for it.
    goBackTo(neither); server.failNext('before', { path: /POST .*changes/ }); await pc.cloud.sync()
    onMac.documents = new Map([...onMac.documents].sort(([a], [b]) => order * a.localeCompare(b))); await settle(mac, pc)
    expect(both()).toEqual([['Of the PC', 'Of the Mac', undefined], ['Of the PC', 'Of the Mac', undefined]])
    expect([differences(onMac, onPc), told(mac), told(pc)]).toEqual([[], [], []])
  })
  it.each([['created', 'K2', [19]], ['changed', 'K1', [16, 17, 19]]])('a chain that was %s in what the server lost goes on naming the Specs it named, whatever number they get', async (_, id, named) => {
    const { onMac, onPc } = atlas, neither = structuredClone(server.data)
    onPc.set('spec/18', spec(18, 'Of the PC'))
    if (id === 'K2') onPc.set('chain/K2', chain('K2', 'Of the PC', [18])); else moveChain(onPc, 'K1', { specs: [16, 17, 18] })
    await pc.cloud.sync()
    goBackTo(neither); onMac.set('spec/18', spec(18, 'Of the Mac')); await mac.cloud.sync(); await settle(pc, mac)
    expect([differences(onMac, onPc), [18, 19].map(number => title(onPc, number)), (onPc.documents.get(`chain/${id}`) as { specs?: unknown }).specs]).toEqual([[], ['Of the Mac', 'Of the PC'], named])
  })
  it('a chain of another computer goes on naming its Spec, and not the one that was waiting here for a number', async () => {
    const { onMac, onPc } = atlas
    await mac.cloud.signOut(false); onMac.set('spec/18', spec(18, 'Of the Mac')); build(onMac, 18)
    onPc.set('spec/18', spec(18, 'Of the PC')); await pc.cloud.sync()
    await mac.signIn(); await letIn(pc, mac); await settle(mac, pc)
    const copy = structuredClone(server.data)
    onPc.set('chain/K2', chain('K2', 'Of the PC', [15, 18])); await settle(pc, mac)
    // It ends just before the round that finds out.
    finish(onMac, 18); goBackTo(copy); await settle(mac, pc)
    expect([differences(onMac, onPc), [18, 19].map(id => title(onPc, id)), (onPc.documents.get('chain/K2') as { specs?: unknown }).specs]).toEqual([[], ['Of the PC', 'Of the Mac'], [15, 18]])
  })
  it('two computers that put their own Spec in a chain, under the same number, are told that it is not the same chain', async () => {
    const { onMac, onPc } = atlas, copy = structuredClone(server.data)
    onMac.set('spec/18', spec(18, 'Of the Mac')); moveChain(onMac, 'K1', { specs: [16, 17, 18] }); await mac.cloud.sync()
    goBackTo(copy); onPc.set('spec/18', spec(18, 'Of the PC')); moveChain(onPc, 'K1', { specs: [16, 17, 18] }); await pc.cloud.sync()
    await settle(mac, pc)
    expect([differences(onMac, onPc), [18, 19].map(id => title(onPc, id)), (onPc.documents.get('chain/K1') as { specs?: unknown }).specs]).toEqual([[], ['Of the PC', 'Of the Mac'], [16, 17, 18]])
    expect(mac.cloud.view().conflicts).toMatchObject([{ inForce: 'cloud', kept: [16, 17, 18], other: [16, 17, 19] }])
    expect(await code(mac.cloud.resolve(mac.cloud.view().conflicts[0]!.id, 'other'))).toBe('ok'); await settle(mac, pc)
    expect([differences(onMac, onPc), (onPc.documents.get('chain/K1') as { specs?: unknown }).specs]).toEqual([[], [16, 17, 19]])
  })
  it('a Spec does not go away because another computer left its number in another past', async () => {
    const { onMac, onPc } = atlas, neither = structuredClone(server.data)
    onPc.set('spec/18', spec(18, 'Of the PC')); await pc.cloud.sync()
    const first = structuredClone(server.data)
    // The one of the PC takes 19 there, and the server goes back to when it was 18.
    goBackTo(neither); onMac.set('spec/18', spec(18, 'Of the Mac')); await mac.cloud.sync(); await pc.cloud.sync()
    goBackTo(first); onMac.set('spec/19', spec(19, 'Made later')); await mac.cloud.sync()
    // Its 19 is left, which is a deletion, before the PC has heard of the new one.
    goBackTo(first); await pc.cloud.sync(); await settle(mac, pc)
    expect([differences(onMac, onPc), [18, 19, 20, 21, 22].map(id => title(onMac, id)).filter(Boolean).sort(), mac.cloud.view().conflicts]).toEqual([[], ['Made later', 'Of the Mac', 'Of the PC'], []])
  })
  it('what got another number while the project could not be read here is one thing', async () => {
    const { onMac, onPc, cloudId } = atlas, { computer: mini, project: onMini } = await another('Mini', server, mac, cloudId), copy = structuredClone(server.data)
    onPc.set('spec/18', spec(18, 'Of the PC')); await settle(pc, mac)
    const documents = onMac.documents, revision = onMac.boardRevision
    Object.assign(onMac, { documents: new Map(), boardRevision: 0 })
    goBackTo(copy)
    onMini.set('spec/18', spec(18, 'Of the Mini')); await settle(mini, mac); await settle(pc, mini)
    // It heard of the first one while it could not read, and of the second one when it can.
    Object.assign(onMac, { documents, boardRevision: revision + 1 }); await settle(mac, pc, mini)
    expect([[18, 19, 20].map(id => title(onMac, id)), differences(onMac, onPc), differences(onMac, onMini), mac.cloud.view().recent.map(({ code }) => code)]).toEqual([['Of the Mini', 'Of the PC', undefined], [], [], ['renumbered']])
  })
  it('two that began as one are two for everybody, also for who only had the first one', async () => {
    const { onMac, onPc } = atlas, copy = structuredClone(server.data), one = spec(18, 'Built, and under a new number') as unknown as { card: JsonObject; record: JsonObject }
    onMac.set('spec/18', one as unknown as Json); await settle(mac, pc)
    // The PC finds out first, and cannot send it again. The Mac was building it when it had to take another number.
    goBackTo(copy); server.failNext('before', { path: /POST .*changes/ }); await pc.cloud.sync()
    onMac.edit(18, document => { document.record.state = 'closed' }); onMac.set('spec/19', { uid: '', card: { ...one.card, id: 19 }, record: { ...one.record, id: 19 } }); await mac.cloud.sync()
    await settle(pc, mac)
    expect([differences(onMac, onPc), [18, 19].map(id => state(onPc, id))]).toEqual([[], ['closed', 'saved']])
  })
  it('a Spec that two computers put in two chains stays in one, and whoever loses it is told', async () => {
    const { onMac, onPc, pcProject } = atlas
    onMac.set('chain/K2', chain('K2', 'Of the Mac', [15])); onPc.set('chain/K2', chain('K2', 'Of the PC', [15])); await settle(mac, pc)
    expect([differences(onMac, onPc), ['K2', 'K3'].map(id => { const { name, specs } = onMac.documents.get(`chain/${id}`) as JsonObject; return [name, specs] })]).toEqual([[], [['Of the Mac', [15]], ['Of the PC', []]]])
    expect([pc.cloud.view().recent.filter(({ code }) => code === 'unchained'), mac.cloud.view().recent]).toMatchObject([[{ projectId: pcProject, spec: 15, chain: 'K3' }], []])
  })
  it.each(['leaves it', 'is told that it was removed'])('a round that was cut half-way leaves no Spec in two chains when this computer %s', async how => {
    const { onPc, cloudId } = atlas
    // What it would have: the chain a Spec moved to had come, and not yet the one it moved from.
    onPc.set('chain/K2', chain('K2', 'Second steps', [17]))
    if (how === 'leaves it') { server.offline = true; await pc.cloud.leave(cloudId) } else { await mac.cloud.remove(cloudId); await pc.cloud.sync() }
    expect(pc.cloud.view().projects.filter(({ projectId }) => projectId)).toEqual([])
    expect(['K1', 'K2'].flatMap(id => (onPc.documents.get(`chain/${id}`) as { specs: number[] }).specs).sort()).toEqual([16, 17])
  })
  it('what collided is there after leaving the project, and signing out and in', async () => {
    const { onMac, onPc, cloudId } = atlas
    onMac.edit(15, document => { document.card.priority = 'high' }); onPc.edit(15, document => { document.card.priority = 'low' }); await settle(mac, pc)
    await pc.cloud.leave(cloudId); await settle(pc)
    expect(told(pc)).toEqual([['15', 'card/priority', 'low']])
    expect(await code(pc.cloud.resolve(pc.cloud.view().conflicts[0]!.id, 'other'))).toBe('ok')
    expect([onPc.spec(15).card.priority, onMac.spec(15).card.priority, told(pc)]).toEqual(['low', 'high', []])
  })
  it('a project that is left before anything of it was published does not stay in the cloud', async () => {
    mac.addProject('beta').set('spec/1', spec(1, 'One'))
    server.failNext('before', { path: /POST .*changes/ }); await code(mac.cloud.share('beta', atlas.profile))
    server.offline = true
    await mac.cloud.leave(mac.cloud.view().projects.find(({ projectId }) => projectId === 'beta')!.id)
    server.offline = false; await settle(mac, pc)
    expect([mac, pc].map(({ cloud }) => cloud.view().projects.map(({ name }) => name))).toEqual([['atlas'], ['atlas']])
  })
  it('a project is taken out of the cloud although the answer is lost, and the others are told', async () => {
    const { onPc, cloudId, pcProject } = atlas
    server.failNext('before', { path: /POST .*changes/ })
    await code(mac.cloud.remove(cloudId))
    expect(mac.cloud.view().projects).toEqual([])
    await settle(mac, pc)
    expect([pc.cloud.view().projects, onPc.documents.size, pc.cloud.view().recent[0], [...server.data.profiles.get(atlas.profile)!.records.values()].length > 0]).toMatchObject([[], 5, { code: 'removed', projectId: pcProject, computer: 'Mac' }, true])
  })
  it('and one of which another computer was taking something just then: nothing of it stays there, nor anybody\'s turn', async () => {
    const { onMac, onPc, cloudId, pcProject } = atlas
    await launched()
    mac.before = async request => {
      if (!/POST .*changes/.test(request)) return
      mac.before = null; server.failNext('after', { path: /takeover/ })
      expect(await code(pc.cloud.takeOver(pcProject, { chain: 'K1' }))).toBe('cloud-offline')
    }
    await code(mac.cloud.remove(cloudId)); await settle(pc, mac, pc)
    const { claims, records } = server.data.profiles.get(atlas.profile)!
    expect([[mac, pc].map(on => [on.cloud.view().projects, status(on)]), [...claims.values()].filter(claim => claim.device), onMac.documents.size, onPc.documents.size]).toMatchObject([[[[], { state: 'synced', pending: 0 }], [[], { state: 'synced', pending: 0 }]], [], 5, 5])
    expect([...records.values()].every(record => record.rev > 0)).toBe(true)
  })
  it('settings that meet for the first time give way to the ones of the cloud, and which ones is told', async () => {
    const { onMac, onPc, cloudId, pcProject } = atlas
    await pc.cloud.leave(cloudId)
    onPc.set('settings', { budgets: { day: 9 }, theme: 'dark' }); await pc.cloud.open(cloudId, { projectId: pcProject }); await settle(pc, mac)
    expect([onMac.documents.get('settings'), told(pc), pc.cloud.view().recent[0]]).toMatchObject([{ budgets: { day: 5 }, theme: 'dark' }, [], { code: 'settings', kind: 'settings', projectId: pcProject, names: ['budgets'] }])
  })
})
