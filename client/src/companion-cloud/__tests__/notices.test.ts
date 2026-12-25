import { afterEach, describe, expect, it, vi } from 'vitest'
import { NOTICE_LANGS, noticeExamples } from '../../../../server/modules/cloud-profiles/domain/notice-texts'
import { documentName, type JsonObject, type PhoneNotices } from '../../../../server/modules/cloud-profiles/domain/contract'
import type { KeptNotices } from '../keep'
import type { State } from '../door'
import { createAccount, type Left } from './account'
import { createBrowser, IPHONE, type FakeBrowser } from './browser'
import { ATLAS, atlas, LAPTOP, NOW, STUDIO } from './documents'
import { closeAll, letIn, openPhone } from './phone'

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR
const ON = '{"on":true}', OFF = '{"on":false}', WITH_NAMES = '{"names":true}', WITHOUT_NAMES = '{"names":false}'
const only = (some: Record<string, boolean>): string => JSON.stringify({ computers: some })

afterEach(() => { closeAll(); vi.useRealTimers(); vi.restoreAllMocks() })

/** A phone that is in, with both computers compared, and a server that knows of notices. */
async function world({ browser = createBrowser(), language = 'en', knows = ['orders', 'keys', 'phones', 'notices'], compared = [STUDIO, LAPTOP] }: { browser?: FakeBrowser; language?: string; knows?: string[]; compared?: string[] } = {}) {
  const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  const clock = { now: NOW, ahead: 0 }, account = await createAccount(), profile = await account.profile('Work', atlas()), now = (): number => clock.now + clock.ahead
  account.knows(knows)
  const phone = await openPhone(account, { browser, language, now })
  await letIn(account, phone)
  for (const id of compared) if (id !== STUDIO) await phone.door.confirm(id, await account.between(id))
  const settle = async (one = phone): Promise<void> => { await one.door.refresh(); await browser.settled() }
  await settle()
  const me = account.phone().id
  return {
    account, browser, clock, phone, profile, me, settle, warned, db: phone.db,
    /** Another tab, or the page opened again. */
    async tab(more: { language?: string } = {}) { const other = await openPhone(account, { db: phone.db, browser, now, language, ...more }); await settle(other); return other },
    /** So much later, for everybody, the page looks again. */
    async after(ms: number, one = phone): Promise<void> { clock.now += ms; account.time(clock.now); await settle(one) },
    /** What a computer says of itself. `notices`: null, nothing of any. */
    async says(computer: string, notices: PhoneNotices | null | 'nothing of this phone', accepts: string[] = []): Promise<void> {
      await account.write(profile, `computer/${computer}`, { app: '5.0.0', accepts, projects: [ATLAS], ...(notices === null ? {} : { notices: notices === 'nothing of this phone' ? {} : { [me]: notices as unknown as JsonObject } }) }, computer)
      await settle()
    },
    notices: (one = phone): NonNullable<State['notices']> => one.state().notices!,
    kept: (): KeptNotices => (phone.db.rows('own') as KeptNotices[]).find(row => 'wanted' in row)!,
    left: (): Left | null => account.phone().notices,
    /** What left for the server about the notices. */
    sent: (): string[] => account.requests.filter(({ path }) => path === '/notices').map(({ method }) => method),
    boxes: (at: number): Left => account.requests.filter(({ method, path }) => method === 'POST' && path === '/notices').at(at)!.body as Left,
    make: () => phone.door.setNotices(ON),
  }
}
type World = Awaited<ReturnType<typeof world>>
/** Companion as an iPhone has it on the Home Screen. */
function onIPhone(): FakeBrowser {
  const browser = createBrowser({ userAgent: IPHONE, host: 'https://web.push.apple.com/' })
  Object.assign(browser.browser.navigator!, { standalone: true })
  return browser
}
/** Only one subscription is alive, and it is the one that is written down. */
const isWhole = ({ browser, kept }: World): void => { expect(browser.there()?.endpoint).toBeDefined(); expect(browser.there()!.endpoint).toBe(kept().made!.endpoint) }

