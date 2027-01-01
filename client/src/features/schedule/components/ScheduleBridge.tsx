import { useQuitNote } from '../hooks/useQuitNote'
import { useScheduleConnection } from '../hooks/useSchedule'

/** Keeps what is scheduled current, once per window: the page, the row of the left column and every mark read the same answer. And leaves ready what is said of it before quitting. */
export function ScheduleBridge() {
  useScheduleConnection()
  useQuitNote()
  return null
}
