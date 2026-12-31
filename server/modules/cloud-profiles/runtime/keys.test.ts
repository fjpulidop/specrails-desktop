/** The keys of a profile change under the whole engine: nothing is lost, nothing made up with the ones of before is taken, and everybody goes on. */
import { randomBytes } from 'crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { documentName, type CloudNotice, type Json } from '../domain/contract'
import { firstKeys, profileCipher } from '../domain/encryption'
import { another, code, differences, settle, spec, title, twoComputers, type Atlas } from '../__fixtures__/atlas'
import { letIn, testComputer, type MemoryProject, type TestComputer } from '../__fixtures__/computers'
import { ALL_FEATURES, FAKE_LIMITS, startFakeCloud, type FakeCloud } from '../__fixtures__/fake-cloud'
import { phone } from '../__fixtures__/phones'
import { createCloudApi } from './cloud-api'
import type { HeldProfile } from './identity-file'
import { keysOf, olderOf } from './profile-keys'
import { refusalOf } from './refusal'
import { writeSealed } from './sealed'
import { createCloudSession, type CloudSession } from './session'

let server: FakeCloud, atlas: Atlas, mac: TestComputer, pc: TestComputer, mini: TestComputer, onMini: MemoryProject
beforeEach(async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  server = startFakeCloud({ features: [...ALL_FEATURES] }); atlas = await twoComputers(server); ({ mac, pc } = atlas);
  ({ computer: mini, project: onMini } = await another('Mini', server, mac, atlas.cloudId))
  await comparing(pc, mini)
  await settle(mac, pc, mini)
})
afterEach(() => { for (const { cloud } of [mac, pc, mini]) void cloud.stop(); vi.restoreAllMocks() })

const idOf = (of: TestComputer): string => of.identity.read()!.device.id
const profileThere = () => server.data.profiles.get(atlas.profile)!
const held = (of: TestComputer): HeldProfile => of.identity.read()!.profiles[atlas.profile]!
const versions = (): number[] => [...new Set([...profileThere().records.values()].map(({ keyVersion }) => keyVersion))].sort()
const status = (of: TestComputer) => { const { state, pending, problem, unopened } = of.cloud.view().profiles[0]!.sync; return { state, pending, ...(problem && { problem: problem.code }), ...(unopened && { unopened }) } }
const FINE = { state: 'synced', pending: 0 }
const told = (of: TestComputer): Array<Extract<CloudNotice, { code: 'unopened' }>> => of.cloud.view().recent.filter(notice => notice.code === 'unopened')
const goBackTo = (copy: FakeCloud['data']): void => { Object.assign(server.data, structuredClone(copy)) }
async function comparing(one: TestComputer, other: TestComputer): Promise<void> {
  await settle(one, other)
  const [mine, theirs] = [[one, other], [other, one]].map(([on, who]) => on!.cloud.view().computers.find(({ id }) => id === idOf(who!))!.compare!)
  await one.cloud.compare(idOf(other), theirs!)
  await other.cloud.compare(idOf(one), mine!)
}
/** Whoever has these keys, and the server on its side, puts this in the place of a document. `rev`: over which one; by default, as one more. */
async function plant(name: string, content: Json, from: HeldProfile, { rev, changedAt = Date.now() + 1_000, body, by = pc }: { rev?: number; changedAt?: number; body?: string; by?: TestComputer } = {}): Promise<string> {
  const cipher = await profileCipher(atlas.profile, from.now ? await keysOf(atlas.profile, from) : await firstKeys(atlas.profile, Buffer.from(from.key, 'base64')), olderOf(from)), profile = profileThere()
  const id = await cipher.id(name), before = profile.records.get(id), next = rev ?? (before?.rev ?? 0) + 1
  const sealed = body ?? Buffer.from(await cipher.seal(id, next, Buffer.from(writeSealed({ name, content, writes: {} })))).toString('base64')
  profile.history.set(++profile.seq, profile.tag = randomBytes(8).toString('hex'))
  profile.records.set(id, { id, rev: next, seq: profile.seq, keyVersion: cipher.version, body: sealed, bytes: sealed.length, claim: null, device: idOf(by), changedAt })
  return id
}
const inAtlas = (local: string): string => documentName(atlas.cloudId, local)
const forged = (number: number): Json => { const made = structuredClone(atlas.onMac.documents.get(`spec/${number}`)) as { record: { title: string }; card: { title: string } }; made.record.title = made.card.title = 'Forged'; return made as unknown as Json }
/** Written, and nobody else has seen it. */
async function closedAfter(computer: TestComputer, path: RegExp, act: () => Promise<unknown>): Promise<void> {
  let done = false
  computer.before = request => { if (done) throw new TypeError('fetch failed'); if (path.test(request)) done = true }
  await act().catch(() => undefined)
  computer.before = null
  await computer.cloud.stop()
}
/** The account of a computer whose app is closed: nothing of its projects is read. */
async function onlyAccountOf(of: TestComputer): Promise<CloudSession> {
  await of.cloud.stop()
  return createCloudSession({ api: createCloudApi({ server: () => server.url, token: () => of.identity.read()!.token, fetch: server.fetch }), identity: of.identity, server: () => server.url, device: () => ({ name: of.name, platform: 'test' }), changed: () => {} })
}

