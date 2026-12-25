import { useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Laptop, Loader2 } from 'lucide-react'
import { Button } from '../../../components/ui/button'
import { ConfirmDialog } from '../../../components/ui/confirm-dialog'
import { RunStateDot } from '../../../components/ui/run-state/run-state-dot'
import { useNow } from '../../../hooks/useNow'
import { notifyError } from '../../../lib/notify-error'
import { cn } from '../../../lib/utils'
import { useCloud } from '../hooks/useCloud'
import { useCloudAction } from '../hooks/useCloudAction'
import { useHasLeft, useSeenPlace } from '../hooks/useLastSeen'
import { cloudApi, CloudError } from '../lib/cloud-api'
import { comesWords, elapsedWords, goneSince, missionPlaceWords, sinceWords, type MissionPlace } from '../lib/cloud-words'
import type { ComesWithMission } from '../lib/types'
import { GO_ON } from './BuiltElsewhere'

/**
 * "On X", in a list of missions: only the icon, with the words for whoever points at it or listens. It does not say for how
 * long, so what is drawn again is only one that stops being seen, and the lamp has its place whether it is lit or not.
 */
export function MissionElsewhereMark({ place: said, className }: { place: MissionPlace | null | undefined; className?: string }) {
  const { t } = useTranslation('cloudProfiles')
  const place = useSeenPlace(said)
  if (!place) return null
  const label = missionPlaceWords(t, place)
  return (
    <span title={label} data-testid="mission-elsewhere" data-working={place.workingSince ? 'true' : undefined} className={cn('inline-flex shrink-0 items-center gap-1 text-muted-foreground', className)}>
      <Laptop className="h-3 w-3 shrink-0" aria-hidden />
      <span className="inline-flex w-1.5 shrink-0" aria-hidden>{place.workingSince && <RunStateDot state="working" />}</span>
      <span className="sr-only">{label}</span>
    </span>
  )
}

/** Where a message that was not written on the computer of its mission came from. */
export function MessageSentFrom({ computerId }: { computerId: string }) {
  const { t } = useTranslation('cloudProfiles')
  const name = useCloud((cloud) => cloud.computers.find(({ id }) => id === computerId)?.name)
  return <span className="text-caption text-muted-foreground" data-testid="message-sent-from">{t('orders.byOrder', { computer: name || t('mission.other') })}</span>
}

/**
 * The line of a mission that another computer has, at the foot of the box that takes the place of its composer
 * (`MissionOrders`): which one, and the way to go on with it here. What else there is to say goes under the line.
 * It asks first when that takes it from somebody's hands: its agent was working there the last time that computer said
 * something, that computer is in use, or it is building a Spec in it, which comes too and is named. When it turns out
 * that more comes than was named, nothing of that is taken: it asks again, with all of it.
 */
