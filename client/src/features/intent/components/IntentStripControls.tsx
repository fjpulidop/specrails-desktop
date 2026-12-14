// ─── Intent in the mission's run strip ─────────────────────────────────────────
// While an Intent session is open, its strip row stays short: the status mark and
// "Exploring · 7 files" (inside the strip's expand toggle), then Pause (or Resume)
// and **Hand off** — the primary only once a file changed; before that it is a
// quiet, disabled control that says there is nothing to hand off yet (the live
// stats feed the row through one shared diff store, so nothing polls twice).
// The row already carries the mode mark, so the actions read "Pause" / "Resume"
// (their full names stay as the accessible name). Everything else lives in the Intent's panel,
// opened with the same chevron as any other run: the Intent branch (copyable —
// the git strip steps aside), files changed ± (a button that opens the
// changes), real cost (provider-billed turns only; "—" when nothing is
// priced, `*` plus a visible note when some turns are unpriced), Preview
// while the Intent's app runs, and Discard set apart. Controls are DATA
// (IntentBarControl[]) so new ones slot in without touching the layout; a
// disabled control says why — and stays in the tab order (`aria-disabled`, the
// click ignored) so a keyboard user can land on it and hear the reason. While
// the strip has focus, P pauses or resumes and H hands off (the strip's
// `data-strip-key`): never a global shortcut.

import { IntentSpecPillView } from './IntentSpecPill'
import { useIntentSpec } from '../lib/use-intent-spec'
import { requestedCheckRunning } from '../lib/intent-api'
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Check, ChevronRight, Copy, FileDiff, GitBranch, Loader2, LogOut, Pause, Play, Trash2, type LucideIcon } from 'lucide-react'
import { cn } from '../../../lib/utils'
import { RUN_STRIP_PRIMARY } from '../../missions/components/AgentRunStrip'
import { CostBreakdownDetails } from '../../missions/components/CostBreakdownDetails'
import { hasCostDetails } from '../../missions/lib/mission-cost'
import { AgentUsageList } from '../../missions/components/AgentUsagePill'
import { hasUsage } from '../../missions/lib/mission-usage'
import { useFlowContext } from '../context/IntentContext'
import { useRegisterPaletteSurface, type PaletteFlowControl } from '../../../lib/palette-bridge'
import { flowApi, type IntentSession, type IntentCost, type IntentDiff, type IntentRepositoryOption } from '../lib/intent-api'
import { flowErrorMessage } from '../lib/intent-failure'
import { flowCostDisplay } from '../lib/intent-offer'
import { IntentAppPreview } from './IntentAppPreview'
import { IntentChangesDialog } from './IntentChangesDialog'
import { IntentCloseDialog } from './IntentCloseDialog'
import { IntentDiscardDialog } from './IntentDiscardDialog'

import { notifyError } from '../../../lib/notify-error'
export interface IntentBarControl {
  id: string
  label: string
  /** Shorter visible text when the row already says what the label's noun names (the accessible name stays `label`). */
  shortLabel?: string
  icon: LucideIcon
  onSelect: () => void
  tone?: 'default' | 'primary' | 'danger'
  disabled?: boolean
  /** Why the control is disabled (tooltip + aria-describedby). */
  disabledReason?: string | null
  busy?: boolean
  /** A letter that triggers the control while the run strip has focus (`data-strip-key`). */
  shortcut?: string
}

export interface IntentLiveStats {
  diff: IntentDiff | null
  cost: IntentCost | null
  refresh: () => void
}

function pageVisible(): boolean {
  return typeof document === 'undefined' || document.visibilityState !== 'hidden'
}

// ─── Shared diff feed ───────────────────────────────────────────────────────────
// useFlowLiveStats is the one poller; the strip controls read its latest diff
// here (the missions strip mounts them without the stats).
const flowDiffs = new Map<string, IntentDiff | null>()
const flowDiffListeners = new Set<() => void>()
const subscribeFlowDiffs = (listener: () => void) => { flowDiffListeners.add(listener); return () => { flowDiffListeners.delete(listener) } }

