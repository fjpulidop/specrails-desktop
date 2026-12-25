// The one gesture: accept the Intent and build it, leave it to build alone, or only save it. Always in reach at the
// foot of the card, with what has to be said before it right above.

import { useId, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, Loader2, Play } from 'lucide-react'
import { Button } from '../../../../components/ui/button'
import { cn } from '../../../../lib/utils'
import { PRIMARY_ACTION, RunPrimaryButton } from '../../../missions/components/run-primary'
import type { Pressed } from '../../lib/agreement-store'
import type { AgreedNext, IntentStage } from '../../lib/spec-record'
import { FreshMark, GAP, IN_VIEW, QUIET } from './card-parts'
import type { Fresh } from './use-fresh-parts'

/** Why something of the gesture is off, and where pressing it takes them, when it is somewhere. */
export interface Off { why: string; go?: () => void }
/** Something to be careful with before agreeing. */
export interface Careful { text: string; fresh: Fresh }

const OFF = 'aria-disabled:cursor-not-allowed aria-disabled:opacity-50'
/** Pressed again this soon it is the same press, not another one: a double click never takes back what its first half asked for. */
const SAME_PRESS_MS = 600

export function CardGesture({ primary, others, primaryLabel, careful, recommended, notice, agreement, stage, off, offToBuild, offLive, onPress, onLimits }: {
  primary: AgreedNext
  others: readonly AgreedNext[]
  /** Its words, when they are not the usual ones (a whole plan). */
  primaryLabel?: string
  careful: readonly Careful[]
  /** Questions that go with their recommended answer. */
  recommended: number
  /** What came of the last press. */
  notice?: string
  agreement: Pressed | null
  stage: IntentStage
  /** Nothing of the gesture can be done. */
  off?: Off
  /** It can only be saved. */
  offToBuild?: Off
  /** It cannot be built with them here. */
  offLive?: Off
  onPress: (then: AgreedNext) => void
  onLimits?: () => void
}) {
  const { t } = useTranslation('specPanel')
  const whyId = useId()
  const pressed = agreement?.state === 'kept' || agreement?.state === 'sending' || agreement?.state === 'held' ? agreement : null
  // While it is being read they can still think better of it; once it is sent, or what they typed is being written, it is on its way.
  const waits = pressed?.state === 'held' || (pressed?.state === 'kept' && stage === 'checking')
  const busy = pressed !== null && !waits
  const offOf = (then: AgreedNext): Off | undefined => off ?? (then === 'save' ? undefined : offToBuild ?? (then === 'live' ? offLive : undefined))
  const why = off ?? offToBuild ?? offLive
  const last = useRef<{ then: AgreedNext; at: number } | null>(null)
  const press = (then: AgreedNext): void => {
    const before = last.current, at = Date.now()
    last.current = { then, at }
    if (before?.then === then && at - before.at < SAME_PRESS_MS) return
    const stopped = offOf(then)
    if (stopped) stopped.go?.()
    else if (!busy) onPress(then)
  }
  /** Sending one that nobody has read has it read first. */
  const wordsOf = (then: AgreedNext): string => pressed?.then === then && (waits || (pressed.state === 'sending' && stage !== 'ready')) ? t('card.agree.whenRead') : then === primary && primaryLabel ? primaryLabel : t(`card.agree.${then}`)
  const stateOf = (then: AgreedNext) => ({
    'aria-disabled': offOf(then) || busy ? true : undefined,
    'aria-pressed': waits ? pressed.then === then : undefined,
    'aria-describedby': offOf(then) ? whyId : undefined,
  })
  const busyMark = (then: AgreedNext) => busy && pressed.then === then ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> : null
  const testIds: Record<AgreedNext, string> = { live: 'spec-intent-build', alone: 'spec-intent-alone', save: 'spec-intent-save' }
  return (
    <footer className={cn('flex min-w-0 flex-col gap-2', IN_VIEW)} data-testid="spec-intent-gesture">
      {careful.length > 0 && (
        <ul className="flex min-w-0 flex-col gap-1" data-testid="spec-intent-careful">
          {careful.map(({ text, fresh }) => (
            <li key={text} tabIndex={fresh ? -1 : undefined} data-fresh={fresh ?? undefined} className="flex min-w-0 items-start gap-1.5 text-body text-foreground outline-none">
              <AlertTriangle className="mt-[3px] h-3.5 w-3.5 shrink-0 text-accent-warning" aria-hidden /><span className="min-w-0 max-w-[90ch] break-words">{t('card.careful', { text })}{fresh && <>{GAP}<FreshMark fresh={fresh} /></>}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="flex min-w-0 flex-wrap items-center justify-end gap-x-2 gap-y-1.5">
        <p id={whyId} role="status" className="mr-auto min-w-0 flex-1 basis-48 break-words text-body text-muted-foreground" data-testid="spec-intent-gesture-note">
          {notice ?? (waits ? t('card.agree.kept') : why?.why ?? (recommended ? t('card.agree.recommended', { count: recommended }) : ''))}
        </p>
        <div className="flex min-w-0 flex-wrap items-center justify-end gap-1.5">
          {onLimits && !off && !offToBuild && <button type="button" onClick={onLimits} data-testid="spec-intent-limits" className={QUIET}>{t('card.limits')}</button>}
          {others.map((then) => (
            <Button key={then} type="button" variant={then === 'save' ? 'ghost' : 'outline'} size="sm" data-testid={testIds[then]} className={cn('gap-1.5', OFF)} onClick={() => press(then)} {...stateOf(then)}>{busyMark(then)}{wordsOf(then)}</Button>
          ))}
          <RunPrimaryButton primary={{ id: 'agree', label: primaryLabel ?? t(`card.agree.${primary}`), kind: 'outward' }} data-testid={testIds[primary]} className={cn(PRIMARY_ACTION, OFF)} onClick={() => press(primary)} {...stateOf(primary)}>
            {busyMark(primary) ?? <Play className="h-3.5 w-3.5" aria-hidden />}{wordsOf(primary)}
          </RunPrimaryButton>
        </div>
      </div>
    </footer>
  )
}
