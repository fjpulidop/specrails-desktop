import { describe, expect, it, vi } from 'vitest'
import { CloudRefusal, CloudUnreachable } from '../../../../server/modules/cloud-profiles/ports'
import { createCloud } from '../cloud'
import { SERVER } from './account'

const ID = '11111111-1111-4111-8111-111111111111', OTHER = '22222222-2222-4222-8222-222222222222', who = { token: 'secret-token', device: ID }
const answering = (...answers: Array<Response | Error>) => vi.fn(async (_address: string, _init?: RequestInit) => { const answer = answers.shift()!; if (answer instanceof Error) throw answer; return answer })
const cloudOf = (fetch: ReturnType<typeof answering>) => createCloud({ server: SERVER, fetch: fetch as unknown as typeof globalThis.fetch })
const json = (value: unknown, status = 200): Response => new Response(JSON.stringify(value), { status })

describe('what leaves the page', () => {
  it('goes to one server only, without cookies, and never after a redirect', async () => {
    const fetch = answering(json({ profiles: [] }))
    await cloudOf(fetch).profiles(who)
    expect(fetch).toHaveBeenCalledExactlyOnceWith(`${SERVER}/v1/profiles`, expect.objectContaining({ method: 'GET', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', cache: 'no-store', headers: { Authorization: 'Bearer secret-token' } }))
  })

  it.each([
    ['another device', (cloud: ReturnType<typeof cloudOf>) => cloud.leave({ token: 'x', device: 'x/../../profiles' })], ['another profile', (cloud: ReturnType<typeof cloudOf>) => cloud.changes(who, `${OTHER}/../../devices`, 0, null)],
    ['a tag that is not one', (cloud: ReturnType<typeof cloudOf>) => cloud.changes(who, OTHER, 0, { since: 0, tag: 'x&y=1' })], ['a number that is not one', (cloud: ReturnType<typeof cloudOf>) => cloud.changes(who, OTHER, 1.5, null)],
    ['an order with another path', (cloud: ReturnType<typeof cloudOf>) => cloud.cancelOrder(who, `${OTHER}/../../devices/${ID}`)], ['orders since something else', (cloud: ReturnType<typeof cloudOf>) => cloud.orders(who, -1)], ['orders after something else', (cloud: ReturnType<typeof cloudOf>) => cloud.orders(who, 0, 1.5)],
  ])('is not anything else: %s', async (_what, ask) => {
    const fetch = answering()
    await expect(ask(cloudOf(fetch))).rejects.toThrow('Nothing like that leaves this page')
    expect(fetch).not.toHaveBeenCalled()
  })

  it('asks for the pages of one past', async () => {
    const page = json({ seq: 5, tag: 't', more: false, records: [], claims: [] }), fetch = answering(page.clone(), page.clone(), page.clone()), cloud = cloudOf(fetch)
    await cloud.changes(who, OTHER, 0, null); await cloud.changes(who, OTHER, 5, { since: 5, tag: 'a' }); await cloud.changes(who, OTHER, 3, { since: 9, tag: 'b' })
    expect(fetch.mock.calls.map(([address]) => address.split('?')[1])).toEqual(['since=0', 'since=5&tag=a', 'since=3&past=9&tag=b'])
  })
})

describe('an order', () => {
  const order = { id: OTHER, to: ID, urgent: true, body: 'AAAA', expiresInMs: 60_000 }
  it('is sent, asked about and taken back', async () => {
    const page = { waiting: [{ id: 'x' }], sent: [{ id: OTHER, to: ID, urgent: true, state: 'answered', reply: 'AAAA', createdAt: 1, expiresAt: 2, changedAt: 3 }], since: 7, more: false }
    const fetch = answering(json({ id: OTHER, state: 'waiting', expiresAt: 1 }, 201), json(page), json({ ...page, sent: [] }), json({ cancelled: false })), cloud = cloudOf(fetch)
    expect(await cloud.sendOrder(who, order)).toBe('waiting')
    // What comes for this phone, if anything, is not looked at.
    expect(await cloud.orders(who, 3)).toEqual({ sent: [{ id: OTHER, to: ID, state: 'answered', reply: 'AAAA' }], since: 7, more: false })
    await cloud.orders(who, 3, 5)
    expect(await cloud.cancelOrder(who, OTHER)).toBe(false)
    expect(fetch.mock.calls.map(([address, init]) => [init!.method, address.slice(SERVER.length), init!.body ?? null])).toEqual([['POST', '/v1/orders', JSON.stringify(order)], ['GET', '/v1/orders?since=3', null], ['GET', '/v1/orders?since=3&after=5', null], ['DELETE', `/v1/orders/${OTHER}`, null]])
  })
  it.each([['a state that nobody knows', { state: 'done' }], ['a reply that is not sealed', { reply: '<b>' }], ['a computer that is not one', { to: 'studio' }]])('has the shape it should, or is nothing: %s', async (_what, wrong) => {
    const sent = [{ id: OTHER, to: ID, state: 'waiting', reply: null, ...wrong }]
    await expect(cloudOf(answering(json({ sent, since: 1, more: false }))).orders(who, 0)).rejects.toBeInstanceOf(CloudUnreachable)
  })
})

describe('how the computers may tell this phone something', () => {
  const left = { boxes: [{ to: OTHER, body: 'AAAA' }], passes: [{ from: 1, body: 'AAAA' }] }
  it('is left, and taken back', async () => {
    const fetch = answering(json({ changedAt: 7, kept: [OTHER] }), json({ changedAt: null, kept: [] })), cloud = cloudOf(fetch)
    expect(await cloud.leaveNotices(who, left)).toEqual({ changedAt: 7, kept: [OTHER] })
    await cloud.forgetNotices(who)
    expect(fetch.mock.calls.map(([address, init]) => [init!.method, address.slice(SERVER.length), init!.body ?? null])).toEqual([['POST', '/v1/notices', JSON.stringify(left)], ['DELETE', '/v1/notices', null]])
  })
  it('too many times is refused by itself: everything else is still asked for', async () => {
    const fetch = answering(json({ error: 'too_many_notices', retryInMs: 60_000 }, 429), json({ profiles: [] })), cloud = cloudOf(fetch)
    await expect(cloud.leaveNotices(who, left)).rejects.toMatchObject({ name: 'CloudRefusal', code: 'too_many_notices' })
    expect(await cloud.profiles(who)).toEqual([])
  })
  it.each([[{}], [{ changedAt: 7 }], [{ changedAt: 'now', kept: [] }], [{ changedAt: 7, kept: ['studio'] }]])('was not taken by who answers %j', async said => {
    await expect(cloudOf(answering(json(said))).leaveNotices(who, left)).rejects.toBeInstanceOf(CloudUnreachable)
  })
})

describe('what comes in', () => {
  it('is a refusal only if it is said in one word', async () => {
    const cloud = cloudOf(answering(json({ error: 'signed_out' }, 401), json({ error: 'Sign in to the hotel' }, 401), new Response('<html>', { status: 200 }), json({ error: 'x' }, 200)))
    await expect(cloud.profiles(who)).rejects.toMatchObject({ name: 'CloudRefusal', code: 'signed_out', status: 401 } satisfies Partial<CloudRefusal>)
    for (let at = 0; at < 3; at++) await expect(cloud.profiles(who)).rejects.toBeInstanceOf(CloudUnreachable)
  })

  it('says what the server has of the notices of this phone, and one that is not well made spoils nothing', async () => {
    const row = { id: ID, name: 'iPhone', platform: 'web', publicKey: 'AAAA', state: 'approved', seenAt: 1, kind: 'phone' }, studio = { ...row, id: OTHER, name: 'Studio', kind: 'computer' }
    const listed = async (notices?: unknown) => (await cloudOf(answering(json({ devices: [{ ...row, notices }, studio] }))).devices(who)).map(({ name, notices }) => [name, notices])
    for (const right of [null, { changedAt: 5, to: [] }, { changedAt: 5, to: [OTHER] }]) expect(await listed(right)).toEqual([['iPhone', right], ['Studio', undefined]])
    // As if the server said nothing of them, which is not that it has none.
    for (const wrong of [undefined, 'x', 7, [], {}, { changedAt: 5 }, { changedAt: 'now', to: [] }, { changedAt: 5, to: ['studio'] }]) expect(await listed(wrong), JSON.stringify(wrong)).toEqual([['iPhone', undefined], ['Studio', undefined]])
  })

  it('is not asked for while the server wants to be left alone, whoever asks', async () => {
    const clock = { now: 1_000_000 }, slow = (says: object, headers = {}) => new Response(JSON.stringify({ error: 'slow_down', ...says }), { status: 429, headers })
    const fetch = answering(slow({ retryInMs: 90_000 }), json({ profiles: [] }), slow({ retryInMs: 365 * 24 * 3_600_000 }), slow({}, { 'Retry-After': '7' }), json({ profiles: [] })), cloud = createCloud({ server: SERVER, fetch: fetch as unknown as typeof globalThis.fetch, now: () => clock.now })
    const refused = (retryInMs?: number) => ({ name: 'CloudRefusal', status: 429, code: 'slow_down', details: retryInMs ? { retryInMs } : {} })
    await expect(cloud.profiles(who)).rejects.toMatchObject(refused())
    clock.now += 89_000
    await expect(cloud.devices(who)).rejects.toMatchObject(refused(1000))
    expect(fetch).toHaveBeenCalledTimes(1)
    clock.now += 1000
    expect(await cloud.profiles(who)).toEqual([])
    // A year is an hour, and without a number in the answer it is the one of the header.
    await expect(cloud.profiles(who)).rejects.toMatchObject(refused())
    clock.now += 3_599_999
    await expect(cloud.profiles(who)).rejects.toMatchObject(refused(1))
    clock.now += 1
    await expect(cloud.profiles(who)).rejects.toMatchObject(refused())
    clock.now += 6999
    await expect(cloud.profiles(who)).rejects.toMatchObject(refused(1))
    clock.now += 1
    expect([await cloud.profiles(who), fetch.mock.calls.length]).toEqual([[], 5])
  })
  it('is another matter when it is only of the orders', async () => {
    const fetch = answering(json({ error: 'too_many_orders' }, 429), json({ profiles: [] })), cloud = cloudOf(fetch)
    await expect(cloud.sendOrder(who, { id: OTHER, to: ID, urgent: true, body: 'AAAA', expiresInMs: 60_000 })).rejects.toMatchObject({ code: 'too_many_orders' })
    expect(await cloud.profiles(who)).toEqual([])
  })

  it.each([
    ['an id that is a path', { id: '../x' }], ['a key that is not base64', { sealedKey: '<b>' }], ['a number that is a text', { seq: '1' }], ['a key id that is not one', { keyId: 'x' }], ['a tag that is an address', { tag: 'a&since=0' }],
  ])('has the shape it should, or is nothing: %s', async (_what, wrong) => {
    const profile = { id: OTHER, sealedName: 'AAAA', format: 2, keyVersion: 2, keyId: '0'.repeat(32), seq: 1, tag: 't', sealedKey: 'AAAA', sealedBy: ID }
    expect(await cloudOf(answering(json({ profiles: [profile] }))).profiles(who)).toEqual([profile])
    await expect(cloudOf(answering(json({ profiles: [{ ...profile, ...wrong }] }))).profiles(who)).rejects.toBeInstanceOf(CloudUnreachable)
  })

  it('does not say the token when something fails', async () => {
    const error = await cloudOf(answering(new TypeError('Bearer secret-token is not a header'))).profiles(who).catch((why: unknown) => why as Error)
    expect(error).toBeInstanceOf(CloudUnreachable)
    expect(`${(error as Error).message} ${String((error as Error).cause)}`).not.toContain('secret-token')
  })

  /** A server that answers nothing, as after the phone slept. It ends as in a browser: when it is told to. */
  const silent = () => vi.fn((_address: string, init?: RequestInit) => new Promise<Response>((_resolve, reject) => { init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason as Error)) }))
  it('is not waited for any more once it is left off: what was being read ends at once, and nothing else is read until it goes on', async () => {
    const fetch = silent(), cloud = cloudOf(fetch), reading = [cloud.profiles(who), cloud.changes(who, OTHER, 0, null)].map(asked => expect(asked).rejects.toBeInstanceOf(CloudUnreachable))
    expect(cloud.isLeft()).toBe(false)
    cloud.leaveOff()
    await Promise.all(reading)
    await expect(cloud.devices(who)).rejects.toBeInstanceOf(CloudUnreachable)
    expect([cloud.isLeft(), fetch.mock.calls.length]).toEqual([true, 2])
    cloud.goOn()
    fetch.mockResolvedValueOnce(json({ profiles: [] }))
    expect([cloud.isLeft(), await cloud.profiles(who)]).toEqual([false, []])
  })
  it('that has begun to come ends too, in the middle of what it says', async () => {
    const pulled = vi.fn(), half = (init?: RequestInit): Response => new Response(new ReadableStream({ start(controller) { init!.signal!.addEventListener('abort', () => controller.error(init!.signal!.reason)) }, pull(controller) { pulled(); if (pulled.mock.calls.length === 1) controller.enqueue(new TextEncoder().encode('{"profiles":')) } }))
    const cloud = cloudOf(vi.fn(async (_address: string, init?: RequestInit) => half(init))), reading = expect(cloud.profiles(who)).rejects.toBeInstanceOf(CloudUnreachable)
    await vi.waitFor(() => expect(pulled).toHaveBeenCalled())
    cloud.leaveOff()
    await reading
  })
  it('is not cut when it is something that is being sent: nobody would know whether it got there', async () => {
    let answer = (_said: Response): void => undefined
    const fetch = vi.fn((_address: string, _init?: RequestInit) => new Promise<Response>(resolve => { answer = resolve })), cloud = cloudOf(fetch)
    const sent = cloud.sendOrder(who, { id: OTHER, to: ID, urgent: true, body: 'AAAA', expiresInMs: 60_000 })
    cloud.leaveOff()
    expect(fetch.mock.calls[0]![1]!.signal!.aborted).toBe(false)
    answer(json({ id: OTHER, state: 'waiting', expiresAt: 1 }, 201))
    expect(await sent).toBe('waiting')
    const more = cloud.cancelOrder(who, OTHER)
    answer(json({ cancelled: true }))
    expect(await more).toBe(true)
  })
  it('is waited for so long and no longer, whether it is read or sent', async () => {
    vi.useFakeTimers()
    try {
      const fetch = silent(), cloud = cloudOf(fetch), ends: string[] = []
      const [short, long, sent] = [cloud.profiles(who), cloud.changes(who, OTHER, 0, null), cloud.forgetNotices(who)].map((asked, at) => (asked as Promise<unknown>).catch((error: unknown) => { ends.push(`${at} ${error instanceof CloudUnreachable} ${String((error as Error).cause)}`) }))
      await vi.advanceTimersByTimeAsync(19_999)
      expect(ends).toEqual([])
      await vi.advanceTimersByTimeAsync(1); await Promise.all([short, sent])
      expect(ends).toEqual(['0 true TimeoutError', '2 true TimeoutError'])
      await vi.advanceTimersByTimeAsync(40_000); await long
      expect([ends.length, vi.getTimerCount()]).toEqual([3, 0])
    } finally { vi.useRealTimers() }
  })

  it('is not listened to for ever', async () => {
    let sent = 0, cancelled = false
    const endless = new ReadableStream({ pull(controller) { sent++; controller.enqueue(new Uint8Array(1024 * 1024).fill(32)) }, cancel() { cancelled = true } })
    await expect(cloudOf(answering(new Response(endless))).profiles(who)).rejects.toBeInstanceOf(CloudUnreachable)
    expect([sent < 40, cancelled]).toEqual([true, true])
  })
})
