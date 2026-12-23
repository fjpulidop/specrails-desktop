import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2, Send, Square } from 'lucide-react'
import { Button } from '../../../components/ui/button'
import { useCloud } from '../hooks/useCloud'
import { useSeenPlace } from '../hooks/useLastSeen'
import { useAskable, useOrders } from '../hooks/useOrders'
import { cloudApi } from '../lib/cloud-api'
import type { MissionPlace } from '../lib/cloud-words'
import { isOpen } from '../lib/order-words'
import type { MissionAsk } from '../lib/types'
import { OrderStatus } from './OrderStatus'

/** What an order may carry (`ORDER_LIMITS` of the server). */
const TEXT_MAX = 20_000
/** What was being written for each mission, while the window is open. */
const drafts = new Map<string, string>()
/** The messages that were sent and are not known to have ended, by their order. One that was not done is given back to whoever wrote it. */
const onTheWay = new Map<string, { missionId: string; text: string }>()

/**
 * Under the line that says which computer has a mission: what the person asks of that one from here, without taking the mission from
 * it. A message for its agent, an answer to what the agent asks, and to interrupt it. Nothing of it is written in the mission here:
 * it comes back with the rest once that computer has done it.
 */
export function MissionOrders({ missionId, projectId, place, lastSaid }: { missionId: string; projectId: string; place: MissionPlace; /** The last message that is shown: with another one there may be other questions. */ lastSaid?: string }) {
  const { t } = useTranslation('cloudProfiles')
  const field = useId()
  const at = useAskable(place.computerId, projectId), canAsk = !!at && !at.why
  const { orders, busy, asked, ask } = useOrders(projectId, `mission/${missionId}`)
  const works = !!useSeenPlace(place).workingSince
  const [text, setText] = useState(() => drafts.get(missionId) ?? '')
  const [known, setKnown] = useState<{ asks: MissionAsk[]; last: string | null } | null>(null)
  // What came from the cloud may have brought other questions, or left one answered.
  const synced = useCloud((cloud) => cloud.profiles.map(({ sync }) => sync.at ?? '').join())
  useEffect(() => {
    if (!canAsk) return
    let live = true
    void cloudApi.missionAsks(missionId).then(({ asks, last }) => { if (live) setKnown({ asks, last }) }, () => undefined)
    return () => { live = false }
  }, [canAsk, missionId, lastSaid, place.workingSince, synced])

  const write = (value: string): void => { setText(value); if (value) drafts.set(missionId, value); else drafts.delete(missionId) }
  const sent = useCloud((cloud) => cloud.orders.sent)
  useEffect(() => {
    let live = true
    for (const [id, message] of onTheWay) {
      const seen = sent.find((order) => order.id === id)
      if (message.missionId !== missionId || (seen && isOpen(seen))) continue
      // One that ended a while ago is not in the view any more: it is asked for.
      void (seen ? Promise.resolve({ order: seen }) : cloudApi.order(id)).then(({ order }) => {
        if (!live || isOpen(order) || !onTheWay.delete(id) || order.state === 'done') return
        write([message.text, drafts.get(missionId)].filter(Boolean).join('\n\n'))
      }, () => undefined)
    }
    return () => { live = false }
  }, [sent, missionId]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!at) return null
  const { computer: { id: to, name: computer }, why } = at
  if (why) return <p className="mt-1.5 px-4 text-caption text-muted-foreground" data-testid="mission-orders-why">{why === 'notAccepting' ? t('orders.there.howToAllow', { computer }) : `${computer}: ${t(`orders.where.${why}`)}`}</p>

  const said = text.trim(), isTooLong = said.length > TEXT_MAX, canSend = !!said && !isTooLong && !!known?.last && busy === null
  const send = async (): Promise<void> => {
    if (!canSend) return
    const order = await ask({ to, kind: 'mission.send', seen: known!.last!, text: said })
    // What was not sent stays to be sent again.
    if (!order || !(isOpen(order) || order.state === 'done')) return
    if (isOpen(order)) onTheWay.set(order.id, { missionId, text: said })
    write('')
  }
  const answer = ({ card, seen }: MissionAsk, choice: number | 'dismiss'): void => { void ask({ to, kind: 'mission.card', card, seen, answer: choice }) }
  const answering = busy !== null || asked('mission.card')
  return (
    <section className="mt-1.5 space-y-2 rounded-panel border border-border/30 bg-surface px-4 py-3" aria-label={t('orders.there.ask', { computer })} data-testid="mission-orders">
      {known?.asks.map((one) => (
        <div key={one.card} className="space-y-1.5" role="group" aria-label={t('orders.there.asks')} data-testid="mission-order-card">
          <p className="text-label text-foreground">{t('orders.there.asks')}</p>
          <div className="flex flex-wrap gap-1.5">
            {one.options.map((option, index) => <Button key={index} type="button" variant="outline" size="sm" disabled={answering} className="h-auto min-h-7 max-w-full whitespace-normal break-words text-left" onClick={() => answer(one, index)} data-testid="mission-order-option">{option}</Button>)}
            {one.dismiss && <Button type="button" variant="ghost" size="sm" disabled={answering} onClick={() => answer(one, 'dismiss')} data-testid="mission-order-dismiss">{t('orders.there.dismissCard')}</Button>}
          </div>
        </div>
      ))}
      <label htmlFor={field} className="block text-label text-foreground">{t('orders.there.message', { computer })}</label>
      <textarea id={field} value={text} rows={2} readOnly={busy === 'order:mission.send'} onChange={(event) => write(event.target.value)} aria-invalid={isTooLong || undefined} aria-describedby={isTooLong ? `${field}-long` : undefined} data-testid="mission-order-text"
        className="w-full resize-y rounded-control border border-input bg-background px-2 py-1.5 text-body text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        // As in the composer it is in the place of.
        onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send() } }} />
      <div className="flex flex-wrap items-center justify-end gap-2">
        {isTooLong && <p id={`${field}-long`} role="alert" className="num mr-auto text-caption text-accent-warning">{said.length} / {TEXT_MAX}</p>}
        {works && <Button type="button" variant="outline" size="sm" disabled={busy !== null || asked('mission.stop')} onClick={() => void ask({ to, kind: 'mission.stop' })} data-testid="mission-order-stop"><Square className="mr-1.5 h-3 w-3" aria-hidden />{t('orders.there.interrupt')}</Button>}
        <Button type="button" size="sm" disabled={!canSend} onClick={() => void send()} data-testid="mission-order-send">
          {busy === 'order:mission.send' ? <Loader2 className="mr-1.5 h-3 w-3 animate-spin" aria-hidden /> : <Send className="mr-1.5 h-3 w-3" aria-hidden />}{t('orders.there.send', { computer })}
        </Button>
      </div>
      <OrderStatus orders={orders} />
    </section>
  )
}
