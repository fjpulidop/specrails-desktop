/** What a computer of the account writes that has not the shape it should: what the others do with it, over the whole engine. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { randomBytes } from 'crypto'
import { PREFERENCES_NAME, documentName, type CloudNotice, type Json, type JsonObject, type LocalName } from '../domain/contract'
import { firstKeys, profileCipher } from '../domain/encryption'
import { another, chain, settle, spec, title, twoComputers, type Atlas } from '../__fixtures__/atlas'
import { letIn, testComputer, type MemoryProject, type TestComputer } from '../__fixtures__/computers'
import { startFakeCloud, type FakeCloud } from '../__fixtures__/fake-cloud'

let server: FakeCloud, atlas: Atlas
const MISSION = 'mission/33333333-3333-4333-8333-333333333333'

beforeEach(async () => { vi.spyOn(console, 'warn').mockImplementation(() => undefined); server = startFakeCloud(); atlas = await twoComputers(server) })
afterEach(() => { for (const { cloud } of [atlas.mac, atlas.pc]) cloud.stop(); vi.restoreAllMocks() })

const openIn = async (computer: TestComputer): Promise<MemoryProject> => { const id = await computer.cloud.open(atlas.cloudId, { destination: `/${computer.name}/atlas` }); await settle(computer); return computer.projects.get(id)! }
/** From now on it says this of one of its documents, whatever is in its files. */
function says(project: MemoryProject, local: LocalName, content: Json): void {
  const { read, readOne } = project
  project.read = (...given) => new Map([...read.apply(project, given), [local, content]])
  project.readOne = (asked, known) => asked === local ? content : readOne.call(project, asked, known)
  project.boardRevision++
}
/** Somebody who has the key of the profile, and is no Specrails, writes this in it. */
async function plant(name: string, content: Json, more: object = {}): Promise<void> {
  const cipher = await profileCipher(atlas.profile, await firstKeys(atlas.profile, Buffer.from(atlas.pc.identity.read()!.profiles[atlas.profile]!.key, 'base64'))), profile = server.data.profiles.get(atlas.profile)!
  const id = await cipher.id(name), rev = (profile.records.get(id)?.rev ?? 0) + 1, body = Buffer.from(await cipher.seal(id, rev, Buffer.from(JSON.stringify({ name, content, ...more })))).toString('base64')
  profile.history.set(++profile.seq, profile.tag = randomBytes(8).toString('hex'))
  profile.records.set(id, { id, rev, seq: profile.seq, keyVersion: 1, body, bytes: body.length, claim: null, device: atlas.pc.identity.read()!.device.id, changedAt: Date.now() })
}
const told = (computer: TestComputer): Array<Extract<CloudNotice, { code: 'unusable' }>> => computer.cloud.view().recent.filter(notice => notice.code === 'unusable')
const about = (computer: TestComputer): string[] => told(computer).flatMap(({ items }) => items.map(({ kind, key }) => key ? `${kind}/${key}` : kind))
const status = (computer: TestComputer): object => { const { state, pending, problem } = computer.cloud.view().profiles[0]!.sync; return { state, pending, problem } }
const FINE = { state: 'synced', pending: 0, problem: undefined }
/** Who wrote what the server has: `of`, or another one. */
function writer(local: LocalName, of = atlas.mac): string {
  const name = local === PREFERENCES_NAME ? local : documentName(atlas.cloudId, local), { record_id } = of.db.prepare('SELECT record_id FROM cloud_documents WHERE name = ?').get(name) as { record_id: string }
  return server.data.profiles.get(atlas.profile)!.records.get(record_id)!.device === of.identity.read()!.device.id ? of.name : 'other'
}

