// ─── Rail launch card (mission-rail-cards) ────────────────────────────────────
// The operator agent proposes "assign these specs to a rail and launch" as a
// fenced ```rail-launch block (client/src/lib/rail-launch-draft.ts). This card
// renders that proposal EDITABLE — every option the Board rail header exposes
// (rail / new rail, specs, loop, engine, model, effort, profile, target PR,
// base branch) — pre-filled with the agent's recommendation and reconciled
// against the pinned project's LIVE state. Play launches from the client under
// the user's own authority (never through the agent tier ladder) and persists
// the decision on the message row so the proposal renders frozen after reload.
//
// Visual language = the mission cards (AgentPrDecisionCard / AgentSpecDraftCard):
// glass surface, header row with rail + `#` chips + status pill, muted rationale,
// motion enter, reduced-motion safe, `data-agent-interactive` on every control.

import { useLaunchGuard } from '../../provider-quota/lib/useLaunchPreflight'
import { Suspense, lazy, useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { FollowUpProposal } from '../../rails/lib/rail-launch-draft'
import { motion } from 'motion/react'
import { useReducedMotion } from '../../../hooks/useReducedMotion'
import {
  Play, Rocket, Cpu, Gauge, Brain, Workflow, UserCog, GitPullRequest, GitBranch, Plus, X, Sparkles, ChevronRight,
  AlertTriangle, Loader2, CheckCircle2, Ban, ExternalLink, TrainFront, Layers, Pin, MessageSquareText, Pencil, RefreshCw,
} from 'lucide-react'
import { RepositoryScopeSelector } from '../../projects/components/RepositoryScopeSelector'
import { repositoryApiBase, type ProjectRepository } from '../../projects/lib/project-repositories'
import { useMissionExtensions } from '../context/MissionExtensionsContext'
import { cn } from '../../../lib/utils'
import { FEATURE_LOOPS_SECTION } from '../../../lib/feature-flags'
import type { RailLaunchProposal } from '../../rails/lib/rail-launch-draft'
import { patchAgentMessageIntent, type AgentMessageIntent } from '../lib/agent-api'
import { recordLocalIntent } from '../../rails/lib/rail-launch-intents'
import { useProviderDetection } from '../../providers/hooks/useProviderDetection'
import { modelsForProvider, defaultModelForProvider } from '../../loops/lib/loop-run-models'
import {
  reasoningEffortsForProvider,
  providerSupportsProfiles, providerLabel, isRolesEngine,
} from '../../providers/lib/provider-capabilities'
import { FACTORY_RAIL_LOOPS, deriveRailMode, effectiveLoopId } from '../../rails/lib/rail-loops'
import { loopsApi, type LoopDefinition } from '../../loops/lib/loops-api'
import { railRunnableCustomLoops } from '../../loops/lib/loop-ticket-need'
import { notifyGitChanged } from '../../code/lib/git-refresh'
import { AgentToolbarSelector, type AgentToolbarOption } from './AgentToolbarSelector'
import { PRIMARY_ACTION, RunPrimaryButton } from './run-primary'
import type { LocalTicket } from '../../../types'
import { openAddenda } from '../../specs/lib/spec-addenda-core'
import { readyTriage, type SpecTriageReady } from '../../specs/lib/spec-triage'
import { TriageSummaryLine } from '../../specs/components/SpecTriageChip'
import type { ProfileListEntry } from '../../agents/components/types'
import { dailyBudgetActionMessage, dailyBudgetExceededMessage, readDailyBudgetRejection } from '../../../lib/daily-budget'
import { readReviewWipRejection, reviewWipActionMessage, reviewWipRejectionMessage } from '../../../lib/review-wip'
import { InitialCommitButton } from '../../../components/InitialCommitButton'
import { HelpHint } from '../../../components/HelpHint'
import { LaunchForecast } from '../../../components/LaunchForecast'
import { useLaunchBudgetGuard } from '../../../hooks/useLaunchBudgetGuard'
import { RunStateDot } from '../../../components/ui/run-state/run-state-dot'
import { announce } from '../../../lib/announce'
import { sharedFetch } from '../../../lib/shared-fetch'

// ── Live project state the card reconciles against ────────────────────────────

interface RailSnapshot {
  railIndex: number
  ticketIds: number[]
  mode: string
  profileName?: string | null
  aiEngine?: string | null
  name?: string | null
  /** Server-computed when present (mission-rail-cards); else derived below. */
  availability?: RailAvailability
}
type RailAvailability = 'free' | 'busy' | 'pending_decision' | 'on_review'

interface RailsResponse {
  rails?: RailSnapshot[]
  activeJobs?: Record<string, unknown>
  activeLoopRuns?: Record<string, unknown>
  prDeliveries?: Record<string, { decision?: string }>
}

const NEW_RAIL = '__new__'
const NO_PROFILE = '__legacy__'
const NO_EFFORT = '__default__'
const MAX_RAILS = 12

export interface RailLaunchConfig {
  railIndex: number | null
  newRail: boolean
  railName: string
  ticketIds: number[]
  repositoryIds?: string[]
  workspaceSelection?: Record<string, string[]>
  loopId: string
  aiEngine: string | null
  model: string | null
  reasoningEffort: string | null
  profileName: string | null
  targetPrNumber: number | null
  baseBranch: string
  /** PR review follow-up scope (pr-follow-up-fixes); seeded from the proposal, sent frozen on Play. */
  followUp: FollowUpProposal | null
}

/**
 * Window event dispatched by the frozen "Launched" stub's "View run" link so
 * the run card (AgentPrDecisionCard, owned elsewhere) can scroll itself into
 * view / expand. Detail: `{ prDeliveryId: string | null, runIds: string[] }`.
 */
export const FOCUS_PR_CARD_EVENT = 'specrails:focus-pr-card'

// The launched stub's "View run" opens the run's live log; loaded only on click
// so the card chunk stays free of the log-explorer stack (same pattern as
// AgentPrDecisionCard's run-log chips; the modal portals to body at z-[65]).
const JobDetailModal = lazy(() =>
  import('../../jobs/components/JobDetailModal').then((m) => ({ default: m.JobDetailModal })),
)

function railAvailability(rail: RailSnapshot, data: RailsResponse, tickets: LocalTicket[]): RailAvailability {
  if (rail.availability) return rail.availability
  const idx = String(rail.railIndex)
  if (data.activeJobs?.[idx] || data.activeLoopRuns?.[idx]) return 'busy'
  const delivery = data.prDeliveries?.[idx]
  if (delivery && delivery.decision && !['merged', 'discarded', 'completed', 'superseded', 'pr_ready'].includes(delivery.decision)) return 'pending_decision'
  if (rail.ticketIds.some((id) => tickets.find((t) => t.id === id)?.status === 'on_review')) return 'on_review'
  return 'free'
}

function railLabel(t: (k: string, o?: Record<string, unknown>) => string, rail: RailSnapshot): string {
  const base = t('railCard.rail', { index: rail.railIndex + 1 })
  return rail.name ? `${base} · ${rail.name}` : base
}

function specRepositories(ticket: LocalTicket, repositories: ProjectRepository[]): string[] {
  return ticket.repositoryIds ?? repositories.filter(repository => repository.isPrimary).map(repository => repository.id)
}

function requiredRepositories(tickets: LocalTicket[], ticketIds: number[], repositories: ProjectRepository[]): string[] {
  return [...new Set(tickets.filter(ticket => ticketIds.includes(ticket.id)).flatMap(ticket => specRepositories(ticket, repositories)))]
}

function reconcileRepositories(selected: string[], previousRequired: string[], nextRequired: string[]): string[] {
  return [...new Set([...selected.filter(id => !previousRequired.includes(id) || nextRequired.includes(id)), ...nextRequired])]
}

function selectedWorkspaces(selection: RailLaunchConfig['workspaceSelection'], repositoryIds: string[]): RailLaunchConfig['workspaceSelection'] {
  if (!selection) return undefined
  const entries = Object.entries(selection).filter(([id]) => repositoryIds.includes(id))
  return entries.length ? Object.fromEntries(entries) : undefined
}

/** Result of a launch performed by a `handOff` owner instead of the rails routes. */
export type RailHandOffOutcome =
  | { ok: true; runIds: string[]; prDeliveryId: string | null }
  | { ok: false; error: string; detail?: string; action?: string }

/**
 * Hand-off mode (IntentSession → Spec): the card launches an EXISTING worktree through
 * its owner's route instead of assigning specs + launching. The spec set,
 * repositories and delivery target are fixed by the owner, the loop is the
 * owner's, and "Not yet" returns control to the owner instead of recording a
 * final dismissal.
 */
/** The choices a hand-off keeps across closing and reopening (rail, engine, model, effort). */
export interface RailHandOffDraft {
  railIndex: number | null
  newRail: boolean
  aiEngine: string | null
  model: string | null
  reasoningEffort: string | null
}

export interface RailLaunchHandOff {
  /** The only loop (fixed: no selector is shown). */
  loop: { id: string; label: string }
  /** What the hand-off is (the region's accessible name). */
  heading: string
  /** The ONE confirmation line, given the words for the chosen rail ("Rail 2"). */
  summary: (rail: string) => string
  /** Extra context shown inside "Change how" (e.g. what the owner measured so far). */
  details?: ReactNode
  /** A note shown right under the confirmation line (e.g. the engine fallback: it changes what launches). */
  note?: string | null
  /** Shown at the end of the confirmation line (e.g. the cost so far). */
  lineAside?: ReactNode
  /** A short secondary note under the line (e.g. what a partial cost leaves out). */
  lineNote?: ReactNode
  playLabel: string
  dismissLabel: string
  /** Intent kind recorded on the anchor message. */
  intentKind: AgentMessageIntent['kind']
  /** False when there is no message to anchor the decision on. */
  persist: boolean
  launch: (input: { railIndex: number; loopId: string; aiEngine?: string; model?: string; reasoningEffort?: string }) => Promise<RailHandOffOutcome>
  onDismiss: () => void
  /** Extra intent fields recorded with the launch (e.g. flowId). */
  config?: Record<string, unknown>
  /** The person's earlier choices, restored over the proposal when the hand-off reopens. */
  draft?: RailHandOffDraft | null
  /** Called when the person changes the rail, engine, model or effort (never for the seed). */
  onDraftChange?: (draft: RailHandOffDraft) => void
}

interface Props {
  proposal: RailLaunchProposal
  proposalIndex: number
  messageId: string
  conversationId: string
  /** The mission's pinned project — proposals resolve against it. */
  projectId: string | null
  /** Persisted decision for THIS proposal index (frozen stub), else null. */
  intent: AgentMessageIntent | null
  /** Compact mode inside the pinned dock (the dock owns the outer header). */
  compact?: boolean
  /** Hand-off mode (IntentSession → Spec): see RailLaunchHandOff. */
  handOff?: RailLaunchHandOff
}

export function AgentRailLaunchCard({ proposal, proposalIndex, messageId, conversationId, projectId, intent, compact = false, handOff }: Props) {
  const { RailLaunchAlternative } = useMissionExtensions()
  const { t, i18n } = useTranslation('agent')
  const reduced = useReducedMotion()
  const detection = useProviderDetection()

  // ── Live data ────────────────────────────────────────────────────────────────
  const [railsData, setRailsData] = useState<RailsResponse | null>(null)
  const [tickets, setTickets] = useState<LocalTicket[] | null>(null)
  const [profiles, setProfiles] = useState<ProfileListEntry[]>([])
  const [customLoops, setCustomLoops] = useState<LoopDefinition[]>([])
  const [repositories, setRepositories] = useState<ProjectRepository[]>([])
  const [loadedProjectId, setLoadedProjectId] = useState<string | null>(null)
  const [refreshVersion, setRefreshVersion] = useState(0)
  const [loadedVersion, setLoadedVersion] = useState(-1)
  const [loadError, setLoadError] = useState(false)
  const [busy, setBusy] = useState<'launch' | 'dismiss' | 'scope' | null>(null)
  const [scopeEdit, setScopeEdit] = useState<{ ticketId: number; repositoryIds: string[] } | null>(null)
  const preflightGuard = useLaunchGuard()
  const [inlineError, setInlineError] = useState<{ error: string; detail?: string; action?: string } | null>(null)
  // A server code the locale knows is the headline. Anything else (`network`,
  // `HTTP 502`, an unmapped code) gets a generic, localized headline that
  // names the problem and the way out; the raw code is a separate detail line
  // so it is never shown as the title.
  const knownErrorCode = (code: string) => i18n.exists(`railCard.errors.${code}`, { ns: 'agent' })
  const errorHeadline = (code: string) => knownErrorCode(code)
    ? t(`railCard.errors.${code}`)
    : t('railCard.errors.launch_failed', { defaultValue: 'The launch could not start. Check the connection and try again.' })
  const errorCodeLine = (code: string): string | null => knownErrorCode(code) || code === 'network' ? null : code
  const projectIdRef = useRef(projectId)
  projectIdRef.current = projectId

  useEffect(() => {
    if (!projectId || intent) return
    let cancelled = false
    setLoadError(false)
    setScopeEdit(null)
    setInlineError(null)
    setBusy(null)
    const base = repositoryApiBase(projectId)
    Promise.all([
      sharedFetch(`${base}/rails`).then((r) => (r.ok ? (r.json() as Promise<RailsResponse>) : Promise.reject(new Error(String(r.status))))),
      sharedFetch(`${base}/tickets`).then((r) => (r.ok ? (r.json() as Promise<{ tickets?: LocalTicket[] }>) : Promise.reject(new Error(String(r.status))))),
      sharedFetch(`${base}/repositories`).then((r) => (r.ok ? (r.json() as Promise<{ repositories?: ProjectRepository[] }>) : Promise.reject(new Error(String(r.status))))),
    ]).then(([rails, tix, repos]) => {
      if (cancelled) return
      if (!Array.isArray(repos.repositories) || !repos.repositories.some(repository => repository.isPrimary)) throw new Error('Missing project repositories')
      const liveTickets = Array.isArray(tix?.tickets) ? tix.tickets : []
      setRailsData(rails && typeof rails === 'object' ? rails : {})
      setTickets(liveTickets)
      setRepositories(repos.repositories)
      setLoadedProjectId(projectId)
      setLoadedVersion(refreshVersion)
      setConfig(current => {
        const previousRequired = loadedProjectId === projectId ? requiredRepositories(tickets ?? [], current.ticketIds, repositories) : []
        const selected = loadedProjectId === projectId ? current.repositoryIds ?? previousRequired : proposal.repositoryIds ?? []
        const repositoryIds = reconcileRepositories(selected, previousRequired, requiredRepositories(liveTickets, current.ticketIds, repos.repositories!))
        return { ...current, repositoryIds, workspaceSelection: selectedWorkspaces(current.workspaceSelection, repositoryIds) }
      })
    }).catch(() => { if (!cancelled) setLoadError(true) })
    if (FEATURE_LOOPS_SECTION) {
      loopsApi.list()
        .then((ls) => { if (!cancelled) setCustomLoops(railRunnableCustomLoops(ls)) })
        .catch(() => { /* custom loops are optional */ })
    }
    return () => { cancelled = true }
  }, [projectId, intent, refreshVersion])

  // ── Editable config, seeded from the proposal ────────────────────────────────
  const [config, setConfig] = useState<RailLaunchConfig>(() => ({
    railIndex: proposal.railIndex,
    newRail: !!proposal.newRail,
    railName: proposal.newRail?.name ?? proposal.railName ?? '',
    ticketIds: proposal.ticketIds,
    repositoryIds: proposal.repositoryIds,
    workspaceSelection: proposal.workspaceSelection,
    loopId: proposal.loopId ?? effectiveLoopId(null, proposal.mode),
    aiEngine: proposal.aiEngine,
    model: proposal.model,
    reasoningEffort: proposal.reasoningEffort,
    profileName: proposal.profileName,
    targetPrNumber: proposal.targetPrNumber,
    baseBranch: proposal.baseBranch ?? '',
    followUp: proposal.followUp ?? null,
    // A reopened hand-off restores what the person chose before.
    ...(handOff?.draft ?? {}),
  }))
  const patch = useCallback((p: Partial<RailLaunchConfig>) => setConfig((c) => ({ ...c, ...p })), [])
  // Report the hand-off choices once the person changes them (the seed is not a choice).
  const onDraftChange = handOff?.onDraftChange
  const draftNow: RailHandOffDraft = { railIndex: config.railIndex, newRail: config.newRail, aiEngine: config.aiEngine, model: config.model, reasoningEffort: config.reasoningEffort }
  const draftKey = JSON.stringify(draftNow)
  const reportedDraft = useRef(draftKey)
  useEffect(() => {
    if (reportedDraft.current === draftKey) return
    reportedDraft.current = draftKey
    onDraftChange?.(JSON.parse(draftKey) as RailHandOffDraft)
  }, [draftKey, onDraftChange])

  const detectedProviders = detection.detected
  const providerReady = !detection.loading
  // Engine: the proposal's when detected, else the first detected (never a stale id).
  const effectiveEngine = useMemo(() => {
    if (config.aiEngine && (isRolesEngine(config.aiEngine) || detectedProviders.includes(config.aiEngine))) return config.aiEngine
    return detectedProviders[0] ?? null
  }, [config.aiEngine, detectedProviders])
  const engineStale = !!config.aiEngine && providerReady && effectiveEngine !== config.aiEngine
  // `roles` = the hybrid per-role engines (runtime config + loop roles): no
  // single provider owns the run, so model/effort/profile selectors step aside
  // exactly like the rail header does (RailRow).
  const rolesEngine = !!effectiveEngine && isRolesEngine(effectiveEngine)
  const catalogProvider = effectiveEngine && !isRolesEngine(effectiveEngine) ? effectiveEngine : detectedProviders[0] ?? null

  const models = useMemo(() => modelsForProvider(catalogProvider), [catalogProvider])
  const effectiveModel = useMemo(() => {
    if (config.model && models.some((m) => m.value === config.model)) return config.model
    return defaultModelForProvider(catalogProvider) || null
  }, [config.model, models, catalogProvider])
  const modelStale = !!config.model && models.length > 0 && effectiveModel !== config.model

  const efforts = useMemo(() => reasoningEffortsForProvider(catalogProvider, effectiveModel), [catalogProvider, effectiveModel])
  const effectiveEffort = config.reasoningEffort && (efforts as readonly string[]).includes(config.reasoningEffort)
    ? config.reasoningEffort
    : null

  const hasAddenda = !!tickets?.some((ticket) => config.ticketIds.includes(ticket.id) && openAddenda(ticket.addenda).length > 0)
  const mode = deriveRailMode(effectiveLoopId(config.loopId, 'loop', hasAddenda))
  const profilesApply = !rolesEngine && mode !== 'loop' && providerSupportsProfiles(catalogProvider)

  useEffect(() => {
    if (!projectId || intent || !catalogProvider || !profilesApply) { setProfiles([]); return }
    let cancelled = false
    sharedFetch(`${repositoryApiBase(projectId)}/profiles?provider=${encodeURIComponent(catalogProvider)}`)
      .then((r) => (r.ok ? (r.json() as Promise<{ profiles?: ProfileListEntry[] }>) : { profiles: [] }))
      .then((d) => {
        if (cancelled) return
        const list = Array.isArray(d.profiles) ? d.profiles.filter((p) => !p.provider || p.provider === catalogProvider) : []
        setProfiles(list)
      })
      .catch(() => { if (!cancelled) setProfiles([]) })
    return () => { cancelled = true }
  }, [projectId, intent, catalogProvider, profilesApply])
  const effectiveProfile = config.profileName && profiles.some((p) => p.name === config.profileName) ? config.profileName : null

  // ── Rails + tickets reconciliation ───────────────────────────────────────────
  const rails = useMemo(() => railsData?.rails ?? [], [railsData])
  const availabilityOf = useMemo(() => {
    const map = new Map<number, RailAvailability>()
    if (!railsData) return map
    for (const rail of rails) map.set(rail.railIndex, railAvailability(rail, railsData, tickets ?? []))
    return map
  }, [rails, railsData, tickets])
  const proposedRail = config.railIndex !== null ? rails.find((r) => r.railIndex === config.railIndex) : undefined
  const proposedRailMissing = railsData !== null && config.railIndex !== null && !config.newRail && !proposedRail
  const proposedRailBusy = !!proposedRail && !config.newRail && availabilityOf.get(proposedRail.railIndex) !== 'free' && availabilityOf.get(proposedRail.railIndex) !== undefined && !(hasAddenda && availabilityOf.get(proposedRail.railIndex) !== 'busy' && proposedRail.ticketIds.length === config.ticketIds.length && proposedRail.ticketIds.every((id) => config.ticketIds.includes(id)))
  const railLimitReached = rails.length >= MAX_RAILS
  const matchingDeliveryRail = hasAddenda ? rails.find((r) =>
    availabilityOf.get(r.railIndex) !== 'busy' && r.ticketIds.length === config.ticketIds.length
    && r.ticketIds.every((id) => config.ticketIds.includes(id))) : undefined
  // A hand-off needs a free rail WITHOUT specs (the owner assigns its own spec).
  const firstFreeRail = handOff
    ? rails.find((r) => availabilityOf.get(r.railIndex) === 'free' && r.ticketIds.length === 0)
    : matchingDeliveryRail ?? rails.find((r) => availabilityOf.get(r.railIndex) === 'free')

  const railSelectorValue = config.newRail ? NEW_RAIL : config.railIndex !== null && proposedRail ? String(config.railIndex) : firstFreeRail ? String(firstFreeRail.railIndex) : railLimitReached ? '' : NEW_RAIL
  const resolvedRailIndex = config.newRail ? null : railSelectorValue === NEW_RAIL || railSelectorValue === '' ? null : Number(railSelectorValue)
  const createsRail = railSelectorValue === NEW_RAIL

  const ticketById = useMemo(() => new Map((tickets ?? []).map((tk) => [tk.id, tk])), [tickets])
  const validTicketIds = useMemo(
    () => (tickets ? config.ticketIds.filter((id) => ticketById.has(id)) : config.ticketIds),
    [config.ticketIds, ticketById, tickets],
  )
  const triagedSpecs = useMemo(
    () => validTicketIds.flatMap((id) => {
      const triage = readyTriage(ticketById.get(id))
      return triage ? [{ id, triage } as { id: number; triage: SpecTriageReady }] : []
    }),
    [validTicketIds, ticketById],
  )
  const droppedTickets = tickets ? config.ticketIds.filter((id) => !ticketById.has(id)) : []
  const requiredRepositoryIds = requiredRepositories(tickets ?? [], validTicketIds, repositories)
  const launchRepositoryIds = config.repositoryIds ?? requiredRepositoryIds
  const repositoryName = (id: string) => repositories.find(repository => repository.id === id)?.name ?? id
  const missingRepositoryIds = requiredRepositoryIds.filter(id => !launchRepositoryIds.includes(id))
  const invalidRepositoryIds = launchRepositoryIds.filter(id => {
    const repository = repositories.find(member => member.id === id)
    return !repository || repository.available === false || (repository.kind === 'folder' && !repository.isPrimary)
  })
  const loading = !!projectId && !loadError && (loadedProjectId !== projectId || loadedVersion !== refreshVersion || railsData === null || tickets === null)
  const repositoryBlockReason = invalidRepositoryIds.length
    ? t('railCard.repositories.unavailable', { names: invalidRepositoryIds.map(repositoryName).join(', ') })
    : missingRepositoryIds.length
      ? t('railCard.repositories.missing', { names: missingRepositoryIds.map(repositoryName).join(', ') })
      : null
  const changeRepositories = (repositoryIds: string[]) => {
    patch({ repositoryIds, workspaceSelection: selectedWorkspaces(config.workspaceSelection, repositoryIds) })
    setInlineError(null)
  }
  const changeTickets = (ticketIds: number[]) => {
    const nextRequired = requiredRepositories(tickets ?? [], ticketIds, repositories)
    const repositoryIds = reconcileRepositories(launchRepositoryIds, requiredRepositoryIds, nextRequired)
    patch({ ticketIds, repositoryIds, workspaceSelection: selectedWorkspaces(config.workspaceSelection, repositoryIds) })
    setScopeEdit(null)
    setInlineError(null)
  }
  // Spec addenda (spec-addenda): the open notes the launch will brief the run
  // with — surfaced here so the user sees the iteration delta before Play.
  const openAddendaEntries = useMemo(
    () => validTicketIds.flatMap((id) => openAddenda(ticketById.get(id)?.addenda).map((a) => ({ ticketId: id, title: a.title }))),
    [validTicketIds, ticketById],
  )
  const openAddendaTotal = openAddendaEntries.length
  const openAddendaTitles = openAddendaEntries.slice(0, 3).map((e) => `#${e.ticketId} ${e.title}`)
  const addableTickets = useMemo(
    () => (tickets ?? []).filter((tk) => (tk.status === 'todo' || tk.status === 'draft') && !config.ticketIds.includes(tk.id)),
    [tickets, config.ticketIds],
  )

  const loopOptions: AgentToolbarOption[] = useMemo(() => {
    if (handOff) return [{ value: handOff.loop.id, label: handOff.loop.label }]
    const builtIn = FACTORY_RAIL_LOOPS
      .map((l) => ({ value: l.id, label: t(`dashboard:${l.labelKey}`) }))
    return [...builtIn, ...customLoops.map((l) => ({ value: l.id, label: l.name }))]
  }, [customLoops, t, handOff])
  const loopKnown = loopOptions.some((o) => o.value === config.loopId)
  const effectiveLoop = effectiveLoopId(loopKnown ? config.loopId : loopOptions[0]?.value ?? config.loopId, mode, hasAddenda)

  // ── Play ─────────────────────────────────────────────────────────────────────
  const [localIntent, setLocalIntent] = useState<AgentMessageIntent | null>(null)
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])

  const decided = intent ?? localIntent
  // Forecast ("Usually 6-9 min · $2-4 for runs like this") for what Play would start;
  // hidden once decided and for the hybrid roles engine (no single provider).
  const forecastEl = projectId && !decided && !rolesEngine && catalogProvider
    ? <LaunchForecast projectId={projectId} loopId={effectiveLoop} provider={catalogProvider} perSpec={validTicketIds.length > 1} />
    : null
  // Play while today's budget is already used up asks first (the run would pause).
  const launchGuard = useLaunchBudgetGuard(projectId && !decided && !rolesEngine && catalogProvider ? { projectId, loopId: effectiveLoop, provider: catalogProvider } : null)
  const blockReason: string | null = !projectId
    ? t('railCard.block.noProject')
    : loadError ? t('railCard.block.loadFailed')
    : loading ? t('railCard.status.loading')
    : scopeEdit ? t('railCard.repositories.finishEditing')
    : validTicketIds.length === 0 ? t('railCard.block.noSpecs')
    : repositoryBlockReason && !handOff ? t('railCard.repositories.checkScope')
    : railSelectorValue === '' ? t('railCard.block.railLimit', { max: MAX_RAILS })
    : null

  const saveScope = async () => {
    if (!scopeEdit || !projectId || busy || loading) return
    const saveProjectId = projectId
    const edit = scopeEdit
    setBusy('scope')
    setInlineError(null)
    try {
      const response = await fetch(`${repositoryApiBase(saveProjectId)}/tickets/${edit.ticketId}`, {
        method: 'PATCH', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ repositoryIds: edit.repositoryIds }),
      })
      const data = await response.json() as { ticket?: LocalTicket; error?: string; detail?: string }
      if (!response.ok) throw new Error(data.detail ?? data.error ?? `HTTP ${response.status}`)
      if (data.ticket?.id !== edit.ticketId) throw new Error(t('railCard.errors.invalid_response'))
      if (!mounted.current || projectIdRef.current !== saveProjectId) return
      const nextTickets = (tickets ?? []).map(ticket => ticket.id === edit.ticketId ? data.ticket! : ticket)
      const nextRequired = requiredRepositories(nextTickets, validTicketIds, repositories)
      const repositoryIds = reconcileRepositories(launchRepositoryIds, requiredRepositoryIds, nextRequired)
      setTickets(nextTickets)
      patch({ repositoryIds, workspaceSelection: selectedWorkspaces(config.workspaceSelection, repositoryIds) })
      setScopeEdit(null)
    } catch (error) {
      if (mounted.current && projectIdRef.current === saveProjectId) {
        setInlineError({ error: 'scope_save_failed', detail: error instanceof Error ? error.message : undefined })
      }
    } finally {
      if (mounted.current && projectIdRef.current === saveProjectId) setBusy(null)
    }
  }

  const finalize = useCallback(async (decision: Omit<AgentMessageIntent, 'at'>) => {
    const res = handOff && !handOff.persist
      ? { ok: false as const }
      : await patchAgentMessageIntent(conversationId, messageId, decision)
    const stored: AgentMessageIntent = res.ok ? res.intent : { ...decision, at: new Date().toISOString() }
    recordLocalIntent(messageId, stored)
    if (mounted.current) setLocalIntent(stored)
  }, [conversationId, messageId, handOff])

  const play = useCallback(async () => {
    if (!projectId || blockReason || busy) return
    setBusy('launch')
    setInlineError(null)
    const base = `${repositoryApiBase(projectId)}/rails`
    const json = { 'content-type': 'application/json' }
    const readError = async (r: Response) => {
      let body: Record<string, unknown> = {}
      try { body = await r.json() as Record<string, unknown> } catch { /* no body */ }
      // Daily budget: localized amounts + remedy instead of the server's English detail.
      const budget = readDailyBudgetRejection(body)
      if (budget) return { error: 'daily_budget_exceeded', detail: dailyBudgetExceededMessage(t, budget), action: dailyBudgetActionMessage(t, budget) }
      // Review WIP limit: localized count + remedy (review-wip-limit).
      const wip = readReviewWipRejection(body)
      if (wip) return { error: 'review_wip_limit_reached', detail: reviewWipRejectionMessage(t, wip), action: reviewWipActionMessage(t) }
      // Unborn HEAD: the localized headline is the whole message (no raw Git text).
      if (body.error === 'repository_has_no_commits') return { error: 'repository_has_no_commits' }
      return {
        error: typeof body.error === 'string' ? body.error : `HTTP ${r.status}`,
        detail: typeof body.detail === 'string' ? body.detail : undefined,
        action: typeof body.action === 'string' ? body.action : undefined,
      }
    }
    try {
      // The same launch checks as Launch all: a signed-out provider stops here, worded like the dialog.
      const blocked = await preflightGuard(projectId, [effectiveEngine ?? ''])
      if (blocked) { setInlineError({ error: 'launch_preflight_blocked', detail: blocked.failed.join(' · ') || undefined }); return }
      let railIndex = resolvedRailIndex
      const wantsName = config.railName.trim().slice(0, 60)
      if (railIndex === null) {
        const r = await fetch(base, { method: 'POST', headers: json, body: JSON.stringify({ name: wantsName || null }) })
        if (!r.ok) { setInlineError(await readError(r)); return }
        const created = await r.json() as { rail?: { railIndex?: number } }
        if (typeof created.rail?.railIndex !== 'number') { setInlineError({ error: 'invalid_response' }); return }
        railIndex = created.rail.railIndex
      } else if (wantsName && wantsName !== (proposedRail?.name ?? '')) {
        const r = await fetch(`${base}/${railIndex}/name`, { method: 'PUT', headers: json, body: JSON.stringify({ name: wantsName }) })
        if (!r.ok) { setInlineError(await readError(r)); return }
      }
      // A hand-off always names its engine: the owner chose it (Intent: the conversation's provider).
      const engineForRail = effectiveEngine && (detectedProviders.length > 1 || handOff) ? effectiveEngine : undefined
      if (handOff) {
        // The owner's route assigns its spec and launches its worktree.
        const outcome = await handOff.launch({
          railIndex, loopId: effectiveLoop,
          ...(engineForRail ? { aiEngine: engineForRail } : {}),
          ...(!rolesEngine && effectiveModel ? { model: effectiveModel } : {}),
          ...(!rolesEngine && effectiveEffort ? { reasoningEffort: effectiveEffort } : {}),
        })
        if (!outcome.ok) { setInlineError({ error: outcome.error, detail: outcome.detail, action: outcome.action }); return }
        notifyGitChanged(projectId)
        await finalize({
          kind: handOff.intentKind, proposalIndex, status: 'launched', railIndex, runIds: outcome.runIds,
          prDeliveryId: outcome.prDeliveryId,
          config: { ...(handOff.config ?? {}), loopId: effectiveLoop, ticketIds: validTicketIds, railName: wantsName || null },
        })
        return
      }
      const r1 = await fetch(`${base}/${railIndex}/tickets`, {
        method: 'PUT', headers: json,
        body: JSON.stringify({ ticketIds: validTicketIds, mode, profileName: profilesApply ? effectiveProfile : null, ...(engineForRail ? { aiEngine: engineForRail } : {}) }),
      })
      if (!r1.ok) { setInlineError(await readError(r1)); return }
      const launchBody: Record<string, unknown> = {
        mode,
        loopId: effectiveLoop,
        originConversationId: conversationId,
        originSurface: 'agent-chat',
        repositoryIds: launchRepositoryIds,
        ...(config.workspaceSelection ? { workspaceSelection: selectedWorkspaces(config.workspaceSelection, launchRepositoryIds) } : {}),
        ...(engineForRail ? { aiEngine: engineForRail } : {}),
        ...(!rolesEngine && effectiveModel ? { model: effectiveModel } : {}),
        ...(!rolesEngine && effectiveEffort ? { reasoning_effort: effectiveEffort } : {}),
        ...(profilesApply && effectiveProfile ? { profileName: effectiveProfile } : {}),
        ...(config.targetPrNumber ? { targetPrNumber: config.targetPrNumber } : {}),
        ...(config.baseBranch.trim() ? { baseBranch: config.baseBranch.trim() } : {}),
        // The follow-up travels as-is; the route freezes it (id + hash) and
        // persists it on the delivery — never on the spec.
        ...(config.followUp ? { followUp: config.followUp } : {}),
      }
      const r2 = await fetch(`${base}/${railIndex}/launch`, { method: 'POST', headers: json, body: JSON.stringify(launchBody) })
      if (!r2.ok) { setInlineError(await readError(r2)); return }
      const launched = await r2.json() as { loopRunIds?: string[]; jobIds?: string[]; jobId?: string; prDeliveryId?: string | null }
      const runIds = Array.isArray(launched.loopRunIds) && launched.loopRunIds.length
        ? launched.loopRunIds
        : Array.isArray(launched.jobIds) && launched.jobIds.length ? launched.jobIds : launched.jobId ? [launched.jobId] : []
      notifyGitChanged(projectId)
      await finalize({
        kind: 'rail-launch', proposalIndex, status: 'launched', railIndex, runIds,
        prDeliveryId: typeof launched.prDeliveryId === 'string' ? launched.prDeliveryId : null,
        config: { ...launchBody, ticketIds: validTicketIds, railName: wantsName || null },
      })
    } catch (err) {
      // A thrown fetch (offline, aborted) has no server code: name the problem
      // (generic headline) and keep the raw message as the detail line only.
      setInlineError({ error: 'network', detail: err instanceof Error && err.message ? err.message : undefined })
    } finally {
      if (mounted.current) setBusy(null)
    }
  }, [projectId, blockReason, busy, resolvedRailIndex, config, launchRepositoryIds, proposedRail, effectiveEngine, rolesEngine, detectedProviders.length, validTicketIds, mode, profilesApply, effectiveProfile, effectiveLoop, effectiveModel, effectiveEffort, conversationId, proposalIndex, finalize, t, handOff])

  const dismiss = useCallback(async () => {
    if (busy) return
    if (handOff) { handOff.onDismiss(); return }
    setBusy('dismiss')
    try { await finalize({ kind: 'rail-launch', proposalIndex, status: 'dismissed' }) }
    finally { if (mounted.current) setBusy(null) }
  }, [busy, finalize, proposalIndex, handOff])

  // ── Frozen stubs ─────────────────────────────────────────────────────────────
  // "View run" = the run's JobDetailModal (the live log), scoped to the
  // proposal's project. Bringing the PR card into view is a separate,
  // honestly-labelled action ("Go to card") — it used to hide behind "View run",
  // which merely scrolled + flashed a card that is usually already pinned.
  const [logRunId, setLogRunId] = useState<string | null>(null)
  const [howOpen, setHowOpen] = useState(false)
  const howId = useId()
  // Card → stub: the focused Play/Dismiss unmounts, so focus would fall to
  // body and nothing would be said. Keep focus on the stub (it is the element
  // that replaced the card) and route the outcome through the app announcer.
  const stubRef = useRef<HTMLDivElement>(null)
  const wasEditable = useRef(!decided)
  const stubText = decided
    ? decided.status === 'launched'
      ? t('railCard.stub.launched', { rail: typeof decided.railIndex === 'number' ? decided.railIndex + 1 : '?' })
      : t('railCard.stub.dismissed')
    : null
  useEffect(() => {
    if (!decided || !stubText) return
    if (!wasEditable.current) return
    wasEditable.current = false
    announce(stubText, `rail-launch-stub:${conversationId ?? ''}:${proposalIndex}`)
    stubRef.current?.focus({ preventScroll: true })
  }, [decided, stubText, conversationId, proposalIndex])
  // The block reason changes text in place (no live region of its own):
  // say it once through the announcer when the card is interactive.
  useEffect(() => {
    if (decided || loading || !blockReason) return
    announce(blockReason, `rail-launch-block:${conversationId ?? ''}:${proposalIndex}:${blockReason}`)
  }, [decided, loading, blockReason, conversationId, proposalIndex])
  if (decided) {
    const launched = decided.status === 'launched'
    const primaryRunId = decided.runIds?.[0] ?? null
    const focusCard = (): void => {
      window.dispatchEvent(new CustomEvent(FOCUS_PR_CARD_EVENT, { detail: { prDeliveryId: decided.prDeliveryId ?? null, runIds: decided.runIds ?? [] } }))
    }
    return (
      <div
        ref={stubRef}
        tabIndex={-1}
        data-testid={launched ? 'agent-rail-launch-stub-launched' : 'agent-rail-launch-stub-dismissed'}
        className={cn(
          'my-1 flex flex-wrap items-center gap-2 rounded-card border px-3 py-2 text-label font-normal outline-none focus-visible:ring-2 focus-visible:ring-accent-primary/40',
          launched ? 'border-accent-success/30 bg-accent-success/[0.06] text-foreground' : 'border-border/50 bg-surface/40 text-muted-foreground',
        )}
      >
        {launched ? <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-accent-success" aria-hidden /> : <Ban className="h-3.5 w-3.5 shrink-0" aria-hidden />}
        <span className="min-w-0 flex-1 truncate" title={stubText ?? undefined}>
          {stubText}
          {' '}
          <span className="text-muted-foreground">{proposal.ticketIds.map((id) => `#${id}`).join(' ')}</span>
        </span>
        {launched && (
          <button
            type="button"
            data-agent-interactive
            data-testid="agent-rail-launch-focus-card"
            title={t('railCard.stub.goToCardTitle')}
            onClick={focusCard}
            className="inline-flex shrink-0 items-center gap-1 rounded-md border border-border/60 bg-card/70 px-2 py-0.5 text-caption font-medium text-muted-foreground transition-colors hover:border-accent-primary/40 hover:text-foreground"
          >
            <Pin className="h-3 w-3" />
            {t('railCard.stub.goToCard')}
          </button>
        )}
        {launched && projectId && primaryRunId && (
          <button
            type="button"
            data-agent-interactive
            data-testid="agent-rail-launch-view-run"
            title={t('railCard.stub.viewRunTitle')}
            onClick={() => setLogRunId(primaryRunId)}
            className="inline-flex shrink-0 items-center gap-1 rounded-md border border-accent-primary/40 bg-accent-primary/10 px-2 py-0.5 text-caption font-medium text-accent-primary transition-colors hover:bg-accent-primary/20"
          >
            <ExternalLink className="h-3 w-3" />
            {t('railCard.stub.viewRun')}
          </button>
        )}
        {logRunId && projectId && (
          <Suspense fallback={null}>
            <JobDetailModal jobId={logRunId} projectId={projectId} onClose={() => setLogRunId(null)} />
          </Suspense>
        )}
      </div>
    )
  }

  // ── Editable card ────────────────────────────────────────────────────────────
  const railOptions: AgentToolbarOption[] = [
    ...rails.map((r) => {
      const avail = availabilityOf.get(r.railIndex)
      const suffix = avail && avail !== 'free' ? ` · ${t(`railCard.availability.${avail}`)}` : ''
      return { value: String(r.railIndex), label: `${railLabel(t, r)}${suffix}` }
    }),
    ...(railLimitReached ? [] : [{ value: NEW_RAIL, label: t('railCard.newRail'), icon: Plus }]),
  ]
  const engineOptions: AgentToolbarOption[] = [
    ...detectedProviders.map((id) => ({ value: id, label: detection.providers[id]?.displayName ?? providerLabel(id) })),
  ]
  const modelOptions: AgentToolbarOption[] = models.map((m) => ({ value: m.value, label: m.label ?? m.value }))
  const effortOptions: AgentToolbarOption[] = [{ value: NO_EFFORT, label: t('railCard.effortDefault') }, ...efforts.map((e) => ({ value: e, label: t(`effort.${e}`, { defaultValue: e }) }))]
  const profileOptions: AgentToolbarOption[] = [{ value: NO_PROFILE, label: t('railCard.profileNone') }, ...profiles.map((p) => ({ value: p.name, label: p.name }))]
  // ── Hand-off: ONE confirmation line, the settings under "Change how" ────────
  if (handOff) {
    const chosenRail = resolvedRailIndex !== null ? rails.find((r) => r.railIndex === resolvedRailIndex) : undefined
    const railWords = chosenRail ? railLabel(t, chosenRail) : t('railCard.handOff.newRail')
    const notes = (
      <>
        {proposedRailMissing && <Note tone="warning" text={t('railCard.notes.railMissing', { index: (config.railIndex ?? 0) + 1 })} />}
        {proposedRailBusy && proposedRail && (
          <Note
            tone="warning"
            text={t('railCard.notes.railBusy', { index: proposedRail.railIndex + 1, state: t(`railCard.availability.${availabilityOf.get(proposedRail.railIndex) ?? 'busy'}`) })}
            action={firstFreeRail ? { label: t('railCard.notes.useFree', { index: firstFreeRail.railIndex + 1 }), onClick: () => patch({ newRail: false, railIndex: firstFreeRail.railIndex }) } : undefined}
          />
        )}
      </>
    )
    return (
      <div role="group" aria-label={handOff.heading} data-testid="agent-rail-launch-card" data-hand-off="true" className="space-y-2 px-0.5 text-xs">
        <p data-testid="rail-card-hand-off-line" className="text-body text-foreground">
          {handOff.summary(railWords)}
          {handOff.lineAside}
        </p>
        {handOff.note && <p data-testid="rail-card-hand-off-note" className="text-label leading-4 text-muted-foreground">{handOff.note}</p>}
        {handOff.lineNote}
        {forecastEl}
        {launchGuard.dialog}
        {notes}
        {inlineError && (
          <div data-testid="rail-card-error" role="alert" className="flex items-start gap-2 rounded-lg border border-destructive/35 bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
            <div className="min-w-0 flex-1">
              <div className="font-medium">{errorHeadline(inlineError.error)}</div>
              {errorCodeLine(inlineError.error) && <div className="font-mono text-caption text-muted-foreground" data-testid="rail-card-error-code">{errorCodeLine(inlineError.error)}</div>}
              {inlineError.detail && <div>{inlineError.detail}</div>}
              {inlineError.action && <div className="text-muted-foreground">{inlineError.action}</div>}
              {inlineError.error === 'repository_has_no_commits' && projectId && (
                <InitialCommitButton projectId={projectId} className="mt-1.5" onCreated={() => setInlineError(null)} />
              )}
            </div>
          </div>
        )}
        {loadError && projectId && <button type="button" data-agent-interactive disabled={!!busy} className="inline-flex items-center gap-1 text-xs text-accent-primary" onClick={() => setRefreshVersion(version => version + 1)}>
          <RefreshCw className="h-3 w-3" aria-hidden />{t('railCard.repositories.retry')}
        </button>}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-agent-interactive
            data-testid="rail-card-hand-off-how"
            aria-expanded={howOpen}
            aria-controls={howId}
            onClick={() => setHowOpen((value) => !value)}
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-label text-muted-foreground transition-colors hover:bg-surface hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary/50"
          >
            <ChevronRight className={cn('h-3.5 w-3.5 transition-transform duration-200 motion-reduce:transition-none', howOpen && 'rotate-90')} aria-hidden />
            {t('railCard.handOff.changeHow')}
          </button>
          <HelpHint topic="flowHandOff" />
          <span className="min-w-0 flex-1 text-label text-muted-foreground" data-testid="rail-card-hand-off-status">
            {blockReason && !inlineError ? blockReason : null}
          </span>
          <button
            type="button"
            data-agent-interactive
            data-testid="rail-card-dismiss"
            disabled={!!busy}
            onClick={() => void dismiss()}
            className="inline-flex h-7 items-center rounded-md px-2 text-xs text-muted-foreground transition-colors hover:bg-surface hover:text-foreground disabled:opacity-50"
          >
            {handOff.dismissLabel}
          </button>
          <RunPrimaryButton
            primary={{ id: 'launch', label: handOff.playLabel, kind: 'outward' }}
            data-agent-interactive
            data-testid="rail-card-play"
            disabled={!!busy || loading || !!blockReason}
            onClick={() => launchGuard.guard(() => void play())}
            className={PRIMARY_ACTION}
          >
            {busy === 'launch' ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <Play className="h-3.5 w-3.5" aria-hidden />}
            {busy === 'launch' ? t('railCard.launching') : handOff.playLabel}
          </RunPrimaryButton>
        </div>
        <div id={howId} hidden={!howOpen} data-testid="rail-card-hand-off-settings" className="space-y-2 rounded-lg border border-border/50 bg-surface/30 p-2.5">
          {handOff.details}
          <div className="flex flex-wrap items-center gap-2">
            <AgentToolbarSelector
              label={t('railCard.fields.rail')}
              icon={TrainFront}
              value={railSelectorValue}
              options={railOptions}
              disabled={loading || !!busy}
              testId="rail-card-rail"
              onSelect={(v) => (v === NEW_RAIL ? patch({ newRail: true, railIndex: null }) : patch({ newRail: false, railIndex: Number(v) }))}
            />
            {(createsRail || proposedRail) && (
              <input
                type="text"
                data-agent-interactive
                data-testid="rail-card-name"
                value={config.railName}
                maxLength={60}
                aria-label={createsRail ? t('railCard.fields.newRailName') : t('railCard.fields.railName')}
                placeholder={createsRail ? t('railCard.fields.newRailName') : t('railCard.fields.railName')}
                onChange={(e) => patch({ railName: e.target.value })}
                className="h-7 min-w-[120px] flex-1 rounded-md border border-border/60 bg-surface/50 px-2 text-xs text-foreground outline-none placeholder:text-muted-foreground focus:border-accent-primary/50"
              />
            )}
          </div>
          <div className="flex flex-wrap items-center gap-x-1 gap-y-1">
            {engineOptions.length > 1 && (
              <AgentToolbarSelector label={t('railCard.fields.engine')} icon={Cpu} value={effectiveEngine ?? ''} options={engineOptions} disabled={!!busy} testId="rail-card-engine" onSelect={(v) => patch({ aiEngine: v, model: null, reasoningEffort: null, profileName: null })} />
            )}
            {!rolesEngine && modelOptions.length > 0 && (
              <AgentToolbarSelector label={t('railCard.fields.model')} icon={Brain} value={effectiveModel ?? ''} options={modelOptions} disabled={!!busy} testId="rail-card-model" onSelect={(v) => patch({ model: v })} />
            )}
            {!rolesEngine && efforts.length > 0 && (
              <AgentToolbarSelector label={t('railCard.fields.effort')} icon={Gauge} value={effectiveEffort ?? NO_EFFORT} options={effortOptions} disabled={!!busy} testId="rail-card-effort" onSelect={(v) => patch({ reasoningEffort: v === NO_EFFORT ? null : v })} />
            )}
          </div>
          {engineStale && <Note tone="muted" text={t('railCard.notes.engineStale', { engine: config.aiEngine, fallback: effectiveEngine ? providerLabel(effectiveEngine) : '' })} />}
          {modelStale && <Note tone="muted" text={t('railCard.notes.modelStale', { model: config.model, fallback: effectiveModel })} />}
        </div>
      </div>
    )
  }

  // Badge recipe (DESIGN.md): pill, transparent fill, 30% hairline, leading
  // dot + label — never colour alone. Blocked is caution, so amber is right.
  const statusPill = loading
    ? { tone: 'border-border/60 text-muted-foreground', dot: 'bg-muted-foreground', label: t('railCard.status.loading') }
    : blockReason
      ? { tone: 'border-accent-warning/30 text-accent-warning', dot: 'bg-accent-warning', label: t('railCard.status.blocked') }
      : { tone: 'border-accent-primary/30 text-accent-primary', dot: 'bg-accent-primary', label: t('railCard.status.ready') }
  // #6: the selector clamps its value to 160 px and titles it "Rail", so the
  // availability suffix is the first thing to vanish. Show it as its own lamp.
  const selectedAvailability = !config.newRail && config.railIndex !== null ? availabilityOf.get(config.railIndex) ?? null : null

  return (
    <motion.div
      initial={reduced ? false : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.22, ease: 'easeOut' }}
      data-testid="agent-rail-launch-card"
      className={cn(
        'my-1 overflow-hidden rounded-card border border-accent-primary/25 bg-card shadow-1',
        compact && 'my-0',
      )}
    >
      {/* Header: identity + status pill */}
      <div className="flex items-center gap-2 border-b border-border/40 bg-accent-primary/[0.06] px-3.5 py-2">
        <span className="flex shrink-0 items-center gap-1.5 text-caption font-semibold text-accent-primary">
          <Rocket className="h-3 w-3" aria-hidden />
          {t('railCard.heading')}
        </span>
        <span className="min-w-0 flex-1 truncate text-caption text-muted-foreground">
          {validTicketIds.map((id) => `#${id}`).join(' ')}
        </span>
        <span data-testid="rail-card-status" className={cn('inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-caption font-medium', statusPill.tone)}>
          <span aria-hidden className={cn('h-1.5 w-1.5 shrink-0 rounded-full', statusPill.dot)} />
          {statusPill.label}
        </span>
      </div>

      <div className="space-y-2.5 px-3.5 py-3">
        {/* Spec triage (launch-triage): the structured per-spec triage replaces
            the agent's prose rationale whenever the specs carry one. */}
        {triagedSpecs.length > 0 ? (
          <ul className="space-y-1" data-testid="rail-card-triage">
            {triagedSpecs.map(({ id, triage }) => (
              <li key={id} className="flex min-w-0 items-start gap-1.5 text-xs text-muted-foreground">
                <Gauge className="mt-0.5 h-3 w-3 shrink-0 text-accent-info" aria-label={t('railCard.triageLabel')} />
                <span className="shrink-0 font-mono text-muted-foreground">#{id}</span>
                <span className="min-w-0">
                  <TriageSummaryLine triage={triage} className="text-accent-info" />
                  {triage.rationale && <span className="block italic text-muted-foreground">{triage.rationale}</span>}
                </span>
              </li>
            ))}
          </ul>
        ) : proposal.rationale && (
          <p className="flex items-start gap-1.5 text-xs italic text-muted-foreground">
            <Sparkles className="mt-0.5 h-3 w-3 shrink-0 text-accent-primary" />
            <span>{proposal.rationale}</span>
          </p>
        )}

        {/* Rail + name */}
        <div className="flex flex-wrap items-center gap-2">
          <AgentToolbarSelector
            label={t('railCard.fields.rail')}
            icon={TrainFront}
            value={railSelectorValue}
            options={railOptions}
            disabled={loading || !!busy}
            testId="rail-card-rail"
            onSelect={(v) => (v === NEW_RAIL ? patch({ newRail: true, railIndex: null }) : patch({ newRail: false, railIndex: Number(v) }))}
          />
          {selectedAvailability && selectedAvailability !== 'free' && (
            <span
              data-testid="rail-card-availability"
              className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-accent-warning/30 px-2 py-0.5 text-caption font-medium text-accent-warning"
            >
              <span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent-warning" />
              {t(`railCard.availability.${selectedAvailability}`)}
            </span>
          )}
          {(createsRail || proposedRail) && (
            <input
              type="text"
              data-agent-interactive
              data-testid="rail-card-name"
              value={config.railName}
              maxLength={60}
              aria-label={createsRail ? t('railCard.fields.newRailName') : t('railCard.fields.railName')}
              placeholder={createsRail ? t('railCard.fields.newRailName') : t('railCard.fields.railName')}
              onChange={(e) => patch({ railName: e.target.value })}
              className="h-7 min-w-[120px] flex-1 rounded-md border border-border/60 bg-surface/50 px-2 text-xs text-foreground outline-none placeholder:text-muted-foreground focus:border-accent-primary/50"
            />
          )}
        </div>
        {proposedRailMissing && <Note tone="warning" text={t('railCard.notes.railMissing', { index: (config.railIndex ?? 0) + 1 })} />}
        {proposedRailBusy && proposedRail && (
          <Note
            tone="warning"
            text={t('railCard.notes.railBusy', { index: proposedRail.railIndex + 1, state: t(`railCard.availability.${availabilityOf.get(proposedRail.railIndex) ?? 'busy'}`) })}
            action={firstFreeRail ? { label: t('railCard.notes.useFree', { index: firstFreeRail.railIndex + 1 }), onClick: () => patch({ newRail: false, railIndex: firstFreeRail.railIndex }) } : undefined}
          />
        )}

        {/* Specs */}
        <div className="flex flex-wrap items-center gap-1.5" data-testid="rail-card-specs">
          {validTicketIds.map((id) => {
            const tk = ticketById.get(id)
            return (
              <span
                key={id}
                title={tk?.title}
                className="inline-flex max-w-[220px] items-center gap-1 rounded-full border border-accent-primary/35 bg-accent-primary/10 py-0.5 pl-2 pr-1 text-caption font-medium text-accent-primary"
              >
                <span className="truncate">#{id}{tk ? ` ${tk.title}` : ''}</span>
                <button
                  type="button"
                  data-agent-interactive
                  aria-label={t('railCard.fields.removeSpec', { id })}
                  disabled={loading || !!busy}
                  onClick={() => changeTickets(config.ticketIds.filter((x) => x !== id))}
                  className="rounded-full p-0.5 text-accent-primary hover:bg-accent-primary/20 hover:text-accent-primary"
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            )
          })}
          {addableTickets.length > 0 && (
            <AgentToolbarSelector
              label={t('railCard.fields.addSpec')}
              icon={Plus}
              value=""
              placeholder={t('railCard.fields.addSpec')}
              options={addableTickets.slice(0, 40).map((tk) => ({ value: String(tk.id), label: `#${tk.id} ${tk.title}` }))}
              disabled={loading || !!busy}
              testId="rail-card-add-spec"
              onSelect={(v) => changeTickets([...config.ticketIds, Number(v)])}
            />
          )}
        </div>
        {!loading && !loadError && projectId && (
          <div className="space-y-2.5 rounded-lg border border-border/50 bg-surface/30 p-2.5" data-testid="rail-card-repositories">
            <RepositoryScopeSelector showSingle repositories={repositories} value={launchRepositoryIds} onChange={changeRepositories} disabled={!!busy || !!scopeEdit}
              label={t('railCard.repositories.launch')} hint={t('railCard.repositories.launchHint')} />
            <div className="space-y-1.5 border-t border-border/40 pt-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-caption text-muted-foreground">{t('railCard.repositories.assignments')}</p>
                <button type="button" data-agent-interactive disabled={!!busy || !!scopeEdit} className="inline-flex items-center gap-1 text-caption text-muted-foreground hover:text-accent-primary disabled:opacity-40" onClick={() => setRefreshVersion(version => version + 1)}>
                  <RefreshCw className="h-3 w-3" />{t('railCard.repositories.refresh')}
                </button>
              </div>
              {validTicketIds.map(id => {
                const ticket = ticketById.get(id)!
                const editing = scopeEdit?.ticketId === id
                const validEdit = !!scopeEdit?.repositoryIds.length && scopeEdit.repositoryIds.every(repositoryId => repositories.some(repository => repository.id === repositoryId && repository.available !== false && (repository.kind === 'git' || repository.isPrimary)))
                return <div key={id} className="space-y-2" data-testid={`rail-card-spec-scope-${id}`}>
                  <div className="flex items-center gap-2 text-caption">
                    <span className="shrink-0 text-accent-primary" title={ticket.title}>#{id}</span>
                    <span className="min-w-0 flex-1 break-words text-muted-foreground">{specRepositories(ticket, repositories).map(repositoryName).join(' · ')}</span>
                    <button type="button" data-agent-interactive aria-label={t('railCard.repositories.editSpec', { id })} disabled={!!busy || !!scopeEdit} className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-1 text-muted-foreground hover:bg-accent-primary/10 hover:text-accent-primary disabled:opacity-40"
                      onClick={() => { setScopeEdit({ ticketId: id, repositoryIds: specRepositories(ticket, repositories) }); setInlineError(null) }}>
                      <Pencil className="h-3 w-3" />{t('railCard.repositories.edit')}
                    </button>
                  </div>
                  {editing && scopeEdit && <div className="space-y-2 rounded-md border border-accent-primary/25 p-2" data-testid="rail-card-scope-editor">
                    <RepositoryScopeSelector showSingle repositories={repositories} value={scopeEdit.repositoryIds} onChange={repositoryIds => setScopeEdit({ ticketId: id, repositoryIds })} disabled={!!busy}
                      label={t('railCard.repositories.spec', { id })} hint={t('railCard.repositories.saveHint')} />
                    <div className="flex justify-end gap-2">
                      <button type="button" data-agent-interactive disabled={!!busy} className="rounded px-2 py-1 text-xs text-muted-foreground hover:bg-surface" onClick={() => { setScopeEdit(null); setInlineError(null) }}>{t('railCard.repositories.cancel')}</button>
                      <button type="button" data-agent-interactive disabled={!!busy || !validEdit} className="inline-flex items-center gap-1 rounded bg-accent-primary/15 px-2 py-1 text-xs text-accent-primary hover:bg-accent-primary/25 disabled:opacity-40" onClick={() => void saveScope()}>
                        {busy === 'scope' && <Loader2 className="h-3 w-3 animate-spin" />}{t('railCard.repositories.save')}
                      </button>
                    </div>
                  </div>}
                </div>
              })}
            </div>
            <RepositoryScopeSelector workspaceOnly repositories={repositories} value={launchRepositoryIds} onChange={() => {}} workspaceSelection={config.workspaceSelection} onWorkspaceChange={workspaceSelection => patch({ workspaceSelection })} disabled={!!busy || !!scopeEdit} />
            {repositoryBlockReason && <p role="alert" className="text-xs text-accent-warning">{repositoryBlockReason}</p>}
          </div>
        )}
        {droppedTickets.length > 0 && <Note tone="muted" text={t('railCard.notes.specsDropped', { ids: droppedTickets.map((id) => `#${id}`).join(', ') })} />}
        {openAddendaTotal > 0 && (
          <div data-testid="rail-card-addenda" className="flex items-start gap-1.5 rounded-lg border border-accent-primary/25 bg-accent-primary/[0.05] px-2.5 py-1.5 text-caption text-muted-foreground">
            <Layers className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent-primary" />
            <span>
              {t('railCard.addenda.rides', { count: openAddendaTotal })}{' '}
              <span className="text-muted-foreground">{openAddendaTitles.join(' · ')}</span>
            </span>
          </div>
        )}

        {/* Loop · engine · model · effort · profile */}
        <div className="flex flex-wrap items-center gap-x-1 gap-y-1">
          <AgentToolbarSelector label={t('railCard.fields.loop')} icon={Workflow} value={effectiveLoop} options={loopOptions} disabled={!!busy} testId="rail-card-loop" onSelect={(v) => patch({ loopId: v })} />
          {engineOptions.length > 1 && (
            <AgentToolbarSelector label={t('railCard.fields.engine')} icon={Cpu} value={effectiveEngine ?? ''} options={engineOptions} disabled={!!busy} testId="rail-card-engine" onSelect={(v) => patch({ aiEngine: v, model: null, reasoningEffort: null, profileName: null })} />
          )}
          {!rolesEngine && modelOptions.length > 0 && (
            <AgentToolbarSelector label={t('railCard.fields.model')} icon={Brain} value={effectiveModel ?? ''} options={modelOptions} disabled={!!busy} testId="rail-card-model" onSelect={(v) => patch({ model: v })} />
          )}
          {!rolesEngine && efforts.length > 0 && (
            <AgentToolbarSelector label={t('railCard.fields.effort')} icon={Gauge} value={effectiveEffort ?? NO_EFFORT} options={effortOptions} disabled={!!busy} testId="rail-card-effort" onSelect={(v) => patch({ reasoningEffort: v === NO_EFFORT ? null : v })} />
          )}
          {profilesApply && profiles.length > 0 && (
            <AgentToolbarSelector label={t('railCard.fields.profile')} icon={UserCog} value={effectiveProfile ?? NO_PROFILE} options={profileOptions} disabled={!!busy} testId="rail-card-profile" onSelect={(v) => patch({ profileName: v === NO_PROFILE ? null : v })} />
          )}
        </div>
        {engineStale && <Note tone="muted" text={t('railCard.notes.engineStale', { engine: config.aiEngine, fallback: effectiveEngine ? providerLabel(effectiveEngine) : '' })} />}
        {modelStale && <Note tone="muted" text={t('railCard.notes.modelStale', { model: config.model, fallback: effectiveModel })} />}

        {/* Delivery target (optional). */}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <label className="inline-flex items-center gap-1 text-muted-foreground">
            <GitPullRequest className="h-3.5 w-3.5 text-accent-primary" />
            <span className="sr-only">{t('railCard.fields.targetPr')}</span>
            <input
              type="number"
              min={1}
              inputMode="numeric"
              data-agent-interactive
              data-testid="rail-card-target-pr"
              value={config.targetPrNumber ?? ''}
              placeholder={t('railCard.fields.targetPr')}
              disabled={!!busy}
              onChange={(e) => patch({ targetPrNumber: e.target.value ? Math.max(1, Math.floor(Number(e.target.value))) : null })}
              className="h-7 w-28 rounded-md border border-border/60 bg-surface/50 px-2 text-xs text-foreground outline-none placeholder:text-muted-foreground focus:border-accent-primary/50"
            />
          </label>
          <label className="inline-flex items-center gap-1 text-muted-foreground">
            <GitBranch className="h-3.5 w-3.5 text-accent-primary" />
            <span className="sr-only">{t('railCard.fields.baseBranch')}</span>
            <input
              type="text"
              data-agent-interactive
              data-testid="rail-card-base-branch"
              value={config.baseBranch}
              placeholder={t('railCard.fields.baseBranch')}
              disabled={!!busy}
              onChange={(e) => patch({ baseBranch: e.target.value })}
              className="h-7 w-40 rounded-md border border-border/60 bg-surface/50 px-2 text-xs text-foreground outline-none placeholder:text-muted-foreground focus:border-accent-primary/50"
            />
          </label>
        </div>

        {config.followUp && (
          <div data-testid="rail-card-follow-up" className="rounded-lg border border-accent-primary/25 bg-accent-primary/[0.05] px-2.5 py-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 font-medium text-foreground">
                <MessageSquareText className="h-3.5 w-3.5 text-accent-primary" />
                {t('railCard.followUp.title', { count: config.followUp.comments.length })}
              </span>
              <span className="text-muted-foreground">{config.followUp.scope.objective}</span>
            </div>
            <ul className="mt-1.5 space-y-1">
              {config.followUp.comments.map((comment) => (
                <li key={comment.id} className="flex gap-2 text-muted-foreground">
                  <span className="shrink-0 rounded bg-surface/70 px-1 font-mono text-caption text-muted-foreground">{comment.id}</span>
                  <span className="min-w-0">
                    {comment.path ? <span className="font-mono text-caption text-accent-info">{comment.path}{comment.line ? `:${comment.line}` : ''} · </span> : null}
                    <span className="line-clamp-2">{comment.body}</span>
                    <span className="ml-1 text-caption text-muted-foreground">{t(`railCard.followUp.source.${comment.source === 'github' ? 'github' : 'pasted'}`)}</span>
                  </span>
                </li>
              ))}
            </ul>
            {config.followUp.scope.excludedChanges.length > 0 && (
              <div className="mt-1.5 text-muted-foreground">
                <span className="font-medium">{t('railCard.followUp.excluded')}:</span> {config.followUp.scope.excludedChanges.join(' · ')}
              </div>
            )}
            {config.followUp.scope.verification.length > 0 && (
              <div className="mt-1 text-muted-foreground">
                <span className="font-medium">{t('railCard.followUp.verification')}:</span> {config.followUp.scope.verification.join(' · ')}
              </div>
            )}
            <div className="mt-1.5 text-caption text-muted-foreground">{t('railCard.followUp.specUntouched')}</div>
          </div>
        )}

        {inlineError && (
          <div data-testid="rail-card-error" role="alert" className="flex items-start gap-2 rounded-lg border border-destructive/35 bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
            <div className="min-w-0 flex-1">
              <div className="font-medium">{errorHeadline(inlineError.error)}</div>
              {errorCodeLine(inlineError.error) && <div className="font-mono text-caption text-muted-foreground" data-testid="rail-card-error-code">{errorCodeLine(inlineError.error)}</div>}
              {inlineError.detail && <div className="text-destructive">{inlineError.detail}</div>}
              {inlineError.action && <div className="text-muted-foreground">{inlineError.action}</div>}
              {inlineError.error === 'repository_has_no_commits' && projectId && (
                // After the commit the error clears and Play launches again.
                <InitialCommitButton projectId={projectId} className="mt-1.5" onCreated={() => setInlineError(null)} />
              )}
            </div>
          </div>
        )}

        {/* Actions */}
        {loadError && projectId && <button type="button" data-agent-interactive disabled={!!busy} className="inline-flex items-center gap-1 text-xs text-accent-primary" onClick={() => setRefreshVersion(version => version + 1)}>
          <RefreshCw className="h-3 w-3" />{t('railCard.repositories.retry')}
        </button>}
        {forecastEl}
        {launchGuard.dialog}
        <div className="flex flex-wrap items-center justify-end gap-2 pt-0.5" data-testid="rail-card-actions">
          <span className="min-w-0 flex-1 basis-[10rem] text-caption text-muted-foreground">
            {blockReason ?? t('railCard.playHint')}
          </span>
          <button
            type="button"
            data-agent-interactive
            data-testid="rail-card-dismiss"
            disabled={!!busy}
            onClick={() => void dismiss()}
            className="inline-flex h-7 items-center rounded-md px-2 text-xs text-muted-foreground transition-colors hover:bg-surface hover:text-foreground disabled:opacity-50"
          >
            {t('railCard.dismiss')}
          </button>
          {/* Launching starts a delivery: outward, the strip only points at it. */}
          <RunPrimaryButton
            primary={{ id: 'launch', label: t('railCard.play'), kind: 'outward' }}
            data-agent-interactive
            data-testid="rail-card-play"
            disabled={!!busy || loading || !!blockReason}
            onClick={() => launchGuard.guard(() => void play())}
            className={PRIMARY_ACTION}
          >
            {busy === 'launch' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
            {busy === 'launch' ? t('railCard.launching') : t('railCard.play')}
          </RunPrimaryButton>
          {/* One existing spec: the extension's other way to work on it (IntentSession), equal weight.
              It expands into a 16 rem entry card, so it takes its own full-width row (the column is 360–520 px). */}
          {RailLaunchAlternative && projectId && conversationId && validTicketIds.length === 1 && (
            <div className="basis-full" data-testid="rail-card-alternative">
              <RailLaunchAlternative projectId={projectId} conversationId={conversationId} ticketId={validTicketIds[0]!} ticketTitle={ticketById.get(validTicketIds[0]!)?.title} ticketRepositoryIds={ticketById.get(validTicketIds[0]!)?.repositoryIds} disabled={!!busy} onChosen={() => void dismiss()} />
            </div>
          )}
        </div>
      </div>
    </motion.div>
  )
}

