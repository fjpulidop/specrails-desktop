import http from 'http'
import type { AddressInfo } from 'net'
import { createHash, randomBytes, randomUUID } from 'crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CloudRefusal, CloudUnreachable, isToWait, isUnanswered, type CloudApi, type KeyChange, type Past } from '../ports'
import { ALL_FEATURES, WEB_APP, startFakeCloud, type FakeCloud } from '../__fixtures__/fake-cloud'
import { createCloudApi } from './cloud-api'
import { createRests } from './rests'

const TOKEN = `srcloud_${'S'.repeat(43)}`
const callback = 'http://127.0.0.1:4200/api/cloud/callback'
const base64 = (length: number, fill = 1): string => Buffer.alloc(length, fill).toString('base64')
/** How a request ended: `ok`, the server's word, or `unreachable`. */
const outcome = (work: Promise<unknown>): Promise<string> => work.then(() => 'ok', error => error instanceof CloudRefusal ? error.code : error instanceof CloudUnreachable ? 'unreachable' : `unexpected ${String(error)}`)
const failure = (work: Promise<unknown>): Promise<CloudRefusal & CloudUnreachable> => work.then(() => { throw new Error('it was accepted') }, error => error)
const answering = (answer: () => Response | Promise<Response>, options: { token?: string; timeoutMs?: number } = {}): CloudApi =>
  createCloudApi({ server: () => 'https://cloud.test/', token: () => options.token ?? TOKEN, fetch: (async () => answer()) as typeof fetch, ...(options.timeoutMs && { timeoutMs: options.timeoutMs }) })

