// The one gesture: accept the Intent and build it, leave it to build alone, or only save it. Always in reach at the
// foot of the card, with what has to be said before it right above.

import { Fragment, useId, useRef, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, Loader2, Play } from 'lucide-react'
import { Button } from '../../../../components/ui/button'
import { RunStateGlyph } from '../../../../components/ui/run-state/run-state-glyph'
import { cn } from '../../../../lib/utils'
import { PRIMARY_ACTION, RunPrimaryButton } from '../../../missions/components/run-primary'
import { isToBeRead, isWaiting, type Pressed } from '../../lib/agreement-store'
import type { AgreedNext, IntentStage } from '../../lib/spec-record'
import { CHOICE, FreshMark, GAP, IN_VIEW, QUIET } from './card-parts'
import { useFoot } from './use-foot'
import type { Fresh } from './use-fresh-parts'
import { useGoTo } from './use-go-to'
import { useNoticed } from './use-noticed'

/** Why something of the gesture is off, and where pressing it takes them, when it is somewhere. `fix`: what puts it right, from here. */
export interface Off { why: string; go?: () => void; fix?: Fix }
interface Fix { label: string; busy: boolean; do: () => void }
/** What came of the last press, or of something they did. */
export interface Notice { text: string; go?: () => void; fix?: Fix }
/** Something to be careful with before agreeing. `own`: something they did has left it. */
export interface Careful { text: string; fresh: Fresh; own?: boolean }

const OFF = 'aria-disabled:cursor-not-allowed aria-disabled:opacity-50'
/** Given, and taken back with the same press. */
const GIVEN = 'aria-pressed:border aria-pressed:border-primary/60 aria-pressed:bg-primary/10'
const GIVEN_PRIMARY = 'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-control border border-primary/60 bg-primary/10 px-2.5 text-xs font-semibold text-foreground transition-colors hover:bg-primary/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60'
/** What takes them to what it says. */
const SAYS_WHERE = 'inline max-w-full break-words rounded-control text-left text-foreground underline underline-offset-2 hover:decoration-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50'

/** What puts right what stops them, beside why. */
export function FixButton({ label, busy, do: act }: Fix) {
  return <button type="button" disabled={busy} data-testid="spec-cannot-build-fix" onClick={act} className={cn(CHOICE, 'ml-1 align-middle')}>{busy && <Loader2 className="h-3 w-3 animate-spin" aria-hidden />}{label}</button>
}

