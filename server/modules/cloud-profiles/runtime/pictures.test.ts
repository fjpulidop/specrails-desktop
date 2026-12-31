import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createKeyPair, openPicture, sealPicture, type OwnKeys, type Peer } from '../domain/encryption'
import { PICTURE_LIMITS, readPictures, writeAsk, type Picture, type PictureAsk } from '../domain/pictures'
import { createPictures, type PicturesDeps } from './pictures'

const PROFILE = '11111111-1111-4111-8111-111111111111', PROJECT = '22222222-2222-4222-8222-222222222222', MISSION = '33333333-3333-4333-8333-333333333333', ACCOUNT = '44444444-4444-4444-8444-444444444444'
const b64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64'), some = (bytes: number): Uint8Array => new Uint8Array(bytes).fill(7)
const which = (message: string, name = 'a.png', nth = 0) => ({ message, name, nth })
let now = 1_000_000
type Device = OwnKeys & Peer
async function device(id: string): Promise<Device> { return { ...await createKeyPair(), id } as unknown as Device }

async function world(over: Partial<Pick<PicturesDeps, 'files' | 'mission' | 'read'>> = {}) {
  const mac = await device('mac'), phone = await device('phone'), pc = await device('pc')
  const box = new Map<string, { from: string; body: string | null; reply?: string; isLarge?: boolean }>(), dropped: string[] = [], compared = new Map<string, 'phone' | 'computer'>([['phone', 'phone'], ['pc', 'computer']])
  const files: PicturesDeps['files'] = {
    find: vi.fn(async (_mission, { name }) => name === 'a.png' ? { type: 'image/png', content: some(500_000) } : name === 'anim.gif' ? { type: 'image/gif', content: some(50) } : name === 'huge.gif' ? { type: 'image/gif', content: some(3_000_000) } : name === 'notes.txt' ? { type: 'text/plain', content: some(5) } : null),
    reduce: vi.fn(async ({ type }, size) => type === 'image/png' ? { type: 'image/jpeg' as const, content: some(size === 'small' ? 10 : 100) } : null),
    keep: vi.fn(async (_mission, { name }) => `kept ${name}`), ...over.files,
  }
  let features = ['pictures'], isIn = true
  const hurry = vi.fn()
  const pictures = createPictures({
    api: {
      pictures: vi.fn(async () => ({ waiting: [...box].filter(([, { reply }]) => !reply).map(([id, { from, body, isLarge }]) => ({ id, from, body: isLarge ? null : body })) })),
      picture: async id => box.get(id)?.body ?? null,
      answerPicture: async (id, reply) => { box.get(id)!.reply = reply }, dropPicture: async id => { dropped.push(id); box.delete(id) },
    },
    session: { self: () => isIn ? { ...mac, accountId: ACCOUNT } : null, compared: id => compared.has(id) ? { ...(id === 'phone' ? phone : pc), kind: compared.get(id)!, name: id } : null, offers: feature => features.includes(feature), comparedDevices: () => [...compared.keys()] },
    store: { project: id => id === PROJECT ? { id, profileId: PROFILE, projectId: 'atlas' } : undefined },
    read: over.read ?? (() => ({ messages: [{ id: 'm1' }, { id: 'm2' }] }) as never), mission: over.mission ?? (id => id === MISSION ? null : undefined), now: () => now, files, hurry,
  })
  async function leave(id: string, from: Device, ask: Partial<PictureAsk> = {}): Promise<void> {
    const body = await sealPicture(writeAsk({ v: 1, at: now, profile: PROFILE, project: PROJECT, mission: MISSION, size: 'small', pictures: [which('m1')], ...ask }), from, mac, { accountId: ACCOUNT, pictureId: id, what: 'ask' })
    box.set(id, { from: from.id, body: b64(body) })
  }
  let mail = 0
  const attend = async (): Promise<void> => { pictures.attend(String(++mail)); await pictures.idle() }
  async function given(id: string): Promise<Picture[] | null | undefined> { const reply = box.get(id)?.reply; return reply === undefined ? undefined : readPictures(await openPicture(Buffer.from(reply, 'base64'), phone, mac, { accountId: ACCOUNT, pictureId: id, what: 'answer' })) }
  return {
    hurry, mac, phone, pc, box, dropped, compared, files, pictures, leave, attend,
    async ask(ask: Partial<PictureAsk> = {}): Promise<string[]> { await leave('one', phone, ask); await attend(); const all = await given('one'); box.delete('one'); return (all ?? []).map(one => 'why' in one ? one.why : `${one.type} ${one.content.length}`) },
    offers(...these: string[]) { features = these }, signOut() { isIn = false },
  }
}
beforeEach(() => { now = 1_000_000; vi.spyOn(console, 'warn').mockImplementation(() => undefined) })
afterEach(() => { vi.restoreAllMocks() })