describe('asking for them', () => {
  it('asks the person before anything is waited for, and then leaves a box for each computer', async () => {
    const all = await world(), { account, browser, phone, notices } = all
    expect(notices()).toMatchObject({ can: 'yes', on: false, names: false, until: null })
    expect([all.sent(), browser.calls.filter(call => call !== 'unsubscribe')]).toEqual([[], []])
    const how = phone.door.setNotices(ON)
    // The browser only asks right after a tap.
    expect(browser.calls).toEqual(['ask'])
    expect(await how).toBe('done')
    expect(browser.calls).toEqual(['ask', 'register notices-worker.js ./ none', 'subscribe'])
    expect(notices()).toMatchObject({ can: 'yes', on: true, names: false, computers: [{ id: STUDIO, name: 'Studio', wanted: true }, { id: LAPTOP, name: 'Laptop', wanted: true }] })
    expect(notices()).not.toHaveProperty('problem')
    const { endpoint, key, p256dh, auth } = browser.there()!, boxes = await Promise.all([STUDIO, LAPTOP].map(id => account.noticesFor(id)))
    for (const box of boxes) expect(box).toMatchObject({ n: 1, box: { v: 1, endpoint, publicKey: key, p256dh, auth, app: 'https://companion.specrails.dev/', lang: 'en', names: false } })
    expect(boxes[0]!.box).toEqual(boxes[1]!.box)
    isWhole(all)
  })

  it.each([['denied', 'denied', 'blocked'], ['default', 'dismissed', 'yes']] as const)('changes nothing when the person answers %s', async (answer, how, can) => {
    const { browser, phone, notices, kept, sent } = await world()
    browser.answer = answer
    expect(await phone.door.setNotices(ON)).toBe(how)
    expect([notices().can, notices().on, browser.made, kept(), sent()]).toEqual([can, false, [], undefined, []])
  })

  it('is for the Home Screen on an iPhone, and says so without asking', async () => {
    const outside = await world({ browser: createBrowser({ userAgent: IPHONE }) })
    expect([outside.notices().can, await outside.make(), outside.browser.calls]).toEqual(['install', 'install', []])
    const inside = createBrowser({ userAgent: IPHONE, host: 'https://web.push.apple.com/' })
    Object.assign(inside.browser.navigator!, { standalone: true })
    const installed = await world({ browser: inside })
    expect([installed.notices().can, await installed.make()]).toEqual(['yes', 'done'])
  })
  it('knows an iPad, which says that it is a Mac', async () => {
    const browser = createBrowser({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15' })
    expect((await world({ browser })).notices().can).toBe('install')
    const mac = createBrowser({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15' })
    Object.assign(mac.browser.navigator!, { maxTouchPoints: 0 })
    expect((await world({ browser: mac })).notices().can).toBe('yes')
  })

  it.each(['serviceWorker', 'locks', 'Notification', 'PushManager'])('cannot without %s, and does not fail', async missing => {
    const browser = createBrowser()
    delete (missing in browser.browser ? browser.browser : browser.browser.navigator as object)[missing as never]
    const all = await world({ browser })
    expect([all.notices().can, await all.make(), all.sent()]).toEqual(['unsupported', 'unsupported', []])
    expect(await all.phone.door.signOut()).toBe('done')
  })

  it('undoes at once a subscription of a company that no computer would write to', async () => {
    const all = await world({ browser: createBrowser({ host: 'https://push.example/' }) })
    expect(await all.make()).toBe('unsupported')
    expect([all.browser.made.length, all.browser.there(), all.sent(), all.notices().can, all.notices().on]).toEqual([1, null, [], 'unsupported', false])
    await all.after(2 * HOUR)
    expect(all.browser.made).toHaveLength(1)
  })

  it('has nothing of this without a worker, nor for what is not a change', async () => {
    const account = await createAccount(), phone = await openPhone(account)
    account.knows(['notices'])
    await account.profile('Work', atlas())
    await letIn(account, phone)
    expect(phone.state()).not.toHaveProperty('notices')
    expect([await phone.door.setNotices(ON), await phone.door.testNotices(STUDIO)]).toEqual(['unsupported', 'failed'])
    const all = await world()
    for (const change of ['', 'x', 'null', '[]', '{"on":"yes"}', '{"computers":[1]}']) expect(await all.phone.door.setNotices(change)).toBe('failed')
    expect([all.browser.calls, all.sent()]).toEqual([[], []])
  })

  it('is not there while nobody is in, nor until the server says whether it knows of them', async () => {
    const browser = createBrowser(), account = await createAccount(), phone = await openPhone(account, { browser })
    account.knows(['notices'])
    await account.profile('Work', atlas())
    expect(phone.state()).not.toHaveProperty('notices')
    expect(await phone.door.setNotices(ON)).toBe('failed')
    await letIn(account, phone)
    expect(phone.state()).toHaveProperty('notices')
    account.down()
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const again = await openPhone(account, { db: phone.db, browser })
    await again.door.refresh()
    expect(again.state()).toMatchObject({ session: 'in', offline: true })
    expect(again.state()).not.toHaveProperty('notices')
    expect(browser.calls).toEqual([])
  })

  it('says how it was left as soon as the page opens, also without a connection', async () => {
    const all = await world()
    await all.make()
    all.account.down()
    const again = await openPhone(all.account, { db: all.db, browser: all.browser })
    expect(again.state().notices).toMatchObject({ can: 'yes', on: true, names: false, until: new Date(all.kept().made!.until).toISOString() })
    expect(again.state().notices).not.toHaveProperty('problem')
  })

  it.each(NOTICE_LANGS)('shows what one says, in %s', async language => {
    const { notices } = await world({ language })
    expect(notices().examples).toEqual(noticeExamples(language))
  })
})

describe('what the person changes', () => {
  /** What the computers had is good for nothing: its subscription is not the one that there is, and no key is the same. */
  async function isOther(all: World, before: Awaited<ReturnType<World['account']['noticesFor']>>, computer = STUDIO): Promise<void> {
    const after = (await all.account.noticesFor(computer))!
    expect(after.n).toBeGreaterThan(before!.n)
    for (const what of ['endpoint', 'publicKey', 'passKey', 'topicKey', 'p256dh', 'auth'] as const) expect(after.box[what]).not.toBe(before!.box[what])
    isWhole(all)
  }

  it('with names, goes on with the same subscription; without them again, makes another one', async () => {
    const all = await world(), { account, browser, phone } = all
    await all.make()
    const plain = (await account.noticesFor(STUDIO))!
    expect(await phone.door.setNotices(WITH_NAMES)).toBe('done')
    const named = (await account.noticesFor(STUDIO))!
    expect([named.n, named.box.names, named.box.endpoint, named.box.publicKey, named.box.topicKey]).toEqual([2, true, plain.box.endpoint, plain.box.publicKey, plain.box.topicKey])
    expect(named.box.passKey).not.toBe(plain.box.passKey)
    expect([all.notices().names, browser.made.length]).toEqual([true, 1])

    expect(await phone.door.setNotices(WITHOUT_NAMES)).toBe('done')
    expect([browser.made.length, (await account.noticesFor(STUDIO))!.box.names]).toEqual([2, false])
    await isOther(all, named)
    // Undone before anything of the new one leaves.
    expect(browser.calls.slice(-2)).toEqual(['unsubscribe', 'subscribe'])
  })

  it('without one of the computers, leaves it with nothing that is good; with it again, all have the same', async () => {
    const all = await world(), { account, browser, phone } = all
    await all.make()
    const before = await account.noticesFor(STUDIO)
    expect(await phone.door.setNotices(only({ [LAPTOP]: false }))).toBe('done')
    expect([await account.noticesFor(LAPTOP), all.notices().computers.map(({ wanted }) => wanted)]).toEqual([null, [true, false]])
    await isOther(all, before)
    const alone = (await account.noticesFor(STUDIO))!
    expect(await phone.door.setNotices(only({ [LAPTOP]: true }))).toBe('done')
    expect([browser.made.length, (await account.noticesFor(LAPTOP))!.box.endpoint]).toEqual([2, alone.box.endpoint])
  })

  it('without any computer is off, and turning it on again is with all of them', async () => {
    const all = await world(), { phone, browser } = all
    await all.make()
    expect(await phone.door.setNotices(only({ [STUDIO]: false, [LAPTOP]: false }))).toBe('done')
    expect([all.notices().on, browser.there(), all.left(), all.sent()]).toEqual([false, null, null, ['POST', 'DELETE']])
    expect(await phone.door.setNotices(ON)).toBe('done')
    expect([all.notices().on, all.notices().computers.map(({ wanted }) => wanted)]).toEqual([true, [true, true]])
  })

  it('keeps what was chosen before when it is turned off and on', async () => {
    const all = await world(), { phone } = all
    await all.make()
    await phone.door.setNotices(JSON.stringify({ names: true, computers: { [LAPTOP]: false } }))
    await phone.door.setNotices(OFF)
    expect(all.kept()).not.toHaveProperty('made')
    await phone.door.setNotices(ON)
    expect(all.notices()).toMatchObject({ on: true, names: true, computers: [{ wanted: true }, { wanted: false }] })
  })

  it('off, undoes it and tells the server', async () => {
    const all = await world(), { phone, browser } = all
    await all.make()
    expect(await phone.door.setNotices(OFF)).toBe('done')
    expect([browser.there(), all.left(), all.sent(), all.kept().told]).toEqual([null, null, ['POST', 'DELETE'], undefined])
    expect(all.notices()).toMatchObject({ on: false, until: null })
    expect(all.notices()).not.toHaveProperty('problem')
    // The server says that it has nothing: nothing more leaves.
    for (let hour = 0; hour < 5; hour++) await all.after(HOUR)
    expect(all.sent()).toEqual(['POST', 'DELETE'])
  })

  it('off without a connection is off here, and the server is told later', async () => {
    const all = await world(), { phone, browser, account } = all
    await all.make()
    account.down()
    expect(await phone.door.setNotices(OFF)).toBe('not_told')
    expect([browser.there(), all.notices()]).toMatchObject([null, { on: false, problem: 'not_told' }])
    // Also if the page was closed meanwhile.
    phone.door.close()
    const again = await openPhone(account, { db: all.db, browser, now: () => all.clock.now })
    expect(again.state().notices).toMatchObject({ on: false, problem: 'not_told' })
    account.down(false)
    await all.after(2 * MINUTE, again)
    expect([all.left(), all.notices(again).problem]).toEqual([null, undefined])
  })

  it('that narrows sends nothing while the subscription before is still good, and goes on trying', async () => {
    const all = await world(), { phone, browser } = all
    await all.make()
    await phone.door.setNotices(WITH_NAMES)
    browser.stuck = 'fails'
    expect(await phone.door.setNotices(WITHOUT_NAMES)).toBe('failed')
    expect([all.sent().length, all.notices().problem, browser.made.length]).toEqual([2, 'failed', 1])
    await all.after(MINUTE)
    expect([all.sent().length, all.notices().problem]).toEqual([2, 'failed'])
    browser.stuck = null
    await all.after(MINUTE)
    expect([all.sent().length, all.notices().problem, browser.made.length]).toEqual([3, undefined, 2])
    isWhole(all)
  })

  it('that narrows is done if somebody else undid the subscription just before', async () => {
    const all = await world(), { phone, browser } = all
    await all.make()
    await phone.door.setNotices(WITH_NAMES)
    let looks = 0
    browser.onFound = async () => { if (++looks === 2) browser.drop() }
    expect(await phone.door.setNotices(WITHOUT_NAMES)).toBe('done')
    expect(browser.made).toHaveLength(2)
    isWhole(all)
  })

  it('does not wait because something was leaving by itself just then', async () => {
    const all = await world(), { browser, phone, account } = all
    await all.make()
    account.phone().notices = null
    let how: Promise<string> | null = null
    browser.onFound = async () => { how ??= phone.door.setNotices(only({ [LAPTOP]: false })); for (let turn = 0; turn < 50; turn++) await new Promise(resolve => setImmediate(resolve)) }
    await all.after(2 * MINUTE)
    expect(await how).toBe('done')
    expect([all.left()!.boxes.map(({ to }) => to), browser.made.length]).toEqual([[STUDIO], 2])
    isWhole(all)
  })

  it('without the last computer stays off, also when another one is compared later', async () => {
    const all = await world({ compared: [STUDIO] }), { account, browser, phone } = all
    await all.make()
    expect(await phone.door.setNotices(only({ [STUDIO]: false }))).toBe('done')
    await phone.door.confirm(LAPTOP, await account.between(LAPTOP))
    await all.after(2 * MINUTE)
    await all.after(2 * MINUTE)
    expect([all.notices().on, browser.made.length, browser.there(), all.left()]).toEqual([false, 1, null, null])
    // With this one it is on again as soon as the person says so.
    await all.make()
    expect([all.notices().on, all.left()!.boxes.map(({ to }) => to)]).toEqual([true, [LAPTOP]])
  })

  it('cannot be when the browser makes no subscription, and it is tried again later and later', async () => {
    const all = await world(), { browser } = all
    browser.refuses = 'AbortError'
    expect(await all.make()).toBe('failed')
    expect(all.notices()).toMatchObject({ on: true, problem: 'failed' })
    const tries = (): number => browser.calls.filter(call => call === 'subscribe').length
    for (let minute = 0; minute < 60; minute++) await all.after(MINUTE)
    expect([tries(), all.notices().problem, all.sent()]).toEqual([6, 'failed', []])
    browser.refuses = null
    expect(await all.phone.door.setNotices(ON)).toBe('done')
    expect(all.notices()).not.toHaveProperty('problem')
  })

  it('says so when the browser wants a tap for each subscription', async () => {
    const all = await world()
    all.browser.refuses = 'NotAllowedError'
    expect(await all.make()).toBe('dismissed')
    expect(all.notices().problem).toBe('permission')
  })
})

describe('bringing it in step', () => {
  it('does nothing when nothing is different', async () => {
    const all = await world()
    await all.make()
    const calls = all.browser.calls.length
    for (let minute = 0; minute < 30; minute++) await all.after(MINUTE)
    expect([all.sent(), all.browser.calls.slice(calls)]).toEqual([['POST'], []])
  })

  it('undoes one that nobody wrote down, and makes one for whoever wants them', async () => {
    const all = await world(), { browser } = all
    browser.permission = 'granted'
    await browser.browser.navigator!.serviceWorker!.register('notices-worker.js', { scope: './' })
    const orphan = async (): Promise<void> => { await (await browser.browser.navigator!.serviceWorker!.ready).pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: new Uint8Array(65) }) }
    await orphan()
    await all.after(MINUTE)
    expect([browser.there(), all.sent()]).toEqual([null, []])
    await all.make()
    browser.drop()
    await orphan()
    await all.after(2 * MINUTE)
    expect(all.sent()).toEqual(['POST', 'POST'])
    isWhole(all)
  })

  it('of a browser that forgets each one that it is given, makes them later and later, and says so', async () => {
    const all = await world(), { browser } = all
    await all.make()
    for (let minute = 0; minute < 60; minute++) { browser.drop(); await all.after(MINUTE) }
    expect(browser.made.length).toBeLessThanOrEqual(7)
    expect(all.notices().problem).toBe('failed')
    // It stops forgetting them.
    await all.after(HOUR)
    expect(all.notices()).not.toHaveProperty('problem')
    isWhole(all)
  })

  it('says that it failed while there is another subscription that cannot be undone', async () => {
    const all = await world(), { browser } = all
    await all.make()
    browser.drop()
    await (await browser.browser.navigator!.serviceWorker!.ready).pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: new Uint8Array(65) })
    browser.stuck = 'fails'
    await all.after(2 * MINUTE)
    expect([all.notices().problem, all.sent().length]).toEqual(['failed', 1])
    browser.stuck = null
    await all.after(2 * MINUTE)
    expect([all.notices().problem, all.sent().length]).toEqual([undefined, 2])
    isWhole(all)
  })

  it('says that a tap is needed when the browser took the permission back, and asks for nothing', async () => {
    const all = await world(), { browser } = all
    await all.make()
    browser.permission = 'default'; browser.drop(); browser.calls.length = 0
    await all.after(MINUTE)
    expect([all.notices().problem, all.notices().on, browser.calls, all.sent()]).toEqual(['permission', true, [], ['POST']])
    expect(await all.make()).toBe('done')
    isWhole(all)
    browser.permission = 'denied'; browser.drop()
    await all.after(MINUTE)
    expect(all.notices()).toMatchObject({ can: 'blocked', problem: 'permission' })
    expect(await all.phone.door.setNotices(WITH_NAMES)).toBe('denied')
  })

  it('without the permission, what is narrower undoes what there was all the same', async () => {
    const all = await world(), { browser, phone } = all
    await all.make()
    await phone.door.setNotices(WITH_NAMES)
    browser.permission = 'denied'
    expect(await phone.door.setNotices(WITHOUT_NAMES)).toBe('denied')
    expect([browser.there(), all.sent().length]).toEqual([null, 2])
    browser.permission = 'granted'
    await all.after(2 * MINUTE)
    expect((await all.account.noticesFor(STUDIO))!.box.names).toBe(false)
    isWhole(all)
  })

  it('makes another one when a computer leaves the account, and none when it was the only one', async () => {
    const all = await world(), { account, browser } = all
    await all.make()
    const before = (await account.noticesFor(STUDIO))!
    account.computers.get(LAPTOP)!.state = 'revoked'
    await all.after(2 * MINUTE)
    expect([browser.made.length, all.left()!.boxes.map(({ to }) => to)]).toEqual([2, [STUDIO]])
    expect((await account.noticesFor(STUDIO))!.box.endpoint).not.toBe(before.box.endpoint)
    account.computers.get(STUDIO)!.state = 'revoked'
    await all.after(2 * MINUTE)
    expect([browser.there(), all.left(), all.sent().at(-1)]).toEqual([null, null, 'DELETE'])
  })

  it('takes in one that is compared later, unless the person said no to it', async () => {
    const all = await world({ compared: [STUDIO] }), { account, phone, browser } = all
    await all.make()
    expect(all.left()!.boxes.map(({ to }) => to)).toEqual([STUDIO])
    await phone.door.confirm(LAPTOP, await account.between(LAPTOP))
    await all.after(2 * MINUTE)
    expect([all.left()!.boxes.map(({ to }) => to), browser.made.length]).toEqual([[STUDIO, LAPTOP], 1])
  })

  it('takes it in at once, without waiting for the next list of computers: the page may be closed right after', async () => {
    const all = await world({ compared: [STUDIO] }), { account, phone, browser } = all, asked = (): number => account.requests.filter(({ path }) => path === '/devices').length
    await all.make(); await all.settle()
    const before = asked()
    expect(await phone.door.confirm(LAPTOP, await account.between(LAPTOP))).toBe('done')
    await browser.settled()
    expect([all.left()!.boxes.map(({ to }) => to), browser.made.length, asked()]).toEqual([[STUDIO, LAPTOP], 1, before])
    // The letters of another phone change nothing.
    expect(await phone.door.confirm(LAPTOP, 'XXXX-XXXX')).not.toBe('done')
    await browser.settled()
    expect(all.sent()).toEqual(['POST', 'POST'])
  })

  it('says it again in the language in which the page is opened', async () => {
    const all = await world()
    await all.make()
    all.phone.door.close()
    const spanish = await all.tab({ language: 'es' })
    await all.after(2 * MINUTE, spanish)
    expect([(await all.account.noticesFor(STUDIO))!.box.lang, all.browser.made.length]).toEqual(['es', 1])
  })

  it('says it in another language as soon as the app is in it, and with nothing to say yet it only shows it', async () => {
    const all = await world(), { phone, account } = all, speak = async (language: string) => { phone.door.speak(language); await all.browser.settled(); return [all.notices().examples.plain.title, all.sent().length, (await account.noticesFor(STUDIO))?.box.lang] }
    const [english, spanish, french] = (['en', 'es', 'fr'] as const).map(language => noticeExamples(language).plain.title)
    expect(await speak('fr')).toEqual([french, 0, undefined])
    await all.make()
    expect(await speak('fr')).toEqual([french, 1, 'fr'])
    expect(await speak('es')).toEqual([spanish, 2, 'es'])
    expect([all.browser.made.length, all.notices().problem]).toEqual([1, undefined])
    // One that it has no words for.
    expect(await speak('nl')).toEqual([english, 3, 'en'])
  })

  it('says the last one also when it is changed while the one before is leaving', async () => {
    const all = await world(), { phone, browser, account } = all
    await all.make()
    browser.onFound = async () => { browser.onFound = null; phone.door.speak('de') }
    phone.door.speak('es')
    await browser.settled()
    expect([(await account.noticesFor(STUDIO))!.box.lang, all.kept().made!.lang, all.notices().problem]).toEqual(['de', 'de', undefined])
  })

  it('shows them in the language of the app also where there can be none', async () => {
    const all = await world({ browser: createBrowser({ userAgent: IPHONE }) })
    all.phone.door.speak('it')
    await vi.waitFor(() => expect(all.notices()).toMatchObject({ can: 'install', examples: noticeExamples('it') }))
  })

  it('brings the worker up to date each time the page is opened', async () => {
    const all = await world(), { browser, phone } = all
    await all.make()
    browser.calls.length = 0
    phone.door.close()
    await all.tab()
    expect(browser.calls).toEqual(['register notices-worker.js ./ none'])
  })
})