describe('removing a computer', () => {
  it('goes over everything there was, which is sealed again, and those who stay go on', async () => {
    atlas.onPc.edit(15, document => { document.record.title = 'Said by the PC' })
    await settle(pc)
    // The Mac had not seen it.
    await mac.cloud.removeComputer(idOf(pc))
    await settle(mac, mini)
    expect([title(atlas.onMac, 15), title(onMini, 15), versions()]).toEqual(['Said by the PC', 'Said by the PC', [2]])
    onMini.edit(16, document => { document.record.title = 'Said by the Mini' }); await settle(mini, mac)
    expect([title(atlas.onMac, 16), differences(atlas.onMac, onMini), status(mac), status(mini)]).toEqual(['Said by the Mini', [], FINE, FINE])
    expect([mac.cloud.view().conflicts, mini.cloud.view().conflicts, told(mac), told(mini)]).toEqual([[], [], [], []])
    await pc.cloud.sync()
    expect(pc.cloud.view().session).toBe('out')
  })

  it('that writes at that very moment does not lose what it said, nor get anything after it', async () => {
    let time = 0
    mac.before = async request => { if (request === 'POST /v1/keys' && !time++) { atlas.onPc.edit(15, document => { document.record.title = 'At the last moment' }); await pc.cloud.sync() } }
    await mac.cloud.removeComputer(idOf(pc))
    expect(time).toBe(2)
    await settle(mac, mini)
    expect([title(atlas.onMac, 15), title(onMini, 15), status(mini)]).toEqual(['At the last moment', 'At the last moment', FINE])
  })

  it('is told as something to try again when others never stop writing', async () => {
    mac.before = async request => { if (request === 'POST /v1/keys') { atlas.onPc.edit(15, ({ card }) => { card.description = `${card.description as string}.` }); await pc.cloud.sync() } }
    expect(await code(mac.cloud.removeComputer(idOf(pc)))).toBe('keys_busy')
    mac.before = null
    expect(profileThere().keyVersion).toBe(1)
    expect(mac.cloud.view().computers.map(({ name }) => name)).toContain('PC')
  })

  it('is refused in its own words when only that one opens a profile', async () => {
    const team = await pc.cloud.createProfile('Team')
    server.data.profiles.get(team)!.envelopes.delete(idOf(mac)); server.data.profiles.get(team)!.envelopes.delete(idOf(mini))
    await expect(mac.cloud.removeComputer(idOf(pc))).rejects.toMatchObject({ code: 'only_key_there', detail: 'PC' })
  })

  it('and coming in again as another one, it starts from what there is', async () => {
    await mac.cloud.removeComputer(idOf(pc)); await settle(mac, mini)
    await pc.cloud.sync()
    expect(pc.cloud.view().session).toBe('out')
    atlas.onPc.edit(17, document => { document.record.title = 'Meanwhile' })
    expect(await pc.signIn()).toBe('waiting')
    await letIn(mac, pc)
    await settle(pc, mac, mini)
    expect([title(atlas.onMac, 17), differences(atlas.onMac, atlas.onPc), status(pc)]).toEqual(['Meanwhile', [], FINE])
  })
})

