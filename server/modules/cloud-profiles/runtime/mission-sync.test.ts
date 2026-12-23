/** The missions of a project through whole computers: with its Specs, its problems and its limits. */
import { randomBytes } from 'crypto'
import { gzipSync } from 'zlib'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { settle, title, twoComputers, type Atlas } from '../__fixtures__/atlas'
import { FAKE_LIMITS, startFakeCloud, type FakeCloud } from '../__fixtures__/fake-cloud'
import { idOf } from '../__fixtures__/missions'
import { letIn, testComputer, type MemoryProject, type TestComputer } from '../__fixtures__/computers'
import { documentName, LIMITS, type CloudNotice } from '../domain/contract'
import { inOrderOfNeed } from './documents'

let server: FakeCloud, atlas: Atlas, mac: TestComputer, pc: TestComputer
const usual = { ...LIMITS }
beforeEach(async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined); vi.spyOn(console, 'error').mockImplementation(() => undefined)
  server = startFakeCloud(); atlas = await twoComputers(server); ({ mac, pc } = atlas)
})
afterEach(() => { Object.assign(LIMITS, usual) })
const status = (computer: TestComputer) => { const { at: _, ...sync } = computer.cloud.view().profiles[0]!.sync; return sync }
const out = (computer: TestComputer): CloudNotice[] => computer.cloud.view().recent.filter(({ code }) => code === 'missions_out')
const day = (number: number): string => `2026-12-${String(number).padStart(2, '0')} 10:00:00`
/** Text that is as long sealed as it is here. */
const noise = (length: number): string => randomBytes(length).toString('base64').slice(0, length)
/** One of the Mac where something was said for the last time on a day. */
const talk = (name: string, on: number, content = 'Hello'): void => { const id = idOf(name); mac.missions.open(id, 'atlas', { created_at: day(1), updated_at: day(on) }); mac.missions.say(id, `${name}-1`, content, { created_at: day(on) }) }
const edited = (project: MemoryProject, spec: number, text: string): void => project.edit(spec, ({ record }) => { record.title = text })
const onPc = (): string[] => (pc.db.prepare('SELECT m.id FROM agent_messages m JOIN agent_conversations c ON c.id = m.conversation_id WHERE c.deleted_at IS NULL ORDER BY m.id').all() as Array<{ id: string }>).filter(({ id }) => id.endsWith('-1')).map(({ id }) => id.slice(0, -2))