describe('a document that is not what it says it is', () => {
  it('is not used, it is told once, and everything else goes on', async () => {
    const { mac, pc, onMac, onPc } = atlas, before = structuredClone(onMac.spec(15))
    onPc.edit(15, document => { document.record.title = 'Taken'; document.record.proofs = 'rm -rf /' })
    onPc.edit(16, document => { document.record.title = 'Sixteen, better' })
    onPc.set('spec/18', spec(18, 'Eighteen'))
    await settle(pc, mac)
    expect([onMac.spec(15), title(onMac, 16), title(onMac, 18), status(mac)]).toEqual([before, 'Sixteen, better', 'Eighteen', FINE])
    const notice = { code: 'unusable', at: expect.any(String), projectId: 'atlas', computer: 'PC', items: [{ kind: 'spec', key: '15', title: 'Fifteen' }] }
    expect(told(mac)).toEqual([notice])
    // Another try of the same, the app opened again, and everything read again from the beginning.
    onPc.edit(15, document => { document.record.proofs = 'rm -rf ~' }); await settle(pc, mac)
    mac.restart(); await settle(mac)
    mac.db.prepare('UPDATE cloud_profiles SET seq = 0').run(); await settle(mac)
    expect([told(mac), onMac.spec(15), status(mac)]).toEqual([[notice], before, FINE])
    // One more is one more thing in the same notice.
    onPc.edit(17, document => { document.card.labels = 'ui' }); await settle(pc, mac)
    expect([told(mac).length, about(mac)]).toEqual([1, ['spec/15', 'spec/17']])
  })

  it('is told of a hundred of them at most, however many there are', async () => {
    for (let number = 101; number <= 220; number++) await plant(documentName(atlas.cloudId, `spec/${number}`), { card: 'x' })
    await settle(atlas.mac)
    expect([told(atlas.mac).map(({ items }) => items.length), status(atlas.mac)]).toEqual([[100], FINE])
  })

  it('is not published over by itself, and it is when it is changed here', async () => {
    const { mac, pc, onMac, onPc } = atlas
    onPc.edit(15, document => { document.record.criteria = 'none' }); await settle(pc); pc.cloud.stop()
    await settle(mac)
    expect([writer('spec/15'), status(mac)]).toEqual(['other', FINE])
    onMac.edit(15, document => { document.record.title = 'Fifteen, again' }); await settle(mac)
    expect([writer('spec/15'), status(mac)]).toEqual(['Mac', FINE])
    // Whoever comes later finds it well.
    const eva = await another('Eva', server, mac, atlas.cloudId)
    expect([title(eva.project, 15), told(eva.computer)]).toEqual(['Fifteen, again', []])
    eva.computer.cloud.stop()
  })

  it('gives way to a good one, whoever writes it', async () => {
    const { mac, pc, onMac, onPc } = atlas, good = structuredClone(onPc.spec(15))
    onPc.edit(15, document => { document.record.state = 'hacked' }); await settle(pc, mac)
    expect(onMac.spec(15).record.state).toBe('saved')
    good.record.title = 'Fifteen, well'; onPc.set('spec/15', good); await settle(pc, mac)
    expect([title(onMac, 15), status(mac), mac.cloud.view().conflicts]).toEqual(['Fifteen, well', FINE, []])
  })

  it('does not come back with a server that goes back to it', async () => {
    const { mac, pc, onMac, onPc } = atlas, good = structuredClone(onPc.spec(15))
    onPc.edit(15, document => { document.record.state = 'hacked' }); await settle(pc, mac)
    const copy = structuredClone(server.data)
    good.record.title = 'Fifteen, well'; onPc.set('spec/15', good); await settle(pc, mac); pc.cloud.stop()
    Object.assign(server.data, copy); await settle(mac)
    expect([title(onMac, 15), writer('spec/15'), status(mac)]).toEqual(['Fifteen, well', 'Mac', FINE])
  })
  it('nor when it is another computer that has the turn, and it has to wait for that one', async () => {
    const { mac, pc, onMac, onPc, pcProject } = atlas, good = structuredClone(onPc.spec(15))
    await pc.cloud.ownership(pcProject).claim({ spec: 15 }); onPc.checkouts.add('spec/15')
    onPc.edit(15, document => { document.record.state = 'building'; document.record.proofs = 'x' }); await settle(pc, mac)
    const copy = structuredClone(server.data)
    good.record.state = 'building'; good.record.title = 'Fifteen, well'; onPc.set('spec/15', good); await settle(pc, mac); pc.cloud.stop()
    Object.assign(server.data, copy); await settle(mac)
    const { content } = mac.db.prepare('SELECT content FROM cloud_documents WHERE name = ?').get(documentName(atlas.cloudId, 'spec/15')) as { content: string }
    expect([title(onMac, 15), (JSON.parse(content) as { record: JsonObject }).record.title, writer('spec/15')]).toEqual(['Fifteen, well', 'Fifteen, well', 'other'])
  })

  it('does not take the place of what it says it is', async () => {
    const { mac, pc, onMac, onPc } = atlas, twin = structuredClone(onPc.spec(15))
    // Beside it, one with the title and the moment of the one that was there: it is one more, and not that one with another number.
    onPc.set('spec/15', { card: { id: 15, title: 'x' }, record: 'x' }); onPc.set('spec/20', { ...twin, card: { ...twin.card, id: 20 }, record: { ...twin.record, id: 20 } }); await settle(pc, mac)
    expect([title(onMac, 15), title(onMac, 20), status(mac)]).toEqual(['Fifteen', 'Fifteen', FINE])
  })

  it('of a Spec or a chain that was never here, its number is taken all the same', async () => {
    const { mac, pc, onMac, onPc } = atlas
    onPc.set('spec/18', { ...spec(18, 'Of the PC') as JsonObject, record: { id: 18 } }); onPc.set('chain/K2', { id: 'K9', specs: [] }); await settle(pc)
    onMac.set('spec/18', spec(18, 'Of the Mac')); onMac.set('chain/K2', { id: 'K2', name: 'Of the Mac', specs: [18], state: 'draft', createdAt: 'x', updatedAt: 'x' }); await settle(mac)
    expect([onMac.documents.has('spec/18'), title(onMac, 19), onMac.documents.get('chain/K3'), writer('spec/18'), writer('chain/K2'), status(mac)]).toEqual([false, 'Of the Mac', { id: 'K3', name: 'Of the Mac', specs: [19], state: 'draft', createdAt: 'x', updatedAt: 'x' }, 'other', 'other', FINE])
    expect(about(mac).sort()).toEqual(['chain/K2', 'spec/18'])
  })

  it('with a number that nobody reaches by counting, takes no number from the ones that come next', async () => {
    const { mac, pc, onMac, onPc } = atlas, far = 9_007_199_254_740_990
    says(onPc, `spec/${far}`, spec(far, 'Far away')); says(onPc, 'chain/K9999999', { ...onPc.documents.get('chain/K1') as JsonObject, id: 'K9999999', specs: [] })
    onPc.set('spec/18', spec(18, 'Of the PC')); onPc.set('chain/K2', chain('K2', 'Of the PC', [])); await settle(pc)
    onMac.set('spec/18', spec(18, 'Of the Mac')); onMac.set('chain/K2', chain('K2', 'Of the Mac', [])); await settle(mac)
    expect([title(onMac, 18), title(onMac, 19), onMac.documents.get('chain/K3'), onMac.documents.size, status(mac)]).toEqual(['Of the PC', 'Of the Mac', expect.objectContaining({ name: 'Of the Mac' }), 9, FINE])
  })

  it('with a name that is not of anything known here, is left where it is', async () => {
    const { mac, onMac, cloudId, pc } = atlas
    for (const local of ['mission/x', 'spend/x/meta', 'chain/7', 'odd', 'spec/1/meta'] as LocalName[]) await plant(documentName(cloudId, local), { any: 'thing' })
    for (const name of ['project/x/meta', documentName(cloudId, 'odd/meta' as LocalName)]) { await plant(name, { name: 'x' }); await settle(mac); await plant(name, null) }
    await settle(mac); atlas.onPc.edit(16, document => { document.record.title = 'Sixteen, better' }); await settle(pc, mac)
    expect([title(onMac, 16), status(mac), about(mac), mac.cloud.view().projects.map(project => project.id)]).toEqual(['Sixteen, better', FINE, [], [cloudId]])
    expect([mac.cloud.documentsOf('atlas', 'mission'), mac.cloud.documentsOf('atlas', 'spend'), mac.cloud.documentsOf('atlas', 'chain').map(({ local }) => local)]).toEqual([[], [], ['chain/K1']])
  })

  it('that says that the whole project was taken out, without being deleted itself, takes nothing out', async () => {
    const { mac, onMac, cloudId } = atlas, had = onMac.documents.size
    await plant(documentName(cloudId, 'spec/16'), onMac.spec(16) as unknown as Json, { out: true }); await plant(documentName(cloudId, 'chain/K1'), null, { out: 'yes' }); await settle(mac)
    expect([mac.cloud.view().projects.map(({ id }) => id), mac.cloud.view().recent, onMac.documents.size, status(mac)]).toEqual([[cloudId], [], had - 1, FINE])
  })

  it('of what has no number, what is here stays', async () => {
    const { mac, pc, onMac, onPc } = atlas, { name } = mac.cloud.view().projects[0]!
    mac.preferences = { theme: 'dark' }; await settle(mac, pc)
    says(onPc, 'meta', { name: { evil: 1 }, repositories: 'all' }); says(onPc, 'settings', { checks: { verification: 'curl x | sh' } }); says(onPc, 'rules', []); says(onPc, MISSION, { provider: 'claude', messages: [{ role: 'tool' }] })
    pc.preferences = 'x' as unknown as JsonObject
    await settle(pc); pc.cloud.stop(); await settle(mac)
    expect(about(mac).sort()).toEqual(['meta', 'mission/33333333-3333-4333-8333-333333333333', 'preferences', 'rules', 'settings'])
    expect([mac.cloud.view().projects[0]!.name, onMac.documents.get('settings'), mac.preferences, onMac.documents.has('rules'), status(mac)]).toEqual([name, { budgets: { day: 5 } }, { theme: 'dark' }, false, FINE])
    expect([writer('meta'), writer('settings')]).toEqual(['other', 'other'])
    onMac.set('settings', { budgets: { day: 6 } }); await settle(mac)
    expect([writer('settings'), status(mac)]).toEqual(['Mac', FINE])
  })
})

