import { describe, it, expect, vi } from 'vitest'
import { MobileSignalReconnect } from './mobile-signal-reconnect'

// Simulates companion-signal.php: a key/value mailbox with one-shot GET (read
// deletes), keyed by room+slot.
function fakeMailbox() {
  const store = new Map<string, string>()
  const doFetch = async (url: string, init?: { method?: string; body?: string }) => {
    const u = new URL(url)
    const key = `${u.searchParams.get('room')}:${u.searchParams.get('slot')}`
    if (init?.method === 'POST') {
      store.set(key, init.body ?? '')
      return { status: 204, text: async () => '' }
    }
    if (store.has(key)) {
      const v = store.get(key) ?? ''
      store.delete(key)
      return { status: 200, text: async () => v }
    }
    return { status: 204, text: async () => '' }
  }
  return { store, doFetch }
}

describe('MobileSignalReconnect', () => {
  it('answers a reconnect request with a fresh offer, then applies the answer', async () => {
    const { store, doFetch } = fakeMailbox()
    const makeOffer = vi.fn(async () => ({ sdp: 'OFFER_SDP', secret: 's1', hubName: 'Mac', hubInstanceId: 'inst-1' }))
    const acceptAnswer = vi.fn(async () => true)
    const r = new MobileSignalReconnect({
      signalBase: 'http://h/companion-signal.php',
      doFetch,
      rooms: () => ['dev-1'],
      makeOffer,
      acceptAnswer,
    })

    store.set('dev-1:req', '1') // phone asks to reconnect
    await r.poll()
    expect(makeOffer).toHaveBeenCalledOnce()
    const posted = JSON.parse(store.get('dev-1:offer') ?? '{}') as Record<string, unknown>
    expect(posted).toMatchObject({
      sdp: 'OFFER_SDP',
      hub: 'inst-1',
      name: 'Mac',
    })
    // BUG-AUTH-01: the single-use secret must NEVER be published to the public
    // mailbox on reconnect (the device's existing token is the credential).
    expect(posted.sec).toBeUndefined()
    expect(JSON.stringify(posted)).not.toContain('s1')

    store.set('dev-1:answer', JSON.stringify({ sdp: 'ANSWER_SDP' })) // phone answers
    await r.poll()
    expect(acceptAnswer).toHaveBeenCalledWith('dev-1', 'ANSWER_SDP')
  })

  it('routes per-room offers/answers when two devices reconnect in one cycle (M14)', async () => {
    const { store, doFetch } = fakeMailbox()
    const makeOffer = vi.fn(async (room: string) => ({
      sdp: `OFFER_${room}`, secret: `sec_${room}`, hubName: 'Mac', hubInstanceId: 'inst-1',
    }))
    const acceptAnswer = vi.fn(async () => true)
    const r = new MobileSignalReconnect({
      signalBase: 'http://h/s.php', doFetch, rooms: () => ['dev-A', 'dev-B'], makeOffer, acceptAnswer,
    })
    store.set('dev-A:req', '1')
    store.set('dev-B:req', '1')
    await r.poll()
    // Each room gets its OWN offer (no clobber).
    expect(makeOffer).toHaveBeenCalledWith('dev-A')
    expect(makeOffer).toHaveBeenCalledWith('dev-B')
    expect(JSON.parse(store.get('dev-A:offer') ?? '{}')).toMatchObject({ sdp: 'OFFER_dev-A' })
    expect(JSON.parse(store.get('dev-B:offer') ?? '{}')).toMatchObject({ sdp: 'OFFER_dev-B' })
    // Answers route back to the correct room.
    store.set('dev-A:answer', JSON.stringify({ sdp: 'ANS_A' }))
    store.set('dev-B:answer', JSON.stringify({ sdp: 'ANS_B' }))
    await r.poll()
    expect(acceptAnswer).toHaveBeenCalledWith('dev-A', 'ANS_A')
    expect(acceptAnswer).toHaveBeenCalledWith('dev-B', 'ANS_B')
  })

  it('does nothing when the mailbox is empty', async () => {
    const { doFetch } = fakeMailbox()
    const makeOffer = vi.fn(async () => null)
    const acceptAnswer = vi.fn(async () => false)
    const r = new MobileSignalReconnect({ signalBase: 'http://h/s.php', doFetch, rooms: () => ['dev-1'], makeOffer, acceptAnswer })
    await r.poll()
    expect(makeOffer).not.toHaveBeenCalled()
    expect(acceptAnswer).not.toHaveBeenCalled()
  })
})