describe('the pictures that another device asks for', () => {
  it('come smaller, each one in its place, and what cannot come says why', async () => {
    const { ask, files } = await world()
    expect(await ask({ pictures: [which('m1'), which('m2', 'anim.gif'), which('m1', 'huge.gif'), which('m1', 'notes.txt'), which('m1', 'gone.png'), which('other', 'a.png')] })).toEqual(['image/jpeg 10', 'image/gif 50', 'too_large', 'not_there', 'not_there', 'not_there'])
    // Of a message that the mission does not show, nothing is looked for.
    expect(files.find).toHaveBeenCalledTimes(5)
    expect(await ask({ size: 'large' })).toEqual(['image/jpeg 100'])
  })
  it('are only of a mission that this computer has, in a project that is open here', async () => {
    const { ask } = await world()
    expect(await ask({ mission: PROJECT })).toEqual(['not_here'])
    expect(await ask({ project: PROFILE })).toEqual(['not_there'])
    expect(await ask({ profile: PROJECT })).toEqual(['not_there'])
    // Another computer has it now: what was made here is given all the same.
    expect(await (await world({ mission: () => ({}) })).ask({ pictures: [which('m1'), which('m1', 'gone.png')] })).toEqual(['image/jpeg 10', 'not_here'])
    expect(await (await world({ read: () => undefined })).ask()).toEqual(['not_there'])
  })
  it('are for a phone or a computer that was compared here, and for nobody else', async () => {
    const { leave, attend, pc, phone, mac, box, dropped, compared, files } = await world(), stranger = { ...await device('stranger') }
    await leave('of a computer', pc); await attend(); expect(box.get('of a computer')!.reply).toBeDefined(); box.delete('of a computer'); vi.mocked(files.find).mockClear()
    await leave('of nobody', stranger)
    // Whoever holds the mailbox says that it is of the phone.
    await leave('made up', stranger); box.get('made up')!.from = phone.id
    await leave('old', phone, { at: now - PICTURE_LIMITS.lifeMs - 1 }); await leave('ahead', phone, { at: now + PICTURE_LIMITS.aheadMs + 1 })
    // One of another, given again under another number.
    await leave('mine', phone); box.set('again', { ...box.get('mine')! }); box.delete('mine')
    box.set('its own', { from: phone.id, body: null, isLarge: true })
    await attend()
    expect(dropped.sort()).toEqual(['again', 'ahead', 'made up', 'of nobody', 'old'])
    expect([...box.keys()]).toEqual(['its own'])
    expect(files.find).not.toHaveBeenCalled()
    await leave('late', phone); (files.find as ReturnType<typeof vi.fn>).mockImplementationOnce(async () => { compared.delete(phone.id); return null })
    await attend()
    expect(box.get('late')!.reply).toBeUndefined()
    expect(mac.id).toBe('mac')
  })
  it('are not without end', async () => {
    const { ask } = await world(), pictures = Array.from({ length: 12 }, () => which('m1'))
    for (let one = 0; one < PICTURE_LIMITS.perHour / 12; one++) expect((await ask({ pictures }))[0]).toBe('image/jpeg 10')
    expect((await ask({ pictures }))[0]).toBe('too_many')
    now += 3_600_001
    expect((await ask({ pictures }))[0]).toBe('image/jpeg 10')
  })
  it('are looked for closely while somebody asks, and never where nobody can', async () => {
    const { ask, pictures, compared, offers, phone, leave, box, hurry } = await world()
    expect(pictures.rhythm()).toBe(15_000)
    await ask()
    expect(pictures.rhythm()).toBe(3_000)
    // What was planned was for later. Once is enough.
    await ask()
    expect(hurry).toHaveBeenCalledOnce()
    now += 2 * 60_000
    expect(pictures.rhythm()).toBe(15_000)
    await leave('x', phone)
    // The same mark: nothing has come.
    pictures.attend('same'); await pictures.idle(); box.delete('x'); await leave('y', phone); pictures.attend('same'); await pictures.idle()
    expect(box.get('y')!.reply).toBeUndefined()
    offers('orders'); expect(pictures.rhythm()).toBeNull()
    offers('pictures'); compared.clear(); expect(pictures.rhythm()).toBeNull()
  })
})

describe('the pictures that come with a message', () => {
  it('are kept in its mission, and leave the cloud', async () => {
    const { mac, phone, pictures, box, dropped, files, signOut } = await world(), content = some(1000)
    for (const id of ['p1', 'p2']) box.set(id, { from: phone.id, body: b64(await sealPicture(content, phone, mac, { accountId: ACCOUNT, pictureId: id, what: 'sent' })) })
    expect(await pictures.take(MISSION, phone, [{ id: 'p1', name: 'one.jpg' }, { id: 'p2', name: 'two.jpg' }])).toEqual(['kept one.jpg', 'kept two.jpg'])
    expect(files.keep).toHaveBeenCalledWith(MISSION, { name: 'one.jpg', content })
    expect(dropped).toEqual(['p1', 'p2'])
    await expect(pictures.take(MISSION, phone, [{ id: 'p1', name: 'one.jpg' }])).rejects.toThrow('did not arrive')
    signOut()
    await expect(pictures.take(MISSION, phone, [])).rejects.toThrow()
  })
  it('are none of them kept when one is not of that phone', async () => {
    const { mac, phone, pc, pictures, box, files } = await world()
    box.set('p1', { from: phone.id, body: b64(await sealPicture(some(5), phone, mac, { accountId: ACCOUNT, pictureId: 'p1', what: 'sent' })) })
    box.set('p2', { from: phone.id, body: b64(await sealPicture(some(5), pc, mac, { accountId: ACCOUNT, pictureId: 'p2', what: 'sent' })) })
    await expect(pictures.take(MISSION, phone, [{ id: 'p1', name: 'a' }, { id: 'p2', name: 'b' }])).rejects.toThrow()
    expect(files.keep).not.toHaveBeenCalled()
  })
})
