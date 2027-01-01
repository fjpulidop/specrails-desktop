// ─── Delivery and autonomy events in the history ───────────────────────────────
// Server-authored rows that say, in one quiet line, that something happened on
// its own: the delivery supervisor healed the mission (a message that waited
// behind background work, a turn that looked stuck), an autonomous mission
// continued after its session reached a limit (or hit its daily cap), or a Spec
// that is built alone waits for what its agent needs. They only exist when
// something actually happened; the line expands to say why.

import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleSlash, PauseCircle, RotateCw, Wifi, WifiOff, Wrench, type LucideIcon } from 'lucide-react'
import { logLine, saidUnder } from '../../specs/components/spec-panel/spec-words'
import type { RailLogLine } from '../../specs/lib/spec-record'
import { AgentRunEventLine } from './AgentRunEventLine'

const HEAL_ACTIONS = ['released-input', 'settled-turn', 'released-stranded', 'delivered-queue'] as const
type HealAction = typeof HEAL_ACTIONS[number]

interface MissionHealedRow {
  kind: 'mission-healed'
  action: HealAction
  at: string | null
}

interface MissionAutoContinueRow {
  kind: 'mission-auto-continue'
  status: 'continued' | 'capped'
  reason: 'limit' | 'stalled' | null
  attempt: number | null
  max: number | null
  at: string | null
}

/** The mission waited for its provider's network and that wait ended (the `lost` row is a card). */
interface MissionNetworkRow {
  kind: 'mission-network-wait'
  status: 'resumed' | 'expired' | 'cancelled'
  /** resumed: `network` (it came back) or `person`; cancelled: `person` or `stop`. */
  by: string | null
  minutes: number | null
  at: string | null
}

const WAITS = ['waiting-quota', 'waiting-network', 'waiting-provider', 'waiting-signin', 'waiting-engine', 'waiting-delivery', 'waiting-limit'] as const satisfies ReadonlyArray<RailLogLine['code']>

/** What the Spec that is built alone in this mission waits for. One row for each wait: the server writes it again when what it waits for changes, and when it is over. */
interface RailWaitRow {
  kind: 'rail-wait'
  code: typeof WAITS[number]
  /** What was said when it was not there. */
  detail?: string
  isOver: boolean
}

type MissionHealthRow = MissionHealedRow | MissionAutoContinueRow | MissionNetworkRow | RailWaitRow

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
  if (o.kind === 'rail-wait') {
    const code = WAITS.find((wait) => wait === o.code), detail = str(o.said)
    return code ? { kind: 'rail-wait', code, ...(detail ? { detail } : {}), isOver: o.isOver === true } : null
  }
  return null
}

/** One event, which says why when it is opened, if there is anything to say. */
function HealthLine({ kind, event, icon, why, children }: { kind: MissionHealthRow['kind']; event: string; icon: LucideIcon; why: readonly string[]; children: ReactNode }) {
  const { t } = useTranslation('agent')
  const [open, setOpen] = useState(false)
  return (
    <div data-testid="agent-mission-health" data-kind={kind} className="my-0.5">
      <AgentRunEventLine
        icon={icon}
        testId="agent-mission-health-line"
        attributes={{ 'data-event': event }}
        {...(why.length > 0 ? { onActivate: () => setOpen((value) => !value), expanded: open, actionLabel: t(open ? 'missionHealth.hide' : 'missionHealth.show') } : {})}
      >
        {children}
      </AgentRunEventLine>
      {open && why.length > 0 && <div data-testid="agent-mission-health-detail" className="space-y-1 break-words px-8 pb-1 text-caption text-muted-foreground">{why.map((line) => <p key={line}>{line}</p>)}</div>}
    </div>
  )
}

export function AgentMissionHealthLine({ row }: { row: MissionHealthRow }) {
  const { t } = useTranslation('agent')
  switch (row.kind) {
    case 'mission-healed':
      return <HealthLine kind={row.kind} event={row.action} icon={Wrench} why={[t(`missionHealth.healedWhy.${row.action}`)]}>{t(`missionHealth.healed.${row.action}`)}</HealthLine>
    case 'mission-auto-continue': return row.status === 'capped'
      ? <HealthLine kind={row.kind} event={row.status} icon={PauseCircle} why={[t('missionHealth.cappedWhy')]}>{t('missionHealth.capped', { max: row.max ?? 0 })}</HealthLine>
      : <HealthLine kind={row.kind} event={row.status} icon={RotateCw} why={[t(`missionHealth.reason.${row.reason ?? 'limit'}`)]}>
          {row.attempt !== null && row.max !== null ? t('missionHealth.continued', { attempt: row.attempt, max: row.max }) : t('missionHealth.continuedPlain')}
        </HealthLine>
    case 'mission-network-wait':
      return (
        <HealthLine kind={row.kind} event={`network-${row.status}`} icon={row.status === 'resumed' ? Wifi : row.status === 'expired' ? WifiOff : CircleSlash} why={[t(`missionHealth.network.why.${row.status}`)]}>
          {row.status === 'resumed'
            ? t(row.by === 'person' ? 'missionHealth.network.resumedByPerson' : 'missionHealth.network.resumed')
            : row.status === 'expired'
              ? t('missionHealth.network.expired', { minutes: row.minutes ?? 30 })
              : t(row.by === 'stop' ? 'missionHealth.network.stopped' : 'missionHealth.network.cancelled')}
        </HealthLine>
      )
    case 'rail-wait': return <RailWaitLine row={row} />
  }
}

/** Once it is over it says no more than that: it is also over when the Spec stops, or when what was finished goes out. */
function RailWaitLine({ row }: { row: RailWaitRow }) {
  const { t } = useTranslation('specPanel')
  const what = logLine(t, row), why = [row.isOver ? what : undefined, saidUnder(row)].filter((line) => line !== undefined)
  return <HealthLine kind={row.kind} event={row.code} icon={row.isOver ? RotateCw : PauseCircle} why={why}>{row.isOver ? t('agent:missionHealth.waitOver') : what}</HealthLine>
}