let server: http.Server | undefined
afterEach(() => { server?.closeAllConnections(); server?.close(); server = undefined })
async function listen(handler: http.RequestListener): Promise<string> {
  server = http.createServer(handler).listen(0, '127.0.0.1')
  await new Promise(resolve => server!.once('listening', resolve))
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

describe('what a request turns into', () => {
  it('says who asks, and only to the server', async () => {
    const seen: Array<{ url?: string; headers: http.IncomingHttpHeaders }> = []
    const url = await listen((request, response) => {
      seen.push({ url: request.url, headers: request.headers })
      if (request.url === '/v1/me') { response.writeHead(302, { Location: '/elsewhere', 'Content-Type': 'application/json' }); response.end('{"account":{}}'); return }
      response.setHeader('Content-Type', 'application/json')
      const id = randomUUID()
      response.end(JSON.stringify(request.url === '/v1/devices' ? { devices: [] } : { token: 'x', account: { id, name: 'ana' }, device: { id, state: 'approved' } }))
    })
    const api = createCloudApi({ server: () => url, token: () => TOKEN })
    expect(await api.devices()).toEqual([])
    expect(await outcome(api.me())).toBe('unreachable')
    await api.token({ code: 'c', codeVerifier: 'v', redirectUri: callback, device: { name: 'Mac', platform: 'darwin', publicKey: 'k' } })
    expect(seen.map(({ url, headers }) => [url, headers.authorization, headers['user-agent']])).toEqual([
      ['/v1/devices', `Bearer ${TOKEN}`, 'specrails-desktop'], ['/v1/me', `Bearer ${TOKEN}`, 'specrails-desktop'], ['/v1/auth/token', undefined, 'specrails-desktop'],
    ])
  })

  it('is not sent without a token', async () => {
    const send = vi.fn()
    const api = createCloudApi({ server: () => 'https://cloud.test', token: () => null, fetch: send })
    expect(await failure(api.me())).toMatchObject({ name: 'CloudRefusal', status: 401, code: 'signed_out' })
    expect(send).not.toHaveBeenCalled()
  })

  it('is a refusal with its details when the server says no', async () => {
    const api = answering(() => Response.json({ error: 'claimed', claims: [{ id: 'a', device: 'b', epoch: 2 }] }, { status: 409 }))
    expect(await failure(api.acquire('p', 'a'))).toMatchObject({ name: 'CloudRefusal', status: 409, code: 'claimed', details: { claims: [{ id: 'a', device: 'b', epoch: 2 }] } })
    expect(await outcome(answering(() => Response.json({ error: 'database_unavailable' }, { status: 503 })).me())).toBe('database_unavailable')
  })

  it.each<[string, () => Response | Promise<Response>]>([
    ['no network', () => Promise.reject(new TypeError('fetch failed', { cause: Object.assign(new Error('no'), { code: 'ENOTFOUND' }) }))],
    ['the page of the host', () => new Response('<h1>Bad gateway</h1>', { status: 502 })],
    ['the sign-in page of a hotel', () => new Response('<h1>Welcome</h1>', { status: 200, headers: { 'Content-Type': 'text/html' } })],
    ['nothing at all', () => new Response(null, { status: 204 })],
    ['the JSON of somebody else', () => Response.json({ message: 'hello' })],
    ['a failure that is not the server\'s', () => Response.json({ message: 'no such app' }, { status: 404 })],
    ['a list where there should be more', () => Response.json([])],
    ['an answer cut in the middle', () => new Response(new ReadableStream({ start: stream => { stream.enqueue(new TextEncoder().encode('{"account"')); stream.error(new TypeError('terminated')) } }))],
  ])('is no answer when there is %s', async (_, answer) => {
    expect(await failure(answering(answer).me())).toMatchObject({ name: 'CloudUnreachable' })
  })

  it.each<[string, () => Response]>([
    ['with nothing in it', () => new Response(null, { status: 200 })],
    ['that is somebody else\'s', () => Response.json({ ok: true })],
  ])('is not taken for done when there is an answer %s', async (_, answer) => {
    const api = answering(answer)
    for (const work of [api.approveDevice('a'), api.renameDevice('a', 'b'), api.putRecovery({ publicKey: 'k', sealedKey: 'k', proof: 'p', envelopes: [] }), api.putEnvelopes([]), api.updateProfile('p', {}), api.deleteProfile('p')]) expect(await outcome(work)).toBe('unreachable')
  })

  it('says where a profile was left, and takes only an answer that says where it is', async () => {
    const asked: string[] = [], page = { seq: 3, tag: '0123456789abcdef', more: false, format: 1, records: [], claims: [] }
    let answer: object = page
    const api = createCloudApi({ server: () => 'https://cloud.test', token: () => TOKEN, fetch: (async url => { asked.push(String(url)); return Response.json(answer) }) as typeof fetch })
    expect(await api.changes('p', 0)).toEqual({ ...page, keyId: null })
    await api.changes('p', 3, null)
    await api.changes('p', 3, 'a&b')
    await api.changes('p', 3, null, { since: 9, tag: 'a&b' })
    expect(asked.map(url => url.split('/').pop())).toEqual(['changes?since=0', 'changes?since=3', 'changes?since=3&tag=a%26b', 'changes?since=3&past=9&tag=a%26b'])
    answer = { ...page, tag: null, past: { since: 9, tag: page.tag }, more: true }
    expect(await api.changes('p', 0)).toEqual({ ...answer, keyId: null })
    for (const wrong of [{ ...page, tag: null }, { ...page, tag: undefined }, { ...page, tag: 'not one' }]) { answer = wrong; expect(await outcome(api.changes('p', 0))).toBe('unreachable') }
    const batch = { changeId: 'c', format: 1, epochs: {}, records: [] }
    answer = { seq: 1, records: [], changedAt: 5 }
    expect(await api.write('p', batch)).toEqual(answer)
    answer = { seq: 1, records: [] }
    expect(await outcome(api.write('p', batch))).toBe('unreachable')
  })

  it('says what each phone left for its notices, and one that is not well made spoils nothing', async () => {
    const row = { id: randomUUID(), name: 'iPhone', platform: 'web', kind: 'phone', publicKey: base64(65), state: 'approved', createdAt: 1, seenAt: 2 }, body = base64(2145), pass = { from: 5, body: base64(540) }
    const listed = async (notices?: unknown) => (await answering(() => Response.json({ devices: [{ ...row, notices }, { ...row, name: 'Mac', kind: 'computer' }] })).devices())
    for (const right of [null, { body, pass }, { body, pass: null }]) expect((await listed(right)).map(({ name, notices }) => [name, notices])).toEqual([['iPhone', right], ['Mac', undefined]])
    // As if the server said nothing of them, which is not that the phone left nothing.
    for (const wrong of [undefined, 'x', 7, [], {}, { body }, { body: '<b>', pass: null }, { body, pass: { from: 'now', body: pass.body } }, { body, pass: { from: 5 } }]) expect((await listed(wrong)).map(({ name, notices }) => [name, notices]), JSON.stringify(wrong)?.slice(0, 80)).toEqual([['iPhone', undefined], ['Mac', undefined]])
    // Nor what the server itself would take from no phone: it would be kept here, one after another.
    for (const long of [{ body: base64(4099), pass }, { body, pass: { ...pass, body: base64(1027) } }]) expect((await listed(long))[0]!.notices).toBeUndefined()
    expect((await listed({ body: base64(4096), pass: { from: 5, body: base64(1024) } }))[0]!.notices).toBeTruthy()
  })

  it('says what was known with what is decided on it, and nothing when nothing was', async () => {
    const sent: unknown[] = [], past = { since: 3, tag: '0123456789abcdef' }, claim = { id: 'k', device: null, epoch: 2 }
    const api = createCloudApi({ server: () => 'https://cloud.test', token: () => TOKEN, fetch: (async (url, init) => { sent.push([String(url).split('/').pop(), JSON.parse(String(init!.body))]); return Response.json(/changes/.test(String(url)) ? { seq: 4, records: [], changedAt: 5 } : claim) }) as typeof fetch })
    await api.write('p', { changeId: 'c', format: 1, past, epochs: {}, records: [] }); await api.takeover('p', 'k', 1, past); await api.release('p', 'k', 2, past); await api.release('p', 'k', 2)
    expect(sent).toEqual([['changes', { changeId: 'c', format: 1, past, epochs: {}, records: [] }], ['takeover', { epoch: 1, past }], ['release', { epoch: 2, past }], ['release', { epoch: 2 }]])
  })

  it('is no refusal when it is not one of the server', async () => {
    expect(await outcome(answering(() => Response.json({ error: 'Blocked by the policy of your company' }, { status: 403 })).me())).toBe('unreachable')
  })

  it('asks nothing of a server that asks to be left alone, whatever it is and with any token, until then', async () => {
    let clock = 0, asked = 0, there = 'https://cloud.test', answer = (): Response => Response.json({ error: 'slow_down', retryInMs: 30_000 }, { status: 429, headers: { 'Retry-After': '30' } })
    const rests = createRests(() => clock), as = (token: string): CloudApi => createCloudApi({ server: () => there, token: () => token, rests, fetch: (async () => { asked++; return answer() }) as typeof fetch }), one = as(TOKEN), other = as('another')
    expect(await failure(one.me())).toMatchObject({ name: 'CloudRefusal', status: 429, code: 'slow_down', details: { retryInMs: 30_000 } })
    answer = () => new Response(null, { status: 204 }); clock = 29_000
    expect(await Promise.all([one.me(), other.deleteProfile('p'), one.token({ code: 'c', codeVerifier: 'v', redirectUri: callback, device: { name: 'Mac', platform: 'test', publicKey: 'k' } })].map(failure))).toMatchObject(Array(3).fill({ status: 429, code: 'slow_down', details: { retryInMs: 1000 } }))
    expect([asked, isToWait(await failure(one.me())), isUnanswered(await failure(one.me()))]).toEqual([1, true, true])
    // Another server has said nothing.
    there = 'https://other.test'
    expect([await outcome(one.deleteProfile('p')), asked]).toEqual(['ok', 2])
    there = 'https://cloud.test'; clock = 30_000
    expect([await outcome(other.deleteProfile('p')), asked]).toEqual(['ok', 3])
  })
  it('knows how long from the header when the answer does not say it, and does not take another 429 for this', async () => {
    let clock = 0, asked = 0, answer = Response.json({ error: 'too_many_orders' }, { status: 429, headers: { 'Retry-After': '600' } })
    const api = createCloudApi({ server: () => 'https://cloud.test', token: () => TOKEN, rests: createRests(() => clock), fetch: (async () => { asked++; return answer.clone() }) as typeof fetch }), refused = await failure(api.me())
    expect([refused, isToWait(refused), isUnanswered(refused)]).toMatchObject([{ code: 'too_many_orders' }, false, false])
    answer = Response.json({ error: 'slow_down' }, { status: 429, headers: { 'Retry-After': '7' } })
    await failure(api.me()); clock = 6_999; await failure(api.me())
    expect(asked).toBe(2)
    clock = 7_000; await failure(api.me())
    expect(asked).toBe(3)
  })

  it('stops waiting, later for what moves megabytes', async () => {
    // How long each one waits, and not how long it took: a busy computer is late for all of them.
    const given = vi.spyOn(AbortSignal, 'timeout')
    const api = createCloudApi({ server: () => 'https://cloud.test', token: () => TOKEN, timeoutMs: 5, fetch: ((_url, init) => new Promise((_, reject) => { init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason)) })) as typeof fetch })
    try {
      const work = [api.me(), api.changes('p', 0), api.write('p', { changeId: 'c', format: 1, epochs: {}, records: [] })].map(failure)
      expect(given.mock.calls).toEqual([[5], [15], [15]])
      for (const error of await Promise.all(work)) expect(error).toMatchObject({ name: 'CloudUnreachable', cause: 'TimeoutError' })
    } finally { given.mockRestore() }
  })

  it('never shows the token in what fails', async () => {
    const broken = `${TOKEN}\n`
    const errors = await Promise.all([
      // The message of this one, as the platform writes it, quotes the header.
      createCloudApi({ server: () => 'https://cloud.test', token: () => broken }).me(),
      answering(() => { throw new Error(`failed: Bearer ${TOKEN}`) }).me(),
      answering(() => new Response(`you sent ${TOKEN}`, { status: 500 })).me(),
    ].map(failure))
    for (const error of errors) {
      expect(error.name).toBe('CloudUnreachable')
      expect(`${error.stack} ${String(error.cause)} ${JSON.stringify(error)}`).not.toContain('SSSS')
    }
  })
})