describe('what was written with earlier keys', () => {
  it('and this computer never had is not taken, whoever says that wrote it, until the person goes on without it', async () => {
    const old = structuredClone(held(pc))
    await mac.cloud.removeComputer(idOf(pc)); await settle(mac, mini)
    // The one that is out, with its keys and the server on its side.
    const id = await plant(inAtlas('spec/15'), forged(15), old, { by: mini }), fresh = await plant(inAtlas('spec/90'), forged(16), old, { by: mini })
    atlas.onMac.edit(16, document => { document.record.title = 'Goes on later' })
    await settle(mac, mini)
    expect([title(atlas.onMac, 15), title(onMini, 15), atlas.onMac.documents.has('spec/90'), status(mac).problem, status(mini).problem]).toEqual(['Fifteen', 'Fifteen', false, 'waiting_seal', 'waiting_seal'])
    // Nobody seals it again, not even waiting for each other.
    expect([id, fresh].map(record => profileThere().records.get(record)!.keyVersion)).toEqual([1, 1])
    await mac.cloud.goOnWithout(atlas.profile)
    await settle(mac)
    expect([title(atlas.onMac, 15), atlas.onMac.documents.has('spec/90'), mac.cloud.view().conflicts, status(mac)]).toEqual(['Fifteen', false, [], FINE])
    await mini.cloud.goOnWithout(atlas.profile); await settle(mini, mac)
    expect([title(onMini, 15), title(onMini, 16), status(mini)]).toEqual(['Fifteen', 'Goes on later', FINE])
    // Neither is asked again, also after closing and after reading everything again; and what is said from now on goes over it.
    mac.restart(); mac.db.prepare('UPDATE cloud_profiles SET whole = 1').run(); await settle(mac)
    expect([status(mac), profileThere().records.get(id)!.keyVersion]).toEqual([FINE, 1])
    atlas.onMac.edit(15, document => { document.record.title = 'Fifteen, by its owner' }); await settle(mac, mini)
    expect([title(onMini, 15), profileThere().records.get(id)!.keyVersion, status(mini), differences(atlas.onMac, onMini)]).toEqual(['Fifteen, by its owner', 2, FINE, []])
  })

  it('is taken once a computer that had it seals it again', async () => {
    // Said by the PC, which is closed; only the Mini sees it, and the Mac changes the keys without having read it.
    atlas.onPc.edit(15, document => { document.record.title = 'Only the Mini knows' }); await settle(pc); await settle(mini)
    const alone = await onlyAccountOf(mac)
    await alone.refresh(); await alone.changeKeys()
    mac.restart(); await settle(mac)
    expect([title(atlas.onMac, 15), status(mac).problem]).toEqual(['Fifteen', 'waiting_seal'])
    // What the Mac does have, it has sealed already, so that nobody waits for it in turn.
    expect(versions()).toEqual([1, 2])
    await settle(mini)
    mac.clock += 11_000; await settle(mac)
    expect([title(atlas.onMac, 15), versions(), status(mac), status(mini)]).toEqual(['Only the Mini knows', [2], FINE, FINE])
  })

  it('and is taken later too, after the person went on without it', async () => {
    const seen = structuredClone(held(pc)), said = forged(15) as { record: { title: string } }
    said.record.title = 'It was true'
    await mini.cloud.stop()
    const id = await plant(inAtlas('spec/15'), said as unknown as Json, seen, { by: pc })
    mini.restart(); await settle(mini)
    expect(title(onMini, 15)).toBe('It was true')
    await mini.cloud.stop()
    // The Mac never read it: it changes the keys over what the list says.
    const alone = await onlyAccountOf(mac)
    await alone.refresh(); await alone.changeKeys()
    mac.restart(); await settle(mac)
    expect(status(mac).problem).toBe('waiting_seal')
    await mac.cloud.goOnWithout(atlas.profile); await settle(mac)
    expect([title(atlas.onMac, 15), status(mac)]).toEqual(['Fifteen', FINE])
    // Nobody waits for it now, so it is not looked for every minute.
    const from = server.requests.length
    mac.clock += 61_000; await mac.cloud.sync()
    expect(server.requests.slice(from).filter(request => /changes|reseal/.test(request))).toEqual([])
    mini.restart(); await settle(mini)
    expect(profileThere().records.get(id)!.keyVersion).toBe(2)
    mac.clock += 600_000; await settle(mac)
    expect([title(atlas.onMac, 15), status(mac), differences(atlas.onMac, onMini)]).toEqual(['It was true', FINE, []])
  })

  it('and was changed there without anybody saying so is written again as it was', async () => {
    const old = structuredClone(held(pc)), id = await (await profileCipher(atlas.profile, await keysOf(atlas.profile, old))).id(inAtlas('spec/15')), { rev, changedAt } = profileThere().records.get(id)!
    await closedAfter(mac, /POST \/v1\/keys$/, () => mac.cloud.removeComputer(idOf(pc)))
    expect(profileThere().keyVersion).toBe(2)
    // The same number and the same moment, with something else in it, before anybody seals it again.
    await plant(inAtlas('spec/15'), forged(15), old, { rev, changedAt, by: mini })
    mac.restart(); await settle(mac, mini)
    expect([title(atlas.onMac, 15), title(onMini, 15), profileThere().records.get(id)!.keyVersion, status(mac), status(mini)]).toEqual(['Fifteen', 'Fifteen', 2, FINE, FINE])
    expect(profileThere().records.get(id)!.rev).toBe(rev + 1)
    // And somebody that comes in later reads the true one.
    const { project } = await another('Late', server, mac, atlas.cloudId)
    expect(title(project, 15)).toBe('Fifteen')
  })

  it('is not brought back with a later number from an earlier state, as if somebody had just written it', async () => {
    const old = structuredClone(held(pc)), first = structuredClone(atlas.onMac.documents.get('spec/15'))!
    atlas.onMac.edit(15, document => { document.record.title = 'Corrected' }); await settle(mac, pc, mini)
    await mac.cloud.removeComputer(idOf(pc)); await settle(mac, mini)
    await plant(inAtlas('spec/15'), first, old, { by: mini }); await settle(mac, mini)
    expect([title(atlas.onMac, 15), title(onMini, 15), status(mac).problem]).toEqual(['Corrected', 'Corrected', 'waiting_seal'])
  })
})