describe('what is on the screen of the phone', () => {
  const hide = async ({ phone, browser }: World): Promise<void> => { phone.around.hidden = true; phone.around.heard('used'); await browser.settled() }
  /** The page is seen again, and it looks. */
  const show = async ({ phone, browser }: World): Promise<void> => { phone.around.hidden = false; phone.around.heard('used'); await phone.door.refresh(); await browser.settled() }
  /** With notices, and with nothing on the screen: the page is in front, and has already looked. */
  async function inFront(change = ON, browser = createBrowser()): Promise<World> { const all = await world({ browser }); await all.phone.door.setNotices(ON); await all.phone.door.setNotices(change); await all.settle(); return all }

  it('stays until the app can say what it said, and goes then: not when the page is opened or shown, and not while the server does not answer', async () => {
    const all = await inFront(), { browser, account, phone } = all
    await hide(all)
    browser.shown = ['a', 'b']; account.down()
    await show(all)
    expect([browser.shown, phone.state().offline]).toEqual([['a', 'b'], true])
    account.down(false); await all.settle()
    expect(browser.shown).toEqual([])
    // The same when the page is opened: by then nothing has been read.
    phone.door.close()
    browser.shown = ['c']; account.down()
    const again = await all.tab()
    expect(browser.shown).toEqual(['c'])
    account.down(false); await all.settle(again)
    expect(browser.shown).toEqual([])
  })

  it('stays when it came after the app began to look: it is not said until the next time', async () => {
    const all = await inFront(), { browser, account } = all
    await hide(all)
    browser.shown = ['a']
    account.lie((path, answer) => { if (path === '/profiles') { browser.shown.push('late'); account.lie(null) } return answer })
    await show(all)
    expect(browser.shown).toEqual(['late'])
  })

  it('stays while the page is in front, whoever is there, and goes when it is hidden: but for what the app has not said yet', async () => {
    const all = await inFront(), { browser, phone } = all
    await phone.door.seen(JSON.stringify(phone.state().news!.map(({ key }) => key)))
    browser.shown = ['a']
    await all.settle(); await all.settle()
    expect(browser.shown).toEqual(['a'])
    browser.shown.push('late')
    await hide(all)
    expect(browser.shown).toEqual(['late'])
    // With the page hidden nobody sees what the app says.
    await all.settle(); await all.settle()
    expect(browser.shown).toEqual(['late'])
    await show(all)
    expect(browser.shown).toEqual([])
  })

  it.each([['an Android phone', createBrowser], ['an iPhone', onIPhone]])('stays on %s when the page is hidden before the person has seen what it is about: the app had read it, and had no time to say it', async (_which, make) => {
    const all = await inFront(ON, make()), { browser, phone } = all, [change, stop] = [`spec/${ATLAS}/3`, `spec/${ATLAS}/4`], sees = (address: string) => phone.door.seen(JSON.stringify(phone.state().news!.map(({ key }) => key).filter(key => key.startsWith(`${address} `))))
    await sees(change)
    browser.shown = [change, stop, 'inbox']
    await all.settle(); await hide(all)
    expect(browser.shown).toEqual([stop, 'inbox'])
    await show(all)
    await sees(stop)
    browser.shown = [change, stop, 'inbox']
    await all.settle(); await hide(all)
    expect(browser.shown).toEqual([])
  })

  it('stays when the page is hidden before it could look', async () => {
    const all = await inFront(), { browser, account, phone } = all
    await hide(all)
    browser.shown = ['a', 'b']
    account.lie((path, answer) => { if (path === '/profiles') { phone.around.hidden = true; phone.around.heard('used'); account.lie(null) } return answer })
    await show(all)
    expect(browser.shown).toEqual(['a', 'b'])
  })

  it('goes with the look that begins when the page is shown, although another one was about to end just then', async () => {
    const all = await inFront(), { browser, phone } = all, { around, states } = phone, push = states.push.bind(states), before = phone.state().syncedAt
    states.push = (...said) => {
      if (said[0]!.syncedAt !== before) { states.push = push; around.hidden = true; around.heard('used'); browser.shown = ['a']; around.hidden = false; around.heard('used') }
      return push(...said)
    }
    await all.after(MINUTE); await all.settle()
    expect([states.push, browser.shown]).toEqual([push, []])
  })

  it('stays while nothing can be read, although the server answers: the app does not say what it said', async () => {
    const all = await inFront(), { browser, account, profile, phone } = all, sealAgain = await account.newKey(profile)
    await hide(all)
    browser.shown = ['a']
    await show(all)
    expect([phone.state().reading, phone.state().offline, browser.shown]).toEqual(['preparing', false, ['a']])
    await sealAgain(); await account.give(profile)
    await all.after(MINUTE)
    expect([phone.state().reading, browser.shown]).toEqual(['ready', []])
  })

  it('goes with the page in front once something that waited waits no more', async () => {
    const all = await inFront(), { browser, account, profile } = all, local = documentName(ATLAS, 'spec/4' as never), resumed = atlas()[documentName(ATLAS, 'spec/6' as never)] as JsonObject
    browser.shown = ['a']
    await account.write(profile, documentName(ATLAS, 'spec/7' as never), atlas()[documentName(ATLAS, 'spec/7' as never)]!)
    await all.settle()
    expect(browser.shown).toEqual(['a'])
    await account.write(profile, local, { ...resumed, record: { ...resumed.record as JsonObject, id: 4 }, card: { ...resumed.card as JsonObject, id: 4 } })
    await all.settle()
    expect(browser.shown).toEqual([])
    browser.shown = ['b']
    await all.settle()
    expect(browser.shown).toEqual(['b'])
  })

  it.each([['they are turned off', ON, OFF], ['their names are taken out', WITH_NAMES, WITHOUT_NAMES], ['the last computer is left out', ON, only({ [STUDIO]: false, [LAPTOP]: false })]])('goes at once when %s, with what comes meanwhile', async (_what, before, change) => {
    const all = await inFront(before), { browser, phone } = all, free = await browser.hold()
    browser.shown = ['a', 'b']
    const how = phone.door.setNotices(change)
    await vi.waitFor(() => expect(browser.shown).toEqual([]))
    browser.shown = ['late']
    free()
    expect(await how).toBe('done')
    expect(browser.shown).toEqual([])
  })
  it('stays when what is changed is something else of them', async () => {
    const all = await inFront(), { browser, phone } = all
    browser.shown = ['a']
    for (const change of [ON, WITH_NAMES, only({ [LAPTOP]: false }), only({ [LAPTOP]: true })]) expect(await phone.door.setNotices(change)).toBe('done')
    expect(browser.shown).toEqual(['a'])
  })
})

