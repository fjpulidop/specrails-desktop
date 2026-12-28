// Merging what a Spec, or a chain, delivered: one row that says whether GitHub lets it in now,
// and a button for the person. Specrails merges it itself, exactly as its checks passed; the
// agent never does. While it cannot be merged yet, the row says why, and reads GitHub again.
// What its agent can put right (a conflict, failing checks, a branch behind) the button asks it
// to, in its own mission; the row then says it is at it until the pull request moves on.
// Where there is no remote, it is the same with the branch it stayed on, and Git instead of
// GitHub: it goes in on this computer, or the row has the command to do it by hand.

import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Check, Copy, GitMerge, Loader2, RotateCw, Wrench } from 'lucide-react'
import { ConfirmDialog } from '../../../../components/ui/confirm-dialog'
import { RunStateGlyph } from '../../../../components/ui/run-state/run-state-glyph'
import { cn } from '../../../../lib/utils'
import { PRIMARY_ACTION, RunPrimaryButton } from '../../../missions/components/run-primary'
import { useCopyFeedback } from '../../../missions/hooks/useCopyFeedback'
import { specApi, untilDone } from '../../lib/spec-record-api'
import { RESOLVE_REASONS, type MergeView } from '../../lib/spec-record'
import { useSpecAction } from '../spec-panel/spec-actions'

/** How often GitHub is read again while the row is in sight and the delivery is not in yet. */
export const MERGE_REFRESH_MS = 30_000

type Target = { spec: number } | { chain: string }