export function CardGesture({ root, primary, others, primaryLabel, ways, otherwise, careful, recommended, notice, agreement, isWriting, stage, off, offToBuild, offLive, onPress, onLimits }: {
  /** The card. */
  root: RefObject<HTMLElement | null>
  primary: AgreedNext
  others: readonly AgreedNext[]
  /** Its words, when they are not the usual ones (a whole plan). */
  primaryLabel?: string
  /** What each way of building it means, for whoever has never built anything. */
  ways?: Partial<Record<AgreedNext, string>>
  /** What is said beside it when there is nothing else to say. */
  otherwise?: string
  careful: readonly Careful[]
  /** Questions that go with their recommended answer. */
  recommended: number
  notice?: Notice
  agreement: Pressed | null
  /** Something they are changing is on its way: what they press goes with it. */
  isWriting: boolean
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
  const whyId = useId(), goTo = useGoTo(root)
  const foot = useRef<HTMLElement>(null), above = useRef<HTMLDivElement>(null)
  const room = useFoot(foot, above, careful.length > 0 || ways !== undefined), noticed = useNoticed(root, foot, room)
  /** What the last press showed them instead of going on, for as long as it is new. */
  const [last, setShown] = useState<HTMLElement | null>(null), shown = last?.isConnected && last.dataset.fresh ? last : null
  // Whoever holds it, they can still think better of it. Once it is sent, it is on its way.
  const waits = isWaiting(agreement) ? agreement : null, sent = agreement?.state === 'sending' ? agreement : null
  /** Given with a whole plan, before they answered what this one asks: it goes on once they do. */
  const untilAnswered = waits?.state === 'held' && waits.asks === true && stage === 'asks'
  /** Until they finish writing, or until it is read. Otherwise it is about to go. */
  const held = waits && (waits.state === 'kept' ? isWriting : isToBeRead(stage) || untilAnswered) ? waits : null
  const offOf = (then: AgreedNext): Off | undefined => off ?? (then === 'save' ? undefined : offToBuild ?? (then === 'live' ? offLive : undefined))
  const why = off ?? offToBuild ?? offLive

  const press = (then: AgreedNext): void => {
    setShown(null)
    // Pressed again while it waits: not any more.
    if (waits?.then === then) { onPress(then); return }
    const stopped = offOf(then)
    if (stopped) { stopped.go?.(); return }
    if (sent) return
    const unseen = noticed.hold()
    if (!unseen) { onPress(then); return }
    if (unseen.isNews) setShown(unseen.element)
    goTo(unseen.element)
  }

  const nameOf = (then: AgreedNext): string => then === primary && primaryLabel ? primaryLabel : t(`card.agree.${then}`)
  const wordsOf = (then: AgreedNext): string => held?.then === then && held.state !== 'kept' ? t(untilAnswered ? 'card.agree.whenAnswered' : 'card.agree.whenRead') : nameOf(then)
  const stateOf = (then: AgreedNext) => ({
    'aria-disabled': (waits?.then !== then && offOf(then)) || sent ? true : undefined,
    'aria-pressed': held ? held.then === then : undefined,
    'aria-describedby': offOf(then) ? whyId : undefined,
  })
  const markOf = (then: AgreedNext) => (sent ?? waits)?.then !== then ? null : held ? <RunStateGlyph state={stage === 'failed' ? 'paused' : untilAnswered ? 'needs-input' : 'working'} size="sm" /> : <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
  const testIds: Record<AgreedNext, string> = { live: 'spec-intent-build', alone: 'spec-intent-alone', save: 'spec-intent-save' }

  const says: Notice | undefined = shown ? { text: t('card.changedSince'), go: () => goTo(shown) }
    : notice ?? (untilAnswered ? { text: t('card.agree.given'), go: off?.go } : held ? { text: t(held.state === 'kept' ? 'card.agree.whileWriting' : 'card.agree.kept') } : why ? { text: why.why, fix: why.fix } : otherwise !== undefined ? { text: otherwise } : undefined)
  // Whatever else is said of the gesture, what goes with it is said too.
  const goesWith = !off && !sent && !waits && recommended ? t('card.agree.recommended', { count: recommended }) : ''
  /** The limits of building it alone, so they stand right before it. */
  const limits = onLimits && !off && !offToBuild && <button type="button" onClick={onLimits} data-testid="spec-intent-limits" className={QUIET}>{t('schedule:launch.limits')}</button>
  /** What is said before pressing: in the foot, or right above it when it would leave no room for the card. */
  const before = (careful.length > 0 || ways) && (
    <div ref={above} className="flex min-w-0 flex-col gap-2">
      {careful.length > 0 && (
        <ul className="flex min-w-0 flex-col gap-1" data-testid="spec-intent-careful">
          {careful.map(({ text, fresh, own }) => (
            <li key={text} tabIndex={fresh || room.isFull ? -1 : undefined} data-fresh={fresh ?? undefined} data-own={own || undefined} data-heed={room.isFull || undefined} className="flex min-w-0 items-start gap-1.5 text-body text-foreground outline-none">
              <AlertTriangle className="mt-[3px] h-3.5 w-3.5 shrink-0 text-accent-warning" aria-hidden /><span className="min-w-0 max-w-[90ch] break-words">{t('card.careful', { text })}{fresh && <>{GAP}<FreshMark fresh={fresh} /></>}</span>
            </li>
          ))}
        </ul>
      )}
      {ways && (
        <ul className="flex min-w-0 flex-col gap-1" data-testid="spec-intent-ways">
          {[primary, ...others].flatMap((then) => ways[then] ? [<li key={then} className="max-w-[90ch] break-words text-body text-muted-foreground"><span className="font-medium text-foreground">{nameOf(then)}</span>{GAP}{ways[then]}</li>] : [])}
        </ul>
      )}
    </div>
  )
  return (
    <>
      {room.isFull && before}
      <footer ref={foot} className={cn('flex min-w-0 flex-col gap-2', IN_VIEW)} data-testid="spec-intent-gesture">
        {!room.isFull && before}
        {room.isFull && careful.length > 0 && (
          <p className="flex min-w-0 items-start gap-1.5 text-body">
            <AlertTriangle className="mt-[3px] h-3.5 w-3.5 shrink-0 text-accent-warning" aria-hidden />
            <button type="button" className={SAYS_WHERE} data-testid="spec-intent-careful-above" onClick={() => { const first = above.current?.querySelector('li'); if (first) goTo(first) }}>{t('card.carefulAbove', { count: careful.length })}</button>
          </p>
        )}
        <div className="flex min-w-0 flex-wrap items-center justify-end gap-x-2 gap-y-1.5">
          <p id={whyId} role="status" className="mr-auto min-w-0 flex-1 basis-48 break-words text-body text-muted-foreground" data-testid="spec-intent-gesture-note">
            {says?.go ? <button type="button" className={SAYS_WHERE} data-testid="spec-intent-says-where" onClick={says.go}>{says.text}</button> : says?.text}
            {says?.fix && <> <FixButton {...says.fix} /></>}
            {goesWith && <span className="block">{goesWith}</span>}
            {noticed.news > 0 && !off && !waits && !sent && <span className="block"><button type="button" className={SAYS_WHERE} data-testid="spec-intent-news" onClick={() => { const first = noticed.first(); if (first) goTo(first) }}>{t('card.news', { count: noticed.news })}</button></span>}
          </p>
          <div className="flex min-w-0 flex-wrap items-center justify-end gap-1.5">
            {others.map((then) => (
              <Fragment key={then}>
                {then === 'alone' && limits}
                <Button type="button" variant={then === 'save' ? 'ghost' : 'outline'} size="sm" data-testid={testIds[then]} className={cn('gap-1.5', OFF, GIVEN)} onClick={() => press(then)} {...stateOf(then)}>{markOf(then)}{wordsOf(then)}</Button>
              </Fragment>
            ))}
            {primary === 'alone' && limits}
            <RunPrimaryButton primary={{ id: 'agree', label: primaryLabel ?? t(`card.agree.${primary}`), kind: 'outward' }} data-testid={testIds[primary]} className={cn(held?.then === primary ? GIVEN_PRIMARY : PRIMARY_ACTION, OFF)} onClick={() => press(primary)} {...stateOf(primary)}>
              {markOf(primary) ?? <Play className="h-3.5 w-3.5" aria-hidden />}{wordsOf(primary)}
            </RunPrimaryButton>
          </div>
        </div>
      </footer>
    </>
  )
}
