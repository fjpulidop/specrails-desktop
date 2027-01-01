import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { RailTrack } from '../../../components/brand/RailTrack'
import { LoadError } from '../../../components/ui/load-error'
import { notifyError } from '../../../lib/notify-error'
import type { MissionFenceCardProps } from '../../missions/context/MissionExtensionsContext'
import { patchAgentMessageIntent } from '../../missions/lib/agent-api'
import { intentFor, recordLocalIntent, useLocalIntents } from '../../missions/lib/message-intents'
import { PlaceProvider, usePlace } from '../hooks/usePlace'
import { useWords } from '../hooks/useSchedule'
import { HERE, placeOf, type SchedulePlace } from '../lib/places'
import { NO_ANSWER, refusalKey, schedulePlanApi, type PlanAccepted, type PlanPreview, type PlanRefusal } from '../lib/schedule-api'
import { ScheduleDialog } from './ScheduleDialog'
import { PlanDecided, SchedulePlanCard } from './SchedulePlanCard'

const KIND = 'schedule-plan', QUIET = 'my-1 text-label font-normal text-muted-foreground'
const placeIn = (computer: unknown): SchedulePlace => { const { id, name } = (computer ?? {}) as { id?: unknown; name?: unknown }; return typeof id === 'string' && typeof name === 'string' ? placeOf({ id, name }) : HERE }
/** It is asked of another computer: that takes some seconds, and it may not answer. */
type Asked = PlanPreview | PlanRefusal
/** The ```schedule-plan block of an answer. What was decided stays on the message, on every screen. */
export function ScheduleFenceCard({ index, messageId, conversationId, intents, isStreaming, elsewhere, payload }: MissionFenceCardProps) {
  const local = useLocalIntents(), decided = messageId ? intentFor(local, messageId, intents, index, KIND) : null, { t } = useTranslation('agent')
  const [asked, setAsked] = useState<Asked>(), status = decided?.status
  const read = useCallback(() => { if (messageId && conversationId && !status) void schedulePlanApi.preview(conversationId, messageId, index).then(setAsked, ({ code, computer }: PlanRefusal) => setAsked({ code, computer })) }, [conversationId, messageId, index, status])
  useEffect(read, [read])
  if (!messageId || !conversationId) return null
  if (decided) return <PlaceProvider place={placeIn(status === 'accepted' ? decided.config?.computer : null)}><PlanDecided startsAt={status === 'accepted' ? String(decided.config?.startsAt ?? decided.at) : null} /></PlaceProvider>
  if (elsewhere) return <p className={QUIET}>{t('workspacePlan.elsewhere')}</p>
  return <PlaceProvider place={placeIn(asked?.computer)}>{!asked ? <Asking name={(payload as { computer?: unknown } | null)?.computer} /> : 'outcome' in asked
    ? <Proposed plan={asked} index={index} messageId={messageId} conversationId={conversationId} isStreaming={isStreaming} onAgain={read} />
    : <NotAsked why={asked.code} onRetry={() => { setAsked(undefined); read() }} />}</PlaceProvider>
}

function Asking({ name }: { name: unknown }) {
  const { s } = useWords(), isThere = typeof name === 'string' && !!name.trim()
  return <div className="my-2 flex h-24 max-w-[36rem] flex-col items-center justify-center gap-2 rounded-card border border-border"><RailTrack running className="w-16" aria-label={s('loading')} />{isThere && <p className="max-w-full truncate px-3 text-label font-normal text-muted-foreground">{s('there.asking', { computer: name })}</p>}</div>
}
function NotAsked({ why, onRetry }: { why?: string; onRetry: () => void }) {
  const { s } = useWords(), said = NO_ANSWER[why as keyof typeof NO_ANSWER]
  return said ? <LoadError className="my-2 max-w-[36rem]" message={s(said)} onRetry={onRetry} /> : <p className={QUIET}>{s('proposal.unreadable')}</p>
}

function Proposed({ plan, index, messageId, conversationId, isStreaming, onAgain }: { plan: PlanPreview; index: number; messageId: string; conversationId: string; isStreaming: boolean; onAgain: () => void }) {
  const place = usePlace(), { s } = useWords(), [isChanging, setChanging] = useState(false), { outcome } = plan
  const said = (accepted: PlanAccepted | null): void => recordLocalIntent(messageId, { kind: KIND, proposalIndex: index, status: accepted ? 'accepted' : 'dismissed', at: new Date().toISOString(), ...(accepted ? { config: { ...accepted } } : {}) })
  // «Programar» is written down by the server when it has done it. The other two are written down from here, as in every card. What goes with a list at work begins now, and not at the hour of that list.
  const decide = (chosen: PlanAccepted | null): void => {
    const accepted = chosen && { ...chosen, startsAt: [chosen.startsAt, new Date().toISOString()].sort()[1]! }
    said(accepted); void patchAgentMessageIntent(conversationId, messageId, { kind: KIND, proposalIndex: index, status: accepted ? 'accepted' : 'dismissed', ...(accepted ? { config: { ...accepted } } : {}) })
  }
  const accept = (): Promise<void> => schedulePlanApi.apply(conversationId, messageId, index, outcome.seen)
    .then((applied) => { said(applied); void place.store.refresh() }, (error: PlanRefusal) => { notifyError(s(refusalKey(error, 'error.save'))); onAgain() })
  return <>
    <SchedulePlanCard plan={plan} isBusy={isStreaming} onDismiss={() => decide(null)} onChange={() => setChanging(true)} onAccept={accept} />
    <ScheduleDialog purpose={isChanging ? { kind: 'new', chosen: outcome.goes.map(({ projectId, what }) => ({ projectId, what })), plan: outcome } : null} place={place} onClose={() => setChanging(false)}
      onDone={({ groupId, startsAt }, { computer }) => decide({ groupId, startsAt, ...(computer ? { computer } : {}) })} />
  </>
}
