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
    <div className="my-1 flex flex-col gap-2 rounded-card border border-border/60 bg-card px-3.5 py-3 shadow-1" aria-busy={busy}>
      <h3 className="m-0 text-label font-semibold text-foreground">{t('specDraft.followup', { id: ticketId })}</h3>
      {error && <p role="alert" className="text-label text-destructive">{t('specDraft.followupError')}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" data-agent-interactive disabled={busy} onClick={onAssign}>{t('specDraft.assign')}</Button>
        <Button type="button" size="sm" variant="ghost" data-agent-interactive disabled={busy} onClick={onDiscard}>{t('specDraft.discard')}</Button>
      </div>
    </div>
  )
}
