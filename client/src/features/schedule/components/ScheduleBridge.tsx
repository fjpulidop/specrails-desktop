import { useQuitNote } from '../hooks/useQuitNote'
import { useScheduleConnection } from '../hooks/useSchedule'
import { useTellings } from '../hooks/useTellings'

/** Keeps what is scheduled current, once per window: the page, the row of the left column and every mark read the same answer. Tells what is to be told of it, and leaves ready what is said before quitting. */
export function ScheduleBridge() {
  useScheduleConnection()
  useTellings()
  useQuitNote()
  return null
}
