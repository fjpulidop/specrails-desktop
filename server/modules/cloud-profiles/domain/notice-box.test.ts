import { describe, expect, it } from 'vitest'
import { createKeyPair, openNotices, sealNotices } from './encryption'
import { COMPANION_PAGE, isNoticeAddress, isPushAddress, mayOpen, noticeAddress, noticePage, readNoticeBox, writeNoticeBox, type NoticeBox } from './notice-box'
import addresses from './__fixtures__/notice-addresses.json'

const SERVER = 'https://cloud.specrails.dev', PROJECT = '7c9e6679-7425-40de-944b-e07fc1f90ae7', MISSION = '550e8400-e29b-41d4-a716-446655440000'
const b64u = (length: number, first = 7): string => Buffer.from([first, ...new Uint8Array(length - 1).fill(9)]).toString('base64url')
const box: NoticeBox = {
  v: 1, endpoint: 'https://fcm.googleapis.com/fcm/send/abc:def', p256dh: b64u(65, 4), auth: b64u(16), publicKey: b64u(65, 4), passKey: b64u(32), topicKey: b64u(32), app: COMPANION_PAGE, lang: 'es', names: true,
}
const test = { id: b64u(16), at: 1_766_600_000_000 }
const read = (value: unknown, server = SERVER): NoticeBox | null => readNoticeBox(new TextEncoder().encode(typeof value === 'string' ? value : JSON.stringify(value)), server)

describe('where a computer may send a notice', () => {
  it.each([
    'https://fcm.googleapis.com/fcm/send/abc:def-_', 'https://fcm.googleapis.com/wp/abc', 'https://updates.push.services.mozilla.com/wpush/v2/abc', 'https://web.push.apple.com/QAbc_-', 'https://api-2.push.apple.com/3/device/abc',
  ])('%s', address => expect(isPushAddress(address)).toBe(true))
  it.each([
    'https://fcm.googleapis.com.evil.test/fcm/send/abc', 'https://evil.test/fcm.googleapis.com/fcm/send/abc', 'https://fcm.googleapis.com@evil.test/fcm/send/abc', 'https://evil.test#.push.apple.com/', 'https://notfcm.googleapis.com/fcm/send/abc',
    'https://fcm.googleapis.com/v1/projects/x/messages:send', 'https://fcm.googleapis.com/fcm/sender', 'https://fcm.googleapis.com/fcm/send/../../v1/x', 'https://fcm.googleapis.com/',
    'https://evilpush.apple.com/x', 'https://push.apple.com/x', 'https://.push.apple.com/x', 'https://web.push.apple.com.evil.test/x', 'https://web.push.apple.com./x', 'https://x.updates.push.services.mozilla.com/x',
    'http://web.push.apple.com/x', 'ftp://web.push.apple.com/x', 'https://web.push.apple.com:8443/x', 'https://web.push.apple.com:443/x', 'https://user@web.push.apple.com/x', 'https://user:word@web.push.apple.com/x', 'https://@web.push.apple.com/x',
    'https://web.push.apple.com/x#y', 'https://web.push.apple.com/x#', 'https://WEB.push.apple.com/x', 'https://web.push.apple.com', ' https://web.push.apple.com/x', 'https://web.push.apple.com/x\n', 'https://web.push.apple.com/x y',
    'https://127.0.0.1/fcm/send/x', 'https://[::1]/wp/x', 'https://169.254.169.254/latest', 'https://localhost/x', 'https://notify.windows.com/x', `https://${'a.'.repeat(45)}push.apple.com/x`, '', 'x', '//web.push.apple.com/x',
  ])('never %j', address => expect(isPushAddress(address)).toBe(false))
  it('is as long as what a phone may leave', () => {
    const long = (length: number): string => 'https://web.push.apple.com/'.padEnd(length, 'x')
    expect([1024, 1025].map(length => isPushAddress(long(length)))).toEqual([true, false])
  })
})

