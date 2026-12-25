// Merging what a Spec, or a chain, delivered: one row that says whether GitHub lets it in now,
// and a button for the person. Specrails merges it itself, exactly as its checks passed; the
// agent never does. While it cannot be merged yet, the row says why, and reads GitHub again.
// What its agent can put right (a conflict, failing checks, a branch behind) the button asks it
// to, in its own mission; the row then says it is at it until the pull request moves on.

import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { GitMerge, Loader2, Wrench } from 'lucide-react'
import { ConfirmDialog } from '../../../../components/ui/confirm-dialog'
import { RunStateGlyph } from '../../../../components/ui/run-state/run-state-glyph'
import { cn } from '../../../../lib/utils'
import { PRIMARY_ACTION, RunPrimaryButton } from '../../../missions/components/run-primary'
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

export function MergeRow({ projectId, target, refreshKey, onMerged, chainName, className }: {
  projectId: string
  target: Target
  /** Read GitHub again when this changes (the Spec or chain moved). */
  refreshKey?: string
  onMerged?: () => void
  /** Shown on a Spec of a chain: what is merged is the chain's pull request, for all its Specs. */
  chainName?: string
  className?: string
}) {
  const { t } = useTranslation('specPanel')
  const { view, refresh, set } = useMergeState(projectId, target, refreshKey)
  const { busy, run } = useSpecAction(() => { refresh(); onMerged?.() })
  const [confirming, setConfirming] = useState(false)
  if (!view || view.state === 'none' || view.state === 'merged' || view.elsewhere) return null
  const open = view.pullRequests.filter((pr) => pr.state !== 'merged')
  const base = open.find((pr) => pr.base)?.base ?? 'main'
  const names = open.map(prName).join(', ')
  const ready = view.state === 'ready'
  // Closed without being merged: nothing can merge it any more. Its Specs stop shortly, to be launched again or discarded.
  const closed = view.reason === 'closed'
  // Its address came with the record, and it is of no repository of the project: nothing is done to it from here.
  const foreign = view.reason === 'foreign'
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

  return (
    <div data-testid="spec-merge" data-merge-state={resolving ? 'resolving' : view.state} data-merge-reason={view.reason ?? ''}
      className={cn('flex flex-wrap items-start gap-x-3 gap-y-2 rounded-card border border-border bg-muted/40 px-3 py-2.5', className)}>
      <RunStateGlyph state={ready ? 'review' : resolving ? 'working' : view.reason === 'checks-pending' || view.reason === 'checking' ? 'queued' : 'blocked'} size="sm" className="mt-0.5" />
      <div className="min-w-[12rem] flex-1 text-body text-foreground">
        {chainName && <p className="mb-0.5 text-caption text-muted-foreground" data-testid="spec-merge-chain">{t('merge.withChain', { name: chainName })}</p>}
        <p className="font-medium">{ready ? t('merge.ready', { prs: names, base }) : closed ? t('merge.closed', { prs: names }) : foreign ? t('merge.foreign', { prs: names }) : t('merge.waiting', { prs: names })}</p>
        <p className="mt-0.5 text-muted-foreground" data-testid="spec-merge-detail">{ready ? t('merge.readyDetail') : closed ? t('merge.closedDetail') : foreign ? t('merge.foreignDetail') : t(`merge.reason.${view.reason ?? 'unknown'}`, { base })}</p>
        {resolving && <p className="mt-0.5 text-muted-foreground" data-testid="spec-merge-resolving">{t('merge.resolvingDetail')}</p>}
      </div>
      {closed || foreign ? null : resolving ? (
        <RunPrimaryButton primary={{ id: 'resolving', label: t(`merge.resolving.${resolving.reason}`), kind: 'local' }} disabled onClick={() => undefined} data-testid="spec-merge-action" data-action="resolving" className={PRIMARY_ACTION}>
          <Loader2 className="h-3 w-3 animate-spin" aria-hidden />{t(`merge.resolving.${resolving.reason}`)}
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
      <ConfirmDialog open={confirming} onOpenChange={(next) => { if (!next) setConfirming(false) }} tone="default" title={t('merge.confirmTitle', { prs: names, base })} description={t('merge.confirmBody', { prs: names, base })}
        confirmLabel={t('merge.action')} onConfirm={() => { setConfirming(false); merge() }} testId="spec-merge-confirm" />
    </div>
  )
}
