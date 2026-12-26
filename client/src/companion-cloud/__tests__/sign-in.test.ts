import { afterEach, describe, expect, it, vi } from 'vitest'
import { openDoor } from '../door'
import { openKeep, type Attempt, type Identity } from '../keep'
import { createAccount, SERVER } from './account'
import { atlas, LAPTOP, LOGIN_MISSION, NOW, STUDIO } from './documents'
import { createIndexedDb } from './indexed-db'
import { later, letIn, openPhone, readingPhone, REDIRECT } from './phone'

const sha256 = async (text: string): Promise<string> => btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const MINUTE = 60_000

describe('signing in as a phone', () => {
  it('leaves with a challenge, and keeps the secret here before it goes', async () => {
    const account = await createAccount(), { door, db } = await openPhone(account), address = new URL(await door.beginSignIn()), query = address.searchParams
    expect(address.origin + address.pathname).toBe(`${SERVER}/v1/auth/authorize`)
    const [attempt] = db.rows('attempts') as Attempt[]
    expect(attempt).toMatchObject({ state: query.get('state'), redirectUri: REDIRECT, server: SERVER, expiresAt: NOW + 10 * MINUTE })
    expect([query.get('redirect_uri'), query.get('code_challenge')]).toEqual([REDIRECT, await sha256(attempt!.verifier)])
    expect(address.href).not.toContain(attempt!.verifier)
    // Asking for the address says nothing to the server.
    expect(account.requests).toEqual([])
  })

  it('comes back, waits, and is in once the person reads the same letters', async () => {
    const account = await createAccount(), profile = await account.profile('Work', atlas()), phone = await openPhone(account)
    expect(phone.state()).toMatchObject({ session: 'out', account: null, reading: 'nothing', syncedAt: null, offline: false })
    expect(await phone.door.finishSignIn(account.signedIn(await phone.door.beginSignIn()))).toBe('done')
    await phone.door.refresh()
    expect(phone.state()).toMatchObject({ session: 'waiting', account: { name: 'Ana' }, computers: [], reading: 'nothing' })
    expect(phone.state().approvers).toEqual([
      { id: STUDIO, name: 'Studio', letters: await account.entering(STUDIO), confirmed: false }, { id: LAPTOP, name: 'Laptop', letters: await account.entering(LAPTOP), confirmed: false },
    ])
    await account.letIn()
    await phone.door.refresh()
    // The server says that it is in, and hands it a key. Until the person says so too, that is only what the server says.
    expect(phone.state()).toMatchObject({ session: 'waiting', reading: 'nothing' })
    expect(account.requests.some(({ path }) => path.startsWith('/profiles'))).toBe(false)
    expect(await phone.door.confirm(STUDIO, await account.entering())).toBe('done')
    await phone.door.refresh()
    expect(phone.state()).toMatchObject({ session: 'in', approvers: [], reading: 'ready', profiles: [{ id: profile.id, name: 'Work', reading: 'ready' }], syncedAt: new Date(NOW).toISOString() })
    expect(phone.states.map(({ reading }) => reading)).toEqual(expect.arrayContaining(['nothing', 'first', 'ready']))
  })

  it('takes the letters only as they are on that computer', async () => {
    const account = await createAccount(), phone = await openPhone(account)
    await phone.door.finishSignIn(account.signedIn(await phone.door.beginSignIn()))
    await phone.door.refresh()
    expect(await phone.door.confirm(STUDIO, await account.entering(LAPTOP))).toBe('letters_differ')
    expect(await phone.door.confirm(crypto.randomUUID(), await account.entering())).toBe('not_found')
    expect(phone.state().approvers.some(({ confirmed }) => confirmed)).toBe(false)
    expect(await phone.door.confirm(STUDIO, ` ${(await account.entering()).toLowerCase()} `)).toBe('done')
  })

  it('keeps a private key that nobody can take out, and never says the token', async () => {
    const { phone, account } = await readingPhone(atlas()), [identity] = phone.db.rows('own') as Identity[]
    expect(identity).toMatchObject({ token: account.phone().token, entered: true, compared: [STUDIO] })
    expect([identity!.privateKey.extractable, identity!.privateKey.type]).toEqual([false, 'private'])
    await expect(crypto.subtle.exportKey('pkcs8', identity!.privateKey)).rejects.toThrow()
    expect(JSON.stringify([phone.states, phone.frames])).not.toContain(account.phone().token)
    // The token goes to the server in its header, and in no address.
    expect(account.requests.every(({ path, headers }) => !path.includes('token-') && (path === '/auth/token' || headers.Authorization === `Bearer ${account.phone().token}`))).toBe(true)
  })

  it.each([
    ['nothing', ''], ['the address of another page', '#/projects/1'], ['a code without a state', '#code=abc'], ['a state without an answer', '#state=abc'], ['an answer to something that did not leave from here', '#code=abc&state=made-up'],
    ['a refusal of something that did not leave from here', '?error=access_denied&state=made-up'],
  ])('takes no notice of %s', async (_what, brought) => {
    const account = await createAccount(), phone = await openPhone(account)
    await phone.door.beginSignIn()
    expect(await phone.door.finishSignIn(brought)).toBe('none')
    expect([account.requests, phone.states, phone.state().session, phone.db.rows('attempts').length]).toEqual([[], [], 'out', 1])
  })

  it('takes each answer once', async () => {
    const account = await createAccount(), phone = await openPhone(account), brought = account.signedIn(await phone.door.beginSignIn())
    expect(await Promise.all([phone.door.finishSignIn(brought), phone.door.finishSignIn(brought)])).toEqual(['done', 'none'])
    expect(await phone.door.finishSignIn(brought)).toBe('none')
    expect(account.requests.filter(({ path }) => path === '/auth/token')).toHaveLength(1)
  })

  it('does not wait for more than ten minutes', async () => {
    let now = NOW
    const account = await createAccount(), phone = await openPhone(account, { now: () => now }), brought = account.signedIn(await phone.door.beginSignIn())
    now += 10 * MINUTE + 1
    expect(await phone.door.finishSignIn(brought)).toBe('failed')
    expect([account.requests, phone.state()]).toMatchObject([[], { session: 'out', error: 'failed' }])
    // The next one throws away what nobody will come for.
    await phone.door.beginSignIn()
    await phone.door.beginSignIn()
    now += 20 * MINUTE
    await phone.door.beginSignIn()
    expect(phone.db.rows('attempts')).toHaveLength(1)
  })

  it.each([['access_denied', 'access_denied'], ['not_invited', 'not_invited'], ['no_room', 'no_room'], ['blocked', 'blocked'], ['github_unavailable', 'github_unavailable'], ['anything_else', 'failed'], ['signed_out', 'failed']])('says why it was not let in: %s', async (said, shown) => {
    const account = await createAccount(), phone = await openPhone(account), state = new URL(await phone.door.beginSignIn()).searchParams.get('state')
    expect(await phone.door.finishSignIn(`?error=${said}&state=${state}`)).toBe('failed')
    expect(phone.state()).toMatchObject({ session: 'out', error: shown })
    // The next time it works, it is not said any more.
    await phone.door.finishSignIn(account.signedIn(await phone.door.beginSignIn()))
    expect(phone.state()).not.toHaveProperty('error')
  })

  it.each([['too_many_devices', 409, 'too_many_phones'], ['no_room', 403, 'no_room'], ['blocked', 403, 'blocked'], ['not_invited', 403, 'not_invited'], ['slow_down', 429, 'slow_down'], ['invalid_code', 400, 'failed']])('says why it is not let in at the last moment: %s', async (said, status, shown) => {
    const account = await createAccount(), real = account.fetch
    account.fetch = (async (address: string, init?: RequestInit) => address.endsWith('/auth/token') ? new Response(JSON.stringify({ error: said }), { status }) : real(address, init)) as typeof fetch
    const phone = await openPhone(account)
    expect(await phone.door.finishSignIn(account.signedIn(await phone.door.beginSignIn()))).toBe('failed')
    expect(phone.state().error).toBe(shown)
    expect(phone.db.rows('own')).toEqual([])
  })

  it('goes on as who it is when the page opens again, without asking for anything', async () => {
    const { phone, account } = await readingPhone(atlas()), before = account.requests.length
    phone.door.close()
    account.down()
    const again = await openPhone(account, { db: phone.db })
    expect(again.state()).toMatchObject({ session: 'in', account: { name: 'Ana' }, reading: 'nothing' })
    expect(account.requests).toHaveLength(before)
    account.down(false)
    await again.door.refresh()
    expect(again.state()).toMatchObject({ session: 'in', reading: 'ready' })
  })

  it('does not take what is of another server', async () => {
    const { phone, account } = await readingPhone(atlas())
    phone.door.close()
    const keep = await openKeep(phone.db.factory)
    await keep.begin({ state: 'elsewhere', verifier: 'v', server: 'https://other.example', redirectUri: REDIRECT, expiresAt: NOW + MINUTE }, NOW)
    await keep.change(account.phone().id, identity => ({ ...identity, server: 'https://other.example' }))
    const again = await openPhone(account, { db: phone.db })
    expect(again.state().session).toBe('out')
    expect(await again.door.finishSignIn('#code=abc&state=elsewhere')).toBe('none')
  })

  it.each(['http://cloud.example', 'ftp://cloud.example', 'javascript:alert(1)', 'nothing', 'http://localhost.example'])('does not take a token to %s', async server => {
    await expect(openDoor({ server, redirectUri: REDIRECT, device: { name: 'iPhone', platform: 'web' }, language: 'en', onState: vi.fn(), onFrame: vi.fn() }, { factory: createIndexedDb().factory, fetch: vi.fn() })).rejects.toThrow()
  })
  it.each(['http://127.0.0.1:8787', 'http://localhost:8787', 'https://cloud.example/'])('does to %s', async server => {
    const door = await openDoor({ server, redirectUri: REDIRECT, device: { name: 'iPhone', platform: 'web' }, language: 'en', onState: vi.fn(), onFrame: vi.fn() }, { factory: createIndexedDb().factory, fetch: vi.fn(), around: { isHidden: () => true, listen: () => () => undefined } })
    expect(new URL(await door.beginSignIn()).origin).toBe(new URL(server).origin)
    door.close()
  })
})

