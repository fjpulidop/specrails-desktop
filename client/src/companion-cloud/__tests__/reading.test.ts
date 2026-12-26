import { gzipSync } from 'node:zlib'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { documentName, type Json, type JsonObject } from '../../../../server/modules/cloud-profiles/domain/contract'
import type { Copy, SealedRecord } from '../keep'
import type { PhoneCipher } from '../session'
import { unseal, unzipped } from '../unseal'
import { createAccount, PROFILE_ID, type Account } from './account'
import { ATLAS, atlas, BRISA, brisa, LAPTOP, LOGIN_MISSION, NOW, STUDIO } from './documents'
import { createIndexedDb } from './indexed-db'
import { later, letIn, openPhone, readingPhone, type Phone } from './phone'

const SPEC = documentName(ATLAS, 'spec/6'), globalStream = globalThis.DecompressionStream
const renamed = (title: string): Json => { const spec = atlas()[SPEC] as { card: JsonObject; record: JsonObject }; return { ...spec, card: { ...spec.card, title }, record: { ...spec.record, title } } as Json }
const atlasTitle = (atlas()[SPEC] as { card: { title: string } }).card.title
const titleOf = async (phone: Phone, ref = 'spec:atlas/6'): Promise<string | undefined> => ((await phone.tool('specs', { action: 'get', ref })).json as { data?: { title?: string } }).data?.title
const changesOf = (account: Account): string[] => account.requests.filter(({ path }) => path.includes('/changes')).map(({ path }) => path.split('?')[1]!)
const warningsOf = async (phone: Phone): Promise<unknown> => ((await phone.tool('projects', { action: 'list' })).json as { warnings?: string[] }).warnings
afterEach(() => { vi.restoreAllMocks() })