/** Whether the target's delivery can be merged now; read again every half minute and whenever `refreshKey` changes. */
export function useMergeState(projectId: string, target: Target, refreshKey?: string): { view: MergeView | null; refresh: () => void; set: (view: MergeView) => void } {
  const [view, setView] = useState<MergeView | null>(null)
  const key = 'spec' in target ? `spec:${target.spec}` : `chain:${target.chain}`
  const read = useCallback(async (): Promise<void> => {
    try { setView('spec' in target ? await specApi.mergeState(projectId, target.spec) : await specApi.chainMergeState(projectId, target.chain)) } catch { /* the row stays as it was; the next read may answer */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, key])
  useEffect(() => { void read() }, [read, refreshKey])
  const settled = view?.state === 'merged' || view?.state === 'none'
  useEffect(() => {
    if (settled) return undefined
    const timer = setInterval(() => { void read() }, MERGE_REFRESH_MS)
    return () => clearInterval(timer)
  }, [read, settled])
  return { view, refresh: () => { void read() }, set: setView }
}

const prName = (pr: MergeView['pullRequests'][number]): string => pr.number ? `#${pr.number}` : pr.url
/** A few files by name, and how many more there are. */
const FILES_SHOWN = 3
const fileNames = (files: readonly string[]): string => [files.slice(0, FILES_SHOWN).join(', '), files.length > FILES_SHOWN ? `+${files.length - FILES_SHOWN}` : ''].filter(Boolean).join(' ')

/** What the person can type instead of pressing. */
function CommandToCopy({ command }: { command: string }) {
  const { t } = useTranslation(['specPanel', 'common'])
  const { copied, copy } = useCopyFeedback(), label = copied ? t('common:actions.copied') : t('common:actions.copy')
  return (
    <div className="mt-1.5" data-testid="spec-merge-command">
      <p className="text-caption text-muted-foreground">{t('merge.byHand')}</p>
      <div className="flex min-w-0 items-start gap-1">
        <code className="min-w-0 select-text break-all py-0.5 font-mono text-caption text-foreground">{command}</code>
        <button type="button" aria-label={label} title={label} onClick={() => void copy(command)} data-testid="spec-merge-copy"
          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-control text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
          {copied ? <Check className="h-3 w-3" aria-hidden /> : <Copy className="h-3 w-3" aria-hidden />}
        </button>
        <span className="sr-only" aria-live="polite">{copied ? t('common:actions.copied') : ''}</span>
      </div>
    </div>
  )
}

export function MergeRow({ projectId, target, refreshKey, onMerged, chainName, className }: {
  projectId: string
  target: Target
  /** Read GitHub again when this changes (the Spec or chain moved). */
  refreshKey?: string
  onMerged?: () => void
  /** Shown on a Spec of a chain: what is merged is the chain's pull request, or its branch, for all its Specs. */
  chainName?: string
  className?: string
}) {
  const { t } = useTranslation('specPanel')
  const { view, refresh, set } = useMergeState(projectId, target, refreshKey)
  const { busy, run } = useSpecAction(() => { refresh(); onMerged?.() })
  const [confirming, setConfirming] = useState(false)
  if (!view || view.state === 'none' || view.state === 'merged' || view.elsewhere) return null
  const open = view.pullRequests.filter((pr) => pr.state !== 'merged'), here = (view.branches ?? []).filter((item) => item.state !== 'merged')
  const base = [...open, ...here].find((item) => item.base)?.base ?? 'main'
  const names = [...new Set([...open.map(prName), ...here.map((item) => item.branch)])].join(', ')
  const ready = view.state === 'ready'
  // What holds it back is on this computer.
  const held = open.some((pr) => pr.state === view.reason) ? undefined : here.find((item) => item.state === view.reason)
  // Closed without being merged: nothing can merge it any more. Its Specs stop shortly, to be launched again or discarded.
  const closed = view.reason === 'closed'
  // Its address came with the record, and it is of no repository of the project: nothing is done to it from here.
  const foreign = view.reason === 'foreign'
  // It is on its remote and its pull request could not be opened: only that step is tried again.
  const unopened = view.reason === 'not-opened', reasonOf = view.unopened?.find((part) => part.why)
  const branches = [...new Set((view.unopened ?? []).map((part) => part.branch))].join(', ')
  // What its agent can put right: the button asks it to, and says so while it is at it.
  const resolving = view.resolving
  const resolvable = !ready && !resolving && view.resolver !== undefined && RESOLVE_REASONS.includes(view.reason ?? '')

  const merge = (): void => {
    void run('merge', async () => {
      const answer = await untilDone(() => 'spec' in target ? specApi.merge(projectId, target.spec) : specApi.mergeChain(projectId, target.chain))
      if (answer.queued.length && !answer.merged.length) toast.success(t('merge.queued', { prs: names }))
      else toast.success(t('merge.done', { prs: names, base }))
    })
  }

  const resolve = (): void => {
    void run('resolve', async () => {
      set('spec' in target ? await specApi.resolve(projectId, target.spec) : await specApi.resolveChain(projectId, target.chain))
      toast.success(t('merge.resolveAsked'))
    })
  }

  const openPullRequest = (): void => {
    void run('open', async () => {
      const { merge: next } = await untilDone(() => 'spec' in target ? specApi.openPullRequest(projectId, target.spec) : specApi.openChainPullRequest(projectId, target.chain))
      set(next)
      if (next.reason !== 'not-opened') toast.success(t('merge.opened', { branches }))
    })
  }

  const detail = unopened ? `${t(`merge.notOpened.${reasonOf?.why ?? 'unknown'}`, { detail: reasonOf?.detail ?? '' })} ${t('merge.unopenedDetail')}` : ready ? [...(open.length ? [t('merge.readyDetail')] : []), ...(here.length ? [t('merge.readyDetailHere')] : [])].join(' ')
    : closed ? t('merge.closedDetail') : foreign ? t('merge.foreignDetail')
    : held ? `${here.length > 1 ? `${held.repository}: ` : ''}${t(`merge.reasonHere.${held.state}`, { base: held.base, files: fileNames(held.files) })}`
    : t(`merge.reason.${view.reason ?? 'unknown'}`, { base })

  const empty = !!view.toFillIn?.length && (
    <div className="break-words" data-testid="spec-merge-fill-in">
      <p>{t('merge.toFillIn')}</p>
      <ul className="list-disc space-y-0.5 pl-4 text-foreground">{view.toFillIn.map(({ spec, id, text }) => <li key={`${spec}:${id}`}>{text}</li>)}</ul>
    </div>
  )

  return (
    <div data-testid="spec-merge" data-merge-state={resolving ? 'resolving' : view.state} data-merge-reason={view.reason ?? ''}
      className={cn('flex flex-wrap items-start gap-x-3 gap-y-2 rounded-card border border-border bg-muted/40 px-3 py-2.5', className)}>
      <RunStateGlyph state={ready ? 'review' : resolving ? 'working' : view.reason === 'checks-pending' || view.reason === 'checking' ? 'queued' : 'blocked'} size="sm" className="mt-0.5" />
      <div className="min-w-[12rem] flex-1 text-body text-foreground">
        {chainName && <p className="mb-0.5 text-caption text-muted-foreground" data-testid="spec-merge-chain">{t(open.length || unopened ? 'merge.withChain' : 'merge.withChainHere', { name: chainName })}</p>}
        <p className="font-medium">{unopened ? t('merge.unopened', { branches }) : ready ? t('merge.ready', { prs: names, base }) : closed ? t('merge.closed', { prs: names }) : foreign ? t('merge.foreign', { prs: names }) : t('merge.waiting', { prs: names })}</p>
        <div className="text-muted-foreground">
          <p className="mt-0.5 break-words" data-testid="spec-merge-detail">{detail}</p>
          {/* What a Spec has empty is asked of the person right above this row; what the others of its chain have, only here. */}
          {'chain' in target && empty && <div className="mt-1.5">{empty}</div>}
        </div>
        {resolving ? <p className="mt-0.5 text-muted-foreground" data-testid="spec-merge-resolving">{t('merge.resolvingDetail')}</p> : held?.command && <CommandToCopy command={held.command} />}
      </div>
      {closed || foreign ? null : resolving ? (
        <RunPrimaryButton primary={{ id: 'resolving', label: t(`merge.resolving.${resolving.reason}`), kind: 'local' }} disabled onClick={() => undefined} data-testid="spec-merge-action" data-action="resolving" className={PRIMARY_ACTION}>
          <Loader2 className="h-3 w-3 animate-spin" aria-hidden />{t(`merge.resolving.${resolving.reason}`)}
        </RunPrimaryButton>
      ) : unopened ? (
        <RunPrimaryButton primary={{ id: 'open', label: t('merge.open'), kind: 'outward' }} disabled={busy !== null} data-testid="spec-merge-action" data-action="open" onClick={openPullRequest} className={PRIMARY_ACTION}>
          {busy === 'open' ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> : <RotateCw className="h-3.5 w-3.5" aria-hidden />}{busy === 'open' ? t('merge.opening') : t('merge.open')}
        </RunPrimaryButton>
      ) : resolvable ? (
        <RunPrimaryButton primary={{ id: 'resolve', label: t(`merge.resolve.${view.reason}`), kind: 'local' }} disabled={busy !== null} data-testid="spec-merge-action" data-action="resolve" onClick={resolve} className={PRIMARY_ACTION}>
          {busy === 'resolve' ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> : <Wrench className="h-3.5 w-3.5" aria-hidden />}{t(`merge.resolve.${view.reason}`)}
        </RunPrimaryButton>
      ) : (
        <RunPrimaryButton primary={{ id: 'merge', label: t('merge.action'), kind: 'outward' }} disabled={!ready || busy !== null} data-testid="spec-merge-action" data-action="merge" onClick={() => setConfirming(true)} className={PRIMARY_ACTION}>
          {busy === 'merge' ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> : <GitMerge className="h-3.5 w-3.5" aria-hidden />}{busy === 'merge' ? t('merge.merging') : t('merge.action')}
        </RunPrimaryButton>
      )}
      <ConfirmDialog open={confirming} onOpenChange={(next) => { if (!next) setConfirming(false) }} tone="default" title={t('merge.confirmTitle', { prs: names, base })} description={t(open.length ? 'merge.confirmBody' : 'merge.confirmBodyHere', { prs: names, base })}
        confirmLabel={t('merge.action')} onConfirm={() => { setConfirming(false); merge() }} testId="spec-merge-confirm">{empty && <div className="text-body text-muted-foreground">{empty}</div>}</ConfirmDialog>
    </div>
  )
}