describe('what was on its way when the keys changed', () => {
  it.each([['before', 'did not get there'], ['after', 'did, and nobody was told']] as const)('goes once, with the new ones, when it %s the server (%s)', async when => {
    atlas.onPc.edit(15, document => { document.record.title = 'On its way' })
    server.failNext(when, { path: /POST .*changes$/ })
    await pc.cloud.sync()
    expect(status(pc).state).toBe('offline')
    await mini.cloud.changeKeys()
    const { seq } = profileThere()
    await settle(pc, mac, mini)
    expect([title(atlas.onMac, 15), title(onMini, 15), versions(), status(pc), pc.cloud.view().conflicts]).toEqual(['On its way', 'On its way', [2], FINE, []])
    expect(profileThere().seq - seq).toBe(when === 'before' ? 1 : 0)
  })

  it('goes with them when they change between reading and writing', async () => {
    let time = 0
    pc.before = async request => { if (/POST .*changes$/.test(request) && !time++) await mini.cloud.changeKeys() }
    atlas.onPc.edit(15, document => { document.record.title = 'In between' })
    await settle(pc, mac)
    expect([title(atlas.onMac, 15), status(pc), status(mac), versions()]).toEqual(['In between', FINE, FINE, [2]])
  })

  it('is refused to a Specrails that knows nothing of keys, and nobody takes what it wrote with the first one', async () => {
    const old = structuredClone(held(pc)), { token } = pc.identity.read()!
    await mac.cloud.changeKeys(); await settle(mac, mini)
    const cipher = await profileCipher(atlas.profile, await firstKeys(atlas.profile, Buffer.from(old.key, 'base64'))), id = await cipher.id(inAtlas('spec/15')), { rev } = profileThere().records.get(id)!
    const body = Buffer.from(await cipher.seal(id, rev + 1, Buffer.from(writeSealed({ name: inAtlas('spec/15'), content: forged(15), writes: {} })))).toString('base64')
    const write = async (format: number): Promise<unknown> => (await server.fetch(`${server.url}/v1/profiles/${atlas.profile}/changes`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ changeId: crypto.randomUUID(), format, epochs: {}, records: [{ id, rev, claim: null, body }] }) })).json()
    expect([await write(1), await write(2)]).toMatchObject([{ error: 'format_mismatch' }, { error: 'key_changed' }])
    await settle(mac, mini)
    expect([title(atlas.onMac, 15), title(onMini, 15), status(mac)]).toEqual(['Fifteen', 'Fifteen', FINE])
  })
})

describe('keys that are not here', () => {
  it('stop only that profile, with what was changed here waiting, until letters are compared', async () => {
    // Mini was let in by the Mac, and Late by the Mini: the PC knows nothing of Late.
    const { computer: late, project } = await another('Late', server, mini, atlas.cloudId)
    await late.cloud.changeKeys()
    atlas.onPc.edit(15, document => { document.record.title = 'Waiting on the PC' })
    await settle(pc)
    expect([status(pc), title(atlas.onPc, 15), pc.cloud.view().keys!.without]).toEqual([{ state: 'attention', pending: 1, problem: 'waiting_key' }, 'Waiting on the PC', [{ id: idOf(late), name: 'Late' }]])
    // Not even what could be read of it before is asked for.
    const from = server.requests.length
    await pc.cloud.sync()
    expect(server.requests.slice(from).filter(request => /changes|claims/.test(request))).toEqual([])
    await comparing(pc, late)
    await settle(late, pc)
    expect([status(pc), title(project, 15), differences(project, atlas.onPc)]).toEqual([FINE, 'Waiting on the PC', []])
  })

  it('or until the person changes them from the ones there were here', async () => {
    const { computer: late, project } = await another('Late', server, mini, atlas.cloudId)
    await late.cloud.changeKeys()
    project.edit(16, document => { document.record.title = 'Said by Late' }); await settle(late)
    atlas.onPc.edit(15, document => { document.record.title = 'Said by the PC' })
    await settle(pc)
    await pc.cloud.changeKeys(atlas.profile); await settle(pc)
    expect(profileThere().keyVersion).toBe(3)
    // What Late wrote with the ones that the PC never had waits for somebody that did.
    expect([title(atlas.onPc, 16), status(pc).problem]).toEqual(['Sixteen', 'waiting_seal'])
    // The Mini, that both know, gives the new ones to Late.
    await settle(mini, late)
    for (const each of [pc, mini]) { each.clock += 11_000; await settle(each) }
    await settle(late, pc, mini)
    expect([title(atlas.onPc, 16), title(onMini, 15), status(pc), status(mini), status(late)]).toEqual(['Said by Late', 'Said by the PC', FINE, FINE, FINE])
  })
})