function Note({ tone, text, action }: { tone: 'warning' | 'muted'; text: string; action?: { label: string; onClick: () => void } }) {
  return (
    <div
      className={cn(
        'flex items-center gap-2 rounded-lg border px-2.5 py-1 text-caption',
        tone === 'warning' ? 'border-accent-warning/35 bg-accent-warning/10 text-accent-warning' : 'border-border/50 bg-surface/40 text-muted-foreground',
      )}
    >
      {tone === 'warning' && <AlertTriangle className="h-3 w-3 shrink-0" />}
      <span className="min-w-0 flex-1">{text}</span>
      {action && (
        <button type="button" data-agent-interactive onClick={action.onClick} className="shrink-0 rounded px-1.5 py-0.5 font-medium underline-offset-2 hover:underline">
          {action.label}
        </button>
      )}
    </div>
  )
}

/** Streaming placeholder while a ```rail-launch block is still arriving. */
export function AgentRailLaunchPending() {
  const { t } = useTranslation('agent')
  return (
    <div data-testid="agent-rail-launch-pending" className="my-1 inline-flex items-center gap-1.5 rounded-full border border-accent-primary/30 bg-accent-primary/10 px-2.5 py-1 text-caption text-accent-primary">
      {/* The block is still streaming in: work in progress. */}
      <RunStateDot state="working" />
      {t('railCard.pending')}
    </div>
  )
}

/** Muted note for a settled block the parser could not read (never silent). */
export function AgentRailLaunchUnreadable({ excerpts }: { excerpts: string[] }) {
  const { t } = useTranslation('agent')
  return (
    <div
      data-testid="agent-rail-launch-unreadable"
      title={excerpts.join('\n')}
      className="my-1 inline-flex items-center gap-1.5 rounded-lg border border-border/50 bg-surface/40 px-2.5 py-1 text-caption text-muted-foreground"
    >
      <AlertTriangle className="h-3 w-3 shrink-0 text-accent-warning" />
      {t('railCard.unreadable', { count: excerpts.length })}
    </div>
  )
}
