import { Workflow } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../../components/ui/button'

export type SpecFollowupDecision = 'assigned' | 'dismissed'

interface Props {
  ticketId: number
  busy: boolean
  error: boolean
  onAssign: () => void
  onDiscard: () => void
}

export function AgentSpecCreatedCard({ ticketId, busy, error, onAssign, onDiscard }: Props) {
  const { t } = useTranslation('agent')

  return (
    <div className="my-1 ms-auto flex w-fit max-w-full flex-col gap-2 rounded-card border border-accent-primary/25 bg-card px-3 py-2 shadow-1" aria-busy={busy}>
      <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-2">
        <h3 className="m-0 flex min-w-0 items-center gap-2 text-label font-semibold text-foreground">
          <span className="flex size-7 shrink-0 items-center justify-center rounded-control bg-accent-primary/10 text-accent-primary">
            <Workflow className="size-3.5" aria-hidden />
          </span>
          <span className="min-w-0 [overflow-wrap:anywhere]">{t('specDraft.followup', { id: ticketId })}</span>
        </h3>
        <div className="flex flex-wrap justify-end gap-1.5">
          <Button type="button" size="sm" data-agent-interactive disabled={busy} onClick={onAssign}>{t('specDraft.assign')}</Button>
          <Button type="button" size="sm" variant="ghost" data-agent-interactive disabled={busy} onClick={onDiscard}>{t('specDraft.discard')}</Button>
        </div>
      </div>
      {error && <p role="alert" className="text-end text-label text-destructive">{t('specDraft.followupError')}</p>}
    </div>
  )
}