describe('bringing what is new', () => {
  it('goes page by page, and asks only for what came after', async () => {
    const { phone, account, profile } = await readingPhone(atlas(), { page: 7 }), pages = changesOf(account), size = Object.keys(atlas()).length
    expect(pages).toHaveLength(Math.ceil(size / 7))
    // All the pages are of the same past.
    expect(pages.map(page => new URLSearchParams(page).get('past'))).toEqual([null, ...Array(pages.length - 1).fill(String(size))])
    account.requests.length = 0
    await phone.door.refresh()
    expect(changesOf(account)).toEqual([])
    await account.write(profile, SPEC, renamed('Guests'))
    await phone.door.refresh()
    expect(changesOf(account)).toEqual([`since=${size}&tag=${profile.tags.get(size)}`])
    expect(await titleOf(phone)).toBe('Guests')
  })

  it('says what changed as a paired Desktop does, and nothing when nothing did', async () => {
    const { phone, account, profile } = await readingPhone({ ...atlas(), ...brisa() })
    // The first time, that the projects are there says it all.
    expect(phone.frames).toEqual([{ type: 'hub.projects' }])
    const news = async (change: () => Promise<void>): Promise<unknown[]> => { phone.frames.length = 0; await change(); await phone.door.refresh(); return [...phone.frames] }
    expect(await news(async () => undefined)).toEqual([])
    expect(await news(() => account.write(profile, SPEC, renamed('Guests')))).toEqual([{ type: 'ticket_updated', projectId: ATLAS }, { type: 'spec_record_updated', projectId: ATLAS }])
    expect(await news(() => account.write(profile, documentName(ATLAS, 'chain/K1'), atlas()[documentName(ATLAS, 'chain/K1')]!))).toEqual([{ type: 'spec_chain_updated', projectId: ATLAS }])
    expect(await news(() => account.write(profile, documentName(ATLAS, `mission/${LOGIN_MISSION}`), atlas()[documentName(ATLAS, `mission/${LOGIN_MISSION}`)]!))).toEqual([{ type: 'mission.updated', projectId: ATLAS, conversationId: LOGIN_MISSION, event: 'agent_done' }])
    expect(await news(() => account.write(profile, documentName(ATLAS, 'rules'), {}))).toEqual([{ type: 'spec_record_updated', projectId: ATLAS }])
    expect(await news(() => account.write(profile, documentName(BRISA, 'meta'), { ...brisa()[documentName(BRISA, 'meta')] as JsonObject, name: 'Breeze' }))).toEqual([{ type: 'hub.projects' }])
    // Somebody else has its turn now: it is another thing, though its record is the same.
    expect(await news(() => account.turn(profile, SPEC, LAPTOP))).toEqual([{ type: 'ticket_updated', projectId: ATLAS }, { type: 'spec_record_updated', projectId: ATLAS }])
    expect(await phone.tool('specs', { action: 'get', ref: 'spec:atlas/6' })).toMatchObject({ json: { state: { hold: { kind: 'elsewhere', reason: expect.stringContaining('Laptop') as string } } } })
    // What a computer erases is not there any more.
    expect(await news(async () => { for (const local of ['spec/1', 'meta']) await account.write(profile, documentName(BRISA, local), null) })).toContainEqual({ type: 'hub.projects' })
    expect(await phone.tool('projects', { action: 'list' })).toMatchObject({ json: { data: { total: 1 } } })
  })

  it('keeps the records as they came, and nothing that can be read', async () => {
    const { phone, profile } = await readingPhone(atlas()), records = phone.db.rows('records') as SealedRecord[]
    expect(records.map(({ id, body, rev }) => [id, body, rev]).sort()).toEqual([...profile.records].map(([id, { body, rev }]) => [id, body, rev]).sort())
    const everything = JSON.stringify(['own', 'attempts', 'copies', 'records'].map(name => phone.db.rows(name)))
    for (const word of ['Atlas', 'login', 'Login', 'Work', 'repo-app', 'example/atlas']) expect(everything).not.toContain(word)
  })

  it('goes on from what it kept when the page opens again', async () => {
    const { phone, account, profile } = await readingPhone(atlas()), size = profile.seq
    phone.door.close()
    await account.write(profile, SPEC, renamed('Guests'))
    account.requests.length = 0
    const again = await openPhone(account, { db: phone.db })
    await again.door.refresh()
    expect(changesOf(account)).toEqual([`since=${size}&tag=${profile.tags.get(size)}`])
    expect([again.state().reading, await titleOf(again), await titleOf(again, 'spec:atlas/5')]).toEqual(['ready', 'Guests', 'Login page'])
  })

  it('goes on showing what it had while nobody answers', async () => {
    let now = NOW
    const account = await createAccount(), phone = await openPhone(account, { now: () => now })
    await account.profile('Work', atlas())
    await letIn(account, phone)
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    account.down(); now += 30_000
    await phone.door.refresh()
    expect(phone.state()).toMatchObject({ reading: 'ready', offline: true, syncedAt: new Date(NOW).toISOString() })
    expect(await titleOf(phone)).toBe('Invitations')
    account.down(false)
    await phone.door.refresh()
    expect(phone.state()).toMatchObject({ offline: false, syncedAt: new Date(now).toISOString() })
  })

  it('says nothing of a server that asks to be left alone, and goes on by itself when it can', async () => {
    let now = NOW
    const { phone, account, profile } = await readingPhone(atlas(), { now: () => now }), warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await account.write(profile, SPEC, renamed('Guests'))
    account.slow(5 * 60_000); account.requests.length = 0
    await phone.door.refresh()
    const list = async () => (await phone.tool('projects', { action: 'list' })).json as { warnings?: string[] }
    expect([phone.state(), await titleOf(phone), (await list()).warnings]).toEqual([expect.objectContaining({ session: 'in', reading: 'ready', offline: false, syncedAt: new Date(NOW).toISOString() }), 'Invitations', undefined])
    expect(account.requests).toHaveLength(1)
    account.slow(0); now += 4 * 60_000
    await phone.door.refresh()
    expect([account.requests.length, phone.state().syncedAt]).toEqual([1, new Date(NOW).toISOString()])
    now += 60_000
    await phone.door.refresh()
    expect([phone.state().syncedAt, await titleOf(phone), warned.mock.calls]).toEqual([new Date(now).toISOString(), 'Guests', []])
  })
  it('is not a profile that could not be read either, when it asks for that in the middle', async () => {
    const { phone, account, profile } = await readingPhone(atlas())
    await account.write(profile, SPEC, renamed('Guests'))
    // The list of profiles comes, and their pages do not.
    account.lie((path, answer) => { if (path === '/profiles') account.slow(60_000); return answer })
    await phone.door.refresh()
    expect([phone.state().offline, ((await phone.tool('projects', { action: 'list' })).json as { warnings?: string[] }).warnings]).toEqual([false, undefined])
  })

  it('uses what came before the server stopped answering', async () => {
    const { phone, account, profile } = await readingPhone(atlas(), { page: 1 })
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await account.write(profile, SPEC, renamed('Guests'))
    await account.write(profile, documentName(ATLAS, 'spec/7'), atlas()[documentName(ATLAS, 'spec/7')]!)
    let pages = 0
    account.lie((path, answer) => { if (path.endsWith('/changes') && ++pages === 2) throw new TypeError('cut'); return answer })
    await phone.door.refresh()
    expect(phone.state().offline).toBe(true)
    expect(await titleOf(phone)).toBe('Guests')
    expect(phone.frames).toContainEqual({ type: 'ticket_updated', projectId: ATLAS })
  })
})