describe('on an iPhone, where all that a tap may do is to bring the page to the front', () => {
  it('reads at once what waits, however little ago it looked, and leaves nothing on the screen, neither two of the same thing', async () => {
    const browser = onIPhone(), all = await world({ browser }), { account, phone } = all, { around } = phone
    await all.make()
    const waits = async (): Promise<string[]> => ((await phone.tool('inbox', { action: 'list' })).json as { data: { items: Array<{ kind: string; title: string }> } }).data.items.map(({ kind, title }) => `${kind} ${title}`)
    const before = await waits()
    around.hidden = true; around.heard('used')
    // Meanwhile a Spec stops, and it is told twice.
    const [invitations, exporting] = ['spec/6', 'spec/4'].map(local => atlas()[documentName(ATLAS, local as never)] as JsonObject)
    await account.write(all.profile, documentName(ATLAS, 'spec/6' as never), { ...invitations, record: { ...exporting!.record as JsonObject, id: 6, title: 'Invitations' } })
    browser.shown = ['same', 'other', 'same']; phone.frames.length = 0
    around.hidden = false; around.heard('used')
    await vi.waitFor(() => expect(phone.frames).toContainEqual(expect.objectContaining({ type: 'ticket_updated' })))
    expect(await waits()).toEqual(expect.arrayContaining([...before, 'stopped Invitations']))
    await vi.waitFor(() => expect(browser.shown).toEqual([]))
    // Nobody knows which one was tapped: the app says what it has not said yet.
    expect(phone.state().news).toContainEqual(expect.objectContaining({ kind: 'stopped', title: 'Invitations', seen: false }))
  })

  it('says at once that it has looked and what is new: for the app, what there is by then is what came while nobody saw the page', async () => {
    const all = await world(), { account, profile, phone } = all, stopped = atlas()[documentName(ATLAS, 'spec/4' as never)] as JsonObject
    await all.make()
    const before = phone.state().syncedAt, states = phone.states.length
    await account.write(profile, documentName(ATLAS, 'spec/6' as never), { ...stopped, record: { ...stopped.record as JsonObject, id: 6 }, card: { ...stopped.card as JsonObject, id: 6 } })
    await all.after(MINUTE)
    const told = phone.states.slice(states).map(({ syncedAt, news }) => [syncedAt !== before, news!.some(({ id }) => id === '6')])
    expect(told.at(-1)).toEqual([true, true])
    expect(told).not.toContainEqual([true, false])
  })
})

