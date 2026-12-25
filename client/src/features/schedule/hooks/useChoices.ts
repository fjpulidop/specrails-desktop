import { useCallback, useEffect, useState } from 'react'
import { useDesktopMessage } from '../../../hooks/useDesktopMessage'
import { scheduleApi } from '../lib/schedule-api'
import type { Choices } from '../lib/view'

/** What can be given an hour, read each time the dialog opens, and again while it is open if the schedule changes elsewhere. */
export function useChoices(isOpen: boolean): { choices: Choices | null; hasFailed: boolean; retry: () => void } {
  const [choices, setChoices] = useState<Choices | null>(null), [hasFailed, setFailed] = useState(false)
  const read = useCallback(() => { setFailed(false); void scheduleApi.choices().then(setChoices, () => setFailed(true)) }, [])
  useEffect(() => { if (isOpen) read(); else setChoices(null) }, [isOpen, read])
  useDesktopMessage('desktop.schedule', () => { if (isOpen) read() })
  return { choices, hasFailed, retry: read }
}
