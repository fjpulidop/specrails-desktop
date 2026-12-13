import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RTCPeerConnection, type RTCDataChannel } from 'werift'
import { CODE_KEY, MobileCodePairing, PAIR_CODE_ALPHABET, newPairCode, newPairNonce, pairCheck, pairCommit, pairRoom, proveReconnect, reconnectProof, sdpFingerprint, verifiedPairCheck, type PairCodeState } from './mobile-pair-code'
import { MobileWebrtcGateway } from './mobile-webrtc-peer'
import { MobileWsBridge } from './mobile-ws'

const FP_A = Array.from({ length: 32 }, (_, i) => (i + 16).toString(16).toUpperCase()).join(':')
const FP_B = Array.from({ length: 32 }, (_, i) => (i + 80).toString(16).toUpperCase()).join(':')
const sdpWith = (fingerprint: string) => `v=0\r\na=group:BUNDLE 0\r\na=fingerprint:sha-256 ${fingerprint}\r\na=setup:actpass\r\n`

// companion-signal.php: one blob per room and slot, handed over once.
function fakeMailbox() {
  const store = new Map<string, string>()
  const doFetch = async (url: string, init?: { method?: string; body?: string }) => {
    const u = new URL(url)
    const key = `${u.searchParams.get('room')}:${u.searchParams.get('slot')}`
    if (init?.method === 'POST') {
      store.set(key, init.body ?? '')
      return { status: 204, text: async () => '' }
    }
    const value = store.get(key)
    if (value === undefined) return { status: 204, text: async () => '' }
    store.delete(key)
    return { status: 200, text: async () => value }
  }
  return { store, doFetch }
}