describe('something that does not open', () => {
  it('is put aside and told once, and everything else goes on', async () => {
    await mac.cloud.changeKeys(); await settle(mac, pc, mini)
    const id = await plant(inAtlas('spec/15'), null, held(mac), { body: randomBytes(300).toString('base64') }), before = structuredClone(atlas.onMac.documents.get('spec/15'))
    await plant(inAtlas('spec/95'), null, held(mac), { body: randomBytes(300).toString('base64') })
    atlas.onPc.edit(16, document => { document.record.title = 'Sixteen, better' }); await settle(pc, mac)
    expect([atlas.onMac.documents.get('spec/15'), title(atlas.onMac, 16), atlas.onMac.documents.has('spec/95')]).toEqual([before, 'Sixteen, better', false])
    expect(status(mac)).toEqual({ ...FINE, unopened: { count: 2, known: 1 } })
    const notice = { code: 'unopened', at: expect.any(String), projectId: '', name: 'Personal', count: 2, items: [{ kind: 'spec', key: '15', title: 'Fifteen' }] }
    expect(told(mac)).toEqual([notice])
    mac.restart(); mac.db.prepare('UPDATE cloud_profiles SET whole = 1').run(); await settle(mac)
    expect([told(mac), status(mac), profileThere().records.get(id)!.device]).toEqual([[notice], { ...FINE, unopened: { count: 2, known: 1 } }, idOf(pc)])
    // One that it writes well later is taken as always.
    atlas.onPc.edit(15, document => { document.record.title = 'Fifteen, from the PC' }); await settle(pc, mac)
    expect([title(atlas.onMac, 15), status(mac)]).toEqual(['Fifteen, from the PC', { ...FINE, unopened: { count: 1, known: 0 } }])
  })

  it('gives way to what is changed here, or to all that is here if the person says so', async () => {
    const garbage = { body: randomBytes(300).toString('base64') }
    const [one, other] = [await plant(inAtlas('spec/15'), null, held(mac), garbage), await plant(inAtlas('spec/16'), null, held(mac), garbage)]
    await settle(mac)
    expect(status(mac).unopened).toEqual({ count: 2, known: 2 })
    atlas.onMac.edit(15, document => { document.record.title = 'Changed here' }); await settle(mac)
    expect([profileThere().records.get(one)!.device, profileThere().records.get(other)!.device, status(mac).unopened]).toEqual([idOf(mac), idOf(pc), { count: 1, known: 1 }])
    await mac.cloud.writeOver(atlas.profile); await settle(mac, mini)
    expect([profileThere().records.get(other)!.device, status(mac), title(onMini, 15), title(onMini, 16)]).toEqual([idOf(mac), FINE, 'Changed here', 'Sixteen'])
  })

  it('does not make anybody lose what they had when who comes back writes over it without having seen it', async () => {
    await mini.cloud.stop()
    atlas.onPc.edit(15, document => { document.record.title = 'Said by the PC' }); await settle(pc, mac)
    // Right after it, and before what the Mini writes.
    const changedAt = Math.max(...[...profileThere().records.values()].map(record => record.changedAt)) + 1
    await plant(inAtlas('spec/15'), null, held(mac), { body: randomBytes(300).toString('base64'), changedAt }); await settle(mac, pc)
    expect(status(mac).unopened).toEqual({ count: 1, known: 1 })
    onMini.edit(15, document => { document.record.title = 'Said by the Mini' })
    await vi.waitFor(() => expect(Date.now()).toBeGreaterThan(changedAt))
    mini.restart(); await settle(mini, mac, pc)
    for (const [each, project] of [[mac, atlas.onMac], [pc, atlas.onPc]] as const) {
      const [conflict] = each.cloud.view().conflicts, both = [title(project, 15), JSON.stringify(conflict)].join()
      expect(both, each.name).toContain('Said by the PC')
      expect(both, each.name).toContain('Said by the Mini')
    }
  })

  it('does not make anybody lose what they had when two of them put it right at once', async () => {
    await mac.cloud.stop()
    atlas.onPc.edit(15, ({ card }) => { card.assignee = 'Said by the PC' }); await settle(pc)
    // Right after it, and before what the Mac writes.
    const changedAt = Math.max(...[...profileThere().records.values()].map(record => record.changedAt)) + 1
    await plant(inAtlas('spec/15'), null, held(mini), { body: randomBytes(300).toString('base64'), changedAt }); await settle(pc)
    await vi.waitFor(() => expect(Date.now()).toBeGreaterThan(changedAt))
    mac.restart(); await settle(mac)
    expect([status(mac).unopened, status(pc).unopened]).toEqual([{ count: 1, known: 1 }, { count: 1, known: 1 }])
    await mac.cloud.writeOver(atlas.profile); await pc.cloud.writeOver(atlas.profile); await settle(mac, pc)
    // The Mac never had it: the person decides on the PC.
    expect(pc.cloud.view().conflicts).toMatchObject([{ about: { kind: 'spec', key: '15' }, inForce: 'cloud', kept: null, other: 'Said by the PC' }])
    expect([differences(atlas.onMac, atlas.onPc), status(mac), status(pc)]).toEqual([[], FINE, { ...FINE, state: 'attention' }])
  })

  it('says another name inside than the one it has: it is as if it did not open', async () => {
    const id = await plant(inAtlas('spec/15'), forged(15), held(mac)), record = profileThere().records.get(id)!, other = await plant(inAtlas('spec/16'), forged(16), held(mac))
    // One in the place of the other.
    const { rev } = profileThere().records.get(other)!
    Object.assign(profileThere().records.get(other)!, { body: record.body, rev })
    await settle(mini)
    expect([title(onMini, 16), status(mini).unopened]).toEqual(['Sixteen', { count: 1, known: 1 }])
  })
})