describe('the number of the boxes', () => {
  it('goes up one by one, also after turning it off, and has nothing to do with the hour', async () => {
    const all = await world(), { phone, clock, account } = all, numbers: number[] = []
    for (const change of [ON, WITH_NAMES, WITHOUT_NAMES, OFF, ON]) {
      clock.ahead = -300 * DAY * numbers.length
      await phone.door.setNotices(change)
      if (change !== OFF) numbers.push((await account.noticesFor(STUDIO))!.n)
    }
    expect(numbers).toEqual([1, 2, 3, 4])
    // The same in all the boxes that leave together.
    expect((await account.noticesFor(LAPTOP))!.n).toBe(4)
  })

  it.each([[41, 42], [2 ** 31, 2 ** 31 + 1], [2 ** 31 + 1, 1], [Number.MAX_SAFE_INTEGER, 1]])('after a computer that says that it took %d is %d', async (said, next) => {
    const all = await world()
    await all.says(STUDIO, { n: said, sends: true })
    await all.make()
    expect((await all.account.noticesFor(LAPTOP))!.n).toBe(next)
  })
})

describe('the passes', () => {
  const claimsOf = (pass: string): { aud: string; exp: number; sub: string } => JSON.parse(Buffer.from(pass.split('.')[1]!, 'base64url').toString()) as never

  it('are 45, one each 22 hours, good for 23, and signed by the key of the subscription', async () => {
    const all = await world()
    await all.make()
    const { box, passes } = (await all.account.noticesFor(STUDIO))!, key = await crypto.subtle.importKey('raw', Buffer.from(box.publicKey, 'base64url'), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
    expect([passes.length, passes[0]!.from]).toEqual([45, NOW - 5 * MINUTE])
    for (const [at, { from, pass }] of passes.entries()) {
      const [head, body, sign] = pass.split('.') as [string, string, string]
      expect(from).toBe(passes[0]!.from + at * 22 * HOUR)
      expect(Buffer.from(head, 'base64url').toString()).toBe('{"typ":"JWT","alg":"ES256"}')
      expect(Buffer.from(body, 'base64url').toString()).toBe(`{"aud":"https://fcm.googleapis.com","exp":${(from + 23 * HOUR) / 1000},"sub":"https://specrails.dev"}`)
      expect(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, Buffer.from(sign, 'base64url'), new TextEncoder().encode(`${head}.${body}`))).toBe(true)
    }
    expect(all.notices().until).toBe(new Date(passes[0]!.from + 41 * DAY + 7 * HOUR).toISOString())
    // Nobody can take the key out of the browser.
    await expect(crypto.subtle.exportKey('pkcs8', all.kept().made!.signKey)).rejects.toThrow()
  })

  it.each([[90_000, 90_000], [3 * HOUR, 0], [-26 * HOUR, 0], [3 * DAY, 3 * DAY], [-400 * DAY, -400 * DAY]])('of a phone whose clock is wrong by %d ms are wrong by %d', async (ahead, wrong) => {
    const all = await world()
    all.clock.ahead = ahead
    await all.after(2 * MINUTE)
    await all.make()
    const [first] = (await all.account.noticesFor(STUDIO))!.passes
    expect(first!.from).toBe(all.clock.now + wrong - 5 * MINUTE)
    expect(claimsOf(first!.pass).exp * 1000).toBe(first!.from + 23 * HOUR)
  })

  it('of a phone whose clock was days ahead are made again once it is right: none would be good until then', async () => {
    const all = await world()
    all.clock.ahead = 3 * DAY
    await all.after(2 * MINUTE)
    await all.make()
    all.clock.ahead = 0
    await all.after(2 * MINUTE)
    expect([all.sent().length, all.browser.made.length, (await all.account.noticesFor(STUDIO))!.passes[0]!.from]).toEqual([2, 1, all.clock.now - 5 * MINUTE])
    await all.after(2 * MINUTE)
    expect(all.sent()).toHaveLength(2)
  })

  it('are made again after seven days, with the same subscription', async () => {
    const all = await world(), { browser } = all
    await all.make()
    await all.after(7 * DAY - MINUTE)
    expect(all.sent()).toHaveLength(1)
    await all.after(MINUTE)
    expect([all.sent().length, browser.made.length, (await all.account.noticesFor(STUDIO))!.passes[0]!.from]).toEqual([2, 1, NOW + 7 * DAY - 5 * MINUTE])
  })
})

