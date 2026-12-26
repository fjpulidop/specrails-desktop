import { PackageOpen } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useAgentChat } from '../context/AgentChatContext'

/** Over any mission, started or not, while this computer has no AI provider to talk to. */
export function NoProviderNotice() {
  const { t } = useTranslation('agent')
  const { providersReady } = useAgentChat()
  if (providersReady !== false) return null
  return (
    <div data-testid="no-provider-notice" className="flex items-start gap-2 border-b border-border/50 bg-accent-warning/10 px-3 py-2 text-xs text-foreground">
      <PackageOpen className="mt-0.5 h-4 w-4 shrink-0 text-accent-warning" />
      <div className="flex-1">
        <p className="font-medium">{t('noProvider.title')}</p>
        <p className="mt-0.5 text-muted-foreground">{t('noProvider.body')}</p>
      </div>
    </div>
  )
}