/** Record the latest diff of an Intent session for whoever reads `useFlowDiffTotals` (null ⇒ unknown). */
export function publishFlowDiff(flowId: string, diff: IntentDiff | null): void {
  flowDiffs.set(flowId, diff)
  flowDiffListeners.forEach((listener) => listener())
}

/** The latest known change totals of an Intent session (null until the live stats measured it). */
export function useFlowDiffTotals(flowId: string): IntentDiff['totals'] | null {
  return useSyncExternalStore(subscribeFlowDiffs, () => flowDiffs.get(flowId)?.totals ?? null, () => null)
}

/** Live diff + cost of an Intent session: refreshed on state changes, when a turn
 *  settles and every 8 s while the agent works AND the page is visible.
 *  Inert without an Intent session. */
export function useFlowLiveStats(projectId: string | null, flow: IntentSession | null, working: boolean): IntentLiveStats {
  const [diff, setDiff] = useState<IntentDiff | null>(null)
  const [cost, setCost] = useState<IntentCost | null>(null)
  const version = useRef(0)
  const flowId = flow?.id ?? null
  const refresh = useCallback(() => {
    if (!projectId || !flowId) return
    const mine = ++version.current
    void flowApi.diff(projectId, flowId).then((value) => { if (version.current === mine) { setDiff(value); publishFlowDiff(flowId, value) } }, () => undefined)
    void flowApi.cost(projectId, flowId).then((value) => { if (version.current === mine) setCost(value) }, () => undefined)
  }, [projectId, flowId])
  useEffect(() => {
    if (!flowId) { setDiff(null); setCost(null); return }
    return () => { flowDiffs.delete(flowId) }
  }, [flowId])
  useEffect(() => { refresh() }, [refresh, flow?.state, flow?.updatedAt])
  const wasWorking = useRef(working)
  const [visible, setVisible] = useState(pageVisible)
  useEffect(() => {
    if (typeof document === 'undefined') return
    const onChange = (): void => setVisible(pageVisible())
    document.addEventListener('visibilitychange', onChange)
    return () => document.removeEventListener('visibilitychange', onChange)
  }, [])
  useEffect(() => {
    if (wasWorking.current && !working) refresh()
    wasWorking.current = working
    if (!working || !visible) return
    const timer = window.setInterval(refresh, 8000)
    return () => window.clearInterval(timer)
  }, [working, visible, refresh])
  return useMemo(() => ({ diff, cost, refresh }), [diff, cost, refresh])
}

function ControlButton({ control, compact, flowId }: { control: IntentBarControl; compact: boolean; flowId: string }) {
  const Icon = control.busy ? Loader2 : control.icon
  const { t } = useTranslation('agent')
  const reason = control.disabled && !control.busy ? control.disabledReason ?? null : null
  const reasonId = reason ? `flow-bar-${flowId}-${control.id}-reason` : undefined
  const key = control.shortcut?.toUpperCase()
  const named = key ? t('runStrip.withShortcut', { label: control.label, keys: key }) : control.label
  const inert = !!control.disabled || !!control.busy
  return (
    <button
      type="button"
      data-agent-interactive
      data-testid={`flow-bar-${control.id}`}
      onClick={inert ? undefined : control.onSelect}
      aria-disabled={inert || undefined}
      data-inert={inert ? 'true' : undefined}
      aria-label={control.label}
      aria-describedby={reasonId}
      aria-keyshortcuts={key}
      data-strip-key={inert ? undefined : control.shortcut}
      title={reason ? `${control.label}: ${reason}` : named}
      className={cn(
        control.tone === 'primary'
          ? RUN_STRIP_PRIMARY
          : 'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-label font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary/50',
        inert && 'cursor-not-allowed opacity-50 hover:bg-transparent hover:text-current',
        control.tone === 'danger' && 'text-muted-foreground hover:bg-destructive/10 hover:text-destructive',
        (!control.tone || control.tone === 'default') && 'text-foreground hover:bg-surface hover:text-foreground',
      )}
    >
      <Icon className={cn('h-3.5 w-3.5', control.busy && 'animate-spin')} aria-hidden />
      <span className={cn(compact && control.tone !== 'primary' && 'sr-only')}>{control.shortLabel ?? control.label}</span>
      {reason && <span id={reasonId} className="sr-only" data-testid={`flow-bar-${control.id}-reason`}>{reason}</span>}
    </button>
  )
}