describe('what the server says', () => {
  it('that it has nothing, or something else, has it told again', async () => {
    const all = await world(), { account, browser } = all
    await all.make()
    let times = 1
    for (const lost of [() => null, () => ({ ...all.left()!, boxes: all.left()!.boxes.slice(0, 1) }), () => ({ ...all.left()!, changedAt: 5 }), () => null, () => null]) {
      account.phone().notices = lost()
      await all.after(2 * MINUTE)
      expect([all.sent().length, all.left()?.boxes.length]).toEqual([++times, 2])
      // Once what it was told has stood for an hour, the next time does not wait longer.
      await all.after(HOUR)
    }
    expect([all.sent().length, browser.made.length]).toEqual([6, 1])
  })

  it('each time something else, is told six times in an hour and one an hour from then on', async () => {
    const all = await world(), { account } = all
    account.lie((path, answer) => path === '/devices' ? { devices: (answer as { devices: Array<{ id: string }> }).devices.map(one => one.id === all.me ? { ...one, notices: { changedAt: 1, to: [] } } : one) } : answer)
    await all.make()
    for (let minute = 0; minute < 60; minute++) await all.after(MINUTE)
    expect(all.sent()).toHaveLength(6)
    expect(all.notices().problem).toBe('not_told')
    for (let minute = 0; minute < 180; minute++) await all.after(MINUTE)
    expect(all.sent()).toHaveLength(9)
    // What the person changes does not wait.
    expect(await all.phone.door.setNotices(WITH_NAMES)).toBe('done')
    expect(all.browser.made).toHaveLength(1)
  })

  it('what it was told and something else by turns, does not keep the phone busy either', async () => {
    const all = await world(), { account } = all
    await all.make()
    let isLying = false
    account.lie((path, answer) => path === '/devices' && (isLying = !isLying) ? { devices: (answer as { devices: Array<{ id: string }> }).devices.map(one => one.id === all.me ? { ...one, notices: null } : one) } : answer)
    for (let minute = 0; minute < 4 * 60; minute++) await all.after(MINUTE)
    expect(all.sent().length).toBeLessThanOrEqual(1 + 14)
    expect(all.browser.made).toHaveLength(1)
  })

  it('of the computers is only believed for the ones that were compared, with the key that they had then', async () => {
    const all = await world(), { account, phone } = all, stranger = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
    await all.make()
    account.lie((path, answer) => {
      if (path !== '/devices') return answer
      const [studio, laptop, ...rest] = (answer as { devices: Array<{ id: string; publicKey: string }> }).devices
      return { devices: [studio, { ...laptop, publicKey: studio!.publicKey }, { ...studio, id: stranger, name: 'Studio' }, ...rest] }
    })
    await all.after(2 * MINUTE)
    expect(await phone.door.setNotices(JSON.stringify({ names: true, computers: { [stranger]: true } }))).toBe('done')
    expect(all.boxes(-1).boxes.map(({ to }) => to)).toEqual([STUDIO, LAPTOP])
    // The one that was compared is still the one that opens it.
    expect(await account.noticesFor(LAPTOP)).toMatchObject({ box: { names: true } })
    expect(all.notices().computers.map(({ id }) => id)).toEqual([STUDIO, LAPTOP])
    expect(await phone.door.testNotices(stranger)).toBe('off')
  })

  it('that it was told too many times stops only this', async () => {
    const all = await world(), { account, phone } = all, real = account.fetch
    let refused = 0
    account.fetch = real
    const other = await openPhone({ ...account, fetch: (async (address: string, init?: RequestInit) => address.endsWith('/notices') ? (refused++, new Response('{"error":"too_many_notices","retryInMs":60000}', { status: 429 })) : real(address, init)) as typeof fetch }, { db: phone.db, browser: all.browser, now: () => all.clock.now })
    phone.door.close()
    await all.settle(other)
    expect(await other.door.setNotices(ON)).toBe('not_told')
    expect(other.state()).toMatchObject({ offline: false, reading: 'ready', notices: { on: true, problem: 'not_told' } })
    for (let minute = 0; minute < 60; minute++) await all.after(MINUTE, other)
    expect(refused).toBe(6)
    expect(other.state()).toMatchObject({ offline: false, syncedAt: new Date(all.clock.now).toISOString() })
  })

  it('in a list that was asked for before it was told is what there was before', async () => {
    const all = await world(), { account, phone } = all, real = account.fetch
    phone.door.close()
    let answer = (): void => undefined, isHeld = false
    // Read before the boxes were there, and answered after.
    const other = await openPhone({ ...account, fetch: (async (address: string, init?: RequestInit) => { const said = await real(address, init); if (isHeld && address.endsWith('/devices')) await new Promise<void>(resolve => { answer = resolve }); return said }) as typeof fetch }, { db: phone.db, browser: all.browser, now: () => all.clock.now })
    await all.settle(other)
    isHeld = true; all.clock.now += 2 * MINUTE; account.time(all.clock.now)
    const looking = other.door.refresh()
    await vi.waitFor(() => expect(account.requests.filter(({ path }) => path === '/devices').length).toBeGreaterThan(1))
    expect(await other.door.setNotices(ON)).toBe('done')
    isHeld = false; answer()
    await looking
    await all.browser.settled()
    expect([all.sent(), other.state().notices?.problem]).toEqual([['POST'], undefined])
  })

  it('nothing of them: there is nothing to turn on, until it does', async () => {
    const all = await world({ knows: ['orders', 'keys', 'phones'] }), { account, browser } = all
    expect([all.notices().can, await all.make(), await all.phone.door.testNotices(STUDIO), browser.calls]).toEqual(['server', 'server', 'server', []])
    account.knows(['orders', 'keys', 'phones', 'notices'])
    await all.after(HOUR)
    expect([all.notices().can, await all.make()]).toEqual(['yes', 'done'])
  })

  it('of them again is believed as soon as it lists this phone with them, before it is asked again what it knows', async () => {
    const all = await world(), { account, phone } = all, asked = (): number => account.requests.filter(({ path }) => path === '/me').length
    await all.make()
    // A version from before takes its place, for long enough to say that it knows nothing of them.
    account.knows(['orders', 'keys', 'phones'])
    await all.after(11 * MINUTE)
    account.knows(['orders', 'keys', 'phones', 'notices'])
    const before = asked()
    await all.after(MINUTE)
    expect([await phone.door.setNotices(WITH_NAMES), await phone.door.setNotices(OFF), all.left(), asked()]).toEqual(['done', 'done', null, before])
  })

  it('nothing of them any more: nothing is undone or sent, and nothing changes on the screen', async () => {
    const all = await world(), { account, browser } = all
    await all.make()
    const shown = JSON.stringify(all.notices()), calls = browser.calls.length
    account.knows(['orders', 'keys', 'phones'])
    for (let hour = 0; hour < 5; hour++) await all.after(HOUR)
    expect([JSON.stringify(all.notices()), browser.calls.slice(calls), all.sent()]).toEqual([shown, [], ['POST']])
    // What the person narrows is undone here all the same.
    expect(await all.phone.door.setNotices(only({ [LAPTOP]: false }))).toBe('not_told')
    expect([browser.there(), all.notices().problem, all.sent()]).toEqual([null, 'not_told', ['POST']])
    // The page opened again still knows that it had them.
    all.phone.door.close()
    const again = await all.tab()
    expect(all.notices(again)).toMatchObject({ can: 'yes', on: true })
    account.knows(['orders', 'keys', 'phones', 'notices'])
    await all.after(HOUR, again)
    expect([all.left()!.boxes.map(({ to }) => to), all.notices(again).problem]).toEqual([[STUDIO], undefined])
  })

  it('nothing when it is told: it is told again, once it answers', async () => {
    const all = await world(), { account } = all
    account.down()
    expect(await all.make()).toBe('not_told')
    expect(all.notices()).toMatchObject({ on: true, problem: 'not_told' })
    account.down(false)
    await all.after(2 * MINUTE)
    expect([all.left()!.boxes.length, all.notices().problem, all.browser.made.length]).toEqual([2, undefined, 1])
  })
})

describe('what a computer says', () => {
  const last = (n: number, how: 'taken' | 'gone' | 'refused' | 'unreachable' | 'no_pass'): PhoneNotices => ({ n, sends: true, last: { n, day: '2026-03-02', how } })

  it('tells how it stands', async () => {
    const all = await world(), stands = (): string => all.notices().computers[0]!.stands
    await all.make()
    expect(stands()).toBe('old')
    await all.says(STUDIO, null); expect(stands()).toBe('old')
    await all.says(STUDIO, 'nothing of this phone'); expect(stands()).toBe('not_compared')
    await all.says(STUDIO, { n: 0, sends: false }); expect(stands()).toBe('off')
    await all.says(STUDIO, { n: 0, sends: true }); expect(stands()).toBe('waiting')
    await all.says(STUDIO, { n: 1, sends: true }); expect(stands()).toBe('ready')
    await all.phone.door.setNotices(WITH_NAMES)
    expect(stands()).toBe('waiting')
    expect(all.notices().computers[0]).toMatchObject({ accepts: false })
    await all.says(STUDIO, { n: 2, sends: true }, [all.me])
    expect(all.notices().computers[0]).toEqual({ id: STUDIO, name: 'Studio', wanted: true, stands: 'ready', accepts: true })
  })

  it('tells when it sent the last one. An earlier one only knows the day', async () => {
    const all = await world(), said = () => all.notices().computers[0]!.last, one = { n: 1, day: '2026-03-02', how: 'taken' as const }
    await all.make()
    await all.says(STUDIO, { n: 1, sends: true, last: { ...one, at: '2026-03-02T23:30:00.000Z' } })
    expect(said()).toEqual({ day: '2026-03-02', at: '2026-03-02T23:30:00.000Z', how: 'taken', test: false })
    await all.says(STUDIO, { n: 1, sends: true, last: one })
    expect(said()).toEqual({ day: '2026-03-02', how: 'taken', test: false })
  })

  it('goes on being that it is ready while what it may do is the same, whatever number its box has', async () => {
    const all = await world({ compared: [STUDIO] }), { account, phone } = all, of = (id: string) => all.notices().computers.find(one => one.id === id)!
    await all.make()
    await all.says(STUDIO, last(1, 'taken'))
    const ready = of(STUDIO)
    expect(ready).toMatchObject({ stands: 'ready', last: { how: 'taken' } })
    // Another one is let in, asked for a test, and the passes of more days are signed.
    await phone.door.confirm(LAPTOP, await account.between(LAPTOP)); await all.browser.settled()
    await all.says(LAPTOP, { n: 0, sends: true })
    expect([of(STUDIO), of(LAPTOP).stands, all.kept().n]).toEqual([ready, 'waiting', 2])
    expect(await phone.door.testNotices(LAPTOP)).toBe('asked')
    await all.after(8 * DAY)
    expect([of(STUDIO), of(LAPTOP).stands, all.kept().n, all.browser.made.length]).toEqual([ready, 'waiting', 4, 1])
    // That it did not work with an earlier box says nothing of this one.
    await all.says(STUDIO, last(1, 'unreachable'))
    expect(of(STUDIO)).toEqual({ ...ready, last: undefined })
    expect(of(STUDIO)).not.toHaveProperty('last')
    // Without another one everybody has another subscription: with the one before, nothing gets here.
    await phone.door.setNotices(only({ [LAPTOP]: false }))
    expect(of(STUDIO).stands).toBe('waiting')
    await all.says(STUDIO, { n: 5, sends: true })
    expect(of(STUDIO).stands).toBe('ready')
    // So long after that the passes that it had are over.
    await all.after(42 * DAY)
    expect([of(STUDIO).stands, all.browser.made.length, all.kept().n]).toEqual(['waiting', 2, 6])
  })

  it('of the last one counts only if it is of the box in use', async () => {
    const all = await world()
    await all.make()
    await all.says(STUDIO, last(1, 'taken'))
    expect(all.notices().computers[0]!.last).toEqual({ day: '2026-03-02', how: 'taken', test: false })
    await all.phone.door.setNotices(WITH_NAMES)
    expect(all.notices().computers[0]).not.toHaveProperty('last')
  })

  it.each(['gone', 'refused'] as const)('that this subscription is no good (%s) makes another one, once a day at most', async how => {
    const all = await world(), { browser } = all
    await all.make()
    await all.says(STUDIO, last(1, how))
    await all.after(2 * MINUTE)
    expect(browser.made).toHaveLength(2)
    isWhole(all)
    // Of the one before, it says nothing of this one.
    await all.after(2 * MINUTE)
    expect(browser.made).toHaveLength(2)
    await all.says(LAPTOP, last(2, how))
    for (let hour = 0; hour < 23; hour++) await all.after(HOUR)
    expect(browser.made).toHaveLength(2)
    await all.after(HOUR)
    expect(browser.made).toHaveLength(3)
  })

  it('makes another one once a day also with a server that moves its clock', async () => {
    const all = await world(), { browser, account, clock } = all
    await all.make()
    for (let times = 0; times < 8; times++) {
      await all.says(STUDIO, last(all.kept().made!.n, 'gone'))
      clock.now += 2 * MINUTE
      account.time(clock.now + (times % 2 ? -40 : 40) * HOUR)
      await all.settle()
    }
    expect(browser.made).toHaveLength(2)
  })

  it('that it is no good is put right as soon as the browser lets go of it', async () => {
    const all = await world(), { browser } = all
    await all.make()
    await all.says(STUDIO, last(1, 'gone'))
    browser.stuck = 'fails'
    await all.after(2 * MINUTE)
    expect([browser.made.length, all.sent().length, all.notices().problem]).toEqual([1, 1, 'failed'])
    browser.stuck = null
    await all.after(2 * MINUTE)
    expect([browser.made.length, all.notices().problem]).toEqual([2, undefined])
    isWhole(all)
  })

  it('of the boxes before is of no use, although the subscription is the same', async () => {
    const all = await world()
    await all.make()
    await all.phone.door.setNotices(WITH_NAMES)
    await all.says(STUDIO, last(1, 'gone'))
    await all.after(2 * DAY)
    expect([all.browser.made.length, all.sent().length]).toEqual([1, 2])
  })

  it.each(['taken', 'unreachable', 'no_pass'] as const)('that it was %s changes nothing', async how => {
    const all = await world()
    await all.make()
    await all.says(STUDIO, last(1, how))
    await all.after(2 * DAY)
    expect([all.browser.made.length, all.sent().length]).toEqual([1, 1])
  })
})

