import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'

/** Says that something has an hour, with the way to see it from any other place. */
export function useScheduledToast(): (text: string, description?: string) => void {
  const { t: s } = useTranslation('schedule'), navigate = useNavigate(), isHere = useLocation().pathname === '/schedule'
  return useCallback((text, description) => { toast.success(text, { description, ...(isHere ? {} : { action: { label: s('toast.see'), onClick: () => navigate('/schedule') } }) }) }, [s, navigate, isHere])
}