describe('signing out', () => {
  const STORES = ['own', 'attempts', 'copies', 'records']
  const left = (db: { rows(name: string): unknown[] }): unknown[] => STORES.flatMap(name => db.rows(name))

  it('leaves nothing here, and tells the server', async () => {
    const { phone, account } = await readingPhone(atlas()), { id } = account.phone()
    await phone.door.beginSignIn()
    expect(phone.db.rows('records').length).toBeGreaterThan(10)
    expect(await phone.door.signOut()).toBe('done')
    expect(left(phone.db)).toEqual([])
    expect(phone.state()).toEqual({ session: 'out', account: null, approvers: [], computers: [], reading: 'nothing', profiles: [], syncedAt: null, offline: false })
    expect(account.requests.at(-1)).toMatchObject({ method: 'DELETE', path: `/devices/${id}` })
    expect(account.phones).toEqual([])
    expect(await phone.tool('projects', { action: 'list' })).toMatchObject({ status: 409, json: { error: { code: 'not_available' } } })
  })

  it('leaves nothing here also when the server cannot be told', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const { phone, account } = await readingPhone(atlas()), before = account.requests.length
    account.down()
    // Without a connection it is said at once: there is nothing to wait for.
    expect(await phone.door.signOut()).toBe('not_told')
    expect(account.requests.slice(before)).toMatchObject([{ method: 'DELETE' }])
    expect(left(phone.db)).toEqual([])
    expect(phone.state().session).toBe('out')
  })

  it('has nobody to take out when a computer had already removed it', async () => {
    const { phone, account } = await readingPhone(atlas())
    account.phones.length = 0
    expect(await phone.door.signOut()).toBe('done')
    expect(phone.state()).toMatchObject({ session: 'out' })
    expect(phone.state()).not.toHaveProperty('error')
  })

  it('tells the server also when this browser does not let go, and says so without waiting for it', async () => {
    const { phone, account } = await readingPhone(atlas())
    let answer = (): void => undefined
    const real = account.fetch, held = new Promise<void>(resolve => { answer = resolve }), again = await openPhone({ ...account, fetch: (async (address: string, init?: RequestInit) => { if (init?.method === 'DELETE') await held; return real(address, init) }) as typeof fetch }, { db: phone.db })
    phone.db.silent('records')
    await expect(again.door.signOut()).rejects.toMatchObject({ name: 'UnknownError' })
    expect(account.phones).toHaveLength(1)
    answer()
    await vi.waitFor(() => expect(account.phones).toEqual([]))
  })

  describe('while the server asks to be left alone', () => {
    afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })
    /** In, with the server resting for `ms` since its last answer if `asked`, and otherwise from the next one. Only the waits are of the test. */
    async function resting(ms: number, asked: boolean) {
      const clock = { now: NOW }, reading = await readingPhone(atlas(), { now: () => clock.now }), { phone, account } = reading, { id } = account.phone()
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      account.slow(ms)
      if (asked) await phone.door.refresh()
      account.requests.length = 0
      const out = phone.door.signOut(), told = vi.fn<(how: string) => void>()
      void out.then(told)
      for (let turn = 0; turn < 200; turn++) await later()
      return { ...reading, out, told, left: () => left(phone.db), said: () => account.requests.map(({ method, path }) => `${method} ${path}`), leaving: `DELETE /devices/${id}`, pass: async (more: number) => { clock.now += more; await vi.advanceTimersByTimeAsync(more); for (let turn = 0; turn < 20; turn++) await later() } }
    }

    it('is out at once, and the server is told as soon as it attends', async () => {
      const { phone, account, out, told, left, said, leaving, pass } = await resting(5000, true)
      expect([phone.state().session, phone.states.at(-1)?.session, left()]).toEqual(['out', 'out', []])
      account.slow(0)
      await pass(4999)
      expect([said(), told.mock.calls]).toEqual([[], []])
      await pass(1)
      expect([await out, said(), account.phones]).toEqual(['done', [leaving], []])
      expect(phone.state()).toMatchObject({ session: 'out' })
    })

    it('also when that is what it answers to the one that leaves', async () => {
      const { phone, account, out, told, left, said, leaving, pass } = await resting(3000, false)
      expect([phone.state().session, left(), said(), told.mock.calls]).toEqual(['out', [], [leaving], []])
      account.slow(0)
      await pass(3000)
      expect([await out, said(), account.phones]).toEqual(['done', [leaving, leaving], []])
    })

    it('does not wait for one that asks for too long, and says that it was not told', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined)
      const { phone, account, out, left, said } = await resting(15_001, true)
      expect([await out, phone.state().session, left(), said(), account.phones.length]).toEqual(['not_told', 'out', [], [], 1])
    })

    it('nor for one that goes on asking for a little more', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined)
      const { out, told, said, leaving, pass } = await resting(6000, false)
      await pass(6000)
      expect(told).not.toHaveBeenCalled()
      await pass(6000)
      expect([await out, said()]).toEqual(['not_told', [leaving, leaving, leaving]])
    })

    it('knows only in memory who it was: the token is not here while it waits', async () => {
      const { account, out, phone, pass } = await resting(5000, true), { token } = account.phone()
      expect(JSON.stringify([phone.states.at(-1), ...['own', 'attempts', 'copies', 'records', 'orders'].map(name => phone.db.rows(name))])).not.toContain(token)
      account.slow(0)
      await pass(5000)
      await out
      expect(account.requests.at(-1)?.headers.Authorization).toBe(`Bearer ${token}`)
    })
  })

  it('leaves nothing here when a computer removes it, before it says so', async () => {
    const { phone, account } = await readingPhone(atlas())
    account.phones.length = 0
    let atThatMoment: unknown[] | undefined
    const wait = vi.waitFor(() => { if (phone.state().session !== 'out') throw new Error('still in'); atThatMoment ??= left(phone.db) }, { interval: 1 })
    await phone.door.refresh()
    await wait
    expect(atThatMoment).toEqual([])
    expect(phone.states.at(-1)).toMatchObject({ session: 'out', error: 'signed_out', reading: 'nothing', computers: [] })
    expect(await phone.tool('projects', { action: 'list' })).toMatchObject({ status: 409 })
  })

  it.each(['not_invited', 'blocked'])('leaves nothing here when the account may not use the cloud any more: %s', async (said) => {
    const { phone, account } = await readingPhone(atlas()), refused = (async () => new Response(JSON.stringify({ error: said }), { status: 403 })) as unknown as typeof fetch
    const again = await openPhone({ ...account, fetch: refused }, { db: phone.db })
    await again.door.refresh()
    expect([left(phone.db), again.state()]).toMatchObject([[], { session: 'out', error: said }])
  })

  it('is out in every tab', async () => {
    const { phone, account } = await readingPhone(atlas()), other = await openPhone(account, { db: phone.db })
    await other.door.refresh()
    expect(other.state().reading).toBe('ready')
    await phone.door.signOut()
    await other.door.refresh()
    expect(other.state()).toMatchObject({ session: 'out', reading: 'nothing' })
    expect(other.state()).not.toHaveProperty('error')
    expect(left(phone.db)).toEqual([])
    // Whoever enters after it finds nothing of the one before.
    await letIn(account, other)
    expect(other.state()).toMatchObject({ session: 'in', reading: 'ready' })
  })

  it('is not answered with what was of whoever left, though it was asked before', async () => {
    const { phone, account } = await readingPhone(atlas())
    phone.door.send(JSON.stringify({ type: 'rpc', id: 'late', method: 'POST', path: '/v1/mcp/specrails_missions', body: { action: 'get', ref: `mission:${LOGIN_MISSION}`, options: { view: 'mobile' } } }))
    await phone.door.signOut()
    const late = await vi.waitFor(() => { const found = phone.frames.find(({ id }) => id === 'late'); if (!found) throw new Error('no answer'); return found })
    expect(late).toMatchObject({ status: 409, json: { error: { code: 'not_available' } } })
    expect(account.phones).toEqual([])
  })

  it('and in again as somebody else, in another tab, leaves nothing of the one before in this one', async () => {
    const { phone, account } = await readingPhone(atlas()), other = await openPhone(account, { db: phone.db })
    await other.door.signOut()
    await other.door.finishSignIn(account.signedIn(await other.door.beginSignIn()))
    phone.states.length = 0
    await phone.door.refresh()
    expect(phone.state()).toMatchObject({ session: 'waiting', reading: 'nothing', profiles: [] })
    expect(JSON.stringify(phone.states)).not.toContain('Work')
  })

  it('goes back to waiting if the server says that it is not in yet', async () => {
    const { phone, account } = await readingPhone(atlas())
    account.phone().state = 'pending'
    await phone.door.refresh()
    await phone.door.refresh()
    expect(phone.state()).toMatchObject({ session: 'waiting', reading: 'nothing' })
  })
})