type Busy = 'pause' | 'resume' | 'discard' | 'close' | null

function useFlowAction(projectId: string, flow: IntentSession) {
  const { t } = useTranslation('agent')
  const ctx = useFlowContext()
  const [busy, setBusy] = useState<Busy>(null)
  const run = async (kind: Exclude<Busy, null>): Promise<boolean> => {
    if (!ctx || busy) return false
    setBusy(kind)
    try {
      await ctx[kind](projectId, flow)
      if (kind === 'discard') toast.success(t('flow.bar.discarded'))
      if (kind === 'close') toast.success(t('flow.bar.closed'))
      return true
    } catch (error) {
      // Localized by code; the server's own detail is only the secondary line.
      const { message, detail } = flowErrorMessage(t, error)
      notifyError(message, detail ? { detail } : undefined)
      return false
    } finally {
      setBusy(null)
    }
  }
  return { busy, run, ctx }
}

/** The Intent's strip row controls: Pause / Resume and the primary **Hand off**. */
export function IntentStripControls({ projectId, flow, inline }: { projectId: string; flow: IntentSession; inline: boolean }) {
  const { t } = useTranslation('agent')
  const { busy, run, ctx } = useFlowAction(projectId, flow)
  const needsReview = flow.state === 'needs-review'
  const settling = flow.step !== null
  const paused = flow.state === 'paused'
  const totals = useFlowDiffTotals(flow.id)
  // Why an action waits, in the person's words (never a silent disabled button).
  // A hand-off with no file changed is not disabled here: it is just not the
  // filled primary until the branch has changes. The server refuses it
  // (`flow_nothing_to_hand_off`: Intent → Spec derives the spec from the built
  // diff, so a spec agreed only in chat is not enough).
  const waitReason = settling ? t('flow.bar.disabled.settling') : busy ? t('flow.bar.disabled.busy') : null
  // While the agent (or the person) is running a pre-hand-off, handing off would cancel it and deliver work
  // its author is still checking: the control waits, says why, and offers the way through. A checkpoint
  // Specrails started by itself never holds the hand-off.
  const spec = useIntentSpec(projectId, flow.id, 'strip')
  const checking = requestedCheckRunning(spec.status)
  const handOffReason = waitReason ?? (flow.ticketId === null ? t('flow.bar.disabled.noSpec') : null) ?? (checking ? t('flow.bar.disabled.checking') : null)
  const controls: IntentBarControl[] = [
    paused
      ? { id: 'resume', label: t('flow.bar.resume'), shortLabel: t('backgroundProcess.resume'), icon: Play, onSelect: () => void run('resume'), busy: busy === 'resume', disabled: settling, disabledReason: waitReason, tone: 'primary', shortcut: 'p' }
      : { id: 'pause', label: t('flow.bar.pause'), shortLabel: t('backgroundProcess.pause'), icon: Pause, onSelect: () => void run('pause'), busy: busy === 'pause', disabled: settling, disabledReason: waitReason, shortcut: 'p' },
    // The primary only once there is something to hand off; secondary (and disabled) before.
    { id: 'hand-off', label: t('flow.bar.handOff'), icon: Check, onSelect: () => ctx?.setWrappingUp(flow.id, true), tone: paused || !totals || totals.files === 0 ? 'default' : 'primary', disabled: !!handOffReason, disabledReason: handOffReason, shortcut: 'h' },
    // The way through while that check runs: the hand-off gives it up and finds what fails by itself.
    ...(checking && !waitReason && flow.ticketId !== null
      ? [{ id: 'hand-off-anyway', label: t('flow.bar.handOffAnyway'), icon: Check, onSelect: () => ctx?.setWrappingUp(flow.id, true) } satisfies IntentBarControl]
      : []),
  ]
  // ⌘K "Pause / Resume / Hand off": the very controls below, one source of truth
  // (a disabled or busy control is not offered).
  useRegisterPaletteSurface('flow', needsReview ? null : {
    controls: () => controls.filter((c) => c.id !== 'hand-off-anyway').map((c) => ({
      id: c.id as PaletteFlowControl['id'],
      label: c.label,
      disabled: !!c.disabled || !!c.busy,
      run: c.onSelect,
    })),
  })
  if (needsReview) return null
  return (
    <div className="flex items-center gap-0.5" role="toolbar" aria-label={t('flow.bar.controls')}>
      <IntentSpecPillView live={spec} active={flow.state === 'active' && !settling} />
      {controls.map((control) => <ControlButton key={control.id} control={control} compact={!inline} flowId={flow.id} />)}
    </div>
  )
}

