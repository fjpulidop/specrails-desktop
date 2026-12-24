import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Laptop, Loader2, Smartphone } from 'lucide-react'
import { Button } from '../../../components/ui/button'
import { ConfirmDialog } from '../../../components/ui/confirm-dialog'
import { Switch } from '../../../components/ui/switch'
import { useDesktop } from '../../../hooks/useDesktop'
import { SettingsCard } from '../../settings/components/SettingsCard'
import { useCloud } from '../hooks/useCloud'
import { useCloudAction } from '../hooks/useCloudAction'
import { cloudApi } from '../lib/cloud-api'
import { sinceWords } from '../lib/cloud-words'
import { orderStateWords, orderWhyWords, orderWords } from '../lib/order-words'
import type { ComputerView, OrderView } from '../lib/types'
import { CompareLettersDialog } from './CompareLettersDialog'
import { CancelOrder } from './OrderStatus'
import { PhoneNotices } from './PhoneNotices'

/** Another computer of the person, or a phone of theirs. */
type Sender = Pick<ComputerView, 'id' | 'name' | 'compared' | 'compare' | 'phone' | 'notices'>

/** What accepting its orders brings and what it never does. A phone has accepted no commands anywhere. */
export function AcceptedMeans({ phone }: { phone?: boolean }) {
  const { t } = useTranslation('cloudProfiles')
  return <><li>{t(phone ? 'orders.acceptCommandsPhone' : 'orders.acceptCommands')}</li><li>{t('orders.acceptNever')}</li></>
}

/** Who this computer takes orders from: nobody, until the person says so here. It takes having compared the letters of both, on this one. */
function AcceptsOrders({ sender, on, ready }: { sender: Sender; on: boolean; ready: boolean }) {
  const { t } = useTranslation('cloudProfiles')
  const { busy, run } = useCloudAction()
  const Icon = sender.phone ? Smartphone : Laptop, nameId = useId()
  const [asking, setAsking] = useState<'letters' | 'accept' | null>(null)
  const accept = async (): Promise<void> => { await run('accept', () => cloudApi.acceptOrders(sender.id, true)); setAsking(null) }
  const turn = (next: boolean): void => {
    if (next) setAsking(sender.compared ? 'accept' : 'letters')
    else void run('accept', () => cloudApi.acceptOrders(sender.id, false))
  }
  const words = on ? t('orders.on') : [t('orders.off'), !sender.compared && t('orders.needsLetters')].filter(Boolean).join(' ')
  return (
    <li className="py-2" data-testid={`accepts-${sender.id}`}>
      <div className="flex items-center gap-2">
        <Icon className="h-4 w-4 shrink-0 text-muted-foreground" {...(sender.phone ? { role: 'img', 'aria-label': t('phones.one') } : { 'aria-hidden': true })} />
        <div className="min-w-0 flex-1">
          <p id={nameId} className="break-words text-label text-foreground">{sender.name}</p>
          <p className="text-caption text-muted-foreground">{words}</p>
        </div>
        {/* Turning it off is always possible. */}
        <Switch checked={on} disabled={busy !== null || (!on && (!ready || (!sender.compared && !sender.compare)))} aria-label={t('orders.accept', { computer: sender.name })} onCheckedChange={turn} data-testid={`accept-${sender.id}`} />
      </div>
      {sender.notices && <PhoneNotices phone={sender} nameId={nameId} notices={sender.notices} />}
      {asking === 'letters' && <CompareLettersDialog computer={sender} onClose={() => setAsking(null)} onCompared={() => setAsking('accept')} />}
      <ConfirmDialog open={asking === 'accept'} onOpenChange={(open) => { if (!open) setAsking(null) }} busy={busy !== null} tone="default" title={t('orders.acceptTitle', { computer: sender.name })}
        description={t('orders.acceptBody', { computer: sender.name })} confirmLabel={t('orders.acceptConfirm')} onConfirm={accept} testId="accept-orders-dialog" confirmTestId="accept-orders-confirm">
        <ul className="list-disc space-y-1 pl-4 text-muted-foreground">
          <AcceptedMeans phone={sender.phone} />
        </ul>
      </ConfirmDialog>
    </li>
  )
}