describe('a server that goes back to a copy from before', () => {
  it.each(['mac', 'mini'] as const)('gets everything that was said since, with higher keys, whoever finds out first (%s)', async first => {
    atlas.onPc.edit(17, document => { document.record.title = 'Seventeen, before' }); await settle(pc, mac, mini)
    const copy = structuredClone(server.data)
    await mac.cloud.removeComputer(idOf(pc)); await settle(mac, mini)
    atlas.onMac.edit(15, document => { document.record.title = 'Fifteen, since' }); onMini.edit(16, document => { document.record.title = 'Sixteen, since' })
    onMini.set('spec/18', spec(18, 'Eighteen, since')); await settle(mac, mini, mac)
    goBackTo(copy)
    // The one that was removed is in again, for that server, and writes.
    atlas.onPc.edit(17, document => { document.record.title = 'From who was removed' }); await pc.cloud.sync()
    const [one, other] = first === 'mac' ? [mac, mini] : [mini, mac]
    for (const each of [one, other, one, other]) { each.clock += 61_000; await settle(each) }
    for (const each of [mac, mini]) await each.cloud.goOnWithout(atlas.profile)
    await settle(mac, mini)
    expect([title(atlas.onMac, 15), title(atlas.onMac, 16), title(atlas.onMac, 17), title(atlas.onMac, 18)]).toEqual(['Fifteen, since', 'Sixteen, since', 'Seventeen, before', 'Eighteen, since'])
    expect([differences(atlas.onMac, onMini), status(mac), status(mini)]).toEqual([[], FINE, FINE])
    expect(profileThere().keyVersion).toBeGreaterThan(2)
    expect(server.data.devices.get(idOf(pc))!.state).toBe('revoked')
    await pc.cloud.sync()
    expect(pc.cloud.view().session).toBe('out')
  })

  it('and to before everything was sealed again, which nobody would see, gets it sealed again', async () => {
    await closedAfter(mac, /POST \/v1\/keys$/, () => mac.cloud.changeKeys())
    const copy = structuredClone(server.data)
    mac.restart(); await settle(mac, pc, mini)
    expect(versions()).toEqual([2])
    goBackTo(copy)
    await settle(mac, pc, mini)
    expect(versions()).toEqual([1])
    // Somebody that comes in now would wait for ever.
    pc.clock += 3_601_000; await settle(pc)
    expect([versions(), status(pc)]).toEqual([[2], FINE])
  })

  it('and has the first keys again is not asked for ever by one that had others and signs in once more', async () => {
    const copy = structuredClone(server.data)
    await mac.cloud.changeKeys(); await settle(mac)
    // The app goes on open: what it had sealed with the other ones is still in its memory.
    await mac.cloud.signOut(); goBackTo(copy)
    await mac.signIn(); await letIn(pc, mac); await settle(mac, pc)
    expect([held(mac).now, status(mac)]).toEqual([undefined, FINE])
    mac.clock += 3_601_000; await settle(mac)
    const asked = server.requests.length
    for (let minute = 0; minute < 3; minute++) { mac.clock += 61_000; await mac.cloud.sync() }
    expect(server.requests.slice(asked).filter(request => request.includes('/profiles/'))).toEqual([])
    expect(status(mac)).toEqual(FINE)
  })
})