/** A computer that only knows the protocol: what it sends is not encrypted. */
async function join(cloud: FakeCloud, person = 'ana', name = 'Mac', redirectUri = callback): Promise<{ api: CloudApi; id: string; account: string; state: string }> {
  let token: string | null = null
  const api = createCloudApi({ server: () => cloud.url, token: () => token, fetch: cloud.fetch })
  const codeVerifier = randomBytes(32).toString('base64url')
  const address = `${cloud.url}/v1/auth/authorize?${new URLSearchParams({ redirect_uri: redirectUri, state: 's'.repeat(20), code_challenge: createHash('sha256').update(codeVerifier).digest('base64url') })}`
  const signedIn = await api.token({ code: cloud.signIn(address, person).code!, codeVerifier, redirectUri, device: { name, platform: 'test', publicKey: base64(65) } })
  token = signedIn.token
  await api.me()
  return { api, id: signedIn.device.id, account: signedIn.account.id, state: signedIn.device.state }
}
async function pair(cloud = startFakeCloud()) {
  const mac = await join(cloud), profile = randomUUID()
  await mac.api.createProfile({ id: profile, sealedName: base64(8), format: 1, sealedKey: base64(32) })
  const pc = await join(cloud, 'ana', 'PC')
  await mac.api.approveDevice(pc.id)
  const write = (who: { api: CloudApi }, records: Array<[id: string, rev: number, body?: string, claim?: string | null]>, rest: { changeId?: string; epochs?: Record<string, number>; format?: number; past?: Past } = {}) =>
    who.api.write(profile, { changeId: randomUUID(), format: 1, epochs: {}, ...rest, records: records.map(([id, rev, body = 'x', claim = null]) => ({ id, rev, body: Buffer.from(body).toString('base64'), claim })) })
  return { cloud, mac, pc, profile, write }
}

