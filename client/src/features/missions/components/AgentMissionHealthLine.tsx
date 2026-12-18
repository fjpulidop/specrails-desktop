// ─── Delivery and autonomy events in the history ───────────────────────────────
// Server-authored rows that say, in one quiet line, that something happened on
// its own: the delivery supervisor healed the mission (a message that waited
// behind background work, a turn that looked stuck), or an autonomous mission
// continued after its session reached a limit (or hit its daily cap). They only
// exist when something actually happened; the line expands to say why.

import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleSlash, PauseCircle, RotateCw, Wifi, WifiOff, Wrench } from 'lucide-react'
import { AgentRunEventLine } from './AgentRunEventLine'

const HEAL_ACTIONS = ['released-input', 'settled-turn', 'released-stranded', 'delivered-queue'] as const
type HealAction = typeof HEAL_ACTIONS[number]

export interface MissionHealedRow {
  kind: 'mission-healed'
  action: HealAction
  at: string | null
}

export interface MissionAutoContinueRow {
  kind: 'mission-auto-continue'
  status: 'continued' | 'capped'
  reason: 'limit' | 'stalled' | null
  attempt: number | null
  max: number | null
  at: string | null
}

/** The mission waited for its provider's network and that wait ended (the `lost` row is a card). */
export interface MissionNetworkRow {
  kind: 'mission-network-wait'
  status: 'resumed' | 'expired' | 'cancelled'
  /** resumed: `network` (it came back) or `person`; cancelled: `person` or `stop`. */
  by: string | null
  minutes: number | null
  at: string | null
}

export type MissionHealthRow = MissionHealedRow | MissionAutoContinueRow | MissionNetworkRow

const int = (value: unknown): number | null => typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null
const str = (value: unknown): string | null => typeof value === 'string' && value ? value : null

/** Parse a system row; null when it is not a delivery/autonomy event. */
export function parseMissionHealthRow(content: string): MissionHealthRow | null {
  if (!content.startsWith('{')) return null
  let o: Record<string, unknown>
  try { o = JSON.parse(content) as Record<string, unknown> } catch { return null }
  if (!o || typeof o !== 'object') return null
  if (o.kind === 'mission-healed') {
    if (typeof o.action !== 'string' || !(HEAL_ACTIONS as readonly string[]).includes(o.action)) return null
    return { kind: 'mission-healed', action: o.action as HealAction, at: str(o.at) }
  }
  if (o.kind === 'mission-network-wait') {
    if (o.status !== 'resumed' && o.status !== 'expired' && o.status !== 'cancelled') return null
    return { kind: 'mission-network-wait', status: o.status, by: str(o.by), minutes: int(o.minutes), at: str(o.at) }
  }
  if (o.kind === 'mission-auto-continue') {
    if (o.status !== 'continued' && o.status !== 'capped') return null
    return {
      kind: 'mission-auto-continue',
      status: o.status,
      reason: o.reason === 'limit' || o.reason === 'stalled' ? o.reason : null,
      attempt: int(o.attempt),
      max: int(o.max),
      at: str(o.at),
    }
  }
  return null
}

export function AgentMissionHealthLine({ row }: { row: MissionHealthRow }) {
  const { t } = useTranslation('agent')
  const [open, setOpen] = useState(false)
  if (row.kind === 'mission-network-wait') return <MissionNetworkLine row={row} />
  const healed = row.kind === 'mission-healed'
  const label = healed
    ? t(`missionHealth.healed.${row.action}`)
    : row.status === 'continued'
      ? (row.attempt !== null && row.max !== null ? t('missionHealth.continued', { attempt: row.attempt, max: row.max }) : t('missionHealth.continuedPlain'))
      : t('missionHealth.capped', { max: row.max ?? 0 })
  const why = healed
    ? t(`missionHealth.healedWhy.${row.action}`)
    : row.status === 'continued'
      ? t(`missionHealth.reason.${row.reason ?? 'limit'}`)
      : t('missionHealth.cappedWhy')
  return (
    <div data-testid="agent-mission-health" data-kind={row.kind} className="my-0.5">
      <AgentRunEventLine
        icon={healed ? Wrench : row.status === 'continued' ? RotateCw : PauseCircle}
        tone="neutral"
        testId="agent-mission-health-line"
        attributes={{ 'data-event': healed ? row.action : row.status }}
        onActivate={() => setOpen((value) => !value)}
        expanded={open}
        actionLabel={open ? t('missionHealth.hide') : t('missionHealth.show')}
      >
        {label}
      </AgentRunEventLine>
      {open && <p data-testid="agent-mission-health-detail" className="px-8 pb-1 text-caption text-muted-foreground">{why}</p>}
    </div>
  )
}

function MissionNetworkLine({ row }: { row: MissionNetworkRow }) {
  const { t } = useTranslation('agent')
  const [open, setOpen] = useState(false)
  const label = row.status === 'resumed'
    ? t(row.by === 'person' ? 'missionHealth.network.resumedByPerson' : 'missionHealth.network.resumed')
    : row.status === 'expired'
      ? t('missionHealth.network.expired', { minutes: row.minutes ?? 30 })
      : t(row.by === 'stop' ? 'missionHealth.network.stopped' : 'missionHealth.network.cancelled')
  const why = t(`missionHealth.network.why.${row.status}`)
  return (
    <div data-testid="agent-mission-health" data-kind={row.kind} className="my-0.5">
      <AgentRunEventLine
        icon={row.status === 'resumed' ? Wifi : row.status === 'expired' ? WifiOff : CircleSlash}
        tone="neutral"
        testId="agent-mission-health-line"
        attributes={{ 'data-event': `network-${row.status}` }}
        onActivate={() => setOpen((value) => !value)}
        expanded={open}
        actionLabel={open ? t('missionHealth.hide') : t('missionHealth.show')}
      >
        {label}
      </AgentRunEventLine>
      {open && <p data-testid="agent-mission-health-detail" className="px-8 pb-1 text-caption text-muted-foreground">{why}</p>}
    </div>
  )
}