describe('a key that changes', () => {
  it('waits while the computers seal everything again, and then reads it all from the beginning', async () => {
    let now = NOW
    const account = await createAccount({ page: 5 }), profile = await account.profile('Work', atlas()), phone = await openPhone(account, { now: () => now })
    await letIn(account, phone)
    const sealAgain = await account.newKey(profile), old = (phone.db.rows('copies') as Copy[])[0]!.cursor.keyId
    await phone.door.refresh()
    // Nobody has given it the new one.
    expect(phone.state()).toMatchObject({ reading: 'preparing', profiles: [] })
    await account.give(profile)
    account.requests.length = 0
    await phone.door.refresh()
    expect(phone.state()).toMatchObject({ reading: 'preparing', profiles: [{ reading: 'preparing' }] })
    expect(await phone.tool('projects', { action: 'list' })).toMatchObject({ status: 409 })
    // What the old one opens is not kept.
    expect(phone.db.rows('records')).toEqual([])
    expect(changesOf(account)).toEqual(['since=0'])
    await sealAgain()
    now += 60_000
    await phone.door.refresh()
    expect(phone.state().reading).toBe('ready')
    expect((phone.db.rows('copies') as Copy[])[0]!.cursor.keyId).not.toBe(old)
    expect(new Set((phone.db.rows('records') as SealedRecord[]).map(({ keyVersion }) => keyVersion))).toEqual(new Set([3]))
    expect(await titleOf(phone)).toBe('Invitations')
  })

  describe('and something that stays under the earlier one', () => {
    /** With the new key given. `spend`: so long with the phone looking every ten seconds. */
    async function changing(documents: Parameters<Account['profile']>[1] = atlas()) {
      const at = { now: NOW }, account = await createAccount({ page: 5 }), profile = await account.profile('Work', documents), phone = await openPhone(account, { now: () => at.now })
      await letIn(account, phone)
      const sealAgain = await account.newKey(profile)
      await account.give(profile)
      const spend = async (minutes: number, isSeen = true): Promise<void> => { for (let step = 0; step < minutes * 6; step++) { at.now += 10_000; if (isSeen) account.seen(at.now); await phone.door.refresh() } }
      return { at, account, profile, phone, spend, sealAgain }
    }

    it('does not wait for the recovery code, which nobody seals again and a phone does not use', async () => {
      const { phone, sealAgain } = await changing({ 'trust/recovery': { key: 'x' }, ...atlas() })
      await sealAgain(['trust/recovery'])
      await phone.door.refresh()
      expect([phone.state().reading, await titleOf(phone), await warningsOf(phone)]).toEqual(['ready', 'Invitations', undefined])
    })

    it('goes on without it when a computer is there and nothing moves, and says so', async () => {
      const { phone, account, spend, sealAgain, profile, at } = await changing()
      await sealAgain([SPEC])
      await spend(1)
      expect(phone.state().reading).toBe('preparing')
      await spend(5)
      expect([phone.state().reading, await titleOf(phone, 'spec:atlas/7'), await titleOf(phone), await warningsOf(phone)]).toEqual(['ready', 'Roles', undefined, ['partial: 1 thing of the profiles cannot be read']])
      // Nobody says that it is sealed again: it is no change. So it is looked at from time to time, and when somebody asks.
      account.requests.length = 0
      at.now += 50 * 60_000; phone.around.heard('online')
      await vi.waitFor(() => expect(account.requests.at(-1)?.path).toBe('/profiles'))
      await later()
      expect(changesOf(account)).toEqual([])
      await phone.door.refresh()
      expect([changesOf(account)[0], await titleOf(phone)]).toEqual([expect.stringContaining(`past=${profile.seq}`), undefined])
      await sealAgain()
      at.now += 61 * 60_000; phone.around.heard('online')
      await vi.waitFor(async () => expect(await titleOf(phone)).toBe('Invitations'))
      expect(await warningsOf(phone)).toBeUndefined()
      account.requests.length = 0
      at.now += 61 * 60_000
      await phone.door.refresh()
      expect(changesOf(account)).toEqual([])
    })

    it('goes on waiting while they are being sealed, however long it takes', async () => {
      const { phone, account, at, sealAgain } = await changing(), names = Object.keys(atlas())
      for (let left = names.length; left > 0; left--) {
        await sealAgain(names.slice(-left))
        at.now += 2 * 60_000; account.seen(at.now)
        await phone.door.refresh()
        expect(phone.state().reading).toBe('preparing')
      }
      await sealAgain()
      await phone.door.refresh()
      expect([phone.state().reading, await titleOf(phone), await warningsOf(phone)]).toEqual(['ready', 'Invitations', undefined])
    })

    it('waits as long as no computer is there to seal it', async () => {
      const { phone, spend, sealAgain } = await changing()
      await sealAgain([SPEC])
      await spend(30, false)
      expect(phone.state().reading).toBe('preparing')
      await sealAgain()
      await spend(3, false)
      expect([phone.state().reading, await titleOf(phone), await warningsOf(phone)]).toEqual(['ready', 'Invitations', undefined])
    })
  })

  it('shows what is of the other profiles meanwhile, and says that something is missing', async () => {
    const account = await createAccount(), work = await account.profile('Work', atlas())
    await account.profile('Home', brisa(), { id: '88888888-0000-4000-8000-000000000000' })
    const phone = await openPhone(account)
    await letIn(account, phone)
    expect(await phone.tool('projects', { action: 'list' })).toMatchObject({ json: { data: { items: [{ name: 'Atlas', profile: { name: 'Work' } }, { name: 'Brisa', profile: { name: 'Home' } }] } } })
    expect(await warningsOf(phone)).toBeUndefined()
    await account.newKey(work)
    await phone.door.refresh()
    expect(phone.state()).toMatchObject({ reading: 'ready', profiles: [{ name: 'Home' }] })
    expect(await phone.tool('projects', { action: 'list' })).toMatchObject({ json: { data: { total: 1 }, warnings: ['partial: 1 profile is still being prepared'] } })
  })

  it('opens all that it had before it tells anything: nobody who was in reads that it is the first time, nor that something is missing', async () => {
    const account = await createAccount(), work = await account.profile('Work', atlas()), phone = await openPhone(account)
    await account.profile('Home', brisa(), { id: '88888888-0000-4000-8000-000000000000' })
    await letIn(account, phone)
    phone.door.close()
    await account.write(work, SPEC, renamed('Guests'))
    // The server takes its time with what is new.
    const answered = account.fetch, held: Array<() => void> = []
    account.fetch = (async (...asked: Parameters<typeof fetch>) => { if (String(asked[0]).includes('/changes')) await new Promise<void>(go => { held.push(go) }); return answered(...asked) }) as typeof fetch
    const again = await openPhone(account, { db: phone.db }), looking = again.door.refresh()
    await vi.waitFor(() => { expect(held).toHaveLength(1) })
    expect(again.states.map(({ reading, profiles, syncedAt }) => [reading, profiles.map(({ name }) => name), syncedAt]).filter(([reading]) => reading !== 'nothing')).toEqual([['ready', ['Work', 'Home'], null]])
    expect([await warningsOf(again), await titleOf(again)]).toEqual([undefined, atlasTitle])
    held.forEach(go => { go() })
    await looking
    expect([again.state().syncedAt, await titleOf(again)]).toEqual([new Date(NOW).toISOString(), 'Guests'])
  })

  it('says that a profile that is new here is being read, and not that a computer has to prepare it', async () => {
    const account = await createAccount(), answered = account.fetch
    let hold: Promise<void> | null = null, go = (): void => undefined
    account.fetch = (async (...asked: Parameters<typeof fetch>) => { if (hold && String(asked[0]).includes('/changes')) await hold; return answered(...asked) }) as typeof fetch
    await account.profile('Work', atlas())
    const phone = await openPhone(account)
    await letIn(account, phone)
    await account.give(await account.profile('Home', brisa(), { id: '88888888-0000-4000-8000-000000000000' }))
    hold = new Promise(goOn => { go = goOn })
    const looking = phone.door.refresh()
    await vi.waitFor(() => { expect(phone.state().profiles).toMatchObject([{ name: 'Work', reading: 'ready' }, { name: 'Home', reading: 'first' }]) })
    expect(await warningsOf(phone)).toEqual(['partial: 1 profile is being read for the first time'])
    go()
    await looking
    expect([phone.state().profiles.map(({ reading }) => reading), await warningsOf(phone)]).toEqual([['ready', 'ready'], undefined])
  })

  it('forgets a profile that is not in the account any more', async () => {
    const { phone, account } = await readingPhone(atlas())
    account.profiles.delete(PROFILE_ID)
    await phone.door.refresh()
    expect([phone.db.rows('copies'), phone.db.rows('records')]).toEqual([[], []])
    // There is none: that is known, and it is not the same as not knowing.
    expect(phone.state()).toMatchObject({ reading: 'ready', profiles: [] })
    expect(await phone.tool('projects', { action: 'list' })).toMatchObject({ status: 200, json: { data: { total: 0 } } })
    expect(phone.frames.at(-2)).toEqual({ type: 'hub.projects' })
  })

  it('says that the app is too old for a profile, and reads it', async () => {
    const { phone, profile } = await readingPhone(atlas())
    expect(phone.state()).not.toHaveProperty('needsUpdate')
    profile.format = 3
    await phone.door.refresh()
    expect(phone.state()).toMatchObject({ needsUpdate: true, reading: 'ready' })
  })
})