describe('what a notice may open', () => {
  it('is Companion, whichever the cloud is', () => { for (const server of [SERVER, 'http://localhost:8787', '']) expect(mayOpen(COMPANION_PAGE, server)).toBe(true) })
  it('is a page of this machine only while the cloud is on it too', () => {
    const here = ['http://localhost:8080/', 'http://127.0.0.1/', 'http://[::1]:5000/']
    for (const page of here) {
      for (const server of ['http://localhost:8787', 'http://127.0.0.1:8787/', 'http://[::1]:8787']) expect(mayOpen(page, server), `${page} with ${server}`).toBe(true)
      for (const server of [SERVER, 'https://localhost:8787', 'http://localhost.evil.test', 'http://192.168.1.2:8787', 'http://localhost:8787/other', '']) expect(mayOpen(page, server), `${page} with ${server}`).toBe(false)
    }
  })
  it.each([
    'https://companion.specrails.dev', 'https://companion.specrails.dev/x', 'https://companion.specrails.dev/?x', 'https://companion.specrails.dev/#x', 'https://companion.specrails.dev.evil.test/', 'http://companion.specrails.dev/',
    'https://evil.test/', 'http://localhost.evil.test/', 'http://localhost@evil.test/', 'http://localhost:8080', 'http://localhost:8080/x', 'https://localhost:8080/', 'http://192.168.1.2/', 'javascript:alert(1)', '',
  ])('is never %j', page => expect(mayOpen(page, 'http://localhost:8787')).toBe(false))

  it.each(addresses.good)('is %s', address => expect(isNoticeAddress(address)).toBe(true))
  it.each(addresses.bad)('is not %j', address => expect(isNoticeAddress(address)).toBe(false))
  it('is written as it is read, after the # and in less than 200 characters', () => {
    const written = [noticeAddress.mission(PROJECT, MISSION), noticeAddress.spec(PROJECT, 999_999_999), noticeAddress.chain(PROJECT, 'K999999'), noticeAddress.inbox, noticeAddress.notices]
    expect(written.filter(isNoticeAddress)).toEqual(written)
    for (const address of written) {
      const page = new URL(noticePage(COMPANION_PAGE, address))
      expect([page.origin + page.pathname, page.search, page.hash]).toEqual([COMPANION_PAGE, '', `#open=${address}`])
      expect(page.href.length).toBeLessThanOrEqual(200)
    }
  })
})

describe('what a phone leaves for a computer', () => {
  it('is read as it was written, with a test asked for or without', () => { for (const whole of [box, { ...box, test }]) expect(readNoticeBox(writeNoticeBox(whole), SERVER)).toEqual(whole) })
  it('may say more, which is of a newer Companion, and a language that is not here is English', () => {
    expect(read({ ...box, sound: 'bell', test: { ...test, why: 'x' } })).toEqual({ ...box, test })
    for (const lang of ['nl', '', 'constructor', '__proto__']) expect(read({ ...box, lang })).toEqual({ ...box, lang: 'en' })
  })
  it('is not used without any of what it must say', () => {
    for (const field of Object.keys(box)) for (const wrong of [undefined, null, 7, {}, [], '\n']) if (!(field === 'lang' && wrong === '\n')) expect(read({ ...box, [field]: wrong }), `${field}: ${JSON.stringify(wrong)}`).toBeNull()
  })
  it.each<[string, object]>([
    ['another version', { v: 2 }], ['another place to send to', { endpoint: 'https://evil.test/fcm/send/x' }], ['another page to open', { app: 'https://evil.test/' }], ['a page of this machine, with the cloud out of it', { app: 'http://localhost:8080/' }],
    ['a key that is not of 65 bytes', { p256dh: b64u(64, 4) }], ['one that is not a whole point', { publicKey: b64u(65, 2) }], ['padding', { auth: `${b64u(16)}==` }], ['the other base64', { passKey: `${b64u(32).slice(0, -2)}+/` }], ['a longer key', { topicKey: b64u(33) }],
    ['names that are not yes or no', { names: 'true' }], ['a test without a moment', { test: { id: test.id } }], ['a test at no moment', { test: { ...test, at: 1.5 } }], ['a test with another id', { test: { ...test, id: 'x' } }], ['no test, said so', { test: null }],
  ])('is not used with %s', (_what, wrong) => expect(read({ ...box, ...wrong })).toBeNull())
  it('is not used when it is something else', () => {
    for (const content of ['', '{', 'null', '[]', '"box"', JSON.stringify([box])]) expect(read(content)).toBeNull()
    expect(readNoticeBox(new Uint8Array([0xff, 0xfe]), SERVER)).toBeNull()
  })
  it('is not written wrong either', () => expect(() => writeNoticeBox({ ...box, endpoint: 'https://evil.test/' })).toThrow())

  it('fits sealed, and says nothing by its size', async () => {
    const [phone, computer] = await Promise.all([createKeyPair(), createKeyPair()]), from = { ...phone, id: MISSION }, to = { ...computer, id: PROJECT }
    const longest: NoticeBox = { ...box, endpoint: 'https://web.push.apple.com/'.padEnd(1024, 'x'), names: false, test: { ...test, at: 8.64e15 } }
    for (const whole of [{ ...box, endpoint: 'https://web.push.apple.com/' }, longest]) {
      const sealed = await sealNotices(writeNoticeBox(whole), from, to, PROJECT, 1)
      expect(sealed.length).toBe(2145)
      expect(readNoticeBox((await openNotices(sealed, to, from, PROJECT)).content, SERVER)).toEqual(whole)
    }
  })
})
