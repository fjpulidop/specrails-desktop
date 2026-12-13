// ─── Intent entry confirmation ──────────────────────────────────────────────────
// The ONLY door into Intent: it explains the isolated worktree, previews the
// idea, names the provider and starts the Intent on the user's explicit click.
// When the selected Core cannot run Intent, Start is disabled and the missing
// capabilities are listed in plain words. In a workspace (folder primary) or a
// project with several Git repositories it also shows WHERE the Intent runs:
// the repository the agent triaged, changeable among the Git members.

import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { motion } from 'motion/react'
import { useReducedMotion } from '../../../hooks/useReducedMotion'
import { FileText, FolderGit2, GitBranch, Loader2, Play, ShieldCheck, Waves } from 'lucide-react'
import { Skeleton } from '../../../components/ui/skeleton'
import { RunStateGlyph } from '../../../components/ui/run-state/run-state-glyph'
import { cn } from '../../../lib/utils'
import { providerLabel } from '../../providers/lib/provider-capabilities'
import { useFlowAvailability, useFlowContext } from '../context/IntentContext'
import { IntentApiError, flowApi, flowRepositoryChoice, type IntentSession, type IntentRepositoryOption } from '../lib/intent-api'
import { missingCapabilityKeys } from '../lib/intent-offer'
import { flowErrorMessage } from '../lib/intent-failure'
import { IntentRepositoryPicker } from './IntentRepositoryPicker'
import { InitialCommitButton } from '../../../components/InitialCommitButton'
import { HelpHint } from '../../../components/HelpHint'
import { ConceptHint } from '../../../components/ConceptHint'
import { PRIMARY_ACTION_SHAPE } from '../../missions/components/run-primary'
import { prefersReducedMotion } from '../../../lib/a11y-prefs'
import type { SpecIntent } from '../../specs/lib/spec-intent'

interface Props {
  idea: string
  title?: string | null
  /** The repository the agent triaged the idea into (preselected when offered). */
  repositoryId?: string | null
  /** Every repository the solution needs: the Intent works in all of them (no single-repository pick). */
  repositoryIds?: string[] | null
  /** Start from this EXISTING spec (the card shows the spec, not an idea). */
  ticketId?: number | null
  /** Start from the mission's settled intent (stored on the placeholder spec). */
  intent?: SpecIntent | null
  /** The English copy of that intent and title (a card written in another language): what the Intent keeps. */
  kept?: { title?: string; intent: SpecIntent } | null
  /** No project yet (a Home mission): asks the agent to propose the workspace instead of a dead end. */
  onPrepareWorkspace?: () => void
  /** The spec's intent in one line (the problem), shown under an existing spec's title. */
  summary?: string | null
  /** Rendered inside another card (the intent card's Explore path): a section, not a nested card. */
  embedded?: boolean
  /** Rendered inside a dialog that already carries the heading: no header row of its own. */
  headless?: boolean
  projectId: string | null
  /** The mission the Intent opens in; null when the host picks it (`start`). */
  conversationId: string | null
  provider?: string | null
  /** Another Intent is already open in this conversation. */
  blockedByOpenFlow?: boolean
  /** That open Intent (the note offers to jump to its bar). */
  openFlowId?: string | null
  /**
   * Starts the Intent somewhere the host decides (the spec doors: the spec's own
   * mission or a new one). Default: `ctx.start` in `conversationId`. Errors are
   * shown on the card exactly as the default path's.
   */
  start?: (input: { repositoryId: string | null }) => Promise<IntentSession>
  onStarted: (flow: IntentSession) => void
  onCancel: () => void
}

type RepositoryLoad = { projectId: string; repositories: IntentRepositoryOption[] | null; defaultId: string | null; failed: boolean }