describe('the missions of a project', () => {
  it('are on the other computer with their messages, go on there, and both end quiet', async () => {
    talk('m1', 3, 'A slow checkout')
    await settle(mac, pc)
    expect([pc.missions.said(idOf('m1')), pc.missions.row(idOf('m1'))]).toMatchObject([['A slow checkout'], { pinned_project_id: atlas.pcProject, home_computer: mac.identity.read()!.device.id }])
    pc.missions.set(idOf('m1'), { home_computer: null }); pc.missions.say(idOf('m1'), 'm1-2', 'I go on here', { created_at: day(4) })
    await settle(pc, mac)
    expect([mac.missions.said(idOf('m1')), mac.missions.lost]).toEqual([['A slow checkout', 'I go on here'], [{ id: idOf('m1'), computer: pc.identity.read()!.device.id }]])
    expect([status(mac), status(pc)]).toEqual([{ state: 'synced', pending: 0 }, { state: 'synced', pending: 0 }])
    server.requests.length = 0
    await mac.cloud.sync(); await pc.cloud.sync()
    expect(server.requests.filter(request => !request.startsWith('GET'))).toEqual([])
  })

  it('stay after closing Specrails, and are deleted and restored from any of them', async () => {
    talk('m1', 3); await settle(mac, pc)
    mac.restart(); pc.restart()
    pc.missions.set(idOf('m1'), { archived_at: day(5), deleted_at: day(5) }); await settle(pc, mac)
    expect(mac.missions.row(idOf('m1'))!.deleted_at).toEqual(expect.any(String))
    mac.missions.set(idOf('m1'), { archived_at: null, deleted_at: null }); await settle(mac, pc)
    expect([pc.missions.row(idOf('m1'))!.deleted_at, status(mac), status(pc)]).toEqual([null, { state: 'synced', pending: 0 }, { state: 'synced', pending: 0 }])
  })

  it('put away, brought back or asked for without a connection, while the other computer goes on with them, both end the same and quiet', async () => {
    const [m1, m2, m3] = ['m1', 'm2', 'm3'].map(idOf) as [string, string, string], here = pc.identity.read()!.device.id, there = mac.identity.read()!.device.id
    for (const name of ['m1', 'm2', 'm3']) talk(name, 3)
    mac.missions.set(m2, { archived_at: day(3) })
    await settle(mac, pc)
    // The connection goes while one is asked for: it is on its way, and nothing of it got there.
    pc.before = request => { if (!request.startsWith('GET')) { server.offline = true; throw new TypeError('fetch failed') } }
    await expect(pc.cloud.continueMission(m3)).rejects.toThrow()
    expect([server.offline, pc.missions.row(m3)!.home_computer]).toEqual([true, here])
    pc.before = null
    pc.missions.set(m1, { archived_at: day(5) }); pc.missions.set(m2, { archived_at: null })
    for (const id of [m1, m2, m3]) mac.missions.say(id, `${id}-more`, 'Meanwhile', { created_at: day(4) })
    await mac.cloud.sync(); await pc.cloud.sync()
    server.offline = false
    await settle(mac, pc)
    for (const computer of [mac, pc]) expect([m1, m2, m3].map(id => [computer.missions.said(id), !!computer.missions.row(id)!.archived_at, computer.missions.row(id)!.home_computer])).toEqual([true, false, false].map(archived => [['Hello', 'Meanwhile'], archived, computer === mac ? null : there]))
    server.requests.length = 0
    await settle(pc, mac)
    expect([server.requests.filter(request => !request.startsWith('GET')), status(mac), status(pc)]).toEqual([[], { state: 'synced', pending: 0 }, { state: 'synced', pending: 0 }])
  })

  it('are there when the project is opened on one more, and stay as they are where it leaves the cloud', async () => {
    talk('m1', 3); talk('m2', 4); await settle(mac, pc)
    await pc.cloud.leave(atlas.cloudId); await settle(mac, pc)
    expect([onPc(), mac.missions.row(idOf('m1'))!.deleted_at]).toEqual([['m1', 'm2'], null])
    mac.missions.say(idOf('m1'), 'm1-2', 'Meanwhile', { created_at: day(5) }); await settle(mac)
    await pc.cloud.open(atlas.cloudId, { projectId: atlas.pcProject }); await settle(pc, mac)
    expect([pc.missions.said(idOf('m1')), mac.missions.said(idOf('m1'))]).toEqual([['Hello', 'Meanwhile'], ['Hello', 'Meanwhile']])
  })

  it('go after everything else', () => {
    const names = ['mission/a', 'history/u/mac', 'chain/K1', 'spend/mac/2026-12', 'spec/3', 'mission/b', 'meta', 'settings'].map(local => ({ name: documentName('p', local) }))
    expect(inOrderOfNeed(names).map(({ name }) => name.replace(/^project\/|p\//g, ''))).toEqual(['meta', 'spec/3', 'settings', 'chain/K1', 'spend/mac/2026-12', 'history/u/mac', 'mission/a', 'mission/b'])
  })
})

describe('a computer that stops taking part while its agent works in a mission', () => {
  const M = idOf('m1'), SINCE = '2026-12-23T09:00:00.000Z'
  const removed = async (): Promise<void> => { mac.db.prepare('DELETE FROM projects WHERE id = ?').run('atlas'); mac.projects.delete('atlas'); mac.cloud.projectGone('atlas'); await mac.cloud.sync().catch(() => undefined) }
  const atWork = async (): Promise<void> => {
    talk('m1', 3); mac.missions.working.set(M, SINCE); await settle(mac, pc)
    expect(pc.missions.row(M)).toMatchObject({ home_working_since: SINCE })
  }
  it.each<[string, () => Promise<void>]>([
    ['takes the project out of its cloud', () => mac.cloud.leave(atlas.cloudId)], ['removes it', removed], ['signs out', () => mac.cloud.signOut(false)],
  ])('is not said to be working in it any more: it %s', async (name, leave) => {
    await atWork(); await leave()
    if (name !== 'signs out') await mac.cloud.sync()
    await pc.cloud.sync()
    expect(pc.missions.row(M)).toMatchObject({ home_working_since: null, home_computer: expect.any(String) })
    server.requests.length = 0
    if (name !== 'signs out') await mac.cloud.sync()
    await pc.cloud.sync()
    expect(server.requests.filter(request => !request.startsWith('GET'))).toEqual([])
  })
  it('also when it had no connection then, and another computer has changed it meanwhile', async () => {
    await atWork()
    server.offline = true; await removed(); server.offline = false
    pc.missions.set(M, { title: 'Payments' }); await pc.cloud.sync(); await settle(mac, pc)
    expect([pc.missions.row(M), status(mac), status(pc)]).toMatchObject([{ title: 'Payments', home_working_since: null }, { state: 'synced', pending: 0 }, { state: 'synced', pending: 0 }])
  })
})

describe('a Specrails from before missions', () => {
  it('said that they stay: who had shared a project with it is told once that they travel, before anything goes up', async () => {
    const told = (computer: TestComputer): CloudNotice[] => computer.cloud.view().recent.filter(({ code }) => code === 'travels_more')
    talk('m1', 3)
    server.requests.length = 0
    mac.cloud.start()
    expect([told(mac), server.requests]).toEqual([[{ code: 'travels_more', at: expect.any(String), projectId: '' }], []])
    await mac.cloud.stop(); mac.restart(); mac.cloud.start()
    expect(told(mac)).toHaveLength(1)
    await mac.cloud.stop()
  })
  it('was never there for who shares the first one now: the dialog said it', async () => {
    const mini = testComputer('Mini', server), told = (): CloudNotice[] => mini.cloud.view().recent.filter(({ code }) => code === 'travels_more')
    mini.cloud.start(); await mini.cloud.stop(); mini.restart()
    await mini.signIn(); await letIn(mac, mini)
    mini.addProject('shop'); await mini.cloud.share('shop', atlas.profile)
    mini.restart(); mini.cloud.start(); await mini.cloud.stop()
    expect(told()).toEqual([])
  })
  /** What it leaves written: whatever it does not know, as it came and to be done. */
  const asItLeaves = (content: (plain: string) => string): void => {
    const rows = pc.db.prepare("SELECT name, content FROM cloud_documents WHERE name LIKE 'mission/%'").all() as Array<{ name: string; content: string }>
    for (const row of rows) pc.db.prepare('UPDATE cloud_documents SET content = ?, applied = 0, ground = NULL WHERE name = ?').run(content(row.content), row.name)
    pc.db.exec('DELETE FROM agent_messages; DELETE FROM agent_conversations')
  }
  it('has their names apart from what it knows, and those of what was spent', () => {
    expect([documentName('p', 'mission/m'), documentName('p', 'spend/mac/2026-12'), documentName('p', 'mission/'), documentName('p', 'spec/3')]).toEqual(['mission/p/m', 'spend/p/mac/2026-12', 'mission/p/', 'project/p/spec/3'])
  })
  it('kept them as they travelled, and once updated they enter, the long ones too', async () => {
    talk('long', 3, noise(20_000)); talk('short', 4)
    await settle(mac, pc)
    asItLeaves(plain => plain.length > 8_000 ? JSON.stringify({ gz: gzipSync(plain).toString('base64') }) : plain)
    expect(onPc()).toEqual([])
    pc.restart()
    await settle(pc)
    expect([onPc(), status(pc)]).toEqual([['long', 'short'], { state: 'synced', pending: 0 }])
    edited(atlas.onPc, 15, 'And the rest goes on')
    await settle(pc, mac)
    expect([title(atlas.onMac, 15), status(mac)]).toEqual(['And the rest goes on', { state: 'synced', pending: 0 }])
  })
  it('is what this one is for the next: what it does not know stops nothing', async () => {
    const insert = pc.db.prepare("INSERT INTO cloud_documents (profile_id, name, record_id, rev, changed_at, content, applied, owed, fresh, writes) VALUES (?, ?, ?, 1, 1, '{\"a\":1}', 0, 0, 0, '{}')")
    for (const name of [`project/${atlas.cloudId}/notes/1`, `mission/${atlas.cloudId}/new-form`, `notes/${atlas.cloudId}/1`]) insert.run(atlas.profile, name, `record of ${name}`)
    edited(atlas.onMac, 15, 'Goes on')
    await settle(mac, pc)
    expect([title(atlas.onPc, 15), status(pc)]).toEqual(['Goes on', { state: 'synced', pending: 0 }])
    // Also for who opens the project here again.
    await pc.cloud.leave(atlas.cloudId); await pc.cloud.open(atlas.cloudId, { projectId: atlas.pcProject })
    await settle(pc)
    expect(status(pc)).toEqual({ state: 'synced', pending: 0 })
  })
  it('leaves nothing behind when the project leaves the cloud', async () => {
    talk('m1', 3)
    await settle(mac, pc)
    await mac.cloud.remove(atlas.cloudId)
    await settle(mac, pc)
    expect(mac.db.prepare("SELECT COUNT(*) AS left FROM cloud_documents WHERE (name LIKE 'project/%' OR name LIKE 'mission/%' OR name LIKE 'spend/%') AND content <> 'null'").get()).toEqual({ left: 0 })
    expect(status(mac)).toEqual({ state: 'synced', pending: 0 })
  })
})

describe('the room they have', () => {
  it('is for the ones where something was said last; the rest stay here, told once, and nothing waits', async () => {
    Object.assign(LIMITS, { missionBytes: 30_000 })
    for (const [id, on] of [['old', 2], ['new', 9], ['middle', 5]] as const) talk(id, on, noise(12_000))
    edited(atlas.onMac, 15, 'With the missions')
    await settle(mac, pc)
    expect([onPc(), title(atlas.onPc, 15), status(mac)]).toEqual([['middle', 'new'], 'With the missions', { state: 'synced', pending: 0 }])
    expect(out(mac)).toMatchObject([{ why: 'full', name: 'Personal', projectId: '' }])
    // A round later, and after a restart, there is nothing new to say.
    mac.missions.say(idOf('old'), 'old-2', 'Still here', { created_at: day(3) }); await settle(mac, pc); mac.restart(); await settle(mac, pc)
    expect([out(mac).length, onPc()]).toEqual([1, ['middle', 'new']])
    // What is deleted makes room.
    mac.missions.set(idOf('middle'), { deleted_at: day(10) }); await settle(mac, pc)
    expect([onPc(), pc.missions.said(idOf('old')).length]).toEqual([['new', 'old'], 2])
  })

  it('one that is there and grows too much goes on saying who has it', async () => {
    Object.assign(LIMITS, { missionBytes: 30_000 })
    talk('m1', 3, noise(12_000)); await settle(mac, pc)
    mac.missions.say(idOf('m1'), 'm1-2', noise(25_000), { created_at: day(4) }); mac.missions.set(idOf('m1'), { title: 'Another title' }); await settle(mac, pc)
    expect([pc.missions.said(idOf('m1')).length, pc.missions.row(idOf('m1'))!.title, status(mac), out(mac).length]).toEqual([1, 'Another title', { state: 'synced', pending: 0 }, 1])
    // Somebody goes on with it there, and that is known here, with what was said on both.
    pc.missions.set(idOf('m1'), { home_computer: null }); pc.missions.say(idOf('m1'), 'm1-3', 'From the PC', { created_at: day(5) }); await settle(pc, mac)
    expect([mac.missions.said(idOf('m1')).length, mac.missions.lost.length, mac.missions.said(idOf('m1'))[2]]).toEqual([3, 1, 'From the PC'])
  })

  it('one that does not fit in a record is told by its name, and the others go', async () => {
    Object.assign(LIMITS, { recordBytes: 20_000 })
    talk('big', 9, noise(30_000)); mac.missions.set(idOf('big'), { title: 'The long one' }); talk('small', 2)
    await settle(mac, pc)
    expect([onPc(), out(mac), status(mac)]).toMatchObject([['small'], [{ why: 'too_large', name: 'The long one', projectId: 'atlas' }], { state: 'synced', pending: 0 }])
  })

  it('has a number of records too', async () => {
    Object.assign(LIMITS, { missionRecords: 2 })
    for (const [id, on] of [['a', 2], ['b', 9], ['c', 5]] as const) talk(id, on)
    await settle(mac, pc)
    expect([onPc(), out(mac).length]).toEqual([['b', 'c'], 1])
  })

  it('when the server has none left for them, the Specs are what goes, and the profile is not in trouble', async () => {
    server.limits.profileRecords = server.data.profiles.get(atlas.profile)!.records.size
    talk('m1', 3); talk('m2', 4); edited(atlas.onMac, 15, 'It fits'); await settle(mac, pc)
    expect([onPc(), title(atlas.onPc, 15), status(mac), out(mac).length]).toEqual([[], 'It fits', { state: 'synced', pending: 0 }, 1])
    server.limits.profileRecords = FAKE_LIMITS.profileRecords
    mac.missions.say(idOf('m1'), 'm1-2', 'More', { created_at: day(5) }); await settle(mac, pc)
    expect(onPc()).toEqual(['m1', 'm2'])
  })
})

it('many of them go up and arrive without holding the app', async () => {
  for (let one = 0; one < 240; one++) talk(`m${one}`, 1 + one % 28, noise(3000))
  let turns = 0, going = true
  const count = (): void => { turns++; if (going) setImmediate(count) }
  setImmediate(count)
  await settle(mac, pc); going = false
  expect([onPc().length, status(mac), turns > 20]).toEqual([240, { state: 'synced', pending: 0 }, true])
})