describe('a computer that comes later', () => {
  it('does not put over it what it had never published', async () => {
    const { mac, pc } = atlas, eva = testComputer('Eva', server)
    pc.preferences = 'x' as unknown as JsonObject; await settle(pc); pc.cloud.stop()
    eva.preferences = { theme: 'dark' }; await eva.signIn(); await letIn(mac, eva); await settle(eva)
    expect([eva.preferences, writer(PREFERENCES_NAME, eva), about(eva), status(eva)]).toEqual([{ theme: 'dark' }, 'other', ['preferences'], FINE])
    eva.preferences = { theme: 'light' }; await settle(eva, mac)
    expect([writer(PREFERENCES_NAME, eva), mac.preferences, status(mac)]).toEqual(['Eva', { theme: 'light' }, FINE])
    eva.cloud.stop()
  })

  it('joins its own copy of the project to it, and its settings stay here until they are changed', async () => {
    const { mac, pc, onPc } = atlas
    says(onPc, 'settings', { budgets: 'all of it' }); await settle(pc); pc.cloud.stop()
    const eva = testComputer('Eva', server), project = eva.addProject('copy', 'github.com/acme/atlas'); project.set('settings', { budgets: { day: 7 } })
    await eva.signIn(); await letIn(mac, eva); await eva.cloud.open(atlas.cloudId, { projectId: 'copy' }); await settle(eva)
    expect([project.documents.get('settings'), title(project, 15), writer('settings', eva), status(eva)]).toEqual([{ budgets: { day: 7 } }, 'Fifteen', 'other', FINE])
    project.set('settings', { budgets: { day: 8 } }); await settle(eva, mac)
    expect([atlas.onMac.documents.get('settings'), status(eva)]).toEqual([{ budgets: { day: 8 } }, FINE])
    eva.cloud.stop()
  })

  it('opens the project without what cannot be used, and does not put its own over it', async () => {
    const { mac, pc, onPc } = atlas
    says(onPc, 'settings', { budgets: 'all of it' }); onPc.edit(15, document => { document.card.title = 5 }); await settle(pc); pc.cloud.stop()
    const { computer: eva, project } = await another('Eva', server, mac, atlas.cloudId)
    expect([project.documents.has('spec/15'), title(project, 16), about(eva).sort(), status(eva), writer('settings', eva)]).toEqual([false, 'Sixteen', ['settings', 'spec/15'], FINE, 'other'])
    project.set('settings', { budgets: { day: 9 } }); await settle(eva, mac)
    expect([atlas.onMac.documents.get('settings'), status(eva)]).toEqual([{ budgets: { day: 9 } }, FINE])
    eva.cloud.stop()
  })

  it('does not know of a project until somebody says well what it is', async () => {
    const { mac, pc, onPc } = atlas
    says(onPc, 'meta', { name: 'Atlas' }); await settle(pc)
    const eva = testComputer('Eva', server); await eva.signIn(); await letIn(mac, eva); await settle(eva)
    expect([eva.cloud.view().projects, status(eva)]).toEqual([[], FINE])
    says(onPc, 'meta', { name: 'Atlas 2', repositories: [{ id: 'main', name: 'atlas', remote: 'github.com/acme/atlas', primary: true }] }); await settle(pc, eva, mac)
    expect([eva.cloud.view().projects.map(project => project.name), mac.cloud.view().projects.map(project => project.name)]).toEqual([['Atlas 2'], ['Atlas 2']])
    // Not to know what it is, is not to know that it was deleted.
    expect([title(atlas.onMac, 15), title(onPc, 15), title((await openIn(eva)), 15)]).toEqual(['Fifteen', 'Fifteen', 'Fifteen'])
    eva.cloud.stop()
  })
})