/** "Exploring · 7 files": the row's headline (with the count once the diff is known). */
export function flowStripHeadline(t: (key: string, options?: Record<string, unknown>) => string, flow: IntentSession, diff: IntentDiff | null): string {
  const state = t(`flow.bar.state.${flow.state}`, { defaultValue: t('flow.bar.state.active') })
  return diff ? t('flow.strip.headline', { state, files: t('flow.bar.files', { count: diff.totals.files }) }) : state
}

export interface FlowBranchMember { repositoryId: string; name: string; branch: string | null }

/** Every repository taking part in the session (membership never depends on its branch):
 *  the Intent's own repository, then its companions. A repository without a confirmed
 *  branch is `branch: null` (pending). The scalar `flow.branch` belongs to the first only. */
export function flowBranchMembers(flow: IntentSession, repositories: readonly IntentRepositoryOption[]): FlowBranchMember[] {
  const nameOf = (id: string): string => repositories.find((repository) => repository.id === id)?.name ?? id
  const primaryId = flow.repositoryId ?? repositories.find((repository) => repository.isPrimary)?.id ?? 'primary'
  const members: FlowBranchMember[] = [{ repositoryId: primaryId, name: nameOf(primaryId), branch: flow.branch || null }]
  for (const companion of flow.companions ?? []) {
    if (members.some((member) => member.repositoryId === companion.repositoryId)) continue
    members.push({ repositoryId: companion.repositoryId, name: nameOf(companion.repositoryId), branch: companion.branch || null })
  }
  return members
}

/** The Intent's panel: branch, files ±, cost, Preview, Discard and the state note.
 *  needs-review keeps the branch and the stats and offers only the
 *  non-destructive **Close this Intent** (the branch is kept). */
