import { useEffect, useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2, SendHorizontal, Square } from 'lucide-react'
import { Button } from '../../../components/ui/button'
import { cn } from '../../../lib/utils'
import { useCloud } from '../hooks/useCloud'
import { useSeenPlace } from '../hooks/useLastSeen'
import { useAskable, useOrders } from '../hooks/useOrders'
import { sendWritten, useGivenBack, useWritten, writeThere } from '../hooks/useWrittenThere'
import { cloudApi } from '../lib/cloud-api'
import type { MissionPlace } from '../lib/cloud-words'
import type { MissionAsk } from '../lib/types'
import { OrderStatus } from './OrderStatus'

/** What an order may carry (`ORDER_LIMITS` of the server). */
const TEXT_MAX = 20_000
/** The round buttons of the composer. */
const ROUND = 'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full p-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary disabled:cursor-not-allowed disabled:opacity-40'

/**
 * In the place of the composer of a mission that another computer has, and like it: what the person asks of that one from here,
 * without taking the mission from it. A message for its agent, an answer to what the agent asks, and to interrupt it. Nothing of it
 * is written in the mission here: it comes back with the rest once that computer has done it. When nothing can be asked, only its
 * line is left (`children`), with the reason when the person can do something about it.
 */
export function MissionOrders({ missionId, projectId, place, lastSaid, children }: {
  missionId: string
  /** Null: the mission is of no project, and there is nothing to ask about it. */
  projectId: string | null
  place: MissionPlace
  /** The last message that is shown: with another one there may be other questions. */
  lastSaid?: string
  /** Its line: which computer has it, and the way to go on with it here. */
  children?: ReactNode
}) {
  const { t } = useTranslation('cloudProfiles')
  const tooLong = useId()
  // On its way here there is nobody there to ask.
  const at = useAskable(place.coming ? undefined : place.computerId, projectId), canAsk = !!at && !at.why
  const { orders, busy, asked, ask } = useOrders(projectId ?? '', `mission/${missionId}`)
  const works = !!useSeenPlace(place).workingSince
  const { text, leaving } = useWritten(missionId)
  const [known, setKnown] = useState<{ asks: MissionAsk[]; last: string | null } | null>(null)
  // What came from the cloud may have brought other questions, or left one answered.
  const synced = useCloud((cloud) => cloud.profiles.map(({ sync }) => sync.at ?? '').join())
  useEffect(() => {
    if (!canAsk) return
    let live = true
    void cloudApi.missionAsks(missionId).then(({ asks, last }) => { if (live) setKnown({ asks, last }) }, () => undefined)
    return () => { live = false }
  }, [canAsk, missionId, lastSaid, place.workingSince, synced])

  useGivenBack(canAsk ? missionId : null, (message) => writeThere(missionId, (now) => [message, now].filter(Boolean).join('\n\n')))
  const to = at?.computer.id ?? '', computer = at?.computer.name ?? '', why = at?.why

  const length = text.trim().length, isTooLong = length > TEXT_MAX, canSend = !!length && !isTooLong && !!known?.last && busy === null && !leaving
  const send = (): void => {
    if (canSend) void sendWritten(missionId, (said) => ask({ to, kind: 'mission.send', seen: known!.last!, text: said }))
  }
  const answer = ({ card, seen }: MissionAsk, choice: number | 'dismiss'): void => { void ask({ to, kind: 'mission.card', card, seen, answer: choice }) }
  const answering = busy !== null || asked('mission.card')
  // One tree, whether it can be asked or not: its line keeps what it was asking when that changes under it.
  return (
    <section aria-label={canAsk ? t('orders.there.ask', { computer }) : undefined} data-testid="mission-orders" data-mission-composer
      className={cn('flex flex-col gap-2 rounded-panel border border-border/30 bg-surface px-3 shadow-2 transition-colors', canAsk ? 'py-3 focus-within:border-accent-primary/50 focus-within:ring-1 focus-within:ring-accent-primary/20' : 'py-2')}>
      {canAsk && known?.asks.map((one) => (
        <div key={one.card} className="space-y-1.5" role="group" aria-label={t('orders.there.asks')} data-testid="mission-order-card">
          <p className="text-label text-foreground">{t('orders.there.asks')}</p>
          <div className="flex flex-wrap gap-1.5">
            {one.options.map((option, index) => <Button key={index} type="button" variant="outline" size="sm" disabled={answering} className="h-auto min-h-7 max-w-full whitespace-normal break-words text-left" onClick={() => answer(one, index)} data-testid="mission-order-option">{option}</Button>)}
            {one.dismiss && <Button type="button" variant="ghost" size="sm" disabled={answering} onClick={() => answer(one, 'dismiss')} data-testid="mission-order-dismiss">{t('orders.there.dismissCard')}</Button>}
          </div>
        </div>
      ))}
      {/* Over what is written: when it comes and goes, neither the text nor the button that was just pressed moves. */}
      {canAsk && <OrderStatus orders={orders} within />}
      {canAsk && (
        <textarea value={text} rows={2} readOnly={leaving} onChange={(event) => writeThere(missionId, event.target.value)} aria-label={t('orders.there.message', { computer })} placeholder={t('orders.there.placeholder', { computer })}
          aria-invalid={isTooLong || undefined} aria-describedby={isTooLong ? tooLong : undefined} data-testid="mission-order-text"
          // It grows with what is written, as the composer does; where the browser cannot, it is made taller by hand.
          className="max-h-64 min-h-[2.5rem] w-full resize-y overflow-y-auto bg-transparent text-sm text-foreground outline-none [field-sizing:content] supports-[field-sizing:content]:resize-none placeholder:text-muted-foreground"
          onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); send() } }} />
      )}
      <div className="flex w-full flex-wrap items-center gap-1">
        {children}
        {canAsk && (
          <div className="ml-auto flex shrink-0 items-center gap-1">
            {isTooLong && <p id={tooLong} role="alert" className="num text-caption text-accent-warning">{length} / {TEXT_MAX}</p>}
            {works && (
              <button type="button" disabled={busy !== null || asked('mission.stop')} onClick={() => void ask({ to, kind: 'mission.stop' })} aria-label={t('orders.there.interrupt')} title={t('orders.there.interrupt')} data-testid="mission-order-stop"
                className={cn(ROUND, 'text-muted-foreground transition-colors hover:bg-muted hover:text-foreground')}><Square className="h-4 w-4" aria-hidden /></button>
            )}
            <button type="button" disabled={!canSend} onClick={send} aria-label={t('orders.there.send', { computer })} title={t('orders.there.send', { computer })} data-testid="mission-order-send"
              className={cn(ROUND, 'bg-accent-primary text-background transition-opacity hover:opacity-90')}>
              {leaving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <SendHorizontal className="h-4 w-4" aria-hidden />}
            </button>
          </div>
        )}
        {why && <p className="order-last basis-full pl-1 text-caption text-muted-foreground" data-testid="mission-orders-why">{why === 'notAccepting' ? t('orders.there.howToAllow', { computer }) : t('common:labelled', { label: computer, value: t(`orders.where.${why}`) })}</p>}
      </div>
    </section>
  )
}
