import { useTranslation } from 'react-i18next'
import { MessageSquare } from 'lucide-react'
import { Button } from '../../../../components/ui/button'
import { openConversation } from '../spec-panel/spec-conversation'

/** An Intent, or a plan (`id`: none), as the mission it left shows it: another one took it up, so here there is only where it went. */
export function WentOn({ id, title, mission }: { id?: number; title: string; mission: string }) {
  const { t } = useTranslation('specPanel')
  return (
    <div className="flex min-w-0 flex-col items-start gap-2 px-0.5" data-testid="spec-went-on" data-spec-id={id}>
      <div className="flex min-w-0 max-w-full items-baseline gap-1.5">
        {id !== undefined && <span className="num shrink-0 font-mono text-caption text-muted-foreground">#{id}</span>}
        <h2 className="min-w-0 break-words text-strong text-foreground">{title || t('untitled')}</h2>
      </div>
      <p className="max-w-[90ch] text-body text-muted-foreground">{t(id === undefined ? 'card.planWentOn' : 'card.wentOn')}</p>
      <Button type="button" variant="outline" size="sm" data-testid="spec-went-on-open" onClick={() => openConversation(mission)}><MessageSquare className="mr-1.5 h-3.5 w-3.5" aria-hidden />{t('actions.openMission')}</Button>
    </div>
  )
}
