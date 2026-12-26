import { useEffect, useLayoutEffect, useSyncExternalStore } from 'react'
import { cloudApi } from '../lib/cloud-api'
import { isOpen } from '../lib/order-words'
import type { OrderView } from '../lib/types'
import { useCloud } from './useCloud'

interface Written {
  text: string
  /** It is being sent: until it is known whether it left, nobody adds to it nor takes it. */
  leaving: boolean
}
const NOTHING: Written = { text: '', leaving: false }
/** What is being written for the agent of each mission that another computer has, while the window is open. */
const written = new Map<string, Written>()
/** The messages that were sent and are not known to have ended, by their order. */
const onTheWay = new Map<string, { missionId: string; text: string }>()
const listeners = new Set<() => void>()
const subscribe = (listener: () => void): (() => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
const writtenIn = (missionId: string): Written => written.get(missionId) ?? NOTHING
function put(missionId: string, next: Written): void {
  if (next.text || next.leaving) written.set(missionId, next); else written.delete(missionId)
  for (const listener of listeners) listener()
}

/** `text` may say what comes of what is written by now. */
export function writeThere(missionId: string, text: string | ((now: string) => string)): void {
  const now = writtenIn(missionId)
  put(missionId, { ...now, text: typeof text === 'string' ? text : text(now.text) })
}

/** Sends what is written with `post`. What did not leave stays to be sent again, wherever the mission is by then. */
export async function sendWritten(missionId: string, post: (text: string) => Promise<OrderView | undefined>): Promise<void> {
  const { text, leaving } = writtenIn(missionId)
  if (leaving) return
  put(missionId, { text, leaving: true })
  let left = false
  try {
    const order = await post(text.trim())
    left = !!order && (isOpen(order) || order.state === 'done')
    if (order && isOpen(order)) onTheWay.set(order.id, { missionId, text: text.trim() })
  } finally { put(missionId, { text: left ? '' : text, leaving: false }) }
}

export function useWritten(missionId: string | null): Written {
  return useSyncExternalStore(subscribe, () => (missionId ? writtenIn(missionId) : NOTHING))
}

/** A message that was not done there is given back, once, to whoever wrote it. Null: there is nowhere to show it yet. */
export function useGivenBack(missionId: string | null, give: (text: string) => void): void {
  const sent = useCloud((cloud) => cloud.orders.sent), to = useWritten(missionId).leaving ? null : missionId
  useEffect(() => {
    if (!to) return
    let live = true
    for (const [id, message] of onTheWay) {
      const seen = sent.find((order) => order.id === id)
      if (message.missionId !== to || (seen && isOpen(seen))) continue
      // One that ended a while ago is not in the view any more: it is asked for.
      void (seen ? Promise.resolve({ order: seen }) : cloudApi.order(id)).then(({ order }) => {
        if (live && !isOpen(order) && onTheWay.delete(id) && order.state !== 'done') give(message.text)
      }, () => undefined)
    }
    return () => { live = false }
  }, [sent, to]) // eslint-disable-line react-hooks/exhaustive-deps
}

/** Once a mission is here (null: it is not, or its composer cannot take it now), what was written for its agent there goes on in its composer, however it came. */
export function useWrittenHere(missionId: string | null, give: (text: string) => void): void {
  const { text: there, leaving } = useWritten(missionId), comes = !!there && !leaving
  useLayoutEffect(() => {
    if (!missionId || !comes) return
    const { text } = writtenIn(missionId)
    writeThere(missionId, '')
    give(text)
  }, [missionId, comes]) // eslint-disable-line react-hooks/exhaustive-deps
  useGivenBack(missionId, give)
}