async function until(check: () => boolean, ms = 15_000): Promise<void> {
  const end = performance.now() + ms
  while (!check()) {
    if (performance.now() > end) throw new Error('timed out')
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

const cleanup: Array<() => unknown> = []
afterEach(async () => { for (const undo of cleanup.splice(0)) await undo() })

describe('pairing code: what both sides derive', () => {
  it('a code is 8 letters and digits nobody confuses, and names a room the mailbox accepts', () => {
    const seen = new Set<string>()
    for (let i = 0; i < 500; i++) {
      const code = newPairCode()
      expect(code).toMatch(/^[2-9A-HJKMNP-Z]{8}$/)
      seen.add(code)
    }
    // About 850 billion codes: 500 draws never repeat, and use the whole alphabet.
    expect(seen.size).toBe(500)
    expect(new Set([...seen].join('')).size).toBe(PAIR_CODE_ALPHABET.length)
    expect(PAIR_CODE_ALPHABET).toHaveLength(31)
    expect(PAIR_CODE_ALPHABET).not.toMatch(/[01ILO]/)
    expect(pairRoom('K7M29QXA')).toMatch(/^pair-[A-Za-z0-9_-]{32}$/)
    expect(pairRoom('K7M29QXA')).toBe(pairRoom('K7M29QXA'))
    expect(pairRoom('K7M29QXA')).not.toBe(pairRoom('K7M29QXB'))
  })

  // FROZEN vectors: Companion's test (pair_code_test.dart) pins the same values.
  it('room, commitment and check match the values Companion computes', () => {
    expect(pairRoom('K7M29QXA')).toBe('pair-0Wb-fSm4gR3wZvyG_l_Thn_BpTkxIFUv')
    expect(pairCommit('cGhvbmUtbm9uY2UtMDAwMQ')).toBe('1d207f71f4190a6d8ab7eaf55a642638e1b082ec067bd9796bbaeeafcc6f87d9')
    expect(pairCheck({ offerFingerprint: FP_A, answerFingerprint: FP_B, desktopNonce: 'ZGVza3RvcC1ub25jZS0wMQ', phoneNonce: 'cGhvbmUtbm9uY2UtMDAwMQ' })).toBe('0109')
  })

  it('reads the fingerprint of an SDP, whatever its case, and none from one without it', () => {
    expect(sdpFingerprint(sdpWith(FP_A.toLowerCase()))).toBe(FP_A)
    expect(sdpFingerprint('v=0\r\na=setup:active\r\n')).toBeNull()
    expect(sdpFingerprint('a=fingerprint:sha-1 AA:BB')).toBeNull()
  })

  it('the check changes with either fingerprint and either nonce', () => {
    const base = { offerFingerprint: FP_A, answerFingerprint: FP_B, desktopNonce: 'desktop-nonce-000001', phoneNonce: 'phone-nonce-00000001' }
    const checks = new Set([
      pairCheck(base),
      pairCheck({ ...base, offerFingerprint: FP_B }),
      pairCheck({ ...base, answerFingerprint: FP_A }),
      pairCheck({ ...base, desktopNonce: 'desktop-nonce-000002' }),
      pairCheck({ ...base, phoneNonce: 'phone-nonce-00000002' }),
    ])
    expect(checks.size).toBe(5)
    for (const check of checks) expect(check).toMatch(/^\d{4}$/)
  })

  it('gives a check only to a phone that committed to its nonce first', () => {
    const phoneNonce = newPairNonce()
    const proof = { commit: pairCommit(phoneNonce), desktopNonce: newPairNonce(), phoneNonce }
    const sdps = { offerSdp: sdpWith(FP_A), answerSdp: sdpWith(FP_B) }
    expect(verifiedPairCheck({ ...sdps, proof })).toMatch(/^\d{4}$/)
    // No commitment before hello, or a nonce other than the committed one.
    expect(verifiedPairCheck({ ...sdps, proof: null })).toBeNull()
    expect(verifiedPairCheck({ ...sdps, proof: { ...proof, phoneNonce: newPairNonce() } })).toBeNull()
    expect(verifiedPairCheck({ ...sdps, proof: { ...proof, commit: 'not-a-hash' } })).toBeNull()
    expect(verifiedPairCheck({ ...sdps, proof: { ...proof, phoneNonce: 'short' } })).toBeNull()
    // Nothing to bind the number to.
    expect(verifiedPairCheck({ offerSdp: sdpWith(FP_A), answerSdp: null, proof })).toBeNull()
    expect(verifiedPairCheck({ offerSdp: 'v=0', answerSdp: sdpWith(FP_B), proof })).toBeNull()
  })
})

function pairing(overrides: Partial<ConstructorParameters<typeof MobileCodePairing>[0]> = {}) {
  const mailbox = fakeMailbox()
  const states: PairCodeState[] = []
  const deps = {
    signalBase: 'http://h/companion-signal.php',
    doFetch: mailbox.doFetch,
    makeOffer: vi.fn(async () => ({ sdp: 'OFFER_SDP', hubName: 'Mac', hubInstanceId: 'inst-1' })),
    acceptAnswer: vi.fn(async () => true),
    dropOffer: vi.fn(),
    onChange: (state: PairCodeState) => { states.push(state) },
    newCode: () => 'K7M29QXA',
    pollMs: 5,
    ...overrides,
  }
  const pair = new MobileCodePairing(deps)
  cleanup.push(() => pair.stop())
  return { pair, deps, states, ...mailbox }
}

describe('MobileCodePairing', () => {
  it('shows a code, leaves the offer in its room with no secret, and takes the phone\'s answer once', async () => {
    const { pair, deps, store, states } = pairing()
    const started = await pair.start()
    expect(started).toMatchObject({ status: 'waiting', code: 'K7M29QXA', device: null })
    expect(Date.parse(started.expiresAt!)).toBeGreaterThan(Date.now() + 170_000)
    const room = pairRoom('K7M29QXA')
    await until(() => store.has(`${room}:offer`))
    expect(JSON.parse(store.get(`${room}:offer`)!)).toEqual({ v: 1, sdp: 'OFFER_SDP', hub: 'inst-1', name: 'Mac' })
    // The code itself never leaves Desktop.
    expect([...store.keys(), ...store.values()].join(' ')).not.toContain('K7M29QXA')

    store.set(`${room}:answer`, JSON.stringify({ sdp: 'ANSWER_SDP' }))
    await until(() => pair.state().status === 'connecting')
    expect(deps.acceptAnswer).toHaveBeenCalledExactlyOnceWith('ANSWER_SDP')
    // The code is spent: it is no longer shown, and a second answer is never read.
    expect(pair.state().code).toBeNull()
    store.set(`${room}:answer`, JSON.stringify({ sdp: 'SECOND' }))
    await new Promise((resolve) => setTimeout(resolve, 40))
    expect(deps.acceptAnswer).toHaveBeenCalledOnce()
    expect(states.map((s) => s.status)).toEqual(['waiting', 'connecting'])
  })

  it('pairs only when the person confirms on Desktop', async () => {
    const { pair, deps, store } = pairing()
    await pair.start()
    store.set(`${pairRoom('K7M29QXA')}:answer`, JSON.stringify({ sdp: 'A' }))
    await until(() => pair.state().status === 'connecting')
    expect(pair.approve()).toBe(false) // nobody asked yet

    const decision = pair.requestApproval({ name: 'iPhone', platform: 'ios', check: '4821' })
    expect(pair.state()).toMatchObject({ status: 'confirm', code: null, device: { name: 'iPhone', platform: 'ios', check: '4821' } })
    expect(pair.approve()).toBe(true)
    expect(await decision).toBe(true)
    // Confirmed: the phone is being given its device.
    expect(pair.state()).toEqual({ status: 'connecting', code: null, expiresAt: null, device: null })
    pair.finished(true)
    expect(pair.state().status).toBe('paired')
    // The paired phone's connection is kept.
    expect(deps.dropOffer).not.toHaveBeenCalled()
    expect(pair.approve()).toBe(false)
    pair.finished(false)
    expect(pair.state().status).toBe('paired')
  })

  it('a confirmed phone that was gone by then, or never takes its device, is not paired', async () => {
    const gone = pairing()
    await gone.pair.start()
    const first = gone.pair.requestApproval({ name: 'iPhone', platform: 'ios', check: '4821' })
    gone.pair.approve()
    await first
    gone.pair.finished(false)
    expect(gone.pair.state().status).toBe('failed')
    expect(gone.deps.dropOffer).toHaveBeenCalledOnce()

    const silent = pairing({ finishTtlMs: 30 })
    await silent.pair.start()
    const second = silent.pair.requestApproval({ name: 'iPhone', platform: 'ios', check: '4821' })
    silent.pair.approve()
    await second
    await until(() => silent.pair.state().status === 'failed')
    // Nothing finishes a pairing nobody confirmed.
    const waiting = pairing()
    await waiting.pair.start()
    waiting.pair.finished(true)
    expect(waiting.pair.state().status).toBe('waiting')
  })

  it('declining refuses the phone and drops its connection', async () => {
    const { pair, deps, store } = pairing()
    await pair.start()
    store.set(`${pairRoom('K7M29QXA')}:answer`, JSON.stringify({ sdp: 'A' }))
    await until(() => pair.state().status === 'connecting')
    const decision = pair.requestApproval({ name: 'Someone', platform: 'web', check: '0007' })
    pair.cancel()
    expect(await decision).toBe(false)
    expect(pair.state()).toEqual({ status: 'denied', code: null, expiresAt: null, device: null })
    expect(deps.dropOffer).toHaveBeenCalledOnce()
  })

  it('a code nobody used expires, and so does a confirmation nobody gave', async () => {
    const unused = pairing({ codeTtlMs: 30 })
    await unused.pair.start()
    await until(() => unused.pair.state().status === 'expired')
    expect(unused.deps.dropOffer).toHaveBeenCalledOnce()

    const unconfirmed = pairing({ confirmTtlMs: 30 })
    await unconfirmed.pair.start()
    const decision = unconfirmed.pair.requestApproval({ name: 'iPhone', platform: 'ios', check: '1234' })
    expect(await decision).toBe(false)
    expect(unconfirmed.pair.state().status).toBe('expired')
    expect(unconfirmed.pair.approve()).toBe(false)
  })

  it('a new code ends the one in course: its room is no longer read and a phone waiting on it is refused', async () => {
    let n = 0
    const { pair, deps, store } = pairing({ newCode: () => ['AAAA2222', 'BBBB3333'][n++] })
    await pair.start()
    const decision = pair.requestApproval({ name: 'Old', platform: 'web', check: '1111' })
    await pair.start()
    expect(await decision).toBe(false)
    expect(pair.state()).toMatchObject({ status: 'waiting', code: 'BBBB3333' })
    store.set(`${pairRoom('AAAA2222')}:answer`, JSON.stringify({ sdp: 'OLD' }))
    store.set(`${pairRoom('BBBB3333')}:answer`, JSON.stringify({ sdp: 'NEW' }))
    await until(() => pair.state().status === 'connecting')
    expect(deps.acceptAnswer).toHaveBeenCalledExactlyOnceWith('NEW')
    expect(store.has(`${pairRoom('AAAA2222')}:answer`)).toBe(true)
  })

  it('a phone that leaves before it is paired ends the pairing; one that leaves while the code is only shown changes nothing', async () => {
    const { pair, deps, store } = pairing()
    await pair.start()
    pair.phoneLeft()
    expect(pair.state().status).toBe('waiting')
    store.set(`${pairRoom('K7M29QXA')}:answer`, JSON.stringify({ sdp: 'A' }))
    await until(() => pair.state().status === 'connecting')
    const decision = pair.requestApproval({ name: 'iPhone', platform: 'ios', check: '4821' })
    pair.phoneLeft()
    expect(await decision).toBe(false)
    expect(pair.state().status).toBe('failed')
    expect(deps.dropOffer).toHaveBeenCalledOnce()
    expect(pair.approve()).toBe(false)
  })

  it('withdrawing the code stops everything; a phone that never connected is not asked about', async () => {
    const { pair, deps } = pairing()
    await pair.start()
    pair.cancel()
    expect(pair.state().status).toBe('idle')
    expect(deps.dropOffer).toHaveBeenCalledOnce()
    expect(await pair.requestApproval({ name: 'Late', platform: 'web', check: '0000' })).toBe(false)
    expect(pair.state().status).toBe('idle')
  })

  it('keeps waiting through a mailbox outage, re-leaves the offer the mailbox let expire, and reports an answer that does not apply', async () => {
    let down = true
    const mailbox = fakeMailbox()
    const { pair, store } = pairing({ doFetch: async (url, init) => { if (down) throw new Error('offline'); return mailbox.doFetch(url, init) }, repostMs: 20 })
    void store
    await pair.start()
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(pair.state().status).toBe('waiting')
    down = false
    const room = pairRoom('K7M29QXA')
    await until(() => mailbox.store.has(`${room}:offer`))
    mailbox.store.delete(`${room}:offer`) // the mailbox's 60 s passed
    await until(() => mailbox.store.has(`${room}:offer`))

    const bad = pairing({ acceptAnswer: vi.fn(async () => false) })
    await bad.pair.start()
    bad.store.set(`${room}:answer`, JSON.stringify({ sdp: 'BROKEN' }))
    await until(() => bad.pair.state().status === 'failed')
    expect(bad.deps.dropOffer).toHaveBeenCalledOnce()
  })

  it('two codes asked for at once (a window opened twice): only the later one is live, whichever offer is ready first', async () => {
    // The first offer takes longer than the second, and loses its slot to it.
    const offers = [
      new Promise<null>((_, reject) => setTimeout(() => reject(new Error('A newer offer replaced this one')), 40)),
      new Promise<{ sdp: string; hubName: string; hubInstanceId: string }>((resolve) => setTimeout(() => resolve({ sdp: 'SECOND', hubName: 'Mac', hubInstanceId: 'i' }), 10)),
    ]
    let n = 0
    let codes = 0
    const { pair, deps, store } = pairing({ makeOffer: vi.fn(() => offers[n++]), newCode: () => ['AAAA2222', 'BBBB3333'][codes++] })
    const [first, second] = await Promise.all([pair.start(), pair.start()])
    // One code only, the later request's; the earlier request reports that same state.
    expect(second).toMatchObject({ status: 'waiting', code: 'AAAA2222' })
    expect(first).toEqual(pair.state())
    expect(codes).toBe(1)
    await until(() => store.has(`${pairRoom('AAAA2222')}:offer`))
    expect(JSON.parse(store.get(`${pairRoom('AAAA2222')}:offer`)!).sdp).toBe('SECOND')
    // The live offer was not dropped by the request it replaced.
    expect(deps.dropOffer).not.toHaveBeenCalled()
  })

  it('closing while the code is being prepared withdraws it', async () => {
    let release: (offer: { sdp: string; hubName: string; hubInstanceId: string }) => void = () => {}
    const { pair, deps, store } = pairing({ makeOffer: vi.fn(() => new Promise<{ sdp: string; hubName: string; hubInstanceId: string }>((resolve) => { release = resolve })) })
    const starting = pair.start()
    await new Promise((resolve) => setTimeout(resolve, 10))
    pair.cancel()
    release({ sdp: 'LATE', hubName: 'Mac', hubInstanceId: 'i' })
    expect((await starting).status).toBe('idle')
    expect(deps.dropOffer).toHaveBeenCalledOnce()
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(store.size).toBe(0)
  })

  it('says so when Desktop cannot make an offer', async () => {
    const { pair } = pairing({ makeOffer: vi.fn(async () => null) })
    expect((await pair.start()).status).toBe('failed')
  })
})

// ── On real WebRTC peers ────────────────────────────────────────────────────

interface Phone { pc: RTCPeerConnection; offerSdp: string; answerSdp: string; frames: Array<Record<string, unknown>>; send(frame: unknown): void; /** Whether it answers Desktop's "still there?" (a phone that left does not). */ answers: boolean; closed: boolean }

/** A phone that takes the offer of the pairing by code and answers it. */
async function phoneAnswering(gateway: MobileWebrtcGateway, offerSdp: string): Promise<Phone> {
  const pc = new RTCPeerConnection({ iceServers: [] })
  cleanup.push(() => pc.close())
  let channel: RTCDataChannel | null = null
  const phone: Phone = { pc, offerSdp, answerSdp: '', frames: [], closed: false, answers: true, send: (frame) => channel!.send(JSON.stringify(frame)) }
  const opened = new Promise<void>((resolve) => {
    pc.onDataChannel.subscribe((dc) => {
      channel = dc
      dc.onMessage.subscribe((data) => {
        if (typeof data !== 'string') return
        const frame = JSON.parse(data) as Record<string, unknown>
        phone.frames.push(frame)
        if (frame.type === 'pair_confirm' && phone.answers) dc.send(JSON.stringify({ type: 'pair_ack' }))
      })
      dc.stateChanged.subscribe((state) => { if (state === 'closed') phone.closed = true })
      if (dc.readyState === 'open') resolve()
      else dc.stateChanged.subscribe((state) => { if (state === 'open') resolve() })
    })
  })
  await pc.setRemoteDescription({ type: 'offer', sdp: offerSdp })
  await pc.setLocalDescription(await pc.createAnswer())
  if (pc.iceGatheringState !== 'complete') await new Promise<void>((resolve) => pc.iceGatheringStateChange.subscribe((state) => { if (state === 'complete') resolve() }))
  phone.answerSdp = pc.localDescription!.sdp
  expect((await gateway.acceptAnswer(phone.answerSdp, CODE_KEY)).ok).toBe(true)
  await opened
  return phone
}

/** The phone's side of the check: commit, take Desktop's nonce, say hello revealing its own. */
async function proveAndHello(phone: Phone, hello: Record<string, unknown> = {}): Promise<string> {
  const phoneNonce = newPairNonce()
  phone.send({ type: 'pair_start', c: pairCommit(phoneNonce) })
  await until(() => phone.frames.some((f) => f.type === 'pair_nonce'))
  const desktopNonce = String(phone.frames.find((f) => f.type === 'pair_nonce')!.n)
  phone.send({ type: 'hello', deviceName: 'iPhone de Javi', platform: 'ios', pairNonce: phoneNonce, ...hello })
  return pairCheck({ offerFingerprint: sdpFingerprint(phone.offerSdp)!, answerFingerprint: sdpFingerprint(phone.answerSdp)!, desktopNonce, phoneNonce })
}

function desktop() {
  const bridge = new MobileWsBridge({ missionProjectFor: () => 'p1' })
  const asked: Array<{ name: string; platform: string; check: string }> = []
  const minted: Array<Record<string, unknown>> = []
  const done: boolean[] = []
  const events = { left: 0 }
  let decide: (approved: boolean) => void = () => {}
  const gateway = new MobileWebrtcGateway({
    bridge,
    registerDevice: async (input) => { minted.push(input); return { ok: true, deviceId: 'dev-new', token: 'tok-new', hubName: 'Mac', hubInstanceId: 'i' } },
    rpcDispatch: async () => ({ status: 200, json: {} }),
    approvePairing: (device) => { asked.push(device); return new Promise<boolean>((resolve) => { decide = resolve }) },
    pairingLeft: () => { events.left++ },
    pairingDone: (paired) => { done.push(paired) },
    // The "still there?" wait, shortened.
  })
  cleanup.push(() => { gateway.stop(); bridge.stop() })
  return { gateway, asked, minted, done, events, decide: (approved: boolean) => decide(approved) }
}

describe('pairing by code, on real peers', () => {
  it('both sides show the same number, and the device exists only once the person confirms', async () => {
    const { gateway, asked, minted, done, decide } = desktop()
    const { sdp } = await gateway.createOffer('unused', CODE_KEY)
    const phone = await phoneAnswering(gateway, sdp)
    const phoneCheck = await proveAndHello(phone)
    await until(() => asked.length === 1)
    expect(asked[0]).toEqual({ name: 'iPhone de Javi', platform: 'ios', check: phoneCheck })
    // Waiting for the person: nothing minted, nothing welcomed.
    expect(minted).toEqual([])
    expect(phone.frames.some((f) => f.type === 'welcome')).toBe(false)

    decide(true)
    await until(() => phone.frames.some((f) => f.type === 'welcome'))
    expect(phone.frames.find((f) => f.type === 'welcome')).toMatchObject({ deviceId: 'dev-new', token: 'tok-new' })
    // Desktop asked the phone whether it was still there before giving it the device.
    expect(phone.frames.findIndex((f) => f.type === 'pair_confirm')).toBeLessThan(phone.frames.findIndex((f) => f.type === 'welcome'))
    expect(done).toEqual([true])
    // A code pairing never reuses a token the phone brought.
    expect(minted).toEqual([{ deviceName: 'iPhone de Javi', platform: 'ios' }])
    // Ending the pairing afterwards leaves the paired phone connected.
    gateway.dropPairing()
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(phone.closed).toBe(false)
  })

  it('refuses a phone that skips the commitment, or reveals another nonce: the person is never asked', async () => {
    const { gateway, asked, minted } = desktop()
    const first = await phoneAnswering(gateway, (await gateway.createOffer('unused', CODE_KEY)).sdp)
    first.send({ type: 'hello', deviceName: 'Sneaky', platform: 'web', pairNonce: newPairNonce(), sec: 'unused' })
    await until(() => first.frames.some((f) => f.type === 'pair_denied'))

    const second = await phoneAnswering(gateway, (await gateway.createOffer('unused', CODE_KEY)).sdp)
    second.send({ type: 'pair_start', c: pairCommit(newPairNonce()) })
    await until(() => second.frames.some((f) => f.type === 'pair_nonce'))
    // A second commitment (to choose again after seeing Desktop's nonce) is ignored.
    second.send({ type: 'pair_start', c: pairCommit('another-nonce-0000000') })
    second.send({ type: 'hello', deviceName: 'Sneaky', platform: 'web', pairNonce: 'another-nonce-0000000' })
    await until(() => second.frames.some((f) => f.type === 'pair_denied'))
    expect(second.frames.filter((f) => f.type === 'pair_nonce')).toHaveLength(1)
    expect(asked).toEqual([])
    expect(minted).toEqual([])
  })

  it('declining refuses the phone and closes its connection', async () => {
    const { gateway, asked, minted, decide } = desktop()
    const phone = await phoneAnswering(gateway, (await gateway.createOffer('unused', CODE_KEY)).sdp)
    await proveAndHello(phone)
    await until(() => asked.length === 1)
    decide(false)
    await until(() => phone.frames.some((f) => f.type === 'pair_denied'))
    // Asking again on the same connection gets nowhere: one answer per pairing.
    phone.send({ type: 'hello', deviceName: 'iPhone de Javi', platform: 'ios', pairNonce: newPairNonce() })
    expect(gateway.activeCount).toBe(1)
    gateway.dropPairing()
    // The refusal had time to arrive (it did, above); then the connection goes.
    expect(gateway.activeCount).toBe(1)
    await until(() => gateway.activeCount === 0)
    expect(asked).toHaveLength(1)
    expect(minted).toEqual([])
  })

  it('never pairs a phone that was gone when the person confirmed', async () => {
    const { gateway, asked, minted, done, decide } = desktop()
    const phone = await phoneAnswering(gateway, (await gateway.createOffer('unused', CODE_KEY)).sdp)
    await proveAndHello(phone)
    await until(() => asked.length === 1)
    // The phone left (Desktop does not see that by itself for a while).
    phone.answers = false
    decide(true)
    await until(() => done.length === 1, 20_000)
    expect(done).toEqual([false])
    expect(minted).toEqual([])
    expect(phone.frames.some((f) => f.type === 'welcome')).toBe(false)
  }, 30_000)

  it('a phone that cancels stops Desktop asking, and cannot be paired afterwards', async () => {
    const { gateway, asked, minted, events, decide } = desktop()
    const phone = await phoneAnswering(gateway, (await gateway.createOffer('unused', CODE_KEY)).sdp)
    await proveAndHello(phone)
    await until(() => asked.length === 1)
    phone.send({ type: 'pair_cancel' })
    await until(() => events.left === 1)
    // The person confirms what is still on screen a moment later: no device.
    decide(true)
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(minted).toEqual([])
    expect(phone.frames.some((f) => f.type === 'welcome')).toBe(false)
  })

  it('two offers asked for at once: the later request gets the room, and its answer connects', async () => {
    const { gateway, asked } = desktop()
    const results = await Promise.allSettled([gateway.createOffer('unused', CODE_KEY), gateway.createOffer('unused', CODE_KEY)])
    expect(results[0].status).toBe('rejected')
    expect((results[0] as PromiseRejectedResult).reason).toMatchObject({ name: 'OfferSuperseded' })
    expect(results[1].status).toBe('fulfilled')
    const phone = await phoneAnswering(gateway, (results[1] as PromiseFulfilledResult<{ sdp: string }>).value.sdp)
    await proveAndHello(phone)
    await until(() => asked.length === 1)
    // The replaced connection was closed, not left behind.
    expect(gateway.openCount).toBe(1)
  })

  it('a replaced or withdrawn code is not "the phone left"', async () => {
    let left = 0
    const bridge = new MobileWsBridge({ missionProjectFor: () => 'p1' })
    const gateway = new MobileWebrtcGateway({ bridge, registerDevice: async () => ({ ok: false }), rpcDispatch: async () => ({ status: 200, json: {} }), pairingLeft: () => { left++ } })
    cleanup.push(() => { gateway.stop(); bridge.stop() })
    await gateway.createOffer('unused', CODE_KEY)
    gateway.dropPairing()
    await gateway.createOffer('unused', CODE_KEY)
    await gateway.createOffer('unused', CODE_KEY)
    expect(left).toBe(0)
  })

  it('Desktop derives its number from its own connection, so someone in the middle cannot show the phone\'s', async () => {
    // The attacker took the offer from the mailbox and answers Desktop itself,
    // relaying the real phone's commitment, nonce and hello. The real phone is
    // connected to the attacker: its number comes from THAT connection's
    // fingerprints, Desktop's from this one's, and the attacker cannot choose
    // either number (the phone's nonce was committed before Desktop's was known).
    const { gateway, asked } = desktop()
    const attacker = await phoneAnswering(gateway, (await gateway.createOffer('unused', CODE_KEY)).sdp)
    const phoneNonce = newPairNonce()
    attacker.send({ type: 'pair_start', c: pairCommit(phoneNonce) })
    await until(() => attacker.frames.some((f) => f.type === 'pair_nonce'))
    const desktopNonce = String(attacker.frames.find((f) => f.type === 'pair_nonce')!.n)
    attacker.send({ type: 'hello', deviceName: 'iPhone de Javi', platform: 'ios', pairNonce: phoneNonce })
    await until(() => asked.length === 1)
    const desktopLeg = { offerFingerprint: sdpFingerprint(attacker.offerSdp)!, answerFingerprint: sdpFingerprint(attacker.answerSdp)! }
    expect(asked[0].check).toBe(pairCheck({ ...desktopLeg, desktopNonce, phoneNonce }))
    // The same nonces over the phone's own connection (other certificates) give another number.
    const numbers = new Set([FP_A, FP_B, FP_A.replace('10:', 'AA:'), FP_B.replace('50:', 'BB:')].map((fingerprint) => pairCheck({ offerFingerprint: fingerprint, answerFingerprint: desktopLeg.answerFingerprint, desktopNonce, phoneNonce })))
    expect(numbers.size).toBeGreaterThan(1)
  })
})

// ── Reconnecting: Desktop proves who it is ─────────────────────────────────

// What Desktop stores of a made-up device token. Computed here: written out, the
// secret scan reads a 64-character hex constant as a key.
const TOKEN_HASH = createHash('sha256').update('device-token-0001').digest('hex')

describe('reconnect: Desktop proves who it is before the phone sends its token', () => {
  // FROZEN vector: Companion's test (reconnect_proof_test.dart) pins the same value.
  it('the proof matches the value Companion computes', () => {
    expect(reconnectProof({ tokenHash: TOKEN_HASH, offerFingerprint: FP_A, answerFingerprint: FP_B, phoneNonce: 'cGhvbmUtbm9uY2UtMDAwMQ', desktopNonce: 'ZGVza3RvcC1ub25jZS0wMQ' }))
      .toBe('5cae498cfefed461fcd018e19b27fb486cb7a81acbf4a6b0b759a8e18ef16d7e')
  })

  it('changes with the key, either fingerprint and either nonce', () => {
    const base = { tokenHash: TOKEN_HASH, offerFingerprint: FP_A, answerFingerprint: FP_B, phoneNonce: 'phone-nonce-00000001', desktopNonce: 'desktop-nonce-000001' }
    const proofs = new Set([
      reconnectProof(base),
      reconnectProof({ ...base, tokenHash: TOKEN_HASH.replace('d', 'e') }),
      reconnectProof({ ...base, offerFingerprint: FP_B }),
      reconnectProof({ ...base, answerFingerprint: FP_A }),
      reconnectProof({ ...base, phoneNonce: 'phone-nonce-00000002' }),
      reconnectProof({ ...base, desktopNonce: 'desktop-nonce-000002' }),
    ])
    expect(proofs.size).toBe(6)
  })

  it('proves with a fresh nonce each time, and has nothing to say without a key, a fingerprint or a real nonce', () => {
    const input = { tokenHash: TOKEN_HASH, offerSdp: sdpWith(FP_A), answerSdp: sdpWith(FP_B), phoneNonce: newPairNonce() }
    const first = proveReconnect(input)!
    const second = proveReconnect(input)!
    expect(first.nonce).not.toBe(second.nonce)
    expect(first.proof).toBe(reconnectProof({ tokenHash: TOKEN_HASH, offerFingerprint: FP_A, answerFingerprint: FP_B, phoneNonce: input.phoneNonce, desktopNonce: first.nonce }))
    expect(proveReconnect({ ...input, tokenHash: null })).toBeNull()
    expect(proveReconnect({ ...input, answerSdp: null })).toBeNull()
    expect(proveReconnect({ ...input, offerSdp: 'v=0' })).toBeNull()
    expect(proveReconnect({ ...input, phoneNonce: 'short' })).toBeNull()
  })

  function reconnecting(keys: Record<string, string>) {
    const bridge = new MobileWsBridge({ missionProjectFor: () => 'p1' })
    const hellos: Array<Record<string, unknown>> = []
    const gateway = new MobileWebrtcGateway({
      bridge,
      registerDevice: async (input) => { hellos.push(input); return input.token === 'device-token-0001' ? { ok: true, deviceId: 'dev-1', token: input.token, hubName: 'Mac', hubInstanceId: 'i' } : { ok: false } },
      rpcDispatch: async () => ({ status: 200, json: {} }),
      deviceKey: (deviceId) => keys[deviceId] ?? null,
    })
    cleanup.push(() => { gateway.stop(); bridge.stop() })
    return { gateway, hellos }
  }

  /** A phone answering the offer of a room (a reconnect, or the QR slot when none is given). */
  async function phoneIn(gateway: MobileWebrtcGateway, room?: string): Promise<Phone> {
    const { sdp } = room === undefined ? await gateway.createOffer('secret') : await gateway.createOffer('unused', room)
    const pc = new RTCPeerConnection({ iceServers: [] })
    cleanup.push(() => pc.close())
    let channel: RTCDataChannel | null = null
    const phone: Phone = { pc, offerSdp: sdp, answerSdp: '', frames: [], closed: false, answers: true, send: (frame) => channel!.send(JSON.stringify(frame)) }
    const opened = new Promise<void>((resolve) => {
      pc.onDataChannel.subscribe((dc) => {
        channel = dc
        dc.onMessage.subscribe((data) => { if (typeof data === 'string') phone.frames.push(JSON.parse(data) as Record<string, unknown>) })
        if (dc.readyState === 'open') resolve()
        else dc.stateChanged.subscribe((state) => { if (state === 'open') resolve() })
      })
    })
    await pc.setRemoteDescription({ type: 'offer', sdp })
    await pc.setLocalDescription(await pc.createAnswer())
    if (pc.iceGatheringState !== 'complete') await new Promise<void>((resolve) => pc.iceGatheringStateChange.subscribe((state) => { if (state === 'complete') resolve() }))
    phone.answerSdp = pc.localDescription!.sdp
    expect((await (room === undefined ? gateway.acceptAnswer(phone.answerSdp) : gateway.acceptAnswer(phone.answerSdp, room))).ok).toBe(true)
    await opened
    return phone
  }

  it('on real peers: Desktop proves itself over the connection, once, and the welcome says it can', async () => {
    const { gateway, hellos } = reconnecting({ 'dev-1': TOKEN_HASH })
    const phone = await phoneIn(gateway, 'dev-1')
    const phoneNonce = newPairNonce()
    phone.send({ type: 'auth_start', n: phoneNonce })
    await until(() => phone.frames.some((f) => f.type === 'auth_proof'))
    const answer = phone.frames.find((f) => f.type === 'auth_proof')!
    // What the phone checks before it sends its token.
    expect(answer.p).toBe(reconnectProof({ tokenHash: TOKEN_HASH, offerFingerprint: sdpFingerprint(phone.offerSdp)!, answerFingerprint: sdpFingerprint(phone.answerSdp)!, phoneNonce, desktopNonce: String(answer.n) }))
    // Nothing reached device registration yet: the token was not asked for.
    expect(hellos).toEqual([])
    // A second ask gets no second proof.
    phone.send({ type: 'auth_start', n: newPairNonce() })
    phone.send({ type: 'hello', token: 'device-token-0001', deviceName: 'iPhone', platform: 'ios' })
    await until(() => phone.frames.some((f) => f.type === 'welcome'))
    expect(phone.frames.filter((f) => f.type === 'auth_proof' || f.type === 'auth_none')).toHaveLength(1)
    expect(phone.frames.find((f) => f.type === 'welcome')!.features).toContain('auth')
  })

  it('on real peers: has no proof for a device it does not know, nor outside a reconnect', async () => {
    const { gateway } = reconnecting({ 'dev-1': TOKEN_HASH })
    const revoked = await phoneIn(gateway, 'dev-revoked')
    revoked.send({ type: 'auth_start', n: newPairNonce() })
    await until(() => revoked.frames.some((f) => f.type === 'auth_none'))
    const pairingByQr = await phoneIn(gateway)
    pairingByQr.send({ type: 'auth_start', n: newPairNonce() })
    await until(() => pairingByQr.frames.some((f) => f.type === 'auth_none'))
    const pairingByCode = await phoneIn(gateway, CODE_KEY)
    pairingByCode.send({ type: 'auth_start', n: newPairNonce() })
    await until(() => pairingByCode.frames.some((f) => f.type === 'auth_none'))
    // An older phone that never asks is served as before.
    const older = await phoneIn(gateway, 'dev-1')
    older.send({ type: 'hello', token: 'device-token-0001', deviceName: 'iPhone', platform: 'ios' })
    await until(() => older.frames.some((f) => f.type === 'welcome'))
  })
})
