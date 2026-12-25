// What a rail waits for comes back by itself, and it is tried now and then: when the next try is,
// and the way to have it tried now. Its row in Rails, its row in a chain and its panel say it the same way.

import { useTranslation } from 'react-i18next'
import { Button } from '../../../../components/ui/button'
import { useNow } from '../../../../hooks/useNow'
import { shortTime } from '../../../../lib/relative-time'
import { cn } from '../../../../lib/utils'
import { useRetry } from '../../hooks/useRetry'
import { specRetries } from '../../lib/spec-retries'
import type { SpecWait } from '../../lib/spec-record'
import { useSpecAction } from './spec-actions'

export function RailWait({ projectId, specId, wait, className }: { projectId: string; specId: number; wait: SpecWait; className?: string }) {
  const { t } = useTranslation(['specPanel', 'inbox', 'jira'])
  const { isTrying, askedAt } = useRetry(projectId, specId, wait.since), { run } = useSpecAction()
  // Once its hour comes a try may last minutes, and there is no other hour until it ends.
  const next = Date.parse(wait.next ?? '') > useNow(5_000, !!wait.next) ? wait.next : undefined
  return (
    <p className={cn('num flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-caption text-muted-foreground', className)} data-testid="spec-rail-wait">
      {isTrying ? <span role="status">{t('jira:outbox.retrying')}</span> : <>
        {askedAt !== null && <span>{t('inbox:engine.lastTry', { time: shortTime(askedAt) })}</span>}
        {next && <span>{t('specPanel:standing.nextTry', { time: shortTime(next) })}</span>}
        <Button type="button" variant="outline" size="sm" className="h-6 text-caption text-foreground" data-testid="spec-rail-retry" onClick={() => void run('retry', () => specRetries.ask(projectId, specId))}>{t('inbox:actions.retry')}</Button>
      </>}
    </p>
  )
}
