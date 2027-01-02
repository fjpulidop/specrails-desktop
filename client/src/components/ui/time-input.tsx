import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../lib/utils'

/**
 * The app's single field for an hour, twin of `DateInput`: a native `<input type="time">` (typed, stepped with the arrows,
 * read by screen readers in its parts) in the shared control skin. It shows the hour as the computer writes it
 * (23:30 or 11:30 PM); its value is always `HH:MM`.
 */
export const TimeInput = React.forwardRef<HTMLInputElement, Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'>>(({ className, ...props }, ref) => {
  const { i18n } = useTranslation()
  return (
    <input ref={ref} type="time" lang={i18n.language}
      className={cn('num h-7 min-w-16 rounded-control border border-input bg-background px-3 text-xs text-foreground [color-scheme:inherit] [&::-webkit-calendar-picker-indicator]:hidden aria-invalid:border-destructive',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50', className)}
      {...props} />
  )
})
TimeInput.displayName = 'TimeInput'