describe('the server the tests of this repository talk to', () => {
  it('forgets a whole account when a computer that is in says so, and nobody of it is known from then on', async () => {
    const cloud = startFakeCloud({ features: ALL_FEATURES }), { mac, pc } = await pair(cloud), waiting = await join(cloud, 'ana', 'Mini'), phone = await join(cloud, 'ana', 'Phone', WEB_APP)
    cloud.invited.add('eva'); const eva = await join(cloud, 'eva')
    expect([await outcome(waiting.api.deleteAccount()), await outcome(phone.api.deleteAccount())]).toEqual(['device_pending', 'computers_only'])
    await mac.api.approveDevice(phone.id)
    expect([await outcome(phone.api.deleteAccount()), await outcome(pc.api.deleteAccount())]).toEqual(['computers_only', 'ok'])
    expect(await Promise.all([mac, pc, waiting, phone, eva].map(({ api }) => outcome(api.me())))).toEqual([...Array(4).fill('signed_out'), 'ok'])
    expect([await outcome(pc.api.deleteAccount()), (await join(cloud)).account === mac.account]).toEqual(['signed_out', false])
    const first = (await pair()).mac
    expect(await outcome(first.api.deleteAccount())).toBe('unreachable')
  })
  it('trusts the first computer, and the rest wait until one lets them in', async () => {
    const cloud = startFakeCloud(), mac = await join(cloud)
    expect(mac.state).toBe('approved')
    await mac.api.createProfile({ id: randomUUID(), sealedName: base64(8), format: 1, sealedKey: base64(32) })
    const pc = await join(cloud)
    expect(pc.state).toBe('pending')
    expect((await pc.api.me()).approvers).toHaveLength(1)
    for (const work of [pc.api.profiles(), pc.api.devices(), pc.api.removeDevice(mac.id), pc.api.approveDevice(pc.id), pc.api.missingEnvelopes()]) expect(await outcome(work)).toBe('device_pending')
    await mac.api.approveDevice(pc.id)
    expect(await pc.api.profiles()).toMatchObject([{ sealedKey: null, sealedBy: null, seq: 0 }])
    expect(await mac.api.missingEnvelopes()).toMatchObject([{ recipientId: pc.id, kind: 'device' }])
    const other = await (async () => { cloud.invited.add('eva'); return join(cloud, 'eva') })()
    expect(await other.api.profiles()).toEqual([])
    expect(await outcome(other.api.removeDevice(mac.id))).toBe('not_found')
    cloud.invited.delete('ana')
    expect(await outcome(mac.api.me())).toBe('not_invited')
    cloud.pass(25 * 3_600_000)
    expect(await outcome(other.api.me())).toBe('ok')
  })

  it('forgets a first computer whose token never arrived, and one nobody let in for a day', async () => {
    const cloud = startFakeCloud()
    cloud.failNext('after', { path: /token/ })
    expect(await outcome(join(cloud))).toBe('unreachable')
    const mac = await join(cloud)
    expect(mac.state).toBe('approved')
    const waiting = []
    for (let index = 0; index < 6; index++) waiting.push(await join(cloud, 'ana', `x${index}`))
    expect((await mac.api.devices()).map(device => device.name)).toEqual(['Mac', 'x1', 'x2', 'x3', 'x4', 'x5'])
    cloud.pass(25 * 3_600_000)
    expect(await outcome(waiting[5]!.api.me())).toBe('signed_out')
    expect(await outcome(mac.api.approveDevice(waiting[5]!.id))).toBe('not_found')
    expect((await mac.api.devices()).map(device => device.name)).toEqual(['Mac'])
    await join(cloud, 'ana', 'PC')
    expect([...cloud.data.devices.values()].map(device => device.name)).toEqual(['Mac', 'PC'])
  })

  it('writes a batch whole or not at all, and once', async () => {
    const { mac, pc, profile, write } = await pair()
    const first = await write(mac, [['a', 0], ['b', 0]], { changeId: 'same' })
    expect(first).toEqual({ seq: 2, records: [{ id: 'a', rev: 1 }, { id: 'b', rev: 1 }], changedAt: expect.any(Number) })
    expect((await mac.api.changes(profile, 0)).records.map(record => record.changedAt)).toEqual([first.changedAt, first.changedAt])
    await write(pc, [['a', 1, 'two']])
    expect(await write(mac, [['a', 0], ['b', 0]], { changeId: 'same' })).toEqual(first)
    expect(await failure(write(mac, [['c', 0], ['a', 1]]))).toMatchObject({ code: 'stale', details: { records: [{ id: 'a', rev: 2 }] } })
    expect((await mac.api.changes(profile, 2)).records).toMatchObject([{ id: 'a', rev: 2, seq: 3, device: pc.id }])
    expect(await outcome(write(mac, [['a', 2], ['a', 2]]))).toBe('invalid_request')
    await mac.api.updateProfile(profile, { format: 2 })
    expect(await failure(write(pc, [['a', 2]]))).toMatchObject({ code: 'format_mismatch', details: { format: 2 } })
    expect(await outcome(mac.api.updateProfile(profile, { format: 1 }))).toBe('format_mismatch')
    expect(await failure(mac.api.changes(profile, 99))).toMatchObject({ code: 'rewound', details: { seq: 3 } })
  })

  it('gives the feed in pages, by number and by size, with the claims of each', async () => {
    const { mac, profile, write } = await pair(startFakeCloud({ limits: { pageRecords: 3, pageBytes: 10 } }))
    await write(mac, [['a', 0], ['b', 0]])
    await mac.api.acquire(profile, 'k')
    await write(mac, [['c', 0], ['d', 0, 'xxxxxxxx'], ['e', 0, 'xxxxxxxxxxxxxxxx']])
    const pages = []
    for (let since = 0, more = true; more;) { const page = await mac.api.changes(profile, since); pages.push([page.seq, page.records.map(record => record.id).join(''), page.claims.length, page.tag]); since = page.seq; more = page.more }
    const [{ tag }] = await mac.api.profiles() as [{ tag: string }]
    expect(pages).toEqual([[4, 'abc', 1, null], [5, 'd', 0, null], [6, 'e', 0, tag]])
  })

  it('says it also from one page to the next', async () => {
    const { cloud, mac, profile, write } = await pair(startFakeCloud({ limits: { pageRecords: 2 } })), next = ({ seq, past }: { seq: number; past?: Past }) => mac.api.changes(profile, seq, null, past)
    await write(mac, [['a', 0], ['b', 0], ['c', 0]])
    const copy = structuredClone(cloud.data)
    await write(mac, [['a', 1]])
    const [{ seq, tag }] = await mac.api.profiles() as [{ seq: number; tag: string }], first = await mac.api.changes(profile, 0)
    expect([first.records.map(({ id }) => id), first.past]).toEqual([['b', 'c'], { since: seq, tag }])
    expect(await next(first)).toMatchObject({ records: [{ id: 'a', rev: 2 }], tag, more: false })
    // What is written meanwhile is not going back.
    await write(mac, [['d', 0]]); expect(await outcome(next(first))).toBe('ok')
    Object.assign(cloud.data, structuredClone(copy))
    expect(await outcome(next(first))).toBe('rewound')
    await write(mac, [['e', 0], ['f', 0]]); expect(await outcome(next(first))).toBe('rewound')
    expect(await outcome(mac.api.changes(profile, 3, null, { since: 2, tag }))).toBe('invalid_request')
  })

  it('says that it went back to a copy to whoever knew more, also once others have written past it', async () => {
    const { cloud, mac, pc, profile, write } = await pair(startFakeCloud({ limits: { history: 3 } }))
    const place = async (): Promise<{ seq: number; tag: string }> => { const [{ seq, tag }] = await pc.api.profiles() as [{ seq: number; tag: string }]; return { seq, tag } }
    const asks = (since: number, tag?: string): Promise<string> => outcome(mac.api.changes(profile, since, tag))
    await write(mac, [['a', 0]])
    const copy = structuredClone(cloud.data), copied = await place()
    const { changedAt } = await write(mac, [['b', 0]])
    await mac.api.acquire(profile, 'k')
    const known = await place()
    expect(await asks(known.seq, known.tag)).toBe('ok')
    Object.assign(cloud.data, structuredClone(copy))
    expect(await place()).toEqual(copied)
    expect(await asks(known.seq, known.tag)).toBe('rewound')
    expect(await asks(copied.seq, copied.tag)).toBe('ok')
    const later = await write(pc, [['c', 0], ['d', 0]])
    expect(later.changedAt).toBeGreaterThan(changedAt)
    expect(later.seq).toBe(known.seq)
    expect(await failure(mac.api.changes(profile, known.seq, known.tag))).toMatchObject({ code: 'rewound', details: { seq: known.seq } })
    // In the middle of a batch there is no tag.
    expect(await asks(known.seq - 1, known.tag)).toBe('rewound')
    expect([await asks(copied.seq, copied.tag), await asks(known.seq), await asks(0, known.tag)]).toEqual(['ok', 'ok', 'ok'])
    await write(pc, [['e', 0], ['f', 0]])
    // Too far back for anyone to tell.
    expect([await asks(2, known.tag), await asks(1, known.tag)]).toEqual(['rewound', 'ok'])
    // And the copy is good for another time.
    expect(copy.profiles.get(profile)!.history.size).toBe(1)
  })

  it('does nothing that was decided on what it no longer has', async () => {
    const { cloud, mac, pc, profile, write } = await pair(startFakeCloud({ limits: { history: 5 } }))
    const known = async (): Promise<Past> => { const { seq, tag } = await mac.api.changes(profile, 0); return { since: seq, tag: tag! } }
    const seen = (): string => JSON.stringify([[...cloud.data.profiles.get(profile)!.records.values()], [...cloud.data.profiles.get(profile)!.claims.values()], cloud.data.profiles.get(profile)!.seq])
    await write(mac, [['a', 0]], { changeId: 'first', past: await known() }); await mac.api.acquire(profile, 'k')
    const copy = structuredClone(cloud.data), copied = await known(), first = await write(mac, [['a', 0]], { changeId: 'first' })
    await write(mac, [['a', 1]]); await mac.api.release(profile, 'k', 1); await mac.api.acquire(profile, 'k')
    const lost = await known()
    Object.assign(cloud.data, structuredClone(copy))
    // Others give the same numbers again: to the document, to the turn and to the profile.
    await write(pc, [['a', 1, 'theirs']]); await mac.api.release(profile, 'k', 1); await pc.api.acquire(profile, 'k')
    const before = seen(), refused = { code: 'rewound', status: 409, details: { seq: lost.since } }
    expect((await known()).since).toBe(lost.since)
    expect(await failure(write(mac, [['a', 2, 'mine']], { past: lost }))).toMatchObject(refused)
    expect(await failure(mac.api.takeover(profile, 'k', 2, lost))).toMatchObject(refused)
    expect(await failure(pc.api.release(profile, 'k', 2, lost))).toMatchObject(refused)
    // What it knew is said before what is wrong with the batch.
    expect(await outcome(write(mac, [['a', 7]], { format: 9, past: lost }))).toBe('rewound')
    expect(seen()).toBe(before)
    // What was already done is answered as it was, and what is no longer possible is said as it is.
    expect(await write(mac, [['a', 0]], { changeId: 'first', past: lost })).toEqual(first)
    expect(await outcome(mac.api.takeover(profile, 'k', 1, lost))).toBe('claim_changed')
    expect(await pc.api.takeover(profile, 'k', 1, lost)).toEqual({ id: 'k', device: pc.id, epoch: 2 })
    expect(seen()).toBe(before)
    // With a past it has, the same goes in.
    expect(await outcome(write(mac, [['a', 2, 'mine']], { past: copied }))).toBe('ok')
    expect(await mac.api.takeover(profile, 'k', 2, await known())).toMatchObject({ device: mac.id, epoch: 3 })
    expect(await mac.api.release(profile, 'k', 3, await known())).toMatchObject({ device: null })
  })

  it('takes a past whole or not at all, and one that nobody can tell any more', async () => {
    const { mac, profile, write } = await pair(startFakeCloud({ limits: { history: 2 } })), tag = '0123456789abcdef'
    for (const past of [{ since: 1 }, { tag }, { since: 1, tag: 'x' }, { since: -1, tag }, null] as unknown as Past[]) {
      expect(await outcome(write(mac, [['a', 0]], { past }))).toBe('invalid_request')
      expect(await outcome(mac.api.takeover(profile, 'k', 1, past))).toBe('invalid_request')
      expect(await outcome(mac.api.release(profile, 'k', 1, past))).toBe('invalid_request')
    }
    await write(mac, [['a', 0]], { past: { since: 0, tag } })
    // Ahead of everything, and in the middle of a batch.
    expect(await outcome(write(mac, [['b', 0]], { past: { since: 9, tag } }))).toBe('rewound')
    await write(mac, [['b', 0], ['c', 0], ['d', 0]])
    expect([await outcome(write(mac, [['e', 0]], { past: { since: 3, tag } })), await outcome(write(mac, [['e', 0]], { past: { since: 1, tag } }))]).toEqual(['rewound', 'ok'])
  })

  it('lets only the holder of a turn change what it covers', async () => {
    const { mac, pc, profile, write } = await pair()
    await write(mac, [['s', 0, 'x', 'k']])
    expect(await mac.api.claim(profile, 'k')).toBeNull()
    expect(await mac.api.acquire(profile, 'k')).toEqual({ id: 'k', device: mac.id, epoch: 1 })
    expect(await mac.api.acquire(profile, 'k')).toEqual({ id: 'k', device: mac.id, epoch: 1 })
    expect(await failure(pc.api.acquire(profile, 'k'))).toMatchObject({ code: 'claimed', details: { claims: [{ device: mac.id, epoch: 1 }] } })
    expect(await outcome(write(pc, [['s', 1]]))).toBe('claimed')
    expect(await outcome(write(mac, [['s', 1, 'y', 'k']]))).toBe('claimed')
    await write(mac, [['s', 1, 'y', 'k']], { epochs: { k: 1 } })
    expect(await pc.api.takeover(profile, 'k', 1)).toEqual({ id: 'k', device: pc.id, epoch: 2 })
    expect(await pc.api.takeover(profile, 'k', 1)).toEqual({ id: 'k', device: pc.id, epoch: 2 })
    expect(await outcome(mac.api.release(profile, 'k', 1))).toBe('claim_changed')
    expect(await pc.api.release(profile, 'k', 2)).toEqual({ id: 'k', device: null, epoch: 2 })
    // The turn is free again, and still not the one the Mac relied on.
    expect(await outcome(write(mac, [['s', 2, 'z', 'k']], { epochs: { k: 1 } }))).toBe('claimed')
    expect(await outcome(write(mac, [['z', 0]], { epochs: { never: 1 } }))).toBe('claimed')
    await write(mac, [['s', 2, 'z', 'k']])
    expect(await outcome(mac.api.takeover(profile, 'k', 2))).toBe('claim_changed')
    expect((await mac.api.acquire(profile, 'k')).epoch).toBe(3)
  })

  it('never lets the only key of a profile go, and changes nothing when it refuses', async () => {
    const { cloud, mac, pc, profile } = await pair()
    expect(await failure(pc.api.removeDevice(mac.id))).toMatchObject({ code: 'only_key', details: { profiles: [profile] } })
    expect(await outcome(mac.api.changes(profile, 0))).toBe('ok')
    await mac.api.putEnvelopes([{ profileId: profile, recipientId: pc.id, keyVersion: 1, sealedKey: base64(40) }])
    // One that is already there stays.
    await mac.api.putEnvelopes([{ profileId: profile, recipientId: pc.id, keyVersion: 1, sealedKey: base64(50) }])
    expect(await pc.api.profiles()).toMatchObject([{ sealedKey: base64(40), sealedBy: mac.id }])
    expect(await failure(mac.api.putRecovery({ publicKey: base64(65), sealedKey: base64(99), proof: base64(32), envelopes: [] }))).toMatchObject({ code: 'envelopes_missing' })
    await mac.api.putRecovery({ publicKey: base64(65, 9), sealedKey: base64(99), proof: base64(32), envelopes: [{ profileId: profile, sealedKey: base64(60) }] })
    expect((await pc.api.me()).recovery).toEqual({ publicKey: base64(65, 9) })
    // The code the Mac had set goes with it.
    expect(await pc.api.removeDevice(mac.id)).toEqual({ recovery: false })
    expect(await outcome(mac.api.me())).toBe('signed_out')
    expect((await pc.api.devices()).map(device => device.state)).toEqual(['revoked', 'approved'])
    expect(await outcome(pc.api.approveDevice(mac.id))).toBe('not_found')
    expect(cloud.data.profiles.get(profile)!.envelopes.size).toBe(1)
  })

  it('opens to whoever proves the recovery code, and drops who fails five times', async () => {
    const { cloud, mac, profile } = await pair()
    await mac.api.putRecovery({ publicKey: base64(65), sealedKey: base64(99), proof: base64(32), envelopes: [{ profileId: profile, sealedKey: base64(60) }] })
    const mini = await join(cloud)
    expect(await outcome(mini.api.useRecovery(base64(32, 2)))).toBe('wrong_recovery_code')
    expect(await mini.api.useRecovery(base64(32))).toEqual({ sealedKey: base64(99), envelopes: [{ profileId: profile, keyVersion: 1, keyId: null, sealedKey: base64(60) }] })
    expect((await mini.api.me()).device.state).toBe('approved')
    const thief = await join(cloud)
    for (let attempt = 0; attempt < 5; attempt++) expect(await outcome(thief.api.useRecovery(base64(32, 2)))).toBe('wrong_recovery_code')
    expect(await outcome(thief.api.useRecovery(base64(32)))).toBe('signed_out')
  })

  it('recognises a profile sent again by its key', async () => {
    const { mac, profile } = await pair()
    expect(await outcome(mac.api.createProfile({ id: profile, sealedName: base64(8), format: 1, sealedKey: base64(32) }))).toBe('ok')
    expect(await outcome(mac.api.createProfile({ id: profile, sealedName: base64(8), format: 1, sealedKey: base64(33) }))).toBe('profile_exists')
    await mac.api.deleteProfile(profile)
    expect(await mac.api.profiles()).toEqual([])
    expect(await outcome(mac.api.changes(profile, 0))).toBe('not_found')
  })

  it('fails like a network when it is told to', async () => {
    const { cloud, mac, profile, write } = await pair()
    cloud.failNext('before', { path: /POST .*changes/ })
    expect(await outcome(write(mac, [['a', 0]]))).toBe('unreachable')
    expect((await mac.api.changes(profile, 0)).seq).toBe(0)
    cloud.failNext('after', { path: /POST .*changes/ })
    expect(await outcome(write(mac, [['a', 0]]))).toBe('unreachable')
    expect((await mac.api.changes(profile, 0)).seq).toBe(1)
    cloud.offline = true
    expect(await outcome(mac.api.me())).toBe('unreachable')
    cloud.offline = false
    expect(await outcome(mac.api.me())).toBe('ok')
  })
})