export function MissionElsewhereStrip({ missionId, place, lost = false, draftKept = false, onContinued, onRefused, children }: {
  missionId: string
  place: MissionPlace
  /** It was here, and open, when the other computer went on with it. */
  lost?: boolean
  /** Something was being written here. */
  draftKept?: boolean
  onContinued: () => void
  /** Another computer has it by now (its name, when the refusal says it): what is known of it is old. */
  onRefused: (computer: string) => void
  /** What of its composer still says something here (the plan). */
  children?: ReactNode
}) {
  const { t } = useTranslation('cloudProfiles')
  const { busy, run } = useCloudAction()
  const [asking, setAsking] = useState(false)
  /** What the question names. `from`: the computer that has it, as a refusal said. */
  const [asked, setAsked] = useState<{ comes: readonly ComesWithMission[]; from?: string; hasChanged?: boolean }>({ comes: [] })
  const continued = useRef(false), button = useRef<HTMLButtonElement>(null)
  // A refusal knows only its name.
  const computer = useCloud((cloud) => cloud.computers.find(({ id, name }) => (place.computerId ? id === place.computerId : !!name && name === place.name)))
  /** Put out of the account, nobody else hears of it. */
  const apart = useCloud((cloud) => cloud.putOut === true)
  const seen = useSeenPlace(place), since = seen.workingSince, now = useNow(30_000, !!since)
  const gone = goneSince(computer?.lastSeenAt)
  // On its way here, the computer that is named is this one.
  const that = (place.coming ? asked.from : place.name) || t('mission.that')
  // Not in the account any more: nobody stops there, and what it did not upload does not come.
  const left = useHasLeft()(place.computerId)
  const said = missionPlaceWords(t, seen), time = since && elapsedWords(since, now)
  const note = place.coming ? [t('mission.comingNote'), draftKept && t('mission.draftKept')].filter(Boolean).join(' ') : [
    lost && t('mission.lost', { computer: that }),
    draftKept && t('mission.draftKept'),
    !lost && gone && t('elsewhere.lastSeen', { when: sinceWords(gone) }),
    left && t('mission.left', { computer: that }),
  ].filter(Boolean).join(' ')

  const refused = (error: CloudError): boolean => {
    const code: string = error.code
    if (!['mission-elsewhere', 'built-elsewhere', 'delivered-elsewhere'].includes(code)) return false
    onRefused(error.details[0] ?? '')
    if (!error.details[0]) return false
    notifyError(t('mission.taken', { computer: error.details[0] }), { id: 'cloud:mission', duration: 10_000 })
    return true
  }
  const goOn = async (isSure: boolean): Promise<void> => {
    const done = await run('mission', async () => {
      if (!isSure && !place.coming) {
        // As it is now: something may have started there since the mission was opened here.
        const { comes: along } = await cloudApi.comesWithMission(missionId)
        if (apart || along.length || place.workingSince || (computer && !gone)) { setAsked({ comes: along }); setAsking(true); return 'asked' }
      }
      try { await cloudApi.continueMission(missionId, isSure ? asked.comes : []) } catch (error) {
        if (!(error instanceof CloudError && error.comes)) throw error
        setAsked({ comes: error.comes, from: error.details[0], hasChanged: isSure }); setAsking(true)
        return 'asked'
      }
      return 'done'
    }, refused)
    if (done === 'asked') return
    setAsking(false)
    continued.current = !!done
    if (done) onContinued()
  }
  return (
    <>
      {/* As wide as what it says: where that does not fit, what is beside it goes under it, and the name is whole. */}
      <div data-testid="mission-elsewhere-strip" className="flex min-w-0 flex-auto items-center gap-1 text-caption text-muted-foreground">
        {/* What is listened to does not say the time: it would be read again every minute. */}
        <p role="status" className="flex min-w-0 items-center gap-1.5 pl-1">
          <span className="inline-flex w-3.5 shrink-0 justify-center" aria-hidden>{since ? <RunStateDot state="working" /> : <Laptop className="h-3.5 w-3.5" />}</span>
          {/* The time says that it works; until there is one, the words do. */}
          <span aria-hidden title={time ? missionPlaceWords(t, seen, time) : said} className="flex min-w-0" data-testid="mission-elsewhere-words">
            <span className="truncate">{time ? missionPlaceWords(t, { ...seen, workingSince: undefined }) : said}</span>
            {time && <span className="shrink-0 whitespace-pre">{` · ${time}`}</span>}
          </span>
          <span className="sr-only">{said}</span>
        </p>
        <Button ref={button} type="button" variant="ghost" size="sm" className={GO_ON} disabled={busy !== null} aria-busy={busy !== null || undefined} data-testid="continue-here"
          onClick={() => { void goOn(false) }}>
          {busy !== null && !asking && <Loader2 className="mr-1.5 h-3 w-3 animate-spin" aria-hidden />}
          {t('elsewhere.confirm')}
        </Button>
      </div>
      {children}
      {note && <p className="order-last basis-full pl-1 text-caption text-muted-foreground" data-testid="mission-elsewhere-note">{note}</p>}
      <ConfirmDialog open={asking} onOpenChange={setAsking} busy={busy !== null} tone="default" title={t('mission.confirmTitle')}
        description={[apart ? t('mission.apart') : t(left ? 'mission.left' : 'mission.confirmStops', { computer: that }), since && t('mission.confirmWorking'), place.workingSince && !since && gone && t('elsewhere.lastSeen', { when: sinceWords(gone) })].filter(Boolean).join(' ')}
        confirmLabel={t('elsewhere.confirm')} onConfirm={() => goOn(true)}
        // Gone on with, the focus is of the composer. If not, of the button: it was disabled while it looked what comes, so the dialog did not see it there.
        onCloseAutoFocus={(event) => { event.preventDefault(); if (!continued.current) button.current?.focus() }} testId="continue-here-dialog" confirmTestId="continue-here-confirm">
        {asked.hasChanged && <p role="alert" className="text-foreground" data-testid="continue-here-changed">{t('mission.confirmChanged')}</p>}
        <ul className="list-disc space-y-1 pl-4 text-muted-foreground">
          {asked.comes.map((one) => <li key={one.spec} className="text-foreground" data-testid="continue-here-comes">{comesWords(t, one, left ? null : that)}</li>)}
          <li>{t('mission.confirmMemory')}</li>
          <li>{t('mission.confirmFiles')}</li>
        </ul>
      </ConfirmDialog>
    </>
  )
}
