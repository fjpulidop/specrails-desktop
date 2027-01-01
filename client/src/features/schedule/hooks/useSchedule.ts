import { useContext, useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { useDesktopMessage } from '../../../hooks/useDesktopMessage'
import { useNow } from '../../../hooks/useNow'
import { SharedWebSocketContext } from '../../../hooks/useSharedWebSocket'
import type { Words } from '../lib/said'
import { scheduleStore, type ScheduleState } from '../lib/schedule-store'
import { isAtWork } from '../lib/view'
import { withOne } from '../lib/words'
import { tagFor, type Clock } from '../lib/when'

/** How often it is read again while something works: time, spend and steps move without a frame. */
const REFRESH_MS = 15_000

/** Only a part, for what is always on screen: it is drawn again when that part changes. It answers a word, a number or an object of the view itself. */
export function useSchedule(): ScheduleState
export function useSchedule<Part>(read: (state: ScheduleState) => Part): Part
export function useSchedule<Part>(read?: (state: ScheduleState) => Part): ScheduleState | Part {
  const get = (): ScheduleState | Part => (read ? read(scheduleStore.get()) : scheduleStore.get())
  return useSyncExternalStore(scheduleStore.subscribe, get, get)
}

/** Reads it and keeps it current: once per window, from the row of the left column. */
export function useScheduleConnection(): void {
  useEffect(() => { void scheduleStore.refresh() }, [])
  useDesktopMessage('desktop.schedule', () => { void scheduleStore.refresh() })
  const status = useContext(SharedWebSocketContext)?.connectionStatus, wasDown = useRef(false)
  useEffect(() => {
    if (status === undefined) return
    if (status !== 'connected') { wasDown.current = true; return }
    if (wasDown.current) { wasDown.current = false; void scheduleStore.refresh() }
  }, [status])
  const moving = useSchedule(({ view }) => !!view && [...view.groups.flatMap(({ items }) => items), ...view.byHand].some(({ specs }) => specs.some(isAtWork)))
  useEffect(() => {
    if (!moving) return
    const timer = window.setInterval(() => { if (document.visibilityState !== 'hidden') void scheduleStore.refresh() }, REFRESH_MS)
    return () => window.clearInterval(timer)
  }, [moving])
}

/** The words of this feature, with the clock of whoever looks at them. It moves twice a minute. */
export function useWords(): Words {
  const { t, i18n } = useTranslation('schedule'), s = useMemo(() => withOne(t), [t]), { t: p } = useTranslation('specPanel'), { t: inbox } = useTranslation('inbox'), now = useNow(30_000), language = i18n.language
  return useMemo(() => {
    const clock: Clock = { s, language, tag: tagFor(language), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, now }
    return { s, p, inbox, clock, language }
  }, [s, p, inbox, language, now])
}