describe('a server that cannot be trusted', () => {
  it('goes back to a copy, and what is known here is not lost', async () => {
    const { phone, account, profile } = await readingPhone(atlas()), before = { seq: profile.seq, tags: new Map(profile.tags), records: new Map(profile.records) }
    await account.write(profile, SPEC, renamed('Guests'))
    await phone.door.refresh()
    // An older one of everything, which then goes on with something else under the same numbers.
    Object.assign(profile, before)
    await account.write(profile, documentName(ATLAS, 'spec/7'), atlas()[documentName(ATLAS, 'spec/7')]!, LAPTOP)
    await account.write(profile, documentName(ATLAS, 'meta'), { ...atlas()[documentName(ATLAS, 'meta')] as JsonObject, name: 'Atlas 2' })
    await phone.door.refresh()
    expect(await titleOf(phone, 'spec:atlas-2/6')).toBe('Guests')
    account.requests.length = 0
    await phone.door.refresh()
    expect(changesOf(account)).toEqual([])
  })

  it('goes back, and stops answering in the middle: who has what is still known', async () => {
    const { phone, account, profile } = await readingPhone(atlas(), { page: 5 })
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await account.turn(profile, SPEC, LAPTOP)
    await phone.door.refresh()
    const holds = async (): Promise<unknown> => ((await phone.tool('specs', { action: 'get', ref: 'spec:atlas/6' })).json as { state: { hold?: { kind: string } } }).state.hold?.kind
    expect(await holds()).toBe('elsewhere')
    for (const seq of profile.tags.keys()) profile.tags.set(seq, `other${seq}`)
    let pages = 0
    account.lie((path, answer) => { if (path.endsWith('/changes') && ++pages > 1) throw new TypeError('cut'); return answer })
    await phone.door.refresh()
    expect([phone.state().reading, phone.state().offline, await holds()]).toEqual(['ready', true, 'elsewhere'])
    // And what it says once it has said it all is what counts.
    profile.claims.clear()
    account.lie(null)
    await phone.door.refresh()
    expect(await holds()).toBeUndefined()
  })

  it('gives an old record as if it were the last one, and it is not taken', async () => {
    const { phone, account, profile } = await readingPhone(atlas()), [id, old] = [...profile.records].find(([, { seq }]) => seq === Object.keys(atlas()).indexOf(SPEC) + 1)!
    await account.write(profile, SPEC, renamed('Guests'))
    await phone.door.refresh()
    expect(await titleOf(phone)).toBe('Guests')
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    // It says when it was written too, and can say anything: what each one comes from is sealed in it.
    for (const changedAt of [old.changedAt, NOW * 2]) {
      profile.records.set(id, { ...old, changedAt, seq: ++profile.seq })
      profile.tags.set(profile.seq, `another${changedAt}`)
      account.requests.length = 0
      await phone.door.refresh()
      // From where it was, and then everything again to compare.
      expect(changesOf(account)).toEqual([expect.stringContaining('tag='), 'since=0'])
      expect([phone.state().offline, await titleOf(phone)]).toEqual([false, 'Guests'])
    }
  })

  it('changes a record, or puts it in the place of another, and it is left aside and said', async () => {
    const account = await createAccount(), profile = await account.profile('Work', atlas()), [one, two] = [...profile.records.entries()].slice(-2)
    profile.records.set(one![0], { ...one![1], body: two![1].body, rev: two![1].rev })
    const phone = await openPhone(account)
    await letIn(account, phone)
    expect(phone.state().reading).toBe('ready')
    expect(await warningsOf(phone)).toEqual(['partial: 1 thing of the profiles cannot be read'])
  })

  it.each([
    ['a Spec without a card', documentName(ATLAS, 'spec/6'), { card: 'none' }], ['a project whose name is not one', documentName(BRISA, 'meta'), { name: { toString: 'x' }, repositories: [] }],
    ['a mission whose messages are not a list', documentName(ATLAS, `mission/${LOGIN_MISSION}`), { title: 'x', messages: 'none' }],
  ])('and a computer that writes %s does not break the rest', async (_what, name, content) => {
    const { phone } = await readingPhone({ ...atlas(), ...brisa(), [name]: content })
    expect(phone.state().reading).toBe('ready')
    expect(await titleOf(phone, 'spec:atlas/7')).toBe('Roles')
    expect(await warningsOf(phone)).toEqual(['partial: 1 thing of the profiles cannot be read'])
  })

  it('is given nothing under a name that is not of its place', async () => {
    const said = (name: string): PhoneCipher => ({ version: 2, open: async () => new TextEncoder().encode(JSON.stringify({ name, content: {} })), id: async (of: string) => `id of ${of}`, openName: async () => '' }) as unknown as PhoneCipher
    const record = { id: 'id of one', rev: 1, body: '', keyVersion: 2 }
    expect(await unseal(said('one'), record)).toMatchObject({ name: 'one' })
    await expect(unseal(said('two'), record)).rejects.toThrow('not what it says')
  })

  it('never fills the memory with what is compressed', async () => {
    const bomb = new Uint8Array(gzipSync('0'.repeat(5_000_000)))
    expect(bomb.length).toBeLessThan(10_000)
    await expect(unzipped(bomb, 1_000_000)).rejects.toThrow('longer than anything')
    expect((await unzipped(bomb)).length).toBe(5_000_000)
  })

  it('opens what is compressed one at a time, so that several do not fill it together', async () => {
    const bomb = new Uint8Array(gzipSync('0'.repeat(500_000)))
    let open = 0, most = 0
    vi.stubGlobal('DecompressionStream', class { constructor(format: CompressionFormat) {
      most = Math.max(most, ++open)
      const { readable, writable } = new globalStream(format)
      return { writable, readable: readable.pipeThrough(new TransformStream({ flush: () => { open-- } })) }
    } })
    try { expect((await Promise.all([bomb, bomb, bomb].map(one => unzipped(one)))).map(({ length }) => length)).toEqual([500_000, 500_000, 500_000]) } finally { vi.unstubAllGlobals() }
    expect(most).toBe(1)
    // One that does not open does not keep the others waiting.
    expect(await Promise.allSettled([unzipped(new Uint8Array([1, 2, 3])), unzipped(bomb)])).toMatchObject([{ status: 'rejected' }, { status: 'fulfilled' }])
  })

  it('goes round without an end, and it stops asking', async () => {
    const { phone, account, profile } = await readingPhone(atlas(), { page: 5 })
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await account.write(profile, SPEC, renamed('Guests'))
    account.lie((path, answer) => path.endsWith('/changes') ? { ...answer as object, more: true, tag: null, past: { since: profile.seq, tag: 'x' }, records: [], seq: profile.seq - 1 } : answer)
    account.requests.length = 0
    await phone.door.refresh()
    expect(changesOf(account).length).toBeLessThan(3)
    expect(phone.state().reading).toBe('ready')
    expect(await warningsOf(phone)).toEqual(['partial: 1 profile could not be brought up to date'])
  })
})

