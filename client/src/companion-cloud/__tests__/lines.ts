/** The direct lines of a phone with a computer at their other end, which does what the test says. */
import { createJoiner, readPhone, type ComputerSays, type PhoneSays } from '../../../../server/modules/cloud-profiles/domain/live-link'
import type { OfferPeer, PageHears } from '../live-peer'

export const OFFER = 'v=0 where the phone is', ANSWER = 'v=0 where the computer is', PASS = 'the word'
export interface FakeLine { said: PhoneSays[]; accepted: string | null; isClosed: boolean; /** What the computer says by itself to each thing. */ says: (what: PhoneSays) => void; tell: (what: ComputerSays) => void; /** Nobody says anything more, and the phone is told. */ cut: () => void; /** The browser is not sure that it is there. */ doubt: () => void; orders: () => Array<PhoneSays & { t: 'order' }> }
export function createLines({ knowsWhere = true } = {}) {
  const all: FakeLine[] = []
  const world = {
    all, last: (): FakeLine => all.at(-1)!,
    /** The other end is asleep: what is said gets nowhere. */
    isDeaf: false,
    offer: (async (hears: PageHears) => {
      if (!knowsWhere) return null
      const join = createJoiner(1e7)
      const line: FakeLine = {
        said: [], accepted: null, isClosed: false, orders: () => line.said.flatMap(what => what.t === 'order' ? [what] : []),
        says(what) {
          if (what.t === 'hello') { if (what.pass === PASS) line.tell({ t: 'welcome' }); else line.cut() }
          if (what.t === 'ping') line.tell({ t: 'pong', n: what.n })
        },
        tell: what => { if (!line.isClosed && !world.isDeaf) hears.said(JSON.stringify(what)) },
        cut: () => { line.isClosed = true; hears.closed() }, doubt: () => hears.doubted(),
      }
      all.push(line)
      return {
        sdp: OFFER,
        accept: async answer => { line.accepted = answer; if (!world.isDeaf) queueMicrotask(() => hears.opened()) },
        send(text) { if (line.isClosed || world.isDeaf) return; const whole = join(text), what = whole === null ? null : readPhone(whole); if (what) { line.said.push(what); queueMicrotask(() => line.says(what)) } },
        close(last) { if (line.isClosed) return; const what = last && readPhone(last); if (what) line.said.push(what); line.isClosed = true; hears.closed() },
      }
    }) as OfferPeer,
  }
  return world
}
export type Lines = ReturnType<typeof createLines>
