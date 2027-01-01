import { useContext, useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { useDesktopMessage } from '../../../hooks/useDesktopMessage'
import { useNow } from '../../../hooks/useNow'
import { SharedWebSocketContext } from '../../../hooks/useSharedWebSocket'
import type { Words } from '../lib/said'
import { HERE, type SchedulePlace } from '../lib/places'
import type { ScheduleState } from '../lib/schedule-store'
import { isAtWork } from '../lib/view'
import { withOne } from '../lib/words'
import { tagFor, type Clock } from '../lib/when'
import { usePlace } from './usePlace'

/** How often it is read again while something works: time, spend and steps move without a frame. */
const REFRESH_MS = 15_000

/** Only a part, for what is always on screen: it is drawn again when that part changes. It answers a word, a number or an object of the view itself. `of`: the computer, when it is not the one of the page. */
export function useSchedule(): ScheduleState
export function useSchedule<Part>(read: (state: ScheduleState) => Part, of?: SchedulePlace): Part
export function useSchedule<Part>(read?: (state: ScheduleState) => Part, of?: SchedulePlace): ScheduleState | Part {
  const { store } = usePlace(of), get = (): ScheduleState | Part => (read ? read(store.get()) : store.get())
  return useSyncExternalStore(store.subscribe, get, get)
}
/** Something works in it: its time, its spend and its steps move. */
export const isMoving = ({ view }: ScheduleState): boolean => !!view && [...view.groups.flatMap(({ items }) => items), ...view.byHand].some(({ specs }) => specs.some(isAtWork))

/** Reads the one of this computer and keeps it current: once per window, from the row of the left column. */
export function useScheduleConnection(): void {
  useEffect(() => { void HERE.store.refresh() }, [])
  useDesktopMessage('desktop.schedule', () => { void HERE.store.refresh() })
  const status = useContext(SharedWebSocketContext)?.connectionStatus, wasDown = useRef(false)
  useEffect(() => {
    if (status === undefined) return
    if (status !== 'connected') { wasDown.current = true; return }
    if (wasDown.current) { wasDown.current = false; void HERE.store.refresh() }
  }, [status])
  const moving = useSchedule(isMoving, HERE)
  useEffect(() => {
    if (!moving) return
    const timer = window.setInterval(() => { if (document.visibilityState !== 'hidden') void HERE.store.refresh() }, REFRESH_MS)
    return () => window.clearInterval(timer)
  }, [moving])
}

/** The words of this feature, with the clock of whoever looks at them. It moves twice a minute. Of another computer, what would say «this computer» says its name. */
export function useWords(of?: SchedulePlace): Words {
  const name = usePlace(of).computer?.name, { t, i18n } = useTranslation('schedule'), s = useMemo(() => withOne(t, name), [t, name]), { t: p } = useTranslation('specPanel'), { t: inbox } = useTranslation('inbox'), now = useNow(30_000), language = i18n.language
  return useMemo(() => {
    const clock: Clock = { s, language, tag: tagFor(language), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, now }
    return { s, p, inbox, clock, language }
  }, [s, p, inbox, language, now])
}