/** Which of the person's other computers and phones this one works for, and which phones it tells things. */
export function OrdersCard() {
  const { t } = useTranslation('cloudProfiles')
  const { computers, orders: { ready, from } } = useCloud()
  // With a cloud that does not carry orders there is none to turn on; what is on can still be turned off.
  const others: Sender[] = computers.filter(({ here, state }) => !here && state === 'approved')
  const listed = ready ? others : others.filter(({ id, notices }) => notices || from.includes(id))
  return (
    <SettingsCard title={t('orders.title')} description={t('orders.body')} data-testid="cloud-orders">
      {!ready && <p className="text-body text-muted-foreground" data-testid="orders-not-yet">{t('orders.notYet')}</p>}
      {ready && !others.length && <p className="text-body text-muted-foreground">{t('orders.nobody')}</p>}
      {listed.length > 0 && <ul className="divide-y divide-border">{listed.map((sender) => <AcceptsOrders key={sender.id} sender={sender} on={from.includes(sender.id)} ready={ready} />)}</ul>}
    </SettingsCard>
  )
}

/** The newest page put before what was read already. With nothing in common there may be some between them, so it starts again from it. */
function withNewest(before: Page | null, newest: Page): Page {
  const ids = new Set(newest.orders.map(({ id }) => id)), older = before?.orders.filter(({ id }) => !ids.has(id)) ?? []
  return !before || older.length === before.orders.length ? newest : { orders: [...newest.orders, ...older], next: older.length ? before.next : newest.next }
}
interface Page { orders: OrderView[]; next: string | null }

/** Everything that was asked between the person's computers and phones, in both directions: who, what, when and how it ended. */
export function OrdersHistoryCard() {
  const { t } = useTranslation('cloudProfiles')
  const { orders: { ready, sent }, recent } = useCloud()
  const { projects } = useDesktop()
  const [page, setPage] = useState<Page | null>(null)
  const { busy, run } = useCloudAction()
  /** Only the last answer counts, and none when this is not there any more. */
  const asked = useRef(0)
  // What went from here is in the view; what came is told by its notice.
  useEffect(() => {
    if (!ready) return
    const mine = ++asked.current
    void cloudApi.orders().then((newest) => { if (mine === asked.current) setPage((before) => withNewest(before, newest)) }, () => undefined)
  }, [ready, sent, recent])
  useEffect(() => () => { asked.current = -1 }, [])
  if (!ready || !page) return null
  const older = async (): Promise<void> => {
    const next = await run('older', () => cloudApi.orders(page.next!))
    if (next) setPage((before) => { const ids = new Set(before?.orders.map(({ id }) => id)); return { orders: [...before?.orders ?? [], ...next.orders.filter(({ id }) => !ids.has(id))], next: next.next } })
  }
  return (
    <SettingsCard title={t('orders.history.title')} description={t('orders.history.body')} data-testid="orders-history">
      {!page.orders.length && <p className="text-body text-muted-foreground">{t('orders.history.empty')}</p>}
      <ul className="divide-y divide-border empty:hidden">
        {page.orders.map((order) => {
          const why = orderWhyWords(t, order), project = projects.find(({ id }) => id === order.projectId)?.name
          return (
            <li key={order.id} className="flex flex-wrap items-start gap-2 py-2" data-testid="orders-history-row">
              <div className="min-w-[12rem] flex-1">
                <p className="break-words text-body text-foreground">{orderWords(t, order)}</p>
                <p className="break-words text-caption text-muted-foreground">{[t(order.direction === 'out' ? 'orders.history.to' : 'orders.history.from', { computer: order.computer.name || t('mission.other') }), project, t('orders.when', { when: sinceWords(order.at), state: orderStateWords(t, order) })].filter(Boolean).join(' · ')}</p>
                {why && <p className="break-words text-caption text-muted-foreground">{why}</p>}
              </div>
              <CancelOrder order={order} />
            </li>
          )
        })}
      </ul>
      {page.next && <Button type="button" variant="outline" size="sm" disabled={busy !== null} onClick={() => void older()} data-testid="orders-history-more">{busy && <Loader2 className="mr-1.5 h-3 w-3 animate-spin" aria-hidden />}{t('orders.history.more')}</Button>}
    </SettingsCard>
  )
}
