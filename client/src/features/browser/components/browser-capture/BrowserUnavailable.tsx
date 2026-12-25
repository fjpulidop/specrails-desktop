import { AlertTriangle } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../../../components/ui/button'

/** In the place of the page, when its browser cannot be used: what happened, what the person can do, and another try. */
export function BrowserUnavailable({ message, onRetry }: { message: string | null; onRetry: () => void }) {
  const { t } = useTranslation('browser')
  return (
    <div className="flex flex-col items-center gap-2 text-center max-w-md px-6">
      <AlertTriangle className="w-8 h-8 text-accent-warning" aria-hidden />
      <p className="text-sm text-foreground">{message ?? t('modal.error.unavailable')}</p>
      <p className="text-xs text-muted-foreground">{t('modal.error.help')}</p>
      <Button type="button" size="sm" variant="secondary" className="mt-1" onClick={onRetry}>{t('common:actions.retry')}</Button>
    </div>
  )
}
