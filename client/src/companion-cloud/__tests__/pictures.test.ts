import { afterEach, describe, expect, it, vi } from 'vitest'
import { documentName, type Json, type MissionDocument } from '../../../../server/modules/cloud-profiles/domain/contract'
import type { Picture, PictureAsk } from '../../../../server/modules/cloud-profiles/domain/pictures'
import { openKeep, type Identity } from '../keep'
import { createAccount, type Account } from './account'
import { ATLAS, atlas, LOGIN_MISSION, NOW, STUDIO } from './documents'
import { createIndexedDb } from './indexed-db'
import { closeAll, letIn, openPhone, type Phone } from './phone'

afterEach(() => { closeAll(); vi.restoreAllMocks() })
const some = (bytes: number, fill = 7): Uint8Array => new Uint8Array(bytes).fill(fill), b64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64')
/** Small ones weigh 10 and large ones 100. */
const gives = ({ size, pictures }: PictureAsk): Picture[] => pictures.map(({ name, nth }) => name.startsWith('gone') ? { why: 'not_there' } : { type: 'image/jpeg', content: some(size === 'small' ? 10 : 100, nth + 1) })
interface File { id: string; name: string; mimeType: string; writtenAs?: string }

async function world({ features = ['orders', 'pictures'], says = { pictures: true as const } }: { features?: string[]; says?: object } = {}) {
  const all = atlas(), name = documentName(ATLAS, `mission/${LOGIN_MISSION}`), mission = all[name] as unknown as MissionDocument
  mission.home = STUDIO
  mission.messages = [
    { id: 'q1', role: 'user', content: 'Like these', at: '2026-03-02 09:00:00', files: ['captura ñ.png', 'notes.pdf', 'captura ñ.png', 'gone.jpg'] },
    { id: 'q2', role: 'assistant', content: 'Look: ![the page](out/page.png) and `![no](code.png)`', at: '2026-03-02 09:01:00' },
  ]
  const account = await createAccount(), profile = await account.profile('Work', all as Record<string, Json>), db = createIndexedDb()
  account.knows(features); account.givesPictures(gives)
  const phone = await openPhone(account, { db })
  await letIn(account, phone)
  await account.write(profile, `computer/${STUDIO}`, { app: '4.3.0', accepts: [account.phone().id], projects: [ATLAS], ...says })
  await phone.door.refresh()
  account.requests.length = 0
  const see = async (id: string, size = '', by: Phone = phone): Promise<unknown> => { const { status, json } = await by.ask('GET', `/v1/projects/${ATLAS}/missions/${LOGIN_MISSION}/attachments/${encodeURIComponent(id)}${size && `?size=${size}`}`), said = json as { error?: string; base64?: string; attachment?: { mimeType: string } }; return status === 200 ? [said.attachment!.mimeType, Buffer.from(said.base64!, 'base64').length] : said.error }
  const sent = (): number => account.requests.filter(({ method, path }) => method === 'POST' && path === '/pictures').length
  return { account, phone, db, see, sent, mission: name, profile, async files(): Promise<File[]> { const { json } = await phone.tool('missions', { action: 'get', ref: `mission:${LOGIN_MISSION}`, options: { view: 'mobile', cards: 'all' } }); return found(json) } }
}
/** The files that the answer of the app gives, wherever it has them. */
function found(value: unknown): File[] { return Array.isArray(value) ? value.flatMap(found) : value && typeof value === 'object' ? Object.entries(value).flatMap(([key, one]) => key === 'attachments' && Array.isArray(one) ? one as File[] : found(one)) : [] }