/** Bring an open Intent's strip into view and focus its first control (it lives above the composer). */
export function focusFlowBar(flowId: string): boolean {
  // A pending retry can outlive the document (test teardown): nothing left to wait for.
  if (typeof document === 'undefined') return true
  const strip = document.querySelector<HTMLElement>(`[data-testid="mission-run-strip"][data-flow-id="${CSS.escape(flowId)}"]`)
  if (!strip) return false
  strip.scrollIntoView?.({ block: 'nearest', behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
  const target = strip.querySelector<HTMLElement>('[data-testid="mission-run-strip-bar"] button:not(:disabled):not([aria-disabled="true"])')
  target?.focus({ preventScroll: true })
  return true
}

/** How many frames `focusFlowBarWhenShown` waits for the strip to render the new Intent. */
const FOCUS_FLOW_BAR_FRAMES = 20

/**
 * `focusFlowBar` for an Intent that was just started: the strip shows it a
 * render or two later, so this retries for a few frames (then gives up quietly).
 */
export function focusFlowBarWhenShown(flowId: string, frames = FOCUS_FLOW_BAR_FRAMES): void {
  if (typeof requestAnimationFrame === 'undefined') { focusFlowBar(flowId); return }
  const attempt = (left: number) => {
    if (focusFlowBar(flowId) || left <= 0) return
    requestAnimationFrame(() => attempt(left - 1))
  }
  attempt(frames)
}

export function IntentEntryCard({ idea, title, repositoryId: suggestedRepositoryId = null, repositoryIds = null, ticketId = null, intent = null, kept = null, onPrepareWorkspace, summary = null, embedded = false, headless = false, projectId, conversationId, provider, blockedByOpenFlow = false, openFlowId = null, start, onStarted, onCancel }: Props) {
  const { t } = useTranslation('agent')
  const reduced = useReducedMotion()
  const titleId = `flow-entry-title-${useId().replace(/:/g, '')}`
  const ctx = useFlowContext()
  const availability = useFlowAvailability(projectId)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [errorCode, setErrorCode] = useState<string | null>(null)
  // The project's repositories (null ⇒ unknown: the server triages and explains).
  const [repositoryLoad, setRepositoryLoad] = useState<RepositoryLoad | null>(null)
  const [pickedRepositoryId, setPickedRepositoryId] = useState<string | null>(null)
  // The repository is chosen for the person (spec, agent, else the project default), shown
  // on one line; the picker opens only on "Change" (or when nothing could be chosen).
  const [changingRepository, setChangingRepository] = useState(false)
  const [repositoryAttempt, setRepositoryAttempt] = useState(0)
  const heading = useRef<HTMLSpanElement>(null)

  // The card replaces the button that opened it: focus lands on its heading
  // (a dialog host carries its own heading and focus).
  useEffect(() => {
    if (headless) return
    heading.current?.focus({ preventScroll: true })
  }, [headless])

  useEffect(() => {
    if (!projectId) return
    let cancelled = false
    setRepositoryLoad((current) => (current?.projectId === projectId && current.failed ? null : current))
    Promise.all([flowApi.repositories(projectId), flowApi.repositoryDefault(projectId).catch(() => null)])
      .then(([repositories, defaultId]) => { if (!cancelled) setRepositoryLoad({ projectId, repositories, defaultId, failed: false }) })
      .catch(() => { if (!cancelled) setRepositoryLoad({ projectId, repositories: null, defaultId: null, failed: true }) })
    return () => { cancelled = true }
  }, [projectId, repositoryAttempt])

  const repositories = repositoryLoad?.projectId === projectId ? repositoryLoad.repositories : undefined
  const repositoriesFailed = repositoryLoad?.projectId === projectId && repositoryLoad.failed
  const choice = repositories ? flowRepositoryChoice(repositories) : null
  const isCandidate = (id: string | null | undefined): id is string => !!id && !!choice?.candidates.some((candidate) => candidate.id === id)
  const suggested = isCandidate(suggestedRepositoryId) ? suggestedRepositoryId : null
  const projectDefault = isCandidate(repositoryLoad?.defaultId) ? repositoryLoad!.defaultId : null
  // A solution across several repositories: the Intent takes all of them (the server picks where it runs).
  const allRepositories = repositories && repositoryIds && repositoryIds.length > 1
    ? repositoryIds.map((id) => repositories.find((repository) => repository.id === id)).filter((repository): repository is NonNullable<typeof repository> => !!repository)
    : []
  const multiRepository = allRepositories.length > 1
  const selectedRepositoryId = choice?.show && !multiRepository
    // The same rule as the server when its answer is missing: never ask, as Implement never asks.
    ? (isCandidate(pickedRepositoryId) ? pickedRepositoryId : suggested ?? projectDefault ?? choice.fallback ?? choice.candidates[0]?.id ?? null)
    : null
  const selectedRepository = choice?.candidates.find((candidate) => candidate.id === selectedRepositoryId) ?? null
  // Unknown members (the list could not load): the agent's triage still goes to the server.
  const targetRepositoryId = choice ? selectedRepositoryId : repositories === null ? suggestedRepositoryId : null
  const noGitRepository = !!choice?.show && choice.candidates.length === 0

  const missing = availability && !availability.available ? missingCapabilityKeys(availability.missing).map((key) => t(key)) : []
  const blockReason = !projectId || (!conversationId && !start)
    ? t('flow.entry.blocked.noProject')
    : blockedByOpenFlow
      ? t('flow.entry.blocked.open')
      : !availability
        ? null
        : !availability.available
          ? (missing.length ? t('flow.entry.blocked.missing') : t('flow.entry.blocked.unavailable'))
          : noGitRepository
            ? t('flow.entry.repository.noGit')
            : null
  const loading = !!projectId && (!availability || repositories === undefined)
  const repositoriesLoading = !!projectId && repositories === undefined
  const blockReasonId = `flow-entry-blocked-${conversationId ?? 'none'}`
  const needsRepository = !!choice?.show && !multiRepository && !selectedRepositoryId
  const startFlow = async () => {
    if (!ctx || !projectId || (!conversationId && !start) || busy || blockReason || loading || needsRepository) return
    setBusy(true)
    setError(null)
    setErrorCode(null)
    try {
      const flow = start
        ? await start({ repositoryId: targetRepositoryId })
        // The card shows the person's language; the Intent keeps the English copy when there is one.
        : await ctx.start(projectId, conversationId!, kept ? kept.intent.problem : idea, kept ? (kept.title ?? title) : title, targetRepositoryId, ticketId, kept ? kept.intent : intent, multiRepository ? allRepositories.map((repository) => repository.id) : null)
      onStarted(flow)
    } catch (err) {
      if (err instanceof IntentApiError && err.code === 'feature_unavailable') ctx.loadAvailability(projectId, true)
      setErrorCode(err instanceof IntentApiError ? err.code : null)
      setError(flowErrorMessage(t, err).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <motion.div
      initial={reduced ? false : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2, ease: 'easeOut' }}
      role="group"
      aria-labelledby={headless ? undefined : titleId}
      aria-label={headless ? t('flow.entry.heading') : undefined}
      data-testid="flow-entry-card"
      className={headless
        ? ''
        // Embedded in another card it is a section (a divider), never a card inside a card.
        : embedded
          ? 'border-t border-border/40 pt-2.5'
          : 'my-1 overflow-hidden rounded-xl border border-accent-intent/30 bg-card/85 shadow-1'}
    >
      {!headless && (
        <div className={cn('flex items-center gap-2', embedded ? 'pb-1' : 'border-b border-border/40 bg-accent-intent/[0.07] px-3.5 py-2')}>
          <Waves className="h-3.5 w-3.5 text-accent-intent" aria-hidden />
          <span ref={heading} id={titleId} tabIndex={-1} className="text-strong text-foreground outline-none">{t('flow.entry.heading')}</span>
        </div>
      )}
      <div className={cn('space-y-3', headless ? 'py-1' : embedded ? 'py-2' : 'px-3.5 py-3')}>
        <p className="flex items-start gap-2 text-body text-foreground">
          <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent-success" aria-hidden />
          <span>{t('flow.entry.body')}</span>
        </p>
        {/* First contact with Intent: its CLI equivalence, once. */}
        <ConceptHint id="intent" />
        {ticketId ? (
          // An existing spec: the Intent works on it, so the card names the spec, not an idea.
          <div data-testid="flow-entry-spec" className="space-y-1 rounded-lg border border-border/40 bg-surface/40 px-3 py-2 text-body">
            <p className="flex min-w-0 items-center gap-1.5 text-foreground">
              <FileText className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
              <span className="shrink-0 font-mono text-muted-foreground">{t('flow.entry.existingSpec.label', { id: ticketId })}</span>
              <span className="min-w-0 truncate font-medium" title={title ?? idea}>{title ?? idea}</span>
            </p>
            {summary?.trim() ? <p data-testid="flow-entry-spec-summary" className="line-clamp-3 text-foreground">{summary.trim()}</p> : null}
            <p className="text-muted-foreground">{t('flow.entry.existingSpec.note')}</p>
          </div>
        ) : (
          <blockquote data-testid="flow-entry-idea" className="line-clamp-4 rounded-lg border border-border/40 bg-surface/40 px-3 py-2 text-body italic text-foreground">
            {title ? <span className="mb-0.5 block not-italic font-medium text-foreground">{title}</span> : null}
            {idea}
          </blockquote>
        )}
        <p className="flex items-center gap-1.5 text-caption text-muted-foreground">
          <GitBranch className="h-3 w-3 shrink-0" aria-hidden />
          {provider ? t('flow.entry.provider', { provider: providerLabel(provider) }) : t('flow.entry.providerUnknown')}
          <HelpHint topic="flowMode" variant="link" className="ml-auto" />
        </p>
        {repositoriesLoading && (
          <div data-testid="flow-entry-repository-loading" className="space-y-1.5" aria-busy="true">
            <p className="text-caption text-muted-foreground">{t('flow.entry.repository.loading')}</p>
            <Skeleton className="h-8 w-full" />
          </div>
        )}
        {repositoriesFailed && (
          // The list could not load: say so and offer a retry. Start still works
          // (the agent's suggestion goes to the server, which triages or explains).
          <p role="alert" data-testid="flow-entry-repository-failed" className="flex flex-wrap items-center gap-x-2 gap-y-1 text-caption text-destructive">
            <span>{t('flow.entry.repository.loadFailed')}</span>
            <button type="button" data-agent-interactive data-testid="flow-entry-repository-retry" onClick={() => setRepositoryAttempt((n) => n + 1)}
              className="rounded px-1 text-label text-foreground underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary/50">
              {t('actions.retry', { ns: 'common' })}
            </button>
          </p>
        )}
        {multiRepository && (
          <p data-testid="flow-entry-repositories" className="flex items-center gap-1.5 text-caption text-muted-foreground">
            <FolderGit2 className="h-3 w-3 shrink-0" aria-hidden />
            <span className="min-w-0">{t('flow.entry.repository.targets', { names: allRepositories.map((repository) => repository.name).join(', ') })}</span>
          </p>
        )}
        {!multiRepository && choice?.show && selectedRepository && !changingRepository && (
          <p data-testid="flow-entry-repository-target" className="flex items-center gap-1.5 text-caption text-muted-foreground">
            <FolderGit2 className="h-3 w-3 shrink-0" aria-hidden />
            <span className="min-w-0 truncate">{t('flow.entry.repository.target', { name: selectedRepository.name })}</span>
            <button type="button" data-agent-interactive data-testid="flow-entry-repository-change" disabled={busy}
              aria-label={t('flow.entry.repository.changeLabel')}
              onClick={() => setChangingRepository(true)}
              className="rounded px-1 text-label text-foreground underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary/50 disabled:opacity-50">
              {t('flow.entry.repository.change')}
            </button>
          </p>
        )}
        {!multiRepository && choice?.show && choice.candidates.length > 0 && (changingRepository || !selectedRepository) && (
          <IntentRepositoryPicker
            idPrefix="flow-entry-repository"
            candidates={choice.candidates}
            selectedId={selectedRepositoryId}
            suggestedId={suggested}
            onSelect={setPickedRepositoryId}
            disabled={busy}
          />
        )}
        {blockReason && (
          <div role="note" data-testid="flow-entry-blocked" className="rounded-lg border border-accent-warning/35 bg-accent-warning/10 px-2.5 py-2 text-body text-accent-warning">
            <p id={blockReasonId} className="flex items-center gap-1.5 font-medium"><RunStateGlyph state="blocked" size="sm" />{blockReason}</p>
            {!projectId && onPrepareWorkspace && (
              <div className="mt-1.5 space-y-1.5 pl-5">
                <p className="text-label font-normal text-muted-foreground">{t('flow.entry.blocked.prepareWorkspaceHint')}</p>
                <button type="button" data-agent-interactive data-testid="flow-entry-prepare-workspace" onClick={onPrepareWorkspace}
                  className="inline-flex items-center gap-1.5 rounded-md border border-accent-warning/40 bg-background/40 px-2.5 py-1 text-label font-medium text-foreground transition-colors hover:bg-accent-warning/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-intent/50">
                  <FolderGit2 className="h-3.5 w-3.5" aria-hidden />
                  {t('flow.entry.blocked.prepareWorkspace')}
                </button>
              </div>
            )}
            {blockedByOpenFlow && openFlowId && (
              <button type="button" data-agent-interactive data-testid="flow-entry-open-flow" onClick={() => focusFlowBar(openFlowId)}
                className="mt-1 inline-flex items-center gap-1 rounded pl-5 text-label text-foreground underline-offset-2 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-intent/50">
                {t('flow.entry.blocked.goToFlow')}
              </button>
            )}
            {missing.length > 0 && (
              <ul className="mt-1 list-disc space-y-0.5 pl-6 text-muted-foreground">
                {missing.map((label) => <li key={label}>{label}</li>)}
              </ul>
            )}
          </div>
        )}
        {error && <p role="alert" data-testid="flow-entry-error" className="text-body text-destructive">{error}</p>}
        {errorCode === 'repository_has_no_commits' && projectId && !busy && (
          // The commit is the only missing step: Start retries on its own.
          <InitialCommitButton projectId={projectId} onCreated={() => void startFlow()} />
        )}
        <div className="flex items-center justify-end gap-2">
          <button type="button" data-agent-interactive onClick={onCancel} disabled={busy} className="rounded-md px-2.5 py-1 text-label text-muted-foreground transition-colors hover:bg-surface hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary/50 disabled:opacity-50">
            {t('flow.entry.cancel')}
          </button>
          <button
            type="button"
            data-agent-interactive
            data-testid="flow-entry-start"
            onClick={() => void startFlow()}
            disabled={busy || loading || !!blockReason || needsRepository}
            aria-describedby={blockReason ? blockReasonId : undefined}
            className={cn(PRIMARY_ACTION_SHAPE, 'bg-accent-intent text-background hover:bg-accent-intent/90 focus-visible:ring-accent-intent/60')}
          >
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <Play className="h-3.5 w-3.5" aria-hidden />}
            {busy ? t('flow.entry.starting') : t('flow.entry.start')}
          </button>
        </div>
      </div>
    </motion.div>
  )
}
