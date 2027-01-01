import { useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { appAttention } from '../../../lib/attention/app-attention'
import type { AttentionCenter } from '../../../lib/attention/attention-center'
import { quietHours } from '../../../lib/attention/quiet'
import { scheduleApi } from '../lib/schedule-api'
import { isTooLate, tellingEvent } from '../lib/telling'
import { useSchedule, useWords } from './useSchedule'

/** Tells the person what the server says is still to be told, once, and answers it: it is not said again in any window, nor after a restart. And leaves said when the night is quiet. */
export function useTellings(center: AttentionCenter = appAttention): void {
  const view = useSchedule((state) => state.view), words = useWords(), navigate = useNavigate(), sent = useRef(new Set<string>()), now = useRef(words)
  now.current = words
  const quiet = view?.quiet ?? null, tell = view?.tell
  useEffect(() => { quietHours.set(quiet) }, [quiet])
  useEffect(() => {
    const fresh = (tell ?? []).filter(({ id }) => !sent.current.has(id))
    if (!fresh.length) return
    for (const telling of fresh) {
      sent.current.add(telling.id)
      const words = { ...now.current, clock: { ...now.current.clock, now: Date.now() } }
      if (!isTooLate(telling, words.clock.now)) void center.dispatch(tellingEvent(telling, words, () => { void navigate('/schedule') }))
    }
    const ids = fresh.map(({ id }) => id)
    // Without an answer it is still to be told: the next time it is read it is answered again, and in this window it is not shown twice.
    void scheduleApi.told(ids).catch(() => { for (const id of ids) sent.current.delete(id) })
  }, [tell, center, navigate])
}
