import { invoke } from '@tauri-apps/api/core'
import { useEffect } from 'react'
import { isTauriRuntime } from '../../../hooks/useDesktopUpdateNotifier'
import type { Words } from '../lib/said'
import type { GroupView, ScheduleView } from '../lib/view'
import { when } from '../lib/when'
import { useSchedule, useWords } from './useSchedule'

const DAY = 86_400_000
/** The same number as the page: what waits, what is ready, and what lacks something. */
const toStart = ({ counts }: GroupView): number => counts.needsYou + counts.ready + counts.waiting
/** What would not start if somebody quit Specrails now: of the lists at work, or of the next one if it starts within a day. Empty: nothing. */
export function quitWords(view: ScheduleView | null, { s, clock }: Pick<Words, 's' | 'clock'>): string {
  const left = (view?.groups ?? []).filter(({ moment }) => moment === 'working').reduce((sum, group) => sum + toStart(group), 0)
  if (left) return s('quit.left', { count: left })
  const next = view?.groups.find(({ moment }) => moment === 'ahead'), at = next ? Date.parse(next.startsAt) : 0
  return next && at - clock.now < DAY ? s('quit.scheduled', { count: toStart(next), when: when(clock, at, 'for') }) : ''
}

/** The host asks before quitting (`ask_to_quit`), also with the window hidden: what it says of the schedule is left ready for it, in the person's language. An older host, or a browser, does not take it. */
export function useQuitNote(): void {
  const words = useWords(), text = useSchedule(({ view }) => quitWords(view, words)), title = words.s('quit.title')
  useEffect(() => { if (isTauriRuntime()) void invoke('set_quit_note', { title, text }).catch(() => undefined) }, [title, text])
}