export function IntentPanel({ projectId, flow, stats }: { projectId: string; flow: IntentSession; stats: IntentLiveStats }) {
  const { t } = useTranslation('agent')
  const { busy, run } = useFlowAction(projectId, flow)
  const [changesOpen, setChangesOpen] = useState(false)
  const [discardOpen, setDiscardOpen] = useState(false)
  const [closeOpen, setCloseOpen] = useState(false)
  const [costOpen, setCostOpen] = useState(false)
  const settling = flow.step !== null
  const paused = flow.state === 'paused'
  const needsReview = flow.state === 'needs-review'
  const { diff, cost } = stats
  const totals = diff?.totals
  const costView = flowCostDisplay(cost)
  // Unknown until the live stats measured the diff: "—", never "0 files".
  const filesLabel = totals ? t('flow.bar.files', { count: totals.files }) : '—'
  const waitReason = settling ? t('flow.bar.disabled.settling') : busy ? t('flow.bar.disabled.busy') : null
  const [repositories, setRepositories] = useState<IntentRepositoryOption[]>([])
  useEffect(() => {
    let live = true
    void flowApi.repositories(projectId).then((list) => { if (live) setRepositories(list) }, () => undefined)
    return () => { live = false }
  }, [projectId])
  const members = useMemo(() => flowBranchMembers(flow, repositories), [flow, repositories])
  const copyBranch = (branch: string) => {
    void navigator.clipboard?.writeText(branch).then(() => toast.success(t('git.branchCopied')), () => undefined)
  }
  const discard: IntentBarControl = {
    id: 'discard', label: t('flow.bar.discard'), icon: Trash2, onSelect: () => setDiscardOpen(true), tone: 'danger', disabled: settling || !!busy, disabledReason: waitReason,
  }
  const close: IntentBarControl = {
    id: 'close', label: t('flow.bar.close'), icon: LogOut, onSelect: () => setCloseOpen(true), disabled: settling || !!busy, disabledReason: waitReason,
  }
  // A missing worktree measures nothing: needs-review shows its changes only when some survived.
  const showChanges = !needsReview || (totals?.files ?? 0) > 0
  const row = 'flex min-w-0 items-center gap-2 text-label'
  const label = 'w-20 shrink-0 text-muted-foreground'
  return (
    <div data-testid="flow-panel" className="space-y-2 px-0.5">
      {members.length > 0 && (
        <div className={cn(row, 'items-start')} data-testid="flow-bar-branches">
          <span className={label}>{t('flow.panel.branch')}</span>
          <ul className="min-w-0 flex-1 space-y-0.5">
            {members.map((member) => (
              <li key={member.repositoryId} className="flex min-w-0 items-center gap-2" data-testid="flow-bar-repository" data-repository-id={member.repositoryId}>
                <span className="min-w-0 max-w-[40%] shrink-0 truncate text-muted-foreground" data-testid="flow-bar-repository-name">{member.name}</span>
                {member.branch ? (
                  <button type="button" onClick={() => copyBranch(member.branch!)} title={`${t('git.copyBranchOf', { repository: member.name })}: ${member.branch}`} aria-label={`${t('git.copyBranchOf', { repository: member.name })}: ${member.branch}`} data-agent-interactive data-testid="flow-bar-branch" className="inline-flex min-w-0 items-center gap-1 rounded-md px-1 py-0.5 font-mono text-label text-foreground hover:bg-surface hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary/50">
                    <GitBranch className="h-3 w-3 shrink-0" aria-hidden />
                    <span className="truncate">{member.branch}</span>
                    <Copy className="h-3 w-3 shrink-0 opacity-70" aria-hidden />
                  </button>
                ) : (
                  <span data-testid="flow-bar-branch-pending" className="inline-flex items-center gap-1 px-1 py-0.5 italic text-muted-foreground">
                    <GitBranch className="h-3 w-3 shrink-0" aria-hidden />
                    {t('flow.panel.branchPending')}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {showChanges && (
        <div className={row} data-testid="flow-bar-stats">
          <span className={label}>{t('flow.panel.changes')}</span>
          <button
            type="button"
            data-agent-interactive
            data-testid="flow-bar-changes"
            onClick={() => setChangesOpen(true)}
            title={t('flow.bar.filesTitle')}
            aria-describedby={`flow-bar-${flow.id}-files-hint`}
            aria-label={totals && totals.files > 0
              ? t('flow.bar.viewChangesStats', { files: filesLabel, additions: totals.additions, deletions: totals.deletions })
              : totals ? `${t('flow.bar.viewChanges')} · ${filesLabel}` : t('flow.bar.viewChanges')}
            className="inline-flex items-center gap-1.5 rounded-md px-1 py-0.5 tabular-nums text-foreground transition-colors hover:bg-surface hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary/50"
          >
            <FileDiff className="h-3 w-3 shrink-0" aria-hidden />
            <span>{filesLabel}</span>
            {totals && totals.files > 0 && (
              <>
                <span className="text-accent-success">+{totals.additions}</span>
                <span className="text-destructive">−{totals.deletions}</span>
              </>
            )}
          </button>
          <span id={`flow-bar-${flow.id}-files-hint`} hidden>{t('flow.bar.filesTitle')}</span>
        </div>
      )}
      <div className={cn(row, 'flex-wrap')}>
        <span className={label}>{t('flow.panel.cost')}</span>
        <span data-testid="flow-bar-cost" className="tabular-nums text-foreground" title={t('flow.bar.costTitle')}>
          {costView.usd ?? '—'}{costView.partial && costView.usd ? '*' : ''}
          {/* The tooltip's words for screen readers too. */}
          <span className="sr-only"> ({t('flow.bar.costTitle')})</span>
        </span>
        {costView.partial && costView.usd && (
          <span data-testid="flow-bar-cost-partial" className="min-w-0 text-muted-foreground">
            * {t('flow.bar.costPartial', { count: cost?.unpricedTurns ?? 0 })}
          </span>
        )}
        {/* Who spent it and how efficiently: only when asked for (zero clutter). */}
        {(hasCostDetails(cost?.breakdown, cost?.metrics) || hasUsage(cost?.usage)) && (
          <button
            type="button"
            data-agent-interactive
            data-testid="flow-bar-cost-details"
            aria-expanded={costOpen}
            aria-controls={`flow-bar-${flow.id}-cost-details`}
            onClick={() => setCostOpen((open) => !open)}
            className="ml-auto inline-flex items-center gap-0.5 rounded-md px-1 py-0.5 text-muted-foreground transition-colors hover:bg-surface hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary/50"
          >
            <ChevronRight className={cn('h-3 w-3 transition-transform', costOpen && 'rotate-90')} aria-hidden />
            {costOpen ? t('costDetails.hide') : t('costDetails.show')}
          </button>
        )}
      </div>
      {costOpen && (hasCostDetails(cost?.breakdown, cost?.metrics) || hasUsage(cost?.usage)) && (
        <div id={`flow-bar-${flow.id}-cost-details`} className="space-y-3 pl-[5.5rem]">
          {hasUsage(cost?.usage) && <div data-testid="flow-bar-usage"><AgentUsageList usage={cost!.usage!} /></div>}
          {hasCostDetails(cost?.breakdown, cost?.metrics) && <CostBreakdownDetails costUsd={cost?.costUsd ?? null} breakdown={cost?.breakdown} metrics={cost?.metrics} />}
        </div>
      )}
      {(paused || needsReview) && (
        <p className="text-label leading-4 text-muted-foreground" data-testid="flow-bar-note">
          {needsReview ? t('flow.bar.needsReview') : t('flow.bar.pausedNote')}
        </p>
      )}
      {/* needs-review keeps nothing destructive: closing it keeps the branch. */}
      <div className="flex items-center gap-1 pt-0.5" role="toolbar" aria-label={t('flow.panel.actions')}>
        {flow.state === 'active' && <IntentAppPreview flow={flow} compact={false} />}
        <span className="flex-1" aria-hidden />
        <ControlButton control={needsReview ? close : discard} compact={false} flowId={flow.id} />
      </div>
      <IntentCloseDialog
        open={closeOpen}
        busy={busy === 'close'}
        branch={flow.branch}
        onOpenChange={setCloseOpen}
        onConfirm={() => { void run('close').then((ok) => { if (ok) setCloseOpen(false) }) }}
      />
      {changesOpen && <IntentChangesDialog projectId={projectId} flow={flow} initial={diff} onClose={() => setChangesOpen(false)} />}
      <IntentDiscardDialog
        open={discardOpen}
        busy={busy === 'discard'}
        branch={flow.branch}
        totals={totals ?? null}
        onOpenChange={setDiscardOpen}
        onConfirm={() => { void run('discard').then((ok) => { if (ok) setDiscardOpen(false) }) }}
      />
    </div>
  )
}