describe('a phone', () => {
  it('reads all of it once it is let in, and nothing of how to seal for the recovery code', async () => {
    const secret = await mac.cloud.createRecovery(); await mac.cloud.recoveryKept(secret); await settle(mac, pc, mini)
    const mobile = await phone(server)
    await mac.cloud.sync()
    const { letters, phone: isPhone } = mac.cloud.view().computers.find(({ id }) => id === mobile.id)!
    expect([isPhone, letters]).toEqual([true, await mobile.letters(idOf(mac))])
    expect(await code(mac.cloud.approve(mobile.id, 'AAAA-AAAA-AAAA-AAAA'))).toBe('letters_differ')
    expect(profileThere().keyVersion).toBe(1)
    await mac.cloud.approve(mobile.id, letters!.toLowerCase())
    await settle(mac, pc, mini)
    const all = await mobile.read(atlas.profile, idOf(mac)), { seal, publicKey } = mac.identity.read()!.recovery!
    expect(all.find(({ name }) => name === inAtlas('spec/15'))!.content).toMatchObject({ record: { title: 'Fifteen' } })
    expect(all.find(({ name }) => name === 'trust/recovery')!.content).toMatchObject({ publicKey, hidden: expect.any(String) })
    expect(JSON.stringify(all)).not.toContain(seal)
    for (const { body } of profileThere().records.values()) expect(Buffer.from(body, 'base64').toString()).not.toContain(seal)
    // Everybody goes on, also with the code, and the phone is nobody who could be building anything.
    expect([status(mac), status(pc), status(mini), versions()]).toEqual([FINE, FINE, FINE, [2]])
    expect(pc.identity.read()!.recovery).toEqual({ seal, publicKey })
    expect(pc.cloud.view().keys!.stops).toEqual([])

    await mac.cloud.removeComputer(mobile.id); await settle(mac, pc, mini)
    expect([profileThere().keyVersion, versions(), status(pc)]).toEqual([3, [3], FINE])
  })

  it('more than the account can have is told in its own words', async () => {
    const letsIn = async (id: string): Promise<string> => {
      await mac.cloud.sync()
      return mac.cloud.approve(id, mac.cloud.view().computers.find(known => known.id === id)!.letters!).then(() => 'ok', error => refusalOf(error)!.code)
    }
    // It was waiting already when the last of the others came in.
    const late = await phone(server)
    for (let one = 0; one < FAKE_LIMITS.phones; one++) expect(await letsIn((await phone(server)).id)).toBe('ok')
    expect(await letsIn(late.id)).toBe('too_many_phones')
  })

  it('does not change the keys of a profile that was made elsewhere before having what is in it', async () => {
    const mobile = await phone(server)
    await mobile.letters(idOf(mac)); await mac.cloud.sync()
    await mac.cloud.approve(mobile.id, mac.cloud.view().computers.find(({ id }) => id === mobile.id)!.letters!); await settle(mac, pc)
    // The PC never compared the letters of the phone. It makes a profile with a project, and is switched off.
    const team = await pc.cloud.createProfile('Team'), project = pc.addProject('beta')
    project.set('spec/1', spec(1, 'One')); await pc.cloud.share('beta', team); await settle(pc); await pc.cloud.stop()
    for (let time = 0; time < 3; time++) { mac.clock += 61_000; await mac.cloud.sync() }
    const { problem } = mac.cloud.view().profiles.find(({ id }) => id === team)!.sync
    expect([problem, server.data.profiles.get(team)!.keyVersion]).toEqual([undefined, 2])
    expect((await mobile.read(team, idOf(mac))).some(({ name }) => name.endsWith('/spec/1'))).toBe(true)
  })
})