describe('its mailbox between two computers', () => {
  const HOUR = 3_600_000
  const letter = (to: { id: string }, id: string = randomUUID(), more: Partial<Parameters<CloudApi['sendOrder']>[0]> = {}): Parameters<CloudApi['sendOrder']>[0] => ({ id, to: to.id, urgent: false, body: base64(10), expiresInMs: HOUR, ...more })
  const mailOf = async ({ api }: { api: CloudApi }): Promise<string | null | undefined> => { let told: string | null | undefined; await api.profiles(mail => { told = mail }); return told }
  const boxes = (): ReturnType<typeof pair> => pair(startFakeCloud({ features: ['orders'] }))

  it('does not exist on the first version, which says nothing of it', async () => {
    const { mac, pc } = await pair()
    expect(await mailOf(mac)).toBeUndefined()
    expect(await outcome(mac.api.sendOrder(letter(pc)))).toBe('unreachable')
    expect((await mac.api.me()).features).toBeUndefined()
  })
  it('gives an order to its computer, tells it that there is something, and brings the answer back', async () => {
    const { mac, pc } = await boxes(), sent = letter(pc)
    expect([await mailOf(mac), await mailOf(pc)]).toEqual([null, null])
    expect(await mac.api.sendOrder(sent)).toEqual({ state: 'waiting' })
    expect(await mac.api.sendOrder(sent)).toEqual({ state: 'waiting' })
    expect(await outcome(mac.api.sendOrder({ ...sent, body: base64(11) }))).toBe('order_exists')
    const rung = await mailOf(pc)
    expect(rung).toMatch(/^[0-9a-f]{16}$/)
    const there = await pc.api.orders(0)
    expect(there).toMatchObject({ waiting: [{ id: sent.id, from: mac.id, body: sent.body }], sent: [], more: false })
    // What waits is always there, whatever it knew already.
    expect((await pc.api.orders(there.since)).waiting).toHaveLength(1)
    expect(await outcome(pc.api.answerOrder(sent.id, base64(3), false))).toBe('order_changed')
    expect([await pc.api.takeOrder(sent.id), await pc.api.takeOrder(sent.id), await mac.api.cancelOrder(sent.id)]).toEqual([true, true, false])
    await pc.api.answerOrder(sent.id, base64(3), false)
    await pc.api.answerOrder(sent.id, base64(4), true)
    await pc.api.answerOrder(sent.id, base64(4), true)
    expect(await outcome(pc.api.answerOrder(sent.id, base64(5), true))).toBe('order_changed')
    expect((await pc.api.orders(0)).waiting).toEqual([])
    const back = await mac.api.orders(0)
    expect(back.sent).toMatchObject([{ id: sent.id, to: pc.id, state: 'answered', reply: base64(4) }])
    expect((await mac.api.orders(back.since)).sent).toEqual([])
    expect(await mailOf(mac)).not.toBeNull()
  })
  it('is of the two of them only', async () => {
    const { cloud, mac, pc } = await boxes(), third = await join(cloud, 'ana', 'Third'), sent = letter(pc)
    await mac.api.approveDevice(third.id)
    await mac.api.sendOrder(sent)
    for (const work of [third.api.takeOrder(sent.id), third.api.cancelOrder(sent.id), third.api.answerOrder(sent.id, null, true), mac.api.takeOrder(sent.id), pc.api.cancelOrder(sent.id), mac.api.sendOrder(letter(mac)), mac.api.sendOrder(letter({ id: randomUUID() }))]) expect(await outcome(work)).toBe('not_found')
    expect(await third.api.orders(0)).toMatchObject({ waiting: [], sent: [] })
    await mac.api.removeDevice(pc.id)
    expect((await mac.api.orders(0)).sent).toEqual([])
  })
  it('of taking it and taking it back, only one is told yes', async () => {
    const { cloud, mac, pc } = await boxes(), one = letter(pc), late = letter(pc, undefined, { expiresInMs: 60_000 })
    await mac.api.sendOrder(one)
    expect([await mac.api.cancelOrder(one.id), await mac.api.cancelOrder(one.id), await pc.api.takeOrder(one.id)]).toEqual([true, true, false])
    expect(await mac.api.sendOrder(one)).toEqual({ state: 'cancelled' })
    await mac.api.sendOrder(late)
    cloud.pass(61_000)
    expect([await pc.api.takeOrder(late.id), (await pc.api.orders(0)).waiting]).toEqual([false, []])
  })
  it('has room, and always some left to stop something', async () => {
    const { mac, pc } = await boxes()
    for (let at = 0; at < 10; at++) await mac.api.sendOrder(letter(pc))
    expect(await outcome(mac.api.sendOrder(letter(pc)))).toBe('too_many_orders')
    for (let at = 0; at < 3; at++) await mac.api.sendOrder(letter(pc, undefined, { urgent: true }))
    expect(await outcome(mac.api.sendOrder(letter(pc, undefined, { urgent: true })))).toBe('too_many_orders')
    expect(await outcome(pc.api.sendOrder(letter(mac)))).toBe('ok')
  })
  it('keeps half of its room for the others, and what is over leaves first, of whoever has the most', async () => {
    const { cloud, mac, pc } = await boxes(), third = await join(cloud, 'ana', 'Loft'), held = (): number[] => [mac, pc, third].map(({ id }) => [...cloud.data.orders.values()].filter(({ from }) => from === id).length)
    await mac.api.approveDevice(third.id)
    // By the hour, so that none of them is refused for asking too fast. The first one is being done.
    for (let hour = 0; hour < 3; hour++) {
      for (let at = 0; at < 50; at++) {
        const one = letter(pc, `mac-${hour}-${at}`, { expiresInMs: 60_000 })
        await mac.api.sendOrder(one)
        if (at || hour) await mac.api.cancelOrder(one.id); else await pc.api.takeOrder(one.id)
        if (hour < 2) { await pc.api.sendOrder(letter(third, `pc-${hour}-${at}`)); await pc.api.cancelOrder(`pc-${hour}-${at}`) }
      }
      if (hour < 2) cloud.pass(HOUR + 1)
    }
    expect(held()).toEqual([150, 100, 0])
    await mac.api.sendOrder(letter(pc, 'one-more'))
    expect(held()).toEqual([131, 100, 0])
    expect([cloud.data.orders.has(`${mac.account}/mac-0-0`), cloud.data.orders.has(`${mac.account}/mac-0-1`)]).toEqual([true, false])
  })
  it('is read by pages, and the last one says where to go on', async () => {
    const { cloud, mac, pc } = await boxes()
    for (let at = 0; at < 60; at++) { const one = letter(pc, `o${at}`); await mac.api.sendOrder(one); await pc.api.takeOrder(one.id) }
    const first = await mac.api.orders(0), second = await mac.api.orders(0, first.since)
    expect([first.sent.length, first.more, second.sent.length, second.more]).toEqual([50, true, 10, false])
    expect(cloud.data.orders.size).toBe(60)
    expect((await mac.api.orders(second.since)).sent).toEqual([])
  })
  it('takes no answer that is not one', async () => {
    const wrong = (json: unknown): CloudApi => answering(() => Response.json(json))
    for (const work of [wrong({ taken: 'yes' }).takeOrder('a'), wrong({}).cancelOrder('a'), wrong({ id: 'a', state: 'done' }).sendOrder(letter({ id: randomUUID() })), wrong({ waiting: [{ id: '../x', from: randomUUID(), body: 'eA==', expiresAt: 1 }], sent: [], since: 1, more: false }).orders(0), wrong({ profiles: [], mail: '<b>' }).profiles()]) expect(await outcome(work)).toBe('unreachable')
  })
})