describe('the pictures of a mission', () => {
  it('are named by the mission, and the others are only names', async () => {
    const { files } = await world(), all = await files()
    expect(all.map(({ name, mimeType, writtenAs }) => [name, mimeType, writtenAs])).toEqual([['captura ñ.png', 'image/png', undefined], ['captura ñ.png', 'image/png', undefined], ['gone.jpg', 'image/jpeg', undefined], ['page.png', 'image/png', 'out/page.png']])
    expect(new Set(all.map(({ id }) => id)).size).toBe(4)
  })
  it('are found where the text shows them by a path of the computer, which does not reach the page', async () => {
    const { account, phone, mission, profile, see } = await world(), path = 'C:\\Users\\Ana\\Mis juegos\\World 1.png'
    const held = atlas()[mission] as unknown as MissionDocument, asked: string[] = []
    account.givesPictures(ask => { asked.push(...ask.pictures.map(({ name }) => name)); return gives(ask) })
    // As agents write it: in angle brackets, with each bar twice or once.
    for (const [place, written] of [path.replaceAll('\\', '\\\\'), path].entries()) {
      await account.write(profile, mission, { ...held, home: STUDIO, messages: [{ id: `w${place}`, role: 'assistant', content: `Here:\n\n![The car](<${written}>)\n\nDone.`, at: '2026-03-02 09:01:00' }] } as unknown as Json)
      await phone.door.refresh()
      const { json } = await phone.tool('missions', { action: 'get', ref: `mission:${LOGIN_MISSION}`, options: { view: 'mobile', cards: 'all' } }), [file] = found(json), text = JSON.stringify(json)
      expect(file).toMatchObject({ name: 'World 1.png', writtenAs: expect.stringMatching(/^pictures\/[0-9a-f]{8}\/World 1\.png$/) })
      expect(text).toContain(`![The car](<${file!.writtenAs!.replace(' ', '%20')}>)`)
      expect(text).not.toMatch(/Mis juegos|\[path\]/)
      expect(await see(file!.id)).toEqual(['image/jpeg', 10])
      expect(asked.at(-1)).toBe(path)
    }
  })
  it('come together the first time, and stay: also with the computer off and the page closed', async () => {
    const { account, phone, db, see, sent, files } = await world(), [one, two, gone, page] = (await files()).map(({ id }) => id) as [string, string, string, string]
    expect(await Promise.all([see(one), see(two), see(gone), see(page), see(one)])).toEqual([['image/jpeg', 10], ['image/jpeg', 10], 'not_there', ['image/jpeg', 10], ['image/jpeg', 10]])
    expect(sent()).toBe(1)
    // The cloud is told to forget it.
    await vi.waitFor(() => expect([...account.pictures.values()].every(({ isGone }) => isGone)).toBe(true))
    expect(await see(one, 'large')).toEqual(['image/jpeg', 100])
    account.givesPictures(null)
    phone.door.close()
    const again = await openPhone(account, { db })
    await again.door.refresh()
    await again.tool('missions', { action: 'get', ref: `mission:${LOGIN_MISSION}`, options: { view: 'mobile', cards: 'all' } })
    expect(await Promise.all([see(two, '', again), see(one, 'large', again)])).toEqual([['image/jpeg', 10], ['image/jpeg', 100]])
    expect(sent()).toBe(2)
  })
  it('say why they do not come', async () => {
    const { see, files, account } = await world(), [one] = (await files()).map(({ id }) => id) as [string]
    expect(await see('cloud-x')).toBe('not_there')
    expect(await see('y')).toBe('not_there')
    account.down(true); expect(await see(one)).toBe('offline'); account.down(false)
    for (const older of [await world({ features: ['orders'] }), await world({ says: {} })]) { const [id] = (await older.files()).map(({ id }) => id) as [string]; expect([await older.see(id), older.sent()]).toEqual(['older', 0]) }
  })
  it('do not wait for ever for a computer that is off', async () => {
    let clock = NOW
    const { account, db, files } = await world(), [one] = (await files()).map(({ id }) => id) as [string]
    account.givesPictures(null)
    const phone = await openPhone(account, { db, now: () => clock += 15_000 })
    await phone.door.refresh()
    await phone.tool('missions', { action: 'get', ref: `mission:${LOGIN_MISSION}`, options: { view: 'mobile', cards: 'all' } })
    expect((await phone.ask('GET', `/v1/projects/${ATLAS}/missions/${LOGIN_MISSION}/attachments/${one}`)).json).toEqual({ error: 'computer_off' })
  })
  it('go before the message that names them, whole, and never without it saying so', async () => {
    const { account, phone } = await world(), about = async (): Promise<{ kind: string; seen: string; pictures?: number }> => ((await phone.ask('GET', `/v1/orders/about?project=${ATLAS}&item=mission/${LOGIN_MISSION}`)).json as { can: Array<{ kind: string; seen: string; pictures?: number }> }).can.find(({ kind }) => kind === 'mission.send')!
    const { seen, pictures } = await about(), body = { to: STUDIO, project: ATLAS, item: `mission/${LOGIN_MISSION}`, kind: 'mission.send', seen, text: 'Like this', pictures: [{ name: 'IMG_1.jpg', base64: b64(some(700_000)) }] }
    expect(pictures).toBe(6)
    expect((await phone.ask('POST', '/v1/orders', body)).status).toBe(200)
    const order = await account.opened([...account.mail.keys()].at(-1)!) as unknown as { text: string; pictures: Array<{ id: string; name: string }> }
    expect([order.text, order.pictures.map(({ name }) => name), (await account.pictureSent(order.pictures[0]!.id)).length]).toEqual(['Like this', ['IMG_1.jpg'], 700_000])
    expect((await phone.ask('POST', '/v1/orders', { ...body, pictures: [{ name: 'x.jpg', base64: b64(some(1_100_000)) }] })).json).toEqual({ error: 'bad_order' })
    expect((await phone.ask('POST', '/v1/orders', { ...body, pictures: Array(7).fill(body.pictures[0]) })).json).toEqual({ error: 'bad_order' })
    account.knows(['orders']); await phone.door.refresh()
  })
})

describe('the pictures that are kept', () => {
  it('leave when they take too much, those that nobody has seen for longest first, and with whoever is signed in', async () => {
    const keep = await openKeep(createIndexedDb().factory), put = (key: string, at: number) => keep.keepPicture('me', key, some(10) as Uint8Array<ArrayBuffer>, at, 30), has = async (...keys: string[]) => (await Promise.all(keys.map(key => keep.picture('me', key, 0)))).map(Boolean)
    await keep.enter({ device: 'me' } as Identity)
    await put('a', 1); await put('b', 2); await put('c', 3)
    await keep.picture('me', 'a', 4); await put('d', 5)
    expect(await has('a', 'b', 'c', 'd')).toEqual([true, false, true, true])
    await keep.keepPicture('me', 'huge', some(31) as Uint8Array<ArrayBuffer>, 9, 30); await keep.keepPicture('other', 'e', some(1) as Uint8Array<ArrayBuffer>, 9, 30)
    expect(await has('huge', 'e')).toEqual([false, false])
    await keep.wipe(); await keep.enter({ device: 'me' } as Identity)
    expect(await has('a', 'c', 'd')).toEqual([false, false, false])
  })
})
