// What the person can decide from here of a Spec that another of their computers is building: the same rows as when it is
// built here, but each answer goes as an order to that computer, which does it once it finds it. What it says it lets be
// decided (`asks`) is all there is to ask: with an older version, or without its leave, there is nothing.

import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2 } from 'lucide-react'
import { Button } from '../../../../components/ui/button'
import { ConfirmDialog } from '../../../../components/ui/confirm-dialog'
import { OrderStatus } from '../../../cloud-profiles/components/OrderStatus'
import { useAskable, useOrders } from '../../../cloud-profiles/hooks/useOrders'
import { isOpen } from '../../../cloud-profiles/lib/order-words'
import type { BuildView } from '../../../cloud-profiles/lib/types'
import { PRIMARY_ACTION, RunPrimaryButton } from '../../../missions/components/run-primary'
import { useSpecTurnElsewhere } from '../../hooks/useBuiltElsewhere'
import type { SpecStanding } from '../../lib/spec-record'
import { AmendmentWords, Task } from './SpecPersonTasks'
import { stopWords } from './spec-words'

export function SpecOrders({ projectId, standing: { record }, build, onRelaunch }: {
  projectId: string
  standing: SpecStanding
  build: BuildView
  /** Opens the dialog that has it built again there, or on another one. */
  onRelaunch: () => void
}) {
  const { t } = useTranslation('specPanel')
  const { t: tc } = useTranslation('cloudProfiles')
  // Of a whole chain, whoever has the turn of this Spec is who answers for it.
  const turn = useSpecTurnElsewhere(projectId, record.id) ?? build
  const at = useAskable(turn.computer.id, projectId)
  const { orders, busy, asked, ask } = useOrders(projectId, `spec/${record.id}`)
  /** What the question is about, as it was when it was asked: if it has changed since, that computer does nothing and says so. */
  const [confirm, setConfirm] = useState<{ kind: 'stop'; seen: string } | { kind: 'findings'; seen: string; findings: Array<{ id: string; text: string }> } | { kind: 'discard' } | null>(null)
  /** The change that each answer was given to: an order says only that it is an answer. */
  const [answers, setAnswers] = useState<Record<string, string>>({})
  if (!at) return null
  const { computer: { id: to, name: computer }, why } = at, asks = why ? undefined : turn.progress?.asks

  const changes = (asks?.changes ?? []).flatMap(({ id, seen }) => { const amendment = record.amendments.find((one) => one.id === id && one.state === 'pending'); return amendment ? [{ amendment, seen }] : [] })
  const delivery = asks?.delivery, blocking = (delivery?.findings ?? []).map((id) => ({ id, text: record.findings.find((finding) => finding.id === id)?.text ?? '' }))
  const stop = !why && record.state === 'stopped' ? record.stop : undefined
  const answered = (change: string): boolean => orders.some((order) => order.id === answers[change] && isOpen(order))
  const isEnding = asked('spec.stop', 'spec.discard')
  const answer = async (change: string, seen: string, accept: boolean): Promise<void> => {
    const order = await ask({ to, kind: 'spec.answer', seen, change, accept })
    if (order) setAnswers((before) => ({ ...before, [change]: order.id }))
  }
  const deliver = (seen: string, acceptFindings: string[]): void => { void ask({ to, kind: 'spec.deliver', seen, acceptFindings }) }
  const close = (open: boolean): void => { if (!open) setConfirm(null) }
  const spinner = (kind: string) => busy === `order:${kind}` ? <Loader2 className="mr-1.5 h-3 w-3 animate-spin" aria-hidden /> : null
  const words = stop && stopWords(t, stop)

  return (
    <section className="space-y-2" data-testid="spec-orders" aria-label={tc('orders.there.ask', { computer })}>
      {why && <p className="text-caption text-muted-foreground" data-testid="spec-orders-why">{why === 'notAccepting' ? tc('orders.there.howToAllow', { computer }) : t('common:labelled', { label: computer, value: tc(`orders.where.${why}`) })}</p>}
      {(changes.length > 0 || delivery || stop) && (
        <ul aria-label={t('tasks.heading')} className="divide-y divide-border/50 rounded-card border border-border bg-muted/40 px-3">
          {changes.map(({ amendment, seen }) => (
            <Task key={amendment.id} state="needs-input" testId="spec-order-amendment" actions={<>
              <Button type="button" variant="ghost" size="sm" disabled={busy !== null || isEnding || answered(amendment.id)} data-testid="spec-order-reject" onClick={() => void answer(amendment.id, seen, false)}>{t('tasks.amendment.reject')}</Button>
              <Button type="button" size="sm" disabled={busy !== null || isEnding || answered(amendment.id)} data-testid="spec-order-accept" onClick={() => void answer(amendment.id, seen, true)}>{t('tasks.amendment.accept')}</Button>
            </>}><AmendmentWords amendment={amendment} /></Task>
          ))}
          {delivery?.waits === 'word' && (
            <Task state="review" testId="spec-order-deliver-row" actions={
              <RunPrimaryButton primary={{ id: 'deliver', label: t('tasks.deliver.action'), kind: 'outward' }} disabled={busy !== null || isEnding || asked('spec.deliver')} data-testid="spec-order-deliver" onClick={() => deliver(delivery.seen, [])} className={PRIMARY_ACTION}>{spinner('spec.deliver')}{t('tasks.deliver.action')}</RunPrimaryButton>
            }>
              <p className="font-medium">{t('tasks.deliver.ready')}</p>
              <p className="mt-0.5 text-muted-foreground">{t('tasks.deliver.detail')}</p>
            </Task>
          )}
          {delivery?.waits === 'findings' && (
            <Task state="blocked" testId="spec-order-findings" actions={
              <Button type="button" variant="outline" size="sm" disabled={busy !== null || isEnding || asked('spec.deliver')} data-testid="spec-order-deliver-with-findings" onClick={() => setConfirm({ kind: 'findings', seen: delivery.seen, findings: blocking })}>{spinner('spec.deliver')}{t('tasks.findings.action')}</Button>
            }>
              <p className="font-medium">{t('tasks.findings.title', { count: blocking.length, ids: blocking.map(({ id }) => id).join(', ') })}</p>
              <p className="mt-0.5 text-muted-foreground">{t('tasks.findings.detail')}</p>
            </Task>
          )}
          {words && (
            <Task state="blocked" testId="spec-order-stopped" actions={<>
              <Button type="button" variant="ghost" size="sm" disabled={busy !== null || isEnding} data-testid="spec-order-discard" onClick={() => setConfirm({ kind: 'discard' })}>{spinner('spec.discard')}{t('tasks.stopped.discard')}</Button>
              <Button type="button" variant="outline" size="sm" disabled={busy !== null || isEnding || asked('spec.start')} data-testid="spec-order-again" onClick={onRelaunch}>{tc('orders.there.again')}</Button>
            </>}>
              <p className="font-medium">{words.headline}</p>
              <p className="mt-0.5 break-words text-muted-foreground">{words.detail}</p>
            </Task>
          )}
        </ul>
      )}
      {asks?.build && (
        <div className="flex flex-wrap items-center justify-end gap-2">
          <p className="mr-auto min-w-[12rem] flex-1 text-caption text-muted-foreground">{tc('orders.there.ask', { computer })}</p>
          <Button type="button" variant="outline" size="sm" disabled={busy !== null || isEnding} data-testid="spec-order-stop" onClick={() => setConfirm({ kind: 'stop', seen: asks.build! })}>{spinner('spec.stop')}{tc('orders.there.stop')}</Button>
        </div>
      )}
      <OrderStatus orders={orders} />

      <ConfirmDialog open={confirm?.kind === 'stop'} onOpenChange={close} title={tc('orders.there.stopTitle', { computer })} description={tc('orders.there.stopBody')} confirmLabel={t('stopBuild.confirm')}
        onConfirm={() => { if (confirm?.kind === 'stop') void ask({ to, kind: 'spec.stop', seen: confirm.seen }); setConfirm(null) }} testId="spec-order-stop-dialog" confirmTestId="spec-order-stop-confirm" />
      <ConfirmDialog open={confirm?.kind === 'findings'} onOpenChange={close} tone="default" title={t('tasks.findings.confirmTitle')} description={t('tasks.findings.confirmBody')} confirmLabel={t('tasks.findings.action')}
        onConfirm={() => { if (confirm?.kind === 'findings') deliver(confirm.seen, confirm.findings.map(({ id }) => id)); setConfirm(null) }} testId="spec-order-findings-dialog" confirmTestId="spec-order-findings-confirm">
        <ul className="list-disc space-y-1 pl-4 text-foreground">{confirm?.kind === 'findings' && confirm.findings.map(({ id, text }) => <li key={id} className="break-words">{id}{text && `: ${text}`}</li>)}</ul>
      </ConfirmDialog>
      <ConfirmDialog open={confirm?.kind === 'discard'} onOpenChange={close} title={t('discard.confirmTitle')} description={t('discard.confirmBody')} confirmLabel={t('discard.action')}
        onConfirm={() => { setConfirm(null); void ask({ to, kind: 'spec.discard' }) }} testId="spec-order-discard-dialog" confirmTestId="spec-order-discard-confirm" />
    </section>
  )
}