describe('the browser', () => {
  it('has no room, and everything can be read all the same', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const db = createIndexedDb()
    db.noMoreRoom()
    const { phone, account, profile } = await readingPhone(atlas(), { db, page: 5 })
    expect([phone.state().reading, await titleOf(phone)]).toEqual(['ready', 'Invitations'])
    expect([db.rows('records'), db.rows('copies')]).toEqual([[], []])
    await account.write(profile, SPEC, renamed('Guests'))
    account.requests.length = 0
    await phone.door.refresh()
    // What is in the memory is not asked for again.
    expect(changesOf(account)).toHaveLength(1)
    expect(await titleOf(phone)).toBe('Guests')
  })

  it('has two tabs that read at the same time, and neither breaks the copy of the other', async () => {
    const { phone, account, profile } = await readingPhone(atlas(), { page: 3 }), other = await openPhone(account, { db: phone.db })
    for (const title of ['One', 'Two', 'Three', 'Four']) {
      await account.write(profile, SPEC, renamed(title))
      await account.write(profile, documentName(ATLAS, 'spec/7'), atlas()[documentName(ATLAS, 'spec/7')]!)
      await Promise.all([phone.door.refresh(), other.door.refresh()])
      expect([await titleOf(phone), await titleOf(other)]).toEqual([title, title])
    }
    const records = phone.db.rows('records') as SealedRecord[], [copy] = phone.db.rows('copies') as Copy[]
    expect(records.map(({ id, body }) => [id, body]).sort()).toEqual([...profile.records].map(([id, { body }]) => [id, body]).sort())
    expect(copy!.cursor).toMatchObject({ since: profile.seq, whole: true })
  })

  it('does not let the copy be asked for, and what is in the memory goes on being good', async () => {
    const { phone, account } = await readingPhone(atlas())
    phone.db.silent('copies')
    account.requests.length = 0
    await phone.door.refresh()
    expect([changesOf(account), phone.state().reading, await titleOf(phone)]).toEqual([[], 'ready', 'Invitations'])
  })

  it('throws away a copy that is broken, and reads it again', async () => {
    const { phone, account } = await readingPhone(atlas())
    phone.door.close();
    (phone.db.rows('records') as SealedRecord[])[0]!.body = btoa('something else')
    const again = await openPhone(account, { db: phone.db })
    account.requests.length = 0
    await again.door.refresh()
    expect(changesOf(account)).toEqual(['since=0'])
    expect([again.state().reading, await titleOf(again)]).toEqual(['ready', 'Invitations'])
  })

  it.each([['', false], [' while it had let go of what it keeps', true]])('lets a newer version of the page in%s, and says that this one is old', async (_when, isLost) => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const { phone } = await readingPhone(atlas())
    if (isLost) phone.db.lose()
    phone.db.factory.open('specrails-cloud', 99)
    await later()
    await phone.door.refresh()
    await vi.waitFor(() => expect(phone.state().needsUpdate).toBe(true))
  })

  it('lets go of what it keeps, as when the page was in the background, and everything goes on', async () => {
    const { phone, account, profile } = await readingPhone(atlas())
    await account.write(profile, SPEC, renamed('Guests'))
    phone.db.lose()
    await phone.door.refresh()
    expect([phone.state().offline, await titleOf(phone)]).toEqual([false, 'Guests'])
    phone.db.lose()
    await phone.door.signOut()
    expect([phone.state().session, phone.db.rows('own'), phone.db.rows('records')]).toEqual(['out', [], []])
  })

  it('writes nothing of what was coming when the person signs out', async () => {
    const { phone, account, profile } = await readingPhone(atlas(), { page: 1 })
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    for (const title of ['One', 'Two']) { await account.write(profile, SPEC, renamed(title)); await account.write(profile, documentName(ATLAS, 'spec/7'), renamed(title)) }
    let out: ReturnType<typeof phone.door.signOut> | undefined
    account.lie((path, answer) => { if (path.endsWith('/changes')) out ??= phone.door.signOut(); return answer })
    await phone.door.refresh()
    await out
    await phone.door.refresh()
    expect(['own', 'copies', 'records'].map(name => phone.db.rows(name))).toEqual([[], [], []])
    expect(phone.state()).toMatchObject({ session: 'out', reading: 'nothing' })
    expect(phone.state()).not.toHaveProperty('error')
  })

  it('of a computer that says who builds what, only the last one counts', async () => {
    const { phone, account, profile } = await readingPhone(atlas())
    await account.turn(profile, SPEC, STUDIO)
    await account.turn(profile, SPEC, null)
    await phone.door.refresh()
    expect((await phone.tool('specs', { action: 'get', ref: 'spec:atlas/6' })).json).not.toHaveProperty('state.hold')
  })
})