describe('reconnect recovery', () => {
  it('bounds a hung request and lets other devices reconnect independently', async () => {
    const mailbox = fakeMailbox()
    mailbox.store.set('healthy:req', '1')
    const makeOffer = vi.fn(async () => ({ sdp: 'offer', secret: 'private', hubName: 'Mac', hubInstanceId: 'desktop' }))
    const r = new MobileSignalReconnect({
      signalBase: 'http://h/s.php', rooms: () => ['hung', 'healthy'], makeOffer,
      acceptAnswer: async () => true,
      doFetch: (url, init) => url.includes('room=hung') ? new Promise(() => {}) : mailbox.doFetch(url, init),
    }, 20)
    await r.poll()
    expect(makeOffer).toHaveBeenCalledWith('healthy')
    mailbox.store.set('healthy:req', '1')
    await r.poll()
    expect(makeOffer).toHaveBeenCalledTimes(2)
  })

  it('stop prevents late offer publication', async () => {
    let finish!: (value: { sdp: string; secret: string; hubName: string; hubInstanceId: string }) => void
    const mailbox = fakeMailbox()
    mailbox.store.set('device:req', '1')
    const makeOffer = vi.fn(() => new Promise<{ sdp: string; secret: string; hubName: string; hubInstanceId: string }>(resolve => { finish = resolve }))
    const r = new MobileSignalReconnect({ signalBase: 'http://h/s.php', rooms: () => ['device'], doFetch: mailbox.doFetch, makeOffer, acceptAnswer: async () => true })
    const pending = r.poll()
    await vi.waitFor(() => expect(makeOffer).toHaveBeenCalled())
    r.stop()
    finish({ sdp: 'stale', secret: 'private', hubName: 'Mac', hubInstanceId: 'desktop' })
    await pending
    expect(mailbox.store.has('device:offer')).toBe(false)
  })

  it('times out while reading a stalled response body', async () => {
    const r = new MobileSignalReconnect({ signalBase: 'http://h/s.php', rooms: () => ['device'],
      doFetch: async () => ({ status: 200, text: () => new Promise(() => {}) }),
      makeOffer: async () => null, acceptAnswer: async () => true }, 10)
    await r.poll()
    r.stop()
  })
})

describe('reconnect attempt correlation', () => {
  it('ignores the stale answer left by a refreshed browser', async () => {
    const {store,doFetch}=fakeMailbox()
    const acceptAnswer=vi.fn(async()=>true)
    const reconnect=new MobileSignalReconnect({signalBase:'http://local/s.php',doFetch,rooms:()=>['device-1'],makeOffer:async()=>({sdp:'offer',secret:'private',hubName:'Mac',hubInstanceId:'hub'}),acceptAnswer})
    store.set('device-1:req',JSON.stringify({requestId:'attempt-new'}))
    store.set('device-1:answer',JSON.stringify({requestId:'attempt-old',sdp:'stale'}))
    await reconnect.poll()
    expect(JSON.parse(store.get('device-1:offer')!)).toMatchObject({requestId:'attempt-new'})
    expect(acceptAnswer).not.toHaveBeenCalled()
    store.set('device-1:answer',JSON.stringify({requestId:'attempt-new',sdp:'current'}))
    await reconnect.poll()
    expect(acceptAnswer).toHaveBeenCalledWith('device-1','current')
  })
})

describe('reconnect speed', () => {
  it('takes the answer as soon as it arrives, without waiting for the next cycle', async () => {
    const { store, doFetch } = fakeMailbox()
    const acceptAnswer = vi.fn(async () => true)
    const r = new MobileSignalReconnect({ signalBase: 'http://h/s.php', doFetch, rooms: () => ['dev-1'], makeOffer: async () => ({ sdp: 'offer', secret: 's', hubName: 'Mac', hubInstanceId: 'i' }), acceptAnswer }, 8000, 5)
    store.set('dev-1:req', JSON.stringify({ requestId: 'attempt-1' }))
    await r.poll()
    store.set('dev-1:answer', JSON.stringify({ requestId: 'attempt-1', sdp: 'ANSWER' }))
    await vi.waitFor(() => expect(acceptAnswer).toHaveBeenCalledWith('dev-1', 'ANSWER'))
    r.stop()
  })

  it('asks the mailbox for an answer only while an offer is out', async () => {
    const slots: string[] = []
    const r = new MobileSignalReconnect({ signalBase: 'http://h/s.php', rooms: () => ['dev-1'], makeOffer: async () => null, acceptAnswer: async () => true,
      doFetch: async (url) => { slots.push(new URL(url).searchParams.get('slot')!); return { status: 204, text: async () => '' } } })
    await r.poll()
    await r.poll()
    expect(slots).toEqual(['req', 'req'])
  })
})