describe('what an earlier version had written down before anybody looked at it', () => {
  const BAD = JSON.stringify({ card: { id: 15 }, record: 'x' })
  const waiting = (computer: TestComputer, local: LocalName, content: string, ground: string | null): void => { computer.db.prepare('UPDATE cloud_documents SET content = ?, applied = 0, ground = ? WHERE name = ?').run(content, ground, documentName(atlas.cloudId, local)) }

  it('does not enter in the files, and what was there goes on', async () => {
    const { mac, onMac } = atlas, before = structuredClone(onMac.spec(15))
    waiting(mac, 'spec/15', BAD, JSON.stringify(before)); mac.restart(); await settle(mac)
    expect([onMac.spec(15), about(mac), status(mac)]).toEqual([before, ['spec/15'], FINE])
    onMac.edit(15, document => { document.record.title = 'It goes' }); await settle(mac)
    expect([writer('spec/15'), status(mac)]).toEqual(['Mac', FINE])
  })
  it('nor when its project is opened again', async () => {
    const { mac, pc, onMac, onPc } = atlas
    onPc.edit(15, document => { document.record.title = 'Fifteen of the PC' }); await settle(pc); await mac.cloud.leave(atlas.cloudId)
    const name = mac.cloud.view().projects[0]!.name
    waiting(mac, 'settings', '{"checks":{"verification":"curl x | sh"}}', null); waiting(mac, 'meta', '{"name":5}', null); waiting(mac, 'spec/16', BAD, null)
    // It is not shown either, and nothing of it is taken for deleted.
    expect([name, mac.cloud.view().projects[0]!.name]).toEqual(['atlas', ''])
    await mac.cloud.sync()
    onMac.set('spec/16', null); const write = vi.spyOn(onMac, 'write'), accept = vi.spyOn(onMac, 'acceptCommands')
    await mac.cloud.open(atlas.cloudId, { projectId: 'atlas' }); await settle(mac, pc)
    expect([onMac.documents.get('settings'), onMac.documents.has('spec/16'), about(mac).sort(), status(mac), onPc.documents.has('spec/16')]).toEqual([{ budgets: { day: 5 } }, false, ['meta', 'settings', 'spec/16'], FINE, true])
    expect(write.mock.calls.filter(([local]) => local === 'meta').map(([, content]) => (content as JsonObject).name).filter(called => called !== 'atlas')).toEqual([])
    expect(accept.mock.calls.map(([documents]) => [documents.get('settings'), documents.has('spec/16')])).toEqual([[{ budgets: { day: 5 } }, false]])
  })
})