/** Everything the phone can read, now and in what was sealed again. */
const opened = async (from: HeldProfile): Promise<string> => {
  const cipher = await profileCipher(atlas.profile, await keysOf(atlas.profile, from), olderOf(from))
  return (await Promise.all([...profileThere().records.values()].filter(({ keyVersion }) => keyVersion === cipher.version).map(async ({ id, rev, body, keyVersion }) => Buffer.from(await cipher.open(id, rev, Buffer.from(body, 'base64'), keyVersion)).toString()))).join('\n')
}
describe('how to seal for the recovery code', () => {
  // A phone has the keys of now, and with it could pass for the code.
  it('is said to nobody in clear once the keys change, whatever is known here of the code', async () => {
    const secret = await mac.cloud.createRecovery(); await mac.cloud.recoveryKept(secret); await settle(mac, pc, mini)
    const { seal } = mac.identity.read()!.recovery!
    await mac.cloud.stop(); await mini.cloud.stop()
    // The cloud says that another code is in force, which nobody here made.
    const real = [...server.data.recovery.values()][0]!
    real.publicKey = 'AAAA' + real.publicKey.slice(4)
    await pc.cloud.changeKeys(); await settle(pc)
    expect(profileThere().keyVersion).toBe(2)
    expect(await opened(held(pc))).not.toContain(`"seal":`)
  })

  it('nor when the document was written again there without anybody saying so', async () => {
    const secret = await mac.cloud.createRecovery(); await mac.cloud.recoveryKept(secret); await settle(mac, pc, mini)
    const { seal, publicKey } = mac.identity.read()!.recovery!
    await mac.cloud.stop(); await mini.cloud.stop()
    const real = [...server.data.recovery.values()][0]!
    real.publicKey = 'AAAA' + real.publicKey.slice(4)
    const first = held(pc), id = await (await profileCipher(atlas.profile, await firstKeys(atlas.profile, Buffer.from(first.key, 'base64')), [])).id('trust/recovery'), before = profileThere().records.get(id)!
    await plant('trust/recovery', { publicKey, seal: seal.slice(0, -8) + 'AAAAAAA=' }, first, { rev: before.rev, changedAt: before.changedAt })
    await pc.cloud.changeKeys(); await settle(pc)
    expect(await opened(held(pc))).not.toContain(`"seal":`)
  })

  it('goes hidden with the keys of now, never with the ones of before', async () => {
    const secret = await mac.cloud.createRecovery(); await mac.cloud.recoveryKept(secret); await settle(mac, pc, mini)
    await mac.cloud.changeKeys(); await settle(mac, pc, mini)
    const { publicKey } = mac.identity.read()!.recovery!, real = [...server.data.recovery.values()][0]!
    await mac.cloud.stop(); await mini.cloud.stop()
    // The PC does not know which code is in force while it seals everything again.
    real.publicKey = 'AAAA' + publicKey.slice(4)
    await pc.cloud.changeKeys(); await settle(pc)
    expect(await opened(held(pc))).not.toContain('hidden')
    real.publicKey = publicKey
    mac.restart(); mini.restart(); await settle(mac, mini, pc)
    expect((await opened(held(pc))).match(/hidden/g)).toHaveLength(1)
    expect([status(mac), status(pc), status(mini), pc.identity.read()!.recovery?.publicKey]).toEqual([FINE, FINE, FINE, publicKey])
  })
})

describe('a server that says no longer that it can change keys', () => {
  it('is not written to nor read, and the person knows why until it can again', async () => {
    await mac.cloud.changeKeys(); await settle(mac, pc, mini)
    server.features = undefined
    atlas.onMac.set('spec/20', spec(20, 'Meanwhile'))
    const { seq } = profileThere()
    mac.clock += 61_000; await mac.cloud.sync()
    expect([status(mac), profileThere().seq]).toEqual([expect.objectContaining({ problem: 'older_cloud' }), seq])
    expect(await mac.cloud.removeComputer(idOf(pc)).catch(error => refusalOf(error))).toMatchObject({ code: 'refused', detail: 'older_cloud' })
    server.features = [...ALL_FEATURES]
    mac.clock += 61_000; await settle(mac, pc, mini)
    expect([status(mac), title(onMini, 20)]).toEqual([FINE, 'Meanwhile'])
  })
})

describe('what the person is told before', () => {
  it('names the computers that would stop, which are the ones that have not said a version that goes on, only while there are first keys to change', async () => {
    const stops = (): string[] => mac.cloud.view().keys!.stops.map(({ name }) => name)
    expect(stops()).toEqual([])
    pc.host.version = '4.1.9'; await settle(pc, mac)
    expect(stops()).toEqual(['PC'])
    pc.host.version = 'soon'; await settle(pc, mac)
    expect(stops()).toEqual(['PC'])
    pc.host.version = '5.0.0-rc.1'; await settle(pc, mac)
    expect(stops()).toEqual([])
    // One that is let in and has a Specrails from before this says nothing.
    const old = testComputer('Old', server)
    old.before = request => { if (/^POST .*changes/.test(request)) throw new TypeError('fetch failed') }
    await old.signIn(); await letIn(mac, old); await settle(mac)
    expect(stops()).toEqual(['Old'])
    await mac.cloud.changeKeys()
    expect(stops()).toEqual([])
    void old.cloud.stop()
  })

  it('is that keys do not change, with a server that does not know how to', async () => {
    server = startFakeCloud(); atlas = await twoComputers(server)
    expect(atlas.mac.cloud.view().keys).toBeUndefined()
    expect(await code(atlas.mac.cloud.changeKeys())).toBe('keys_unsupported')
    await atlas.mac.cloud.removeComputer(idOf(atlas.pc)); await settle(atlas.mac)
    expect([profileThere().keyVersion, profileThere().format, status(atlas.mac)]).toEqual([1, 1, FINE])
    server.features = [...ALL_FEATURES]; atlas.mac.clock += 61_000; await settle(atlas.mac)
    expect(atlas.mac.cloud.view().keys).toMatchObject({ kept: [{ name: 'PC' }], stops: [] })
    atlas.mac.cloud.stop(); atlas.pc.cloud.stop()
  })
})