describe('the server that changes keys and lets phones in, as the tests of this repository have it', () => {
  const keyId = (letter: string): string => letter.repeat(32)
  const change = (id: string, given: Partial<KeyChange> & Pick<KeyChange, 'envelopes'>): KeyChange => ({ id, seq: 0, from: 1, to: 2, keyId: keyId('a'), sealedName: base64(9), keyring: base64(50), ...given })
  const to = (...recipients: string[]): KeyChange['envelopes'] => recipients.map(recipientId => ({ recipientId, sealedKey: base64(156) }))
  const all = { recovery: 'keep' as const, without: [], skipped: [] }
  const modern = () => pair(startFakeCloud({ features: ALL_FEATURES }))

  it('the first version has none of it, and says nothing of it', async () => {
    const { mac, profile } = await pair()
    expect((await mac.api.me()).features).toBeUndefined()
    for (const work of [mac.api.profileKeys(profile), mac.api.changeKeys({ ...all, profiles: [] }), mac.api.toReseal(profile), mac.api.reseal(profile, { keyId: null, records: [] })]) expect(await outcome(work)).toBe('unreachable')
    expect(await mac.api.profiles()).toMatchObject([{ keyVersion: 1, keyId: null }])
    expect((await mac.api.devices()).map(({ kind }) => kind)).toEqual(['computer', 'computer'])
  })

  it('changes all of the profiles or none, and only for who had seen everything', async () => {
    const { mac, pc, profile, write } = await modern()
    // It alone holds the profile that is left as it was.
    expect(await failure(pc.api.changeKeys({ remove: mac.id, recovery: 'drop', without: [], skipped: [profile], profiles: [] }))).toMatchObject({ code: 'only_key', details: { profiles: [profile] } })
    expect((await mac.api.me()).device.state).toBe('approved')
    await mac.api.putEnvelopes([{ profileId: profile, recipientId: pc.id, keyVersion: 1, sealedKey: base64(40) }])
    await write(pc, [['a', 0]])
    const [{ tag }] = await mac.api.profiles() as [{ tag: string }]
    for (const [given, code] of [
      [{ profiles: [] }, 'keys_changed'], [{ profiles: [change(profile, { envelopes: to(mac.id, pc.id) })] }, 'keys_changed'],
      [{ profiles: [change(profile, { seq: 1, tag: '0'.repeat(16), envelopes: to(mac.id, pc.id) })] }, 'keys_changed'], [{ profiles: [change(profile, { seq: 1, from: 2, to: 3, envelopes: to(mac.id, pc.id) })] }, 'keys_changed'],
      [{ profiles: [change(profile, { seq: 1, tag, envelopes: to(mac.id, pc.id) })], skipped: [randomUUID()] }, 'keys_changed'],
      [{ profiles: [change(profile, { seq: 1, tag, envelopes: to(mac.id) })] }, 'envelopes_missing'], [{ profiles: [change(profile, { seq: 1, tag, to: 1, envelopes: to(mac.id, pc.id) })] }, 'invalid_request'],
      [{ remove: mac.id, recovery: 'drop', profiles: [] }, 'invalid_request'], [{ remove: pc.id, profiles: [] }, 'invalid_request'], [{ remove: randomUUID(), recovery: 'drop', profiles: [] }, 'not_found'],

    ] as Array<[Partial<Parameters<CloudApi['changeKeys']>[0]>, string]>) expect([given, await outcome(mac.api.changeKeys({ ...all, profiles: [], ...given }))]).toEqual([given, code])
    expect(await mac.api.profiles()).toMatchObject([{ keyVersion: 1, keyId: null, format: 1, seq: 1 }])
  })

  it('leaves whoever is removed without anything, and takes the code with it', async () => {
    const { cloud, mac, pc, profile, write } = await modern(), mini = await join(cloud, 'ana', 'Mini')
    await mac.api.approveDevice(mini.id)
    await mac.api.putEnvelopes([pc, mini].map(({ id }) => ({ profileId: profile, recipientId: id, keyVersion: 1, sealedKey: base64(40) })))
    await mac.api.putRecovery({ publicKey: base64(65), sealedKey: base64(99), proof: base64(32), envelopes: [{ profileId: profile, sealedKey: base64(60) }] })
    await write(mac, [['a', 0]])
    expect(await mac.api.changeKeys({ remove: pc.id, recovery: 'drop', without: [mini.id], skipped: [], profiles: [change(profile, { seq: 1, envelopes: to(mac.id, pc.id) })] })).toEqual({ recovery: false })
    expect(await outcome(pc.api.me())).toBe('signed_out')
    expect((await mac.api.me()).recovery).toBeNull()
    expect([...cloud.data.profiles.get(profile)!.envelopes.keys()]).toEqual([mac.id])
    expect(await mac.api.profileKeys(profile)).toEqual({ keyVersion: 2, keyId: keyId('a'), keyring: base64(50), envelopes: [{ sealedKey: base64(156), sealedBy: mac.id }] })
    expect(await mac.api.profiles()).toMatchObject([{ keyVersion: 2, keyId: keyId('a'), format: 2, seq: 2, sealedName: base64(9) }])
    // One from each computer, and not from one that names another key.
    const give = (who: { api: CloudApi }, key: string | null, bytes: number) => who.api.putEnvelopes([{ profileId: profile, recipientId: mini.id, keyVersion: 2, keyId: key, sealedKey: base64(bytes) }])
    expect((await mini.api.missingEnvelopes()).map(({ recipientId }) => recipientId)).toEqual([mini.id])
    await give(mac, null, 40); await give(mac, keyId('b'), 41); await give(mac, keyId('a'), 42); await give(mac, keyId('a'), 43); await give(mini, keyId('a'), 44)
    expect((await mini.api.profileKeys(profile)).envelopes).toEqual([{ sealedKey: base64(42), sealedBy: mac.id }, { sealedKey: base64(44), sealedBy: mini.id }])
    expect((await mini.api.missingEnvelopes()).map(({ recipientId }) => recipientId)).toEqual([])
    expect((await mini.api.missingEnvelopes(true)).map(({ recipientId, keyId: named }) => [recipientId, named])).toEqual([[mac.id, keyId('a')]])
  })

  it('takes nothing that names another key, after looking at what was answered already and at the format', async () => {
    const { mac, profile, write } = await modern(), first = { changeId: 'first' }
    await write(mac, [['a', 0]], first)
    await mac.api.changeKeys({ ...all, without: (await mac.api.devices()).map(({ id }) => id), profiles: [change(profile, { seq: 1, envelopes: to(mac.id) })] })
    expect(await write(mac, [['a', 0]], first)).toMatchObject({ seq: 1 })
    expect(await outcome(write(mac, [['a', 1]]))).toBe('format_mismatch')
    expect(await failure(write(mac, [['a', 1]], { format: 2 }))).toMatchObject({ code: 'key_changed', details: { keyVersion: 2, keyId: keyId('a') } })
    expect(await outcome(mac.api.updateProfile(profile, { sealedName: base64(8) }))).toBe('key_changed')
    expect(await outcome(mac.api.updateProfile(profile, { sealedName: base64(8), keyId: keyId('a') }))).toBe('ok')
    expect(await failure(mac.api.putRecovery({ publicKey: base64(65), sealedKey: base64(99), proof: base64(32), envelopes: [{ profileId: profile, sealedKey: base64(60) }] }))).toMatchObject({ code: 'key_changed', details: { profiles: [{ id: profile, keyVersion: 2, keyId: keyId('a') }] } })
  })

  it('seals again without moving anything, and leaves what has moved on', async () => {
    const { mac, profile, write } = await modern()
    await write(mac, [['a', 0], ['b', 0], ['c', 0]])
    await mac.api.changeKeys({ ...all, without: (await mac.api.devices()).map(({ id }) => id), profiles: [change(profile, { seq: 3, envelopes: to(mac.id) })] })
    const page = await mac.api.toReseal(profile), body = base64(1, 5)
    expect(page).toMatchObject({ keyVersion: 2, keyId: keyId('a'), after: 'c', more: false, records: ['a', 'b', 'c'].map(id => ({ id, rev: 1, keyVersion: 1 })) })
    expect((await mac.api.toReseal(profile, 'b')).records.map(({ id }) => id)).toEqual(['c'])
    expect(await outcome(mac.api.reseal(profile, { keyId: null, records: [{ id: 'a', rev: 1, body }] }))).toBe('key_changed')
    expect(await outcome(mac.api.reseal(profile, { keyId: keyId('a'), past: { since: 9, tag: '0'.repeat(16) }, records: [{ id: 'a', rev: 1, body }] }))).toBe('rewound')
    expect(await mac.api.reseal(profile, { keyId: keyId('a'), records: [{ id: 'a', rev: 1, body }, { id: 'b', rev: 2, body }, { id: 'c', rev: 1, body: base64(70) }] })).toEqual({ left: 2 })
    const { seq, records } = await mac.api.changes(profile, 0)
    expect([seq, records.map(({ id, rev, keyVersion }) => [id, rev, keyVersion])]).toEqual([4, [['a', 1, 2], ['b', 1, 1], ['c', 1, 1]]])
    expect((await mac.api.toReseal(profile)).records.map(({ id }) => id)).toEqual(['b', 'c'])
  })

  it('takes for a phone whatever signs in from the web app, which waits, reads and does nothing else', async () => {
    const cloud = startFakeCloud({ features: ALL_FEATURES }), early = await join(cloud, 'ana', 'Early', WEB_APP)
    expect(early.state).toBe('pending')
    const { mac, pc, profile } = await pair(cloud)
    // With no computer there was nobody to answer for it.
    expect(await outcome(early.api.me())).toBe('signed_out')
    const phone = await join(cloud, 'ana', 'Phone', WEB_APP)
    expect((await phone.api.me()).approvers!.map(({ name }) => name)).toEqual(['Mac', 'PC'])
    expect(await outcome(phone.api.profiles())).toBe('device_pending')
    await mac.api.approveDevice(phone.id)
    expect((await mac.api.devices()).map(({ name, kind }) => [name, kind])).toEqual([['Mac', 'computer'], ['PC', 'computer'], ['Phone', 'phone']])
    // Nothing of version 1 is for it.
    expect((await mac.api.missingEnvelopes()).map(({ recipientId }) => recipientId)).toEqual([pc.id])
    for (const work of [phone.api.profileKeys(profile), phone.api.write(profile, { changeId: 'c', format: 1, epochs: {}, records: [] }), phone.api.approveDevice(pc.id), phone.api.removeDevice(mac.id), phone.api.missingEnvelopes(), phone.api.useRecovery(base64(32))]) expect(await outcome(work)).toBe('computers_only')
    expect(await outcome(phone.api.changes(profile, 0))).toBe('ok')
    // It cannot give the key to anybody, so it is nobody that holds it.
    await mac.api.changeKeys({ ...all, without: [pc.id], profiles: [change(profile, { envelopes: to(mac.id, phone.id) })] })
    expect(await outcome(pc.api.removeDevice(mac.id))).toBe('only_key')
    expect(await outcome(phone.api.removeDevice(phone.id))).toBe('ok')
    for (let other = 0; other < 5; other++) await mac.api.approveDevice((await join(cloud, 'ana', `Phone ${other}`, WEB_APP)).id)
    expect(await failure(join(cloud, 'ana', 'One more', WEB_APP))).toMatchObject({ code: 'too_many_devices' })
  })
})