describe('a test', () => {
  it('goes only in the box of the computer that is asked, at the hour of the server', async () => {
    const all = await world(), { account, phone, browser } = all
    await all.make()
    await all.says(STUDIO, { n: 1, sends: true })
    all.clock.ahead = 5 * HOUR
    await all.after(2 * MINUTE)
    expect(await phone.door.testNotices(STUDIO)).toBe('asked')
    const [studio, laptop] = await Promise.all([account.noticesFor(STUDIO), account.noticesFor(LAPTOP)])
    expect(studio!.box.test).toEqual({ id: expect.stringMatching(/^[\w-]{22}$/), at: all.clock.now })
    expect(laptop!.box).not.toHaveProperty('test')
    expect([studio!.n, laptop!.n, browser.made.length]).toEqual([2, 2, 1])
    await all.says(STUDIO, { n: 2, sends: true, last: { n: 2, day: '2026-03-02', how: 'taken', test: studio!.box.test!.id } })
    expect(all.notices().computers[0]!.last).toEqual({ day: '2026-03-02', how: 'taken', test: true })
    // Another one is not that one, and what leaves afterwards asks for none.
    await all.says(STUDIO, { n: 2, sends: true, last: { n: 2, day: '2026-03-02', how: 'taken', test: 'x'.repeat(22) } })
    expect(all.notices().computers[0]!.last).toMatchObject({ test: false })
    await phone.door.setNotices(WITH_NAMES)
    expect((await account.noticesFor(STUDIO))!.box).not.toHaveProperty('test')
  })

  it('is said to have been sent for some minutes, and never later, although the computer goes on saying which one it was', async () => {
    const all = await world(), { account, phone } = all, told = () => all.notices().computers[0]!.last
    await all.make()
    await all.says(STUDIO, { n: 1, sends: true })
    await phone.door.testNotices(STUDIO)
    const test = (await account.noticesFor(STUDIO))!.box.test!.id, says = (n: number) => all.says(STUDIO, { n, sends: true, last: { n, day: '2026-03-02', how: 'taken', test } })
    // A computer that was asleep sends it a quarter of an hour later at most, and it is still seen.
    await all.after(15 * MINUTE)
    await says(2)
    expect(told()).toEqual({ day: '2026-03-02', how: 'taken', test: true })
    await all.after(5 * MINUTE)
    expect(told()).toEqual({ day: '2026-03-02', how: 'taken', test: false })
    // Neither in the page opened again, nor with another box.
    await phone.door.setNotices(WITH_NAMES)
    await says(3)
    expect(told()).toMatchObject({ test: false })
    phone.door.close()
    expect(all.notices(await all.tab()).computers[0]!.last).toMatchObject({ test: false })
  })

  it('is not asked of who would not send it', async () => {
    const all = await world(), { phone } = all
    await all.says(LAPTOP, { n: 0, sends: true })
    expect(await phone.door.testNotices(LAPTOP)).toBe('off')
    await all.make()
    for (const says of [null, 'nothing of this phone', { n: 1, sends: false }] as const) { await all.says(STUDIO, says); expect(await phone.door.testNotices(STUDIO)).toBe('off') }
    expect(await phone.door.testNotices('nobody')).toBe('off')
    all.account.down()
    expect(await phone.door.testNotices(LAPTOP)).toBe('not_told')
    all.account.down(false)
    await phone.door.setNotices(only({ [LAPTOP]: false }))
    expect(await phone.door.testNotices(LAPTOP)).toBe('off')
  })
})

describe('a test that cannot be asked for', () => {
  it('is not said to be, although everything else is in step', async () => {
    const all = await world(), { account, phone } = all
    await all.make()
    await all.says(STUDIO, { n: 1, sends: true })
    // A server of before takes its place for a while.
    account.knows(['orders', 'keys', 'phones'])
    await all.after(HOUR)
    expect([await phone.door.testNotices(STUDIO), all.sent()]).toEqual(['not_told', ['POST']])
    expect(all.notices()).not.toHaveProperty('problem')
  })

  it('has the hour of the server also when the phone slept while the server answered', async () => {
    const all = await world(), { account, phone, clock } = all, real = account.fetch
    phone.door.close()
    let sleeps = false
    const other = await openPhone({ ...account, fetch: (async (address: string, init?: RequestInit) => { const said = await real(address, init); if (sleeps && address.endsWith('/devices')) { sleeps = false; clock.now += 9 * HOUR; account.time(clock.now) } return said }) as typeof fetch }, { db: phone.db, browser: all.browser, now: () => clock.now })
    await all.settle(other)
    await other.door.setNotices(ON)
    clock.now += 2 * MINUTE; account.time(clock.now)
    sleeps = true
    await all.settle(other)
    await account.write(all.profile, `computer/${STUDIO}`, { app: '5.0.0', accepts: [], projects: [ATLAS], notices: { [all.me]: { n: 1, sends: true } } }, STUDIO)
    await other.door.refresh()
    expect(await other.door.testNotices(STUDIO)).toBe('asked')
    expect((await account.noticesFor(STUDIO))!.box.test!.at).toBe(clock.now)
  })
})

