import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Layers } from 'lucide-react'
import { notifyError } from '../../../lib/notify-error'
import { releaseExecutionSlots, type SlotClass, type SlotHolder, type SlotRelease, type SlotsSnapshot } from '../lib/execution-slots-api'

function clock(iso: string | undefined): string {
  if (!iso) return '—'
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

const BUTTON = 'shrink-0 rounded-control px-1.5 py-0.5 text-caption text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary disabled:opacity-50'

function HolderRow({ entry, holder, onRelease, busy }: { entry: SlotClass; holder: SlotHolder; onRelease: (request: SlotRelease) => void; busy: boolean }) {
  const { t } = useTranslation('resources')
  const [confirming, setConfirming] = useState(false)
  const label = holder.label || (holder.pid ? `pid ${holder.pid}` : t('slots.pending'))
  return <li data-testid="execution-slot-holder" className="py-0.5 pl-6 text-caption">
    <div className="flex items-center gap-2">
      <span className="num w-10 shrink-0 text-muted-foreground">#{holder.slot}</span>
      <span className="min-w-0 flex-1 truncate text-foreground" title={label}>
        {label}
        {holder.state === 'stale' && <span className="text-accent-warning"> · {t('slots.stale')}</span>}
      </span>
      <span className="num shrink-0 text-muted-foreground">{clock(holder.since)}</span>
      {holder.state === 'held' && holder.pid && !confirming
        && <button type="button" className={BUTTON} disabled={busy} data-testid="execution-slot-release" onClick={() => setConfirming(true)}>{t('slots.release')}</button>}
    </div>
    {confirming && holder.pid && <div className="flex items-center gap-2 pl-12 pt-0.5" data-testid="execution-slot-confirm">
      <span className="min-w-0 flex-1 text-muted-foreground">{t('slots.releaseConfirm', { slot: holder.slot, name: entry.name })}</span>
      <button type="button" className={BUTTON} disabled={busy} data-testid="execution-slot-release-yes"
        onClick={() => { setConfirming(false); onRelease({ mode: 'force', class: entry.key, slot: holder.slot, pid: holder.pid! }) }}>{t('slots.releaseYes')}</button>
      <button type="button" className={BUTTON} onClick={() => setConfirming(false)}>{t('slots.releaseNo')}</button>
    </div>}
  </li>
}

function ClassRow({ entry, onRelease, busy }: { entry: SlotClass; onRelease: (request: SlotRelease) => void; busy: boolean }) {
  const { t } = useTranslation('resources')
  const held = entry.holders.filter((holder) => holder.state === 'held').length
  const waiting = entry.queue.filter((waiter) => waiter.state === 'waiting')
  return <li data-testid={`execution-slot-class-${entry.key}`}>
    <div className="flex items-center gap-2 px-1 py-0.5 text-caption">
      <span className="min-w-0 flex-1 truncate text-foreground">
        {entry.name}
        <span className="text-muted-foreground"> · {entry.scope === 'machine' ? t('slots.machine') : entry.scope}</span>
        {!entry.declared && <span className="text-accent-warning"> · {t('slots.undeclared')}</span>}
      </span>
      <span className="num shrink-0 text-foreground">{t('slots.held', { held, capacity: entry.capacity ?? '?' })}</span>
      {waiting.length > 0 && <span className="num shrink-0 text-muted-foreground">{t('slots.waiting', { count: waiting.length })}</span>}
    </div>
    <ul>
      {entry.holders.map((holder) => <HolderRow key={`${holder.slot}:${holder.pid ?? ''}`} entry={entry} holder={holder} onRelease={onRelease} busy={busy} />)}
      {waiting.map((waiter) => <li key={`${waiter.pid}:${waiter.since}`} data-testid="execution-slot-waiter" className="flex items-center gap-2 py-0.5 pl-6 text-caption text-muted-foreground">
        <span className="num w-10 shrink-0">{waiter.position}.</span>
        <span className="min-w-0 flex-1 truncate" title={waiter.label}>{waiter.label || `pid ${waiter.pid}`}</span>
        <span className="num shrink-0">{clock(waiter.since)}</span>
      </li>)}
    </ul>
  </li>
}

/**
 * Execution slots in the Resources popover: each declared class with who holds
 * its slots and who waits in line, live. Renders nothing unless the Core
 * supports slots and some project declares a class.
 */
export function ExecutionSlotsSection({ snapshot, onChanged }: { snapshot: SlotsSnapshot | null; onChanged?: () => void }) {
  const { t } = useTranslation('resources')
  const [busy, setBusy] = useState(false)
  if (!snapshot?.available || snapshot.classes.length === 0) return null
  const stale = snapshot.classes.some((entry) => entry.holders.some((holder) => holder.state === 'stale') || entry.queue.some((waiter) => waiter.state === 'stale'))

  async function release(request: SlotRelease) {
    setBusy(true)
    try {
      await releaseExecutionSlots(request)
      onChanged?.()
    } catch (error) {
      notifyError(t('slots.releaseFailed'), { detail: (error as Error).message })
    } finally {
      setBusy(false)
    }
  }

  return <section data-testid="execution-slots" aria-label={t('slots.title')} className="space-y-1">
    <div className="flex items-center gap-1.5 px-1 text-caption text-muted-foreground">
      <Layers className="h-3.5 w-3.5 shrink-0" aria-hidden />
      <span className="flex-1">{t('slots.title')}</span>
      {stale && <button type="button" className={BUTTON} disabled={busy} title={t('slots.cleanUpHint')} data-testid="execution-slots-clean"
        onClick={() => void release({ mode: 'stale' })}>{t('slots.cleanUp')}</button>}
    </div>
    <ul>{snapshot.classes.map((entry) => <ClassRow key={entry.key} entry={entry} onRelease={(request) => void release(request)} busy={busy} />)}</ul>
  </section>
}
