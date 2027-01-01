import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import type { SchedulePlace } from '../lib/places'
import { chosenPlace, usePlace } from './usePlace'

/** Says that something has an hour, with the way to see it from any other place: in the page of the computer it is on. */
export function useScheduledToast(of?: SchedulePlace): (text: string, description?: string) => void {
  const { t: s } = useTranslation('schedule'), navigate = useNavigate(), isOnPage = useLocation().pathname === '/schedule', id = usePlace(of).computer?.id ?? null
  return useCallback((text, description) => {
    const see = (): void => { chosenPlace.choose(id); void navigate('/schedule') }
    toast.success(text, { description, ...(isOnPage && chosenPlace.get() === id ? {} : { action: { label: s('toast.see'), onClick: see } }) })
  }, [s, navigate, isOnPage, id])
}