describe('several tabs, and somebody else', () => {
  it('two at once leave one subscription, the one that is written down', async () => {
    const all = await world(), other = await all.tab()
    expect(await Promise.all([all.make(), other.door.setNotices(ON)])).toEqual(['done', 'done'])
    isWhole(all)
    expect([all.browser.made.length, (await all.account.noticesFor(STUDIO))!.box.endpoint]).toEqual([1, all.browser.there()!.endpoint])
    // Each one goes on with what the other one did.
    await other.door.setNotices(WITH_NAMES)
    await other.door.setNotices(WITHOUT_NAMES)
    await all.after(2 * MINUTE)
    await all.after(2 * MINUTE, other)
    expect([all.sent().length, all.browser.made.length]).toEqual([3, 2])
    isWhole(all)
  })

  it('a computer that was compared in the other one is not one that is not wanted', async () => {
    const all = await world({ compared: [STUDIO] }), { account, phone } = all
    await all.make()
    const other = await all.tab()
    phone.around.hidden = true
    await other.door.confirm(LAPTOP, await account.between(LAPTOP))
    await other.door.setNotices(WITH_NAMES)
    expect(all.left()!.boxes).toHaveLength(2)
    await phone.door.setNotices(WITH_NAMES)
    expect([all.browser.made.length, all.left()!.boxes.length]).toEqual([1, 2])
  })

  it('that never lets go does not leave the person without an answer', async () => {
    const all = await world(), free = await all.browser.hold(), timeout = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => AbortSignal.abort(new DOMException('too long', 'TimeoutError')))
    // Nothing else waits for it.
    await all.phone.door.refresh()
    expect(all.phone.state().reading).toBe('ready')
    timeout.mockRestore()
    const short = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => { const stops = new AbortController(); setImmediate(() => stops.abort(new DOMException('too long', 'TimeoutError'))); return stops.signal })
    expect(await all.make()).toBe('failed')
    short.mockRestore()
    free()
    await all.after(2 * MINUTE)
    expect(all.sent()).toEqual(['POST'])
  })

  it('whoever signs out leaves none, and nothing of it here, without waiting for the browser', async () => {
    const all = await world(), { phone, browser } = all
    await all.make()
    browser.shown = ['a']
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    browser.stuck = 'hangs'
    const out = phone.door.signOut()
    await vi.waitFor(() => expect(phone.state().session).toBe('out'))
    expect([all.db.rows('own'), phone.state().notices, browser.shown]).toEqual([[], undefined, []])
    await vi.waitFor(() => expect(all.account.phones).toEqual([]))
    await vi.advanceTimersByTimeAsync(5_000)
    expect(await out).toBe('done')
    // The browser did not let go of it: whoever looks next has it undone.
    expect(browser.there()).not.toBeNull()
    browser.stuck = null
    vi.useRealTimers()
    await all.settle()
    expect(browser.there()).toBeNull()
  })

  it.each([['fails', 'fails', false], ['fails the first time', 'fails once', true], ['works', null, true]] as const)('signing out goes on when undoing it %s, also without a connection', async (_how, stuck, isUndone) => {
    const all = await world(), { phone, browser } = all
    await all.make()
    browser.stuck = stuck
    all.account.down()
    expect(await phone.door.signOut()).toBe('not_told')
    expect([phone.state().session, all.db.rows('own'), browser.there() === null]).toEqual(['out', [], isUndone])
  })

  it.each(['open', 'closed'])('one that is removed by a computer, or whose account is deleted, while the page is %s has none left', async how => {
    const all = await world()
    await all.make()
    all.account.phones.length = 0
    if (how === 'closed') all.phone.door.close()
    const page = how === 'closed' ? await all.tab() : all.phone
    await all.after(2 * MINUTE, page)
    expect([page.state().session, all.browser.there(), all.db.rows('own')]).toEqual(['out', null, []])
  })

  it('signing out in one while the other makes a subscription leaves none', async () => {
    const all = await world(), { browser, phone } = all, other = await all.tab()
    browser.onMade = async () => { browser.onMade = null; await phone.door.signOut() }
    expect(await other.door.setNotices(ON)).toBe('failed')
    expect([browser.made.length, browser.there(), all.sent(), all.db.rows('own')]).toEqual([1, null, [], []])
  })

  it('signing out in one while the other seals its boxes leaves none, and nothing of them leaves', async () => {
    const all = await world(), { browser, phone } = all, other = await all.tab()
    browser.onMade = async () => { browser.onMade = null; browser.onFound = async () => { browser.onFound = null; await phone.door.signOut() } }
    expect(await other.door.setNotices(ON)).toBe('failed')
    expect([browser.made.length, browser.there(), all.sent(), all.db.rows('own')]).toEqual([1, null, [], []])
  })

  it('somebody else who signs in has nothing of the one before', async () => {
    const all = await world(), { account, phone, browser } = all
    await all.make()
    const before = browser.there()!.endpoint
    browser.stuck = 'fails'
    await phone.door.signOut()
    browser.stuck = null
    expect(browser.there()!.endpoint).toBe(before)
    // Not even while the new one is entering.
    const address = await phone.door.beginSignIn()
    await phone.door.finishSignIn(account.signedIn(address))
    expect(browser.there()).toBeNull()
    await phone.door.refresh()
    await account.letIn()
    await phone.door.confirm(STUDIO, await account.entering())
    await all.settle()
    expect(phone.state().notices).toMatchObject({ can: 'yes', on: false, names: false })
    expect([account.phone().id === all.me, account.phone().notices]).toEqual([false, null])
  })

  it('a browser that forgets who it is undoes what it had', async () => {
    const all = await world(), { browser, account, phone } = all
    await all.make()
    phone.door.close()
    const again = await openPhone(account, { browser })
    await all.settle(again)
    expect([again.state().session, browser.there()]).toEqual(['out', null])
  })

  it('each one in its language: the last page that was opened says it, and they do not say it by turns', async () => {
    const all = await world()
    await all.make()
    const other = await all.tab({ language: 'es' }), inSpanish = async (): Promise<string> => (await all.account.noticesFor(STUDIO))!.box.lang
    for (let minute = 0; minute < 30; minute++) { await all.after(MINUTE); await all.after(MINUTE, other) }
    expect([all.sent().length, await inSpanish(), all.notices().problem, all.notices(other).problem]).toEqual([2, 'es', undefined, undefined])
    await all.phone.door.setNotices(WITH_NAMES)
    await all.after(2 * MINUTE, other)
    expect([all.sent().length, await inSpanish()]).toEqual([3, 'en'])
  })
})

it('is nothing for whoever does not want them: not one request more, and nothing of the browser is touched', async () => {
  const day = async (browser?: FakeBrowser) => {
    const account = await createAccount(), clock = { now: NOW }, now = (): number => clock.now
    account.knows(['orders', 'keys', 'phones', 'notices'])
    await account.profile('Work', atlas())
    const phone = await openPhone(account, { browser, now })
    await letIn(account, phone)
    for (let minute = 0; minute < 10; minute++) { clock.now += MINUTE; account.time(clock.now); await phone.door.refresh() }
    phone.door.close()
    const again = await openPhone(account, { db: phone.db, browser, now })
    await again.door.refresh()
    await browser?.settled()
    expect((phone.db.rows('own') as object[]).some(row => 'wanted' in row)).toBe(false)
    return account.requests.map(({ method, path, body }) => `${method} ${path} ${body ? Object.keys(body) : ''}`)
  }
  const browser = createBrowser()
  expect(await day(browser)).toEqual(await day())
  expect([browser.calls, browser.made]).toEqual([[], []])
})

it('says nothing secret, neither to the app nor in the console', async () => {
  const all = await world(), { phone, browser } = all
  await all.make()
  await phone.door.setNotices(WITH_NAMES)
  await all.says(STUDIO, { n: 2, sends: true })
  await phone.door.testNotices(STUDIO)
  browser.stuck = 'fails'
  await phone.door.setNotices(WITHOUT_NAMES)
  browser.stuck = null; browser.refuses = 'AbortError'
  await phone.door.setNotices(WITHOUT_NAMES)
  const { box, passes } = (await all.account.noticesFor(STUDIO))!, said = JSON.stringify([phone.states, phone.frames, all.warned.mock.calls.map(call => call.map(String))])
  expect(all.warned).toHaveBeenCalled()
  for (const secret of [...browser.made.flatMap(({ endpoint, key, p256dh, auth }) => [endpoint, key, p256dh, auth]), 'fcm.googleapis.com', box.passKey, box.topicKey, passes[0]!.pass]) expect(said).not.toContain(secret)
})
