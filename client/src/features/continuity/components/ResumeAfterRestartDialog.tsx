import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { History } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '../../../components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../../../components/ui/dialog'
import { fetchResumeOffers, settleResumeOffers, type ResumeOffer } from '../../../lib/continuity-api'
import { sendAgentMessage } from '../../missions/lib/agent-api'
import { resumeQueueId } from '../lib/continuity-model'
import { startupQueue } from '../../../lib/startup-queue'

type RowKey = `mission:${string}`

/**
 * "Pick up where you left off": after a restart (quit, update or an
 * unexpected stop), lists the mission turns that were cut. Nothing resumes
 * until the person clicks Resume: a mission continues its own provider session
 * with a short continuation message. "Not now" dismisses the offers. (A Spec
 * the agent builds alone needs no offer: its supervisor takes it up again.)
 */
export function ResumeAfterRestartDialog() {
  const { t, i18n } = useTranslation('safety')
  const [offers, setOffers] = useState<ResumeOffer[] | null>(null)
  const [open, setOpen] = useState(false)
  const [selected, setSelected] = useState<Set<RowKey>>(new Set())
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [failed, setFailed] = useState<Set<RowKey>>(new Set())
  const [decided, setDecided] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    fetchResumeOffers(controller.signal)
      .then((result) => setOffers(result.offers))
      .catch(() => setOffers([]))
    return () => controller.abort()
  }, [])

  // Open once per launch, as soon as the offers are known and there is one.
  // The startup queue learns either way: offers defer the product tour.
  useEffect(() => {
    if (decided || offers === null) return
    const present = offers.length > 0
    startupQueue.report('resume', present)
    if (!present) return
    setSelected(new Set<RowKey>(offers.map((o) => `mission:${o.conversationId}` as RowKey)))
    setOpen(true)
    setDecided(true)
  }, [decided, offers])

  // The only modal allowed at launch: hold the queue (tour, update card, attention toasts) while open.
  useEffect(() => {
    if (!open) return
    return startupQueue.hold('resume')
  }, [open])

  const toggle = useCallback((key: RowKey, on: boolean) => {
    setSelected((current) => {
      const next = new Set(current)
      if (on) next.add(key)
      else next.delete(key)
      return next
    })
  }, [])

  const allKeys = useMemo(() => (offers ?? []).map((o) => `mission:${o.conversationId}` as RowKey), [offers])
  const allSelected = allKeys.length > 0 && allKeys.every((key) => selected.has(key))
  const busy = progress !== null

  async function resumeSelected() {
    const missions = (offers ?? []).filter((o) => selected.has(`mission:${o.conversationId}`))
    const total = missions.length
    if (total === 0) return
    const failures = new Set<RowKey>()
    let done = 0
    setProgress({ done, total })
    for (const offer of missions) {
      try {
        await sendAgentMessage(offer.conversationId, t(`resume.prompt.${offer.trigger}`), { queueId: resumeQueueId(offer) })
        await settleResumeOffers([offer.conversationId])
      } catch {
        failures.add(`mission:${offer.conversationId}`)
      }
      setProgress({ done: ++done, total })
    }
    setProgress(null)
    setFailed(failures)
    if (failures.size === 0) {
      // Offers the person left unticked are dismissed: they chose not to resume them.
      const skipped = (offers ?? []).filter((o) => !selected.has(`mission:${o.conversationId}`)).map((o) => o.conversationId)
      if (skipped.length > 0) await settleResumeOffers(skipped).catch(() => undefined)
      setOpen(false)
      toast.success(t('resume.resumed', { count: total }))
    }
  }

  async function notNow() {
    await settleResumeOffers((offers ?? []).map((o) => o.conversationId)).catch(() => undefined)
    setOpen(false)
  }

  const selectedCount = allKeys.filter((key) => selected.has(key)).length
  const time = (iso: string) => new Date(iso).toLocaleTimeString(i18n.language, { hour: '2-digit', minute: '2-digit' })
  const triggers = new Set((offers ?? []).map((o) => o.trigger))
  const description = triggers.size === 1 ? t(`resume.description.${[...triggers][0]}`) : t('resume.description.mixed')

  // Esc / outside click only hide it for this launch: the offers stay and come back on
  // the next start. Only the explicit "Not now" button discards them.
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !busy) setOpen(false) }}>
      <DialogContent size="form">
        <DialogHeader icon={<History />}>
          <DialogTitle>{t('resume.title')}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <div className="flex flex-col gap-3">
            {allKeys.length > 1 && (
              <label className="flex items-center gap-2 text-label text-muted-foreground">
                <input
                  type="checkbox"
                  checked={allSelected}
                  disabled={busy}
                  onChange={(event) => setSelected(event.target.checked ? new Set(allKeys) : new Set())}
                />
                {t('resume.selectAll')}
              </label>
            )}
            {(offers ?? []).length > 0 && (
              <section aria-labelledby="resume-missions-heading" className="flex flex-col gap-1.5">
                <h3 id="resume-missions-heading" className="text-label font-medium text-muted-foreground">{t('resume.missions', { count: offers!.length })}</h3>
                {offers!.map((offer) => {
                  const key = `mission:${offer.conversationId}` as RowKey
                  return (
                    <label key={key} className="flex items-start gap-2 rounded-control px-2 py-1.5 hover:bg-muted/40">
                      <input type="checkbox" className="mt-0.5" checked={selected.has(key)} disabled={busy} onChange={(event) => toggle(key, event.target.checked)} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-body text-foreground">{offer.title ?? t('resume.untitled')}</span>
                        <span className="block text-caption text-muted-foreground">
                          {t(`resume.trigger.${offer.trigger}`)} · {t('resume.startedAt', { time: time(offer.startedAt) })}
                        </span>
                        {failed.has(key) && <span role="alert" className="block text-caption text-accent-warning">{t('resume.failed')}</span>}
                      </span>
                    </label>
                  )
                })}
              </section>
            )}
            <p className="text-caption text-muted-foreground">{t('resume.nothingAutomatic')}</p>
          </div>
        </DialogBody>
        <DialogFooter start={progress ? <span className="text-caption text-muted-foreground" role="status">{t('resume.progress', { done: progress.done, total: progress.total })}</span> : undefined}>
          <Button variant="ghost" disabled={busy} onClick={() => void notNow()}>{t('resume.notNow')}</Button>
          <Button disabled={busy || selectedCount === 0} onClick={() => void resumeSelected()}>
            {t('resume.resume', { count: selectedCount })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
