import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { RailTrack } from '../../../components/brand/RailTrack'
import { notifyError } from '../../../lib/notify-error'
import type { MissionFenceCardProps } from '../../missions/context/MissionExtensionsContext'
import { patchAgentMessageIntent } from '../../missions/lib/agent-api'
import { intentFor, recordLocalIntent, useLocalIntents } from '../../missions/lib/message-intents'
import { useWords } from '../hooks/useSchedule'
import { schedulePlanApi, type PlanPreview } from '../lib/schedule-api'
import { scheduleStore } from '../lib/schedule-store'
import { ScheduleDialog } from './ScheduleDialog'
import { PlanDecided, SchedulePlanCard } from './SchedulePlanCard'

const KIND = 'schedule-plan'
/** The ```schedule-plan block of an answer. What was decided stays on the message, on every screen. */
export function ScheduleFenceCard({ index, messageId, conversationId, intents, isStreaming, elsewhere }: MissionFenceCardProps) {
  const { s } = useWords(), { t } = useTranslation('agent'), local = useLocalIntents(), decided = messageId ? intentFor(local, messageId, intents, index, KIND) : null
  const [plan, setPlan] = useState<PlanPreview | null>(), [isChanging, setChanging] = useState(false), status = decided?.status
  const read = useCallback(() => { if (messageId && conversationId && !status) void schedulePlanApi.preview(conversationId, messageId, index).then(setPlan, () => setPlan(null)) }, [conversationId, messageId, index, status])
  useEffect(read, [read])
  if (!messageId || !conversationId) return null
  if (decided) return <PlanDecided startsAt={status === 'accepted' ? String(decided.config?.startsAt ?? decided.at) : null} />
  if (elsewhere) return <p className="my-1 text-label font-normal text-muted-foreground">{t('workspacePlan.elsewhere')}</p>
  if (plan === undefined) return <div className="my-2 flex h-24 max-w-[36rem] items-center justify-center rounded-card border border-border"><RailTrack running className="w-16" aria-label={s('loading')} /></div>
  if (!plan) return <p className="my-1 text-label font-normal text-muted-foreground">{s('proposal.unreadable')}</p>
  const { outcome } = plan
  const said = (accepted: { groupId?: string; startsAt: string } | null): void => recordLocalIntent(messageId, { kind: KIND, proposalIndex: index, status: accepted ? 'accepted' : 'dismissed', at: new Date().toISOString(), ...(accepted ? { config: accepted } : {}) })
  // «Programar» is written down by the server when it has done it. The other two are written down from here, as in every card. What goes with a list at work begins now, and not at the hour of that list.
  const decide = (chosen: { groupId: string; startsAt: string } | null): void => { const accepted = chosen && { ...chosen, startsAt: [chosen.startsAt, new Date().toISOString()].sort()[1]! }; said(accepted); void patchAgentMessageIntent(conversationId, messageId, { kind: KIND, proposalIndex: index, status: accepted ? 'accepted' : 'dismissed', ...(accepted ? { config: accepted } : {}) }) }
  return <>
    <SchedulePlanCard plan={plan} isBusy={isStreaming} onDismiss={() => decide(null)} onChange={() => setChanging(true)}
      onAccept={() => schedulePlanApi.apply(conversationId, messageId, index, outcome.seen).then((applied) => { said(applied); void scheduleStore.refresh() }, (error: { code?: string }) => { notifyError(s(error.code === 'changed' ? 'error.changed' : 'error.save')); read() })} />
    <ScheduleDialog purpose={isChanging ? { kind: 'new', chosen: outcome.goes.map(({ projectId, what }) => ({ projectId, what })), plan: outcome } : null} onClose={() => setChanging(false)} onDone={({ groupId, startsAt }) => decide({ groupId, startsAt })} />
  </>
}
