import { afterEach, describe, expect, it, vi } from 'vitest'
import * as answers from '../../../../server/mobile/mobile-redact'
import { documentName, type JsonObject } from '../../../../server/modules/cloud-profiles/domain/contract'
import { open, type Options } from '../door'
import { createAccount, PROFILE_ID, SERVER } from './account'
import { ATLAS, atlas, NOW, PLAN_MISSION, RESET_MISSION } from './documents'
import { createIndexedDb } from './indexed-db'
import { letIn, openPhone, readingPhone, REDIRECT } from './phone'

afterEach(() => { vi.restoreAllMocks() })
const around = { isHidden: () => true, listen: () => () => undefined }
const options = (more: Partial<Options> = {}): Options => ({ server: SERVER, redirectUri: REDIRECT, device: { name: 'iPhone', platform: 'web' }, language: 'en', onState: vi.fn(), onFrame: vi.fn(), ...more })

describe('the door', () => {
  it('opens without waiting for anybody', async () => {
    const { fetch } = await createAccount(), silent = vi.fn(() => new Promise<Response>(() => undefined)) as unknown as typeof fetch, phone = await openPhone({ ...await createAccount(), fetch: silent })
    expect(phone.state()).toEqual({ session: 'out', account: null, approvers: [], computers: [], reading: 'nothing', profiles: [], syncedAt: null, offline: false })
  })

  it('does not open where nothing can be kept', async () => {
    const factory = { open: () => { const request = { error: new Error('not here'), onerror: null as (() => void) | null }; setImmediate(() => request.onerror?.()); return request } } as unknown as IDBFactory
    await expect(open(options(), { factory, around })).rejects.toThrow('not here')
    // And the next one can.
    const door = await open(options(), { factory: createIndexedDb().factory, around, fetch: vi.fn() })
    expect(JSON.parse(door.state())).toMatchObject({ session: 'out' })
    door.close()
  })

  it('is one in a page: another one closes it, and it says nothing more', async () => {
    const account = await createAccount(), db = createIndexedDb(), first = options(), one = await open(first, { factory: db.factory, around, fetch: account.fetch })
    await one.finishSignIn(account.signedIn(await one.beginSignIn()))
    const two = await open(options(), { factory: db.factory, around, fetch: account.fetch }), said = vi.mocked(first.onState).mock.calls.length
    one.send('{"type":"ping"}')
    await one.refresh()
    one.close()
    expect([vi.mocked(first.onState).mock.calls.length, vi.mocked(first.onFrame).mock.calls.length]).toEqual([said, 0])
    await two.refresh()
    expect(JSON.parse(two.state())).toMatchObject({ session: 'waiting' })
    two.close()
  })

  it('answers whatever it is asked before there is anything to read', async () => {
    const phone = await openPhone(await createAccount()), refused = { status: 409, json: { ok: false, error: { code: 'not_available' } } }
    expect(await phone.ask('GET', '/v1/capabilities')).toMatchObject(refused)
    expect(await phone.tool('projects', { action: 'list' })).toMatchObject(refused)
  })

  it('answers in the language that the app is in now, unless the question says another', async () => {
    const { phone } = await readingPhone(atlas(), { language: 'es' }), label = async (more = {}): Promise<string> => ((await phone.tool('specs', { action: 'get', ref: 'spec:atlas/2', ...more })).json as { state: { label: string } }).state.label
    const [spanish, french, english] = [await label({ lang: 'es' }), await label({ lang: 'fr' }), await label({ lang: 'en' })]
    expect(new Set([spanish, french, english]).size).toBe(3)
    expect(await label()).toBe(spanish)
    phone.door.speak('fr')
    expect([await label(), await label({ lang: 'es' })]).toEqual([french, spanish])
    phone.door.speak('xx')
    expect(await label()).toBe(english)
  })

  it('goes on if the app fails with what it is told', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined), account = await createAccount()
    const door = await open(options({ onState: () => { throw new Error('the screen broke') } }), { factory: createIndexedDb().factory, around, fetch: account.fetch })
    expect(await door.finishSignIn(account.signedIn(await door.beginSignIn()))).toBe('done')
    await door.refresh()
    expect(JSON.parse(door.state())).toMatchObject({ session: 'waiting' })
    expect(error).toHaveBeenCalledWith('[cloud] the app failed:', expect.any(Error))
    door.close()
  })

  it('answers that it failed when something breaks inside', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { phone } = await readingPhone(atlas())
    vi.spyOn(answers, 'forPhone').mockImplementation(() => { throw new Error('broken') })
    expect(await phone.tool('specs', { action: 'list', project: 'atlas' })).toEqual({ status: 500, json: { v: 2, ok: false, summary: 'The call failed.', error: { code: 'internal', message: 'The call failed.', retryable: true } } })
  })

  it('looks at once when the page is seen again, although nobody answers what was asked before it was hidden, and that was no failure', async () => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined), failed = vi.spyOn(console, 'error').mockImplementation(() => undefined), clock = { now: NOW }, held: string[] = []
    const account = await createAccount(), profile = await account.profile('Work', atlas())
    /** From this question on nothing is answered: the phone sleeps with it under way. */
    let sleepsAt = '', isAsleep = false
    const fetch = ((address: string, init: RequestInit) => {
      const { pathname } = new URL(address)
      isAsleep ||= pathname === sleepsAt
      if (!isAsleep) return account.fetch(address, init)
      held.push(pathname)
      return new Promise((_resolve, reject) => { init.signal!.addEventListener('abort', () => reject(init.signal!.reason as Error)) })
    }) as typeof globalThis.fetch
    const phone = await openPhone({ ...account, fetch }, { now: () => clock.now }), spec = documentName(ATLAS, 'spec/6' as never), before = atlas()[spec] as { record: JsonObject; card: JsonObject }
    await letIn(account, phone)
    for (const [at, path] of ['/v1/devices', '/v1/profiles', `/v1/profiles/${PROFILE_ID}/changes`].entries()) {
      const title = `Guests ${at}`, states = phone.states.length
      clock.now += 2 * 60_000
      await account.write(profile, spec, { ...before, record: { ...before.record, title }, card: { ...before.card, title } })
      sleepsAt = path; held.length = 0
      const asked = phone.door.refresh()
      await vi.waitFor(() => expect(held).toEqual([path]))
      phone.around.hidden = true; phone.around.heard('used')
      sleepsAt = ''; isAsleep = false; clock.now += 1000
      phone.around.hidden = false; phone.around.heard('used')
      await asked
      await vi.waitFor(() => expect(phone.state().syncedAt).toBe(new Date(clock.now).toISOString()))
      const { json } = await phone.tool('specs', { action: 'get', ref: 'spec:atlas/6' }), list = await phone.tool('projects', { action: 'list' })
      expect([(json as { data: { title: string } }).data.title, (list.json as { warnings?: string[] }).warnings]).toEqual([title, undefined])
      // Nobody is told that it is not up to date.
      expect([phone.states.slice(states).some(({ offline }) => offline), warned.mock.calls, failed.mock.calls]).toEqual([false, [], []])
    }
    phone.door.close()
  })

  it('looks by itself', async () => {
    const { phone, account } = await readingPhone(atlas())
    account.requests.length = 0
    phone.around.heard('online')
    await vi.waitFor(() => expect(account.requests.length).toBeGreaterThan(0))
  })

  it('looks more often while an agent works in the mission that is on the screen', async () => {
    const { phone } = await readingPhone(atlas()), planned = vi.spyOn(globalThis, 'setTimeout')
    /** How long it waits to look again, with these missions on the screen. */
    function waits(...conversationIds: string[]): number | undefined {
      planned.mockClear()
      phone.door.send(JSON.stringify({ type: 'watch_missions', conversationIds }))
      return planned.mock.calls.at(-1)?.[1]
    }
    expect([waits(PLAN_MISSION), waits(PLAN_MISSION, RESET_MISSION), waits()]).toEqual([10_000, 4_000, 10_000])
  })
})
