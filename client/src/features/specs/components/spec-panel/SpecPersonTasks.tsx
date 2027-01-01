// What waits for the person on a Spec: one row for each thing, with what they can do
// about it. Nothing here is decided by the agent. `readOnly`: the computer that was building it is not
// in the account any more, so what it asked is read here and answered once the Spec is continued here.

import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Loader2 } from 'lucide-react'
import { Button } from '../../../../components/ui/button'
import { ConfirmDialog } from '../../../../components/ui/confirm-dialog'
import { RunStateGlyph } from '../../../../components/ui/run-state/run-state-glyph'
import { formatElapsed } from '../../../../lib/format-duration'
import { notifyError } from '../../../../lib/notify-error'
import { openExternalUrl } from '../../../../lib/tauri-shell'
import { cn } from '../../../../lib/utils'
import { PRIMARY_ACTION, RunPrimaryButton } from '../../../missions/components/run-primary'
import { specApi, untilDone } from '../../lib/spec-record-api'
import { notDeliveredWords } from '../../lib/refusal-words'
import { abandonedTasks, personTasks, type PersonTask, type SpecAmendment, type SpecStanding, type SpecStop } from '../../lib/spec-record'
import { stopWords } from './spec-words'
import { useCommandConsent } from './CommandsElsewhere'
import { startInConversation } from './spec-conversation'
import { useSpecAction } from './spec-actions'

