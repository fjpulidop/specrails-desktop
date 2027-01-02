import { useCallback, useEffect, useRef, useState } from 'react'
import { useDesktopMessage } from '../../../hooks/useDesktopMessage'
import type { SchedulePlace } from '../lib/places'
import type { Choices } from '../lib/view'
import { usePlace } from './usePlace'

interface Read { of: SchedulePlace; choices: Choices | null; hasFailed: boolean; why?: string }
/** What can be given an hour, read each time the dialog opens, and again while it is open if the schedule changes elsewhere. Nothing of a computer is shown as if it were of another. */
export function useChoices(isOpen: boolean): { choices: Choices | null; hasFailed: boolean; /** Of another computer: the code of why. */ why?: string; retry: () => void } {
  const place = usePlace(), [state, setState] = useState<Read>({ of: place, choices: null, hasFailed: false }), now = useRef(place)
  now.current = place
  const read = useCallback(() => {
    setState((before) => ({ of: place, choices: before.of === place ? before.choices : null, hasFailed: false }))
    const end = (next: Partial<Read>): void => { if (now.current === place) setState((before) => ({ ...before, ...next })) }
    void place.api.choices().then((choices) => end({ choices }), (error: { code?: string }) => end({ hasFailed: true, why: error.code }))
  }, [place])
  useEffect(() => { if (isOpen) read(); else setState({ of: place, choices: null, hasFailed: false }) }, [isOpen, read, place])
  useDesktopMessage('desktop.schedule', () => { if (isOpen && !place.computer) read() })
  const { choices, hasFailed, why } = state.of === place ? state : { choices: null, hasFailed: false, why: undefined }
  return { choices, hasFailed, why, retry: read }
}
