import { useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, ChevronDown, Laptop, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { ConfirmDialog } from '../../../components/ui/confirm-dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '../../../components/ui/dropdown-menu'
import { notifyError } from '../../../lib/notify-error'
import { cn } from '../../../lib/utils'
import { useCloud } from '../hooks/useCloud'
import { useCloudAction } from '../hooks/useCloudAction'
import { cloudApi } from '../lib/cloud-api'
import { askable, orderStateWords, orderWhyWords, type WhyNotAsked } from '../lib/order-words'
import type { SentThere } from '../lib/types'

/** Another computer of the person, and why a mission of this project cannot be on it, when it cannot. */
export interface MissionPlaceChoice { id: string; name: string; why: WhyNotAsked | null }

/** The other computers where a mission of a project could be. None: there is nothing to choose. */
export function useMissionComputers(projectId: string | null): MissionPlaceChoice[] {
  const computers = useCloud((cloud) => cloud.computers), projects = useCloud((cloud) => cloud.projects), orders = useCloud((cloud) => cloud.orders), isIn = useCloud((cloud) => cloud.session === 'in')
  const { t } = useTranslation('cloudProfiles')
  return useMemo(() => !isIn ? [] : computers.flatMap(({ id }) => {
    const found = askable({ computers, projects, orders }, id, projectId)
    return found ? [{ id, name: found.computer.name || t('mission.other'), why: found.why ?? (found.computer.there?.calls ? null : 'older' as const) }] : []
  }), [isIn, computers, projects, orders, projectId, t])
}

/** On which computer a mission is, or is to begin, or what is scheduled. Null is this one. It is not drawn when there is no other. `look`: `field`, with its box, out of the message box. */
export function MissionComputerSelector({ computers, chosen, onChoose, busy = false, look = 'bar' }: {
  computers: readonly MissionPlaceChoice[]
  chosen: string | null
  onChoose: (computer: MissionPlaceChoice | null) => void
  busy?: boolean
  look?: 'bar' | 'field'
}) {
  const { t } = useTranslation('cloudProfiles')
  if (!computers.length) return null
  const name = computers.find(({ id }) => id === chosen)?.name ?? t('orders.where.here')
  const row = (id: string | null, label: string, why: WhyNotAsked | null, choose: () => void) => (
    <DropdownMenuItem key={id ?? 'here'} disabled={why !== null} onSelect={choose} data-testid={`mission-computer-${id ?? 'here'}`} className="items-start gap-2">
      <Check className={cn('mt-0.5 h-3.5 w-3.5 shrink-0 text-accent-primary', id !== chosen && 'invisible')} aria-hidden />
      <span className="min-w-0">
        <span className="block truncate">{label}</span>
        {why && <span className="block whitespace-normal text-caption text-muted-foreground">{t(`orders.where.${why}`)}</span>}
      </span>
      {id === chosen && <span className="sr-only">{t('mission.choose.chosen')}</span>}
    </DropdownMenuItem>
  )
  return (
    <DropdownMenu>
      <DropdownMenuTrigger disabled={busy} aria-busy={busy || undefined} aria-label={t('mission.choose.label', { computer: name })} title={t('mission.choose.label', { computer: name })} data-agent-interactive data-testid="mission-computer"
        className={cn('flex h-8 min-w-0 shrink-0 items-center gap-1.5 text-foreground transition-colors disabled:opacity-60', look === 'field' ? 'rounded-md border border-input bg-transparent px-3 text-body hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring' : 'rounded-md px-1.5 text-sm font-medium hover:bg-surface/70')}>
        {busy ? <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden /> : <Laptop className={cn('h-3.5 w-3.5 shrink-0', chosen ? 'text-accent-primary' : 'text-muted-foreground')} aria-hidden />}
        <span className={cn('truncate', look === 'field' ? 'max-w-48' : 'max-w-28 @max-[640px]:hidden')}>{name}</span>
        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-64">
        {row(null, t('orders.where.here'), null, () => onChoose(null))}
        {computers.map((one) => row(one.id, one.name, one.why, () => onChoose(one)))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Says why that computer did not do it. True: it did. */
function useAnswer(): (sent: SentThere, computer: string) => boolean {
  const { t } = useTranslation('cloudProfiles')
  return ({ order, said }, computer) => {
    if (order.state === 'done' && !said) return true
    notifyError(`${computer}: ${said || orderStateWords(t, order)}`, { detail: said ? undefined : orderWhyWords(t, order) || undefined, id: 'cloud:mission-there', duration: 10_000 })
    return false
  }
}

/** Begins a mission on another computer. Answers its id, or undefined when it did not begin, which has been told already. */
export function useStartMissionThere(): (computer: MissionPlaceChoice, mission: { projectId: string; text: string; provider?: string; model?: string; effort?: string }) => Promise<string | undefined> {
  const { t } = useTranslation('cloudProfiles'), { run } = useCloudAction(), isDone = useAnswer()
  return async (computer, mission) => {
    const sent = await run('mission-there', () => cloudApi.startMissionThere({ to: computer.id, ...mission }))
    if (!sent || !isDone(sent, computer.name)) return undefined
    toast.success(t('mission.choose.started', { computer: computer.name }))
    return sent.mission
  }
}

/** Of a mission that is here: sends it to go on on another computer. It asks only what that computer asks. */
export function MoveMissionSelector({ missionId, projectId }: { missionId: string; projectId: string | null }) {
  const { t } = useTranslation('cloudProfiles')
  const computers = useMissionComputers(projectId), { busy, run } = useCloudAction(), isDone = useAnswer()
  const [asked, setAsked] = useState<{ computer: MissionPlaceChoice; confirm: string; effect: string } | null>(null)
  const shown = useRef(asked)
  if (asked) shown.current = asked
  const move = async (computer: MissionPlaceChoice, confirm?: string): Promise<void> => {
    if (!projectId) return
    const sent = await run('mission-there', () => cloudApi.sendMissionThere(missionId, { to: computer.id, projectId, ...(confirm ? { confirm } : {}) }))
    if (sent?.asks) { setAsked({ computer, ...sent.asks }); return }
    setAsked(null)
    if (sent && isDone(sent, computer.name)) toast.success(t('mission.choose.moved', { computer: computer.name }))
  }
  return (
    <>
      <MissionComputerSelector computers={computers} chosen={null} busy={busy !== null} onChoose={(computer) => { if (computer) void move(computer) }} />
      <ConfirmDialog open={asked !== null} onOpenChange={(open) => { if (!open) setAsked(null) }} busy={busy !== null} tone="default"
        title={t('mission.choose.moveTitle', { computer: shown.current?.computer.name ?? '' })} description={shown.current?.effect ?? ''} confirmLabel={t('mission.choose.move')}
        onConfirm={() => { if (asked) void move(asked.computer, asked.confirm) }} testId="move-mission-dialog" confirmTestId="move-mission-confirm" />
    </>
  )
}