/** One thing that waits for the person, with what they can do about it. */
export function Task({ state, children, actions, testId }: { state: 'review' | 'blocked' | 'needs-input'; children: ReactNode; actions: ReactNode; testId: string }) {
  return (
    <li data-testid={testId} className="flex flex-wrap items-start gap-x-3 gap-y-2 py-2.5">
      <RunStateGlyph state={state} size="sm" className="mt-0.5" />
      <div className="min-w-[12rem] flex-1 text-body text-foreground">{children}</div>
      {actions && <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">{actions}</div>}
    </li>
  )
}

/** What the agent asks to change in the criteria: what it says now, what it would say and why. */
export function AmendmentWords({ amendment }: { amendment: SpecAmendment }) {
  const { t } = useTranslation('specPanel')
  return (
    <>
      <p className="font-medium">{t(`tasks.amendment.asks.${amendment.change}`, { id: amendment.criterionId })}</p>
      {amendment.before && <p className="mt-0.5 break-words text-muted-foreground line-through">{amendment.before}</p>}
      {amendment.after && <p className="mt-0.5 break-words">{amendment.after}</p>}
      {amendment.shown && <p className="mt-0.5 break-words text-muted-foreground">{t('card.shown', { how: amendment.shown })}</p>}
      <p className="mt-0.5 break-words text-caption text-muted-foreground">{amendment.reason}</p>
    </>
  )
}

/** Why it stopped. */
export function StopWords({ stop }: { stop: SpecStop }) {
  const { t } = useTranslation('specPanel'), { headline, detail } = stopWords(t, stop)
  return (
    <>
      <p className="font-medium">{headline}</p>
      <p className="mt-0.5 break-words text-muted-foreground">{detail}</p>
    </>
  )
}

/** The way to look at what was built, beside the question about it: an address of this computer, or of its network when it has no other. */
function SeeAt({ at }: { at: SpecStanding['seeAt'] }) {
  const { t } = useTranslation('specPanel')
  const urls = at?.local.length ? at.local : at?.network ?? []
  if (!urls.length) return null
  return (
    <p data-testid="spec-see-at" className="mt-0.5 flex flex-wrap items-baseline gap-x-1.5">
      <span>{t('tasks.seeAt')}</span>
      {urls.map((url) => <button key={url} type="button" onClick={() => void openExternalUrl(url)} className="min-w-0 break-all rounded-sm text-left text-accent-info underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary">{url}</button>)}
    </p>
  )
}

export function SpecPersonTasks({ projectId, standing, conversationId, readOnly = false, onChanged, onRelaunch, onStarted }: {
  projectId: string
  standing: SpecStanding
  conversationId?: string | null
  readOnly?: boolean
  onChanged: () => void | Promise<void>
  /** Opens the launch dialog to send a stopped Spec out again with other rules. */
  /** `asItWas`: its agent could not work, so it lacked nothing else. */
  onRelaunch: (asItWas: boolean) => void
  onStarted?: (conversationId: string) => void
}) {
  const { t } = useTranslation('specPanel')
  const { busy, run } = useSpecAction(onChanged)
  const [elapsed, setElapsed] = useState(0)
  const [confirm, setConfirm] = useState<'findings' | 'discard' | null>(null)
  const { record } = standing
  const consent = useCommandConsent(projectId, { spec: record.id }, onChanged)
  const tasks = readOnly ? abandonedTasks(standing) : personTasks(standing)
  if (!tasks.length) return null

  const deliver = (acceptOpenFindings: boolean): void => {
    setElapsed(0)
    void run('deliver', async () => {
      const answer = await untilDone(() => specApi.deliver(projectId, record.id, acceptOpenFindings ? { acceptOpenFindings: true } : {}), setElapsed)
      if (answer.delivered) toast.success(t('deliver.done'))
      else notifyError(t('deliver.notDelivered'), { detail: notDeliveredWords(t, answer), id: `spec-deliver:${record.id}`, duration: 15_000 })
    })
  }
  const resumeLive = (): void => {
    void consent.ask(() => void run('resume', async () => {
      onStarted?.(await startInConversation(projectId, record, 'live', conversationId))
    }))
  }
  const spinner = (name: string): ReactNode => busy === name ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> : null

  const row = (task: PersonTask): ReactNode => {
    if (task.kind === 'amendment') {
      const { amendment } = task
      return (
        <Task key={amendment.id} state="needs-input" testId="spec-task-amendment" actions={!readOnly && <>
          <Button type="button" variant="ghost" size="sm" disabled={busy !== null} data-testid="spec-amendment-reject" onClick={() => void run(`reject:${amendment.id}`, () => specApi.answerAmendment(projectId, record.id, amendment.id, false))}>{t('tasks.amendment.reject')}</Button>
          <Button type="button" size="sm" disabled={busy !== null} data-testid="spec-amendment-accept" onClick={() => void run(`accept:${amendment.id}`, () => specApi.answerAmendment(projectId, record.id, amendment.id, true))}>{spinner(`accept:${amendment.id}`)}{t('tasks.amendment.accept')}</Button>
        </>}>
          <AmendmentWords amendment={amendment} />
        </Task>
      )
    }
    if (task.kind === 'deliver') {
      return (
        <Task key="deliver" state="review" testId="spec-task-deliver" actions={
          <RunPrimaryButton primary={{ id: 'deliver', label: t('tasks.deliver.action'), kind: 'outward' }} disabled={busy !== null} data-testid="spec-deliver" onClick={() => deliver(false)} className={PRIMARY_ACTION}>
            {spinner('deliver')}{busy === 'deliver' ? t('deliver.delivering', { elapsed: formatElapsed(elapsed) }) : t('tasks.deliver.action')}
          </RunPrimaryButton>
        }>
          <p className="font-medium">{t('tasks.deliver.ready')}</p>
          <SeeAt at={standing.seeAt} />
          <p className="mt-0.5 text-muted-foreground">{t('tasks.deliver.detail')}</p>
        </Task>
      )
    }
    if (task.kind === 'redeliver') {
      // Before the merge of what is out already, which would leave this out.
      return (
        <Task key="redeliver" state="review" testId="spec-task-redeliver" actions={
          <RunPrimaryButton primary={{ id: 'redeliver', label: t('tasks.redeliver.action'), kind: 'outward', rank: 5 }} disabled={busy !== null} data-testid="spec-redeliver" onClick={() => deliver(false)} className={PRIMARY_ACTION}>
            {spinner('deliver')}{busy === 'deliver' ? t('deliver.delivering', { elapsed: formatElapsed(elapsed) }) : t('tasks.redeliver.action')}
          </RunPrimaryButton>
        }>
          <p className="font-medium">{t('tasks.redeliver.ready')}</p>
          <SeeAt at={standing.seeAt} />
          <p className="mt-0.5 text-muted-foreground">{t('tasks.redeliver.detail')}</p>
        </Task>
      )
    }
    if (task.kind === 'findings') {
      return (
        <Task key="findings" state="blocked" testId="spec-task-findings" actions={
          <Button type="button" variant="outline" size="sm" disabled={busy !== null} data-testid="spec-deliver-with-findings" onClick={() => setConfirm('findings')}>
            {spinner('deliver')}{busy === 'deliver' ? t('deliver.delivering', { elapsed: formatElapsed(elapsed) }) : t('tasks.findings.action')}
          </Button>
        }>
          <p className="font-medium">{t('tasks.findings.title', { count: task.ids.length, ids: task.ids.join(', ') })}</p>
          <SeeAt at={standing.seeAt} />
          <p className="mt-0.5 text-muted-foreground">{t('tasks.findings.detail')}</p>
        </Task>
      )
    }
    if (task.kind === 'fill-in') {
      const { decision } = task, name = `fill-in:${decision.id}`
      return (
        <Task key={name} state="needs-input" testId="spec-task-fill-in" actions={
          <Button type="button" variant="outline" size="sm" disabled={busy !== null} data-testid="spec-filled-in" onClick={() => void run(name, () => specApi.fillIn(projectId, record.id, decision.id, true))}>{spinner(name)}{t('tasks.fillIn.action')}</Button>
        }>
          <p className="break-words font-medium">{decision.text}</p>
          <p className="mt-0.5 text-muted-foreground">{t('tasks.fillIn.detail')}</p>
        </Task>
      )
    }
    const asItWas = !!task.stop.code
    const relaunch = <Button type="button" variant={asItWas ? 'default' : 'outline'} size="sm" disabled={busy !== null} data-testid="spec-stopped-relaunch" onClick={() => onRelaunch(asItWas)}>{asItWas ? `${t('launch.confirm.relaunch')}…` : t('tasks.stopped.relaunch')}</Button>
    const resume = <Button type="button" variant={asItWas ? 'outline' : 'default'} size="sm" disabled={busy !== null} data-testid="spec-stopped-resume" onClick={resumeLive}>{spinner('resume')}{t('tasks.stopped.resume')}</Button>
    return (
      <Task key="stopped" state="blocked" testId="spec-task-stopped" actions={!readOnly && <>
        <Button type="button" variant="ghost" size="sm" disabled={busy !== null} data-testid="spec-stopped-discard" onClick={() => setConfirm('discard')}>{t('tasks.stopped.discard')}</Button>
        {asItWas ? <>{resume}{relaunch}</> : <>{relaunch}{resume}</>}
      </>}>
        <StopWords stop={task.stop} />
      </Task>
    )
  }

  // Everything passes while they may be reading further down: the last question of a build stays in sight wherever the panel is scrolled.
  // The shadow covers what passes above it, up to the edge of a panel with a margin inside.
  const lastQuestion = tasks.some(({ kind }) => kind === 'deliver' || kind === 'redeliver')
  return (
    <>
      <div data-sticky={lastQuestion} className={cn(lastQuestion && 'sticky top-0 z-10 -mt-1 bg-popover pt-1 shadow-[0_-12px_0_0_var(--color-popover)]')}>
        <ul data-testid="spec-person-tasks" aria-label={t('tasks.heading')} className="divide-y divide-border/50 rounded-card border border-border bg-muted/40 px-3">{tasks.map(row)}</ul>
      </div>
      {consent.dialog}
      <ConfirmDialog open={confirm === 'findings'} onOpenChange={(open) => { if (!open) setConfirm(null) }} tone="default" title={t('tasks.findings.confirmTitle')} description={t('tasks.findings.confirmBody')}
        confirmLabel={t('tasks.findings.action')} onConfirm={() => { setConfirm(null); deliver(true) }} testId="spec-findings-confirm" />
      <ConfirmDialog open={confirm === 'discard'} onOpenChange={(open) => { if (!open) setConfirm(null) }} title={t('discard.confirmTitle')} description={t('discard.confirmBody')}
        confirmLabel={t('discard.action')} onConfirm={() => { setConfirm(null); void run('discard', () => specApi.discard(projectId, record.id)) }} testId="spec-discard-confirm" />
    </>
  )
}
