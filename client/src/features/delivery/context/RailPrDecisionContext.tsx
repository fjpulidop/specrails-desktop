import { createContext, useContext, useState, useEffect, useRef, useCallback, useLayoutEffect, useMemo } from 'react'
import { toast } from 'sonner'
import { useTranslation } from 'react-i18next'
import { useSharedWebSocket } from '../../../hooks/useSharedWebSocket'
import type { RailPrDecision, RailPrDecisionAction, RailPrStateSnapshot } from '../../../types'
import { coerceRailPrStateSnapshot, comparePrSnapshotUpdatedAt } from '../lib/pr-delivery'
import { dismissSafetyArchives, inspectSafetyArchives, isSafetyArchiveDismissed } from '../lib/safety-archives-api'
import { SafetyArchiveDialog } from '../components/SafetyArchiveNotice'

/**
 * Ask-first PR decisions per rail (safe-pr-review-flow), keyed by railIndex.
 *
 * App-LEVEL provider patterned on RailMetricsContext: registers ONE handler on
 * the shared WebSocket (`rail.pr_state`, project-filtered via ref), hydrates
 * from GET /rails `prDeliveries` on project switch, and exposes `act()` — the
 * single POST /rails/pr-decision caller both the dashboard rail row and any
 * other surface use. Actions apply the server's authoritative response
 * snapshot immediately, then later broadcasts/focus hydration converge the
 * same durable state (buttons disable while a request is in flight).
 *
 * Terminal decisions (`completed` / `merged` / `discarded`) surface a toast once (only when
 * the entry existed locally — dedupes replays) and REMOVE the entry, mirroring
 * the server's "active = non-terminal" hydration contract.
 */

/** Result of a POST /rails/pr-decision call, HTTP status + parsed body. */
export type RailPrSnapshotApplication = 'accepted' | 'stale' | 'untracked'

export interface RailPrActResult {
  status: number
  ok: boolean
  decision?: string
  prUrl?: string | null
  prState?: string
  merged?: boolean
  error?: string
  detail?: string
  deliveryVerified?: boolean
  verifiedSha?: string | null
  remoteHeadSha?: string | null
  pushed?: boolean
  recoveryUnavailable?: boolean
  /** "Integrate locally" saved the person's uncommitted work as a stash. */
  localChanges?: { state?: string; stashName?: string } | null
  current?: string
  /** merge_local_blocked precondition (`wrong_branch` | `dirty` | `base_moved`). */
  reason?: string
  base?: string
  /** Authoritative post-action state; applied immediately even if WS is lost. */
  snapshot?: RailPrStateSnapshot | null
  /** Whether that snapshot still belonged to the active delivery generation. */
  snapshotApplication?: RailPrSnapshotApplication
  /** A concurrent surface currently owns the durable operation lease. */
  busy?: boolean
  operation?: RailPrDecisionAction | 'checkout' | 'refresh-on-base' | null
}

export interface RailPrCheckoutResult {
  status: number
  ok: boolean
  error?: string
  detail?: string
  branch?: string
  cleanupWarnings?: string[]
}

interface RailPrDecisionContextValue {
  /** Active (non-terminal) PR deliveries keyed by railIndex. */
  decisions: Map<number, RailPrStateSnapshot>
  /** True after the initial GET /rails seed for the active project has settled. */
  hydrated: boolean
  /** POST the decision action for the rail's active delivery. Never throws. */
  act: (
    railIndex: number,
    action: RailPrDecisionAction,
    expectedDecision: RailPrDecision,
    expectedPrDeliveryId: string,
    repositoryId?: string,
    options?: { mergeUnverified?: boolean },
  ) => Promise<RailPrActResult>
  /** Checkout the rail's delivered PR branch into the user's main repo. */
  checkout: (railIndex: number, expectedPrDeliveryId: string, repositoryId?: string) => Promise<RailPrCheckoutResult>
}

const noopAct = async (): Promise<RailPrActResult> => ({ status: 0, ok: false, error: 'no_provider' })
const noopCheckout = async (): Promise<RailPrCheckoutResult> => ({ status: 0, ok: false, error: 'no_provider' })

const RailPrDecisionContext = createContext<RailPrDecisionContextValue>({ decisions: new Map(), hydrated: true, act: noopAct, checkout: noopCheckout })

/** Per-rail active PR decisions + the shared decision-action caller. */
export function useRailPrDecisions(): RailPrDecisionContextValue {
  return useContext(RailPrDecisionContext)
}

/** Shape of a GET /rails prDeliveries entry (server PrDeliverySnapshot — `id`,
 *  not `prDeliveryId`, plus extra durable columns the client ignores). */
interface ServerPrDeliverySnapshot {
  [key: string]: unknown
  id?: string
  railIndex?: number
  railKey?: string
  ticketIds?: number[]
  baseBranch?: string
  branch?: string | null
  prUrl?: string | null
  prNumber?: number | null
  prState?: RailPrStateSnapshot['prState']
  decision?: RailPrDecision
  runIds?: string[]
  originConversationId?: string | null
}

function fromServerSnapshot(raw: ServerPrDeliverySnapshot, railIndex: number): RailPrStateSnapshot | null {
  return coerceRailPrStateSnapshot(raw, railIndex)
}

const TERMINAL_DECISIONS: ReadonlySet<RailPrDecision> = new Set(['merged', 'discarded', 'completed', 'superseded'])
const PR_OPERATIONS: ReadonlySet<string> = new Set([
  'create-pr', 'publish', 'discard', 'poll-merge', 'merge-local', 'dismiss', 'reopen', 'acknowledge-no-changes', 'recover-and-retry', 'refresh-on-base',
])

function snapshotsMatch(a: RailPrStateSnapshot, b: RailPrStateSnapshot): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

export function RailPrDecisionProvider({ activeProjectId, children }: { activeProjectId: string | null; children: React.ReactNode }) {
  const { t } = useTranslation('dashboard')
  const [decisions, setDecisions] = useState<Map<number, RailPrStateSnapshot>>(new Map())
  const [hydrated, setHydrated] = useState(false)
  const { registerHandler, unregisterHandler, connectionStatus } = useSharedWebSocket()
  const projRef = useRef(activeProjectId)
  useEffect(() => { projRef.current = activeProjectId }, [activeProjectId])
  // Synchronous mirror/source for snapshot arbitration and act(). Every map
  // replacement updates this ref before React state so back-to-back WS/HTTP
  // events validate against the latest accepted generation.
  const decisionsRef = useRef(decisions)
  // Mutation generation per rail. Hydration merges around rails that changed
  // while its GET was in flight, instead of dropping every other seeded card.
  const railVersionsRef = useRef<Map<number, number>>(new Map())
  const hydrateRequestRef = useRef(0)
  const supersededDeliveryIdsRef = useRef(new Set<string>())
  // Exact rollback lineage: predecessor A -> replacement B. Unlike the broad
  // tombstone set, this map can authorize only A.restoredFromDeliveryId === B.
  const supersededByDeliveryIdRef = useRef(new Map<string, string>())
  const terminalDeliveryIdsRef = useRef(new Set<string>())
  const acceptedRestorationsRef = useRef(new Map<string, string>())

  // Release kept files outside the PR: a short toast (only when the archive
  // really holds files), Details opens the full notice as a dialog.
  const [archiveDialog, setArchiveDialog] = useState<{ projectId: string; paths: string[] } | null>(null)
  const announceSafetyArchives = useCallback((projectId: string | null, paths: string[]) => {
    if (!projectId) return
    const wanted = paths.filter((archivePath) => !isSafetyArchiveDismissed(archivePath))
    if (wanted.length === 0) return
    void inspectSafetyArchives(wanted.map((archivePath) => ({ projectId, path: archivePath }))).then((answers) => {
      const present = answers.flatMap((answer) => answer.status === 'present' && answer.quarantine.fileCount > 0 ? [answer] : [])
      if (present.length === 0) return
      const count = present.reduce((sum, answer) => sum + (answer.status === 'present' ? answer.quarantine.fileCount : 0), 0)
      const presentPaths = present.map((answer) => answer.path)
      toast.warning(t('safetyArchive.title', { count }), {
        id: `safety-archive:${presentPaths.join('|')}`,
        description: t('safetyArchive.toastHint'),
        duration: 20_000,
        action: { label: t('safetyArchive.details'), onClick: () => setArchiveDialog({ projectId, paths: presentPaths }) },
        cancel: { label: t('safetyArchive.dismiss'), onClick: () => dismissSafetyArchives(presentPaths) },
      })
    }).catch(() => { /* the settled card still shows the notice */ })
  }, [t])

  const applySnapshot = useCallback((snap: RailPrStateSnapshot, announceTerminal = true): RailPrSnapshotApplication => {
    const currentMap = decisionsRef.current
    const current = currentMap.get(snap.railIndex)
    const terminal = TERMINAL_DECISIONS.has(snap.decision)
    const restorationSource = snap.restoredFromDeliveryId ?? null
    const knownSuperseder = supersededByDeliveryIdRef.current.get(snap.prDeliveryId)
    const currentSuperseder = current?.supersedesDeliveryId === snap.prDeliveryId
      ? current.prDeliveryId
      : null
    const explicitRestoration = Boolean(
      restorationSource &&
      acceptedRestorationsRef.current.get(snap.prDeliveryId) !== restorationSource &&
      (!knownSuperseder || knownSuperseder === restorationSource) &&
      (!currentSuperseder || currentSuperseder === restorationSource),
    )

    if (current?.prDeliveryId === snap.prDeliveryId) {
      const order = comparePrSnapshotUpdatedAt(current.updatedAt, snap.updatedAt)
      if (order === -1) return 'stale'
      // SQLite timestamps have one-second precision. A conflicting tie is not
      // causal proof of freshness, even when one payload looks more advanced;
      // focus/reconnect hydration converges the durable row without guessing.
      if (order === 0 && !snapshotsMatch(current, snap)) return 'stale'
      if (order === 0 && snapshotsMatch(current, snap)) return 'accepted'
    }

    if (!terminal && (
      terminalDeliveryIdsRef.current.has(snap.prDeliveryId) ||
      supersededDeliveryIdsRef.current.has(snap.prDeliveryId)
    ) && !explicitRestoration) return 'stale'

    let replacesCurrentGeneration = false
    if (current && current.prDeliveryId !== snap.prDeliveryId) {
      if (explicitRestoration && current.prDeliveryId === restorationSource) {
        replacesCurrentGeneration = true
      } else {
        const explicitlySupersedesCurrent = snap.supersedesDeliveryId === current.prDeliveryId
        const currentSupersedesIncoming = current.supersedesDeliveryId === snap.prDeliveryId ||
          supersededDeliveryIdsRef.current.has(snap.prDeliveryId)
        const incomingCreated = snap.createdAt ? Date.parse(snap.createdAt) : Number.NaN
        const currentCreated = current.createdAt ? Date.parse(current.createdAt) : Number.NaN
        const demonstrablyNewer = Number.isFinite(incomingCreated) && Number.isFinite(currentCreated) &&
          incomingCreated > currentCreated
        if (currentSupersedesIncoming || (!explicitlySupersedesCurrent && !demonstrablyNewer)) {
          if (terminal) terminalDeliveryIdsRef.current.add(snap.prDeliveryId)
          if (snap.decision === 'superseded') supersededDeliveryIdsRef.current.add(snap.prDeliveryId)
          return terminal ? 'untracked' : 'stale'
        }
        replacesCurrentGeneration = true
      }
    }
    if (explicitRestoration && restorationSource) {
      terminalDeliveryIdsRef.current.delete(snap.prDeliveryId)
      supersededDeliveryIdsRef.current.delete(snap.prDeliveryId)
      terminalDeliveryIdsRef.current.add(restorationSource)
      acceptedRestorationsRef.current.set(snap.prDeliveryId, restorationSource)
      supersededByDeliveryIdRef.current.set(snap.prDeliveryId, restorationSource)
    }
    if (terminal) {
      terminalDeliveryIdsRef.current.add(snap.prDeliveryId)
      if (snap.decision === 'superseded') supersededDeliveryIdsRef.current.add(snap.prDeliveryId)
      // A late terminal event from superseded generation A must never erase
      // active generation B merely because they share a rail index. Crucially,
      // an ignored terminal is not a rail mutation: versioning it would make an
      // in-flight hydration discard a valid generation B returned by the GET.
      if (!current || current.prDeliveryId !== snap.prDeliveryId) return 'untracked'
      if (announceTerminal) {
        if (snap.safetyArchives?.length) announceSafetyArchives(projRef.current, snap.safetyArchives)
        if (snap.cleanupWarnings?.length) {
          const cleanupDetails = snap.cleanupWarnings.join('\n')
          toast.warning(t('railPr.cleanupIncomplete', { count: snap.cleanupWarnings.length }), {
            description: `${t('railPr.cleanupIncompleteHint')}\n${cleanupDetails}`,
            duration: Infinity,
            action: {
              label: t('railPr.copyCleanupDetails'),
              onClick: () => { void navigator.clipboard?.writeText(cleanupDetails) },
            },
          })
        } else if (snap.decision === 'merged') {
          toast.success(t('railPr.mergedToast'))
        } else if (snap.decision === 'discarded') {
          toast.info(t('railPr.discardedToast'))
        } else if (snap.decision === 'completed') {
          toast.success(t('railPr.completedToast'))
        }
      }
    } else {
      if (snap.supersedesDeliveryId) {
        supersededDeliveryIdsRef.current.add(snap.supersedesDeliveryId)
        supersededByDeliveryIdRef.current.set(snap.supersedesDeliveryId, snap.prDeliveryId)
      }
      if (replacesCurrentGeneration && current) supersededDeliveryIdsRef.current.add(current.prDeliveryId)
    }

    const next = new Map(currentMap)
    if (terminal) {
      next.delete(snap.railIndex)
    } else {
      next.set(snap.railIndex, snap)
    }
    railVersionsRef.current.set(snap.railIndex, (railVersionsRef.current.get(snap.railIndex) ?? 0) + 1)
    decisionsRef.current = next
    setDecisions(next)
    return 'accepted'
  }, [t, announceSafetyArchives])

  const hydrate = useCallback(async (projectId: string, markReady: boolean): Promise<void> => {
    const request = ++hydrateRequestRef.current
    const versionsAtStart = new Map(railVersionsRef.current)
    try {
      const response = await fetch(`/api/projects/${projectId}/rails`)
      if (!response.ok) return
      const data = await response.json() as { prDeliveries?: Record<string, ServerPrDeliverySnapshot> }
      if (request !== hydrateRequestRef.current || projRef.current !== projectId) return
      const seeded = new Map<number, RailPrStateSnapshot>()
      for (const [idxStr, raw] of Object.entries(data.prDeliveries ?? {})) {
        const snap = fromServerSnapshot(raw, Number(idxStr))
        const current = decisionsRef.current.get(snap?.railIndex ?? Number(idxStr))
        const restorationSource = snap?.restoredFromDeliveryId ?? null
        const knownSuperseder = snap
          ? supersededByDeliveryIdRef.current.get(snap.prDeliveryId)
          : undefined
        const currentSuperseder = snap && current?.supersedesDeliveryId === snap.prDeliveryId
          ? current.prDeliveryId
          : null
        const explicitRestoration = Boolean(
          snap && restorationSource &&
          acceptedRestorationsRef.current.get(snap.prDeliveryId) !== restorationSource &&
          (!knownSuperseder || knownSuperseder === restorationSource) &&
          (!currentSuperseder || currentSuperseder === restorationSource),
        )
        if (
          snap &&
          !TERMINAL_DECISIONS.has(snap.decision) &&
          (explicitRestoration || (
            !terminalDeliveryIdsRef.current.has(snap.prDeliveryId) &&
            !supersededDeliveryIdsRef.current.has(snap.prDeliveryId)
          ))
        ) {
          seeded.set(Number(idxStr), snap)
        }
      }
      const current = decisionsRef.current
      const next = new Map(seeded)
      // Preserve only rails that changed after this GET began. An accepted
      // terminal event intentionally leaves no current entry and therefore
      // deletes a stale seeded row; ignored older-generation terminals never
      // advance the rail version and cannot erase a valid seed.
      for (const [railIndex, version] of railVersionsRef.current) {
        if (version === (versionsAtStart.get(railIndex) ?? 0)) continue
        const live = current.get(railIndex)
        if (live) next.set(railIndex, live)
        else next.delete(railIndex)
      }
      for (const snap of next.values()) {
        if (snap.supersedesDeliveryId) {
          supersededDeliveryIdsRef.current.add(snap.supersedesDeliveryId)
          supersededByDeliveryIdRef.current.set(snap.supersedesDeliveryId, snap.prDeliveryId)
        }
        const restorationSource = snap.restoredFromDeliveryId
        if (
          restorationSource &&
          acceptedRestorationsRef.current.get(snap.prDeliveryId) !== restorationSource &&
          (!supersededByDeliveryIdRef.current.get(snap.prDeliveryId) ||
            supersededByDeliveryIdRef.current.get(snap.prDeliveryId) === restorationSource)
        ) {
          terminalDeliveryIdsRef.current.delete(snap.prDeliveryId)
          supersededDeliveryIdsRef.current.delete(snap.prDeliveryId)
          terminalDeliveryIdsRef.current.add(restorationSource)
          acceptedRestorationsRef.current.set(snap.prDeliveryId, restorationSource)
          supersededByDeliveryIdRef.current.set(snap.prDeliveryId, restorationSource)
        }
      }
      decisionsRef.current = next
      setDecisions(next)
    } catch {
      /* best-effort convergence */
    } finally {
      if (markReady && request === hydrateRequestRef.current && projRef.current === projectId) setHydrated(true)
    }
  }, [])

  // Reset on project switch, then SEED from the server so an active decision
  // survives a page refresh (the WS stream can't replay past broadcasts).
  // NOTE: raw /api/projects/<id>/rails, NOT getApiBase() — this provider is
  // app-level and mounted regardless of the active project (the documented
  // RailMetricsContext deviation).
  useEffect(() => {
    projRef.current = activeProjectId
    hydrateRequestRef.current++
    const empty = new Map<number, RailPrStateSnapshot>()
    decisionsRef.current = empty
    setDecisions(empty)
    setHydrated(false)
    railVersionsRef.current = new Map()
    supersededDeliveryIdsRef.current = new Set()
    supersededByDeliveryIdRef.current = new Map()
    terminalDeliveryIdsRef.current = new Set()
    acceptedRestorationsRef.current = new Map()
    if (!activeProjectId) {
      setHydrated(true)
      return
    }
    void hydrate(activeProjectId, true)
  }, [activeProjectId, hydrate])

  const handleMessage = useCallback((data: unknown) => {
    const m = data as { type?: string; projectId?: string; railIndex?: number; prDeliveryId?: string; decision?: RailPrDecision }
    if (!m || m.type !== 'rail.pr_state') return
    if (m.projectId !== projRef.current) return
    if (typeof m.railIndex !== 'number' || typeof m.prDeliveryId !== 'string' || !m.decision) return
    const snap = coerceRailPrStateSnapshot(m, m.railIndex)
    if (!snap) return
    applySnapshot(snap)
  }, [applySnapshot])

  useLayoutEffect(() => {
    registerHandler('rail-pr-decision', handleMessage)
    return () => unregisterHandler('rail-pr-decision')
  }, [handleMessage, registerHandler, unregisterHandler])

  useEffect(() => {
    const onFocus = () => {
      const projectId = projRef.current
      if (projectId) void hydrate(projectId, false)
    }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [hydrate])

  const previousConnectionRef = useRef(connectionStatus)
  useEffect(() => {
    const previous = previousConnectionRef.current
    previousConnectionRef.current = connectionStatus
    const projectId = projRef.current
    if (projectId && connectionStatus === 'connected' && previous !== 'connected') void hydrate(projectId, false)
  }, [connectionStatus, hydrate])

  // The ONE decision-action caller. This is not an optimistic write: the map
  // advances only from the server's authoritative response snapshot. A later
  // rail.pr_state broadcast is an idempotent convergence path.
  const act = useCallback(async (
    railIndex: number,
    action: RailPrDecisionAction,
    expectedDecision: RailPrDecision,
    expectedPrDeliveryId: string,
    repositoryId?: string,
    options?: { mergeUnverified?: boolean },
  ): Promise<RailPrActResult> => {
    const snap = decisionsRef.current.get(railIndex)
    const projectId = projRef.current
    if (!snap || !projectId) return { status: 0, ok: false, error: 'no_delivery' }
    if (snap.prDeliveryId !== expectedPrDeliveryId) {
      return {
        status: 409,
        ok: false,
        error: 'stale_decision',
        current: snap.decision,
        snapshotApplication: 'stale',
      }
    }
    try {
      const res = await fetch(`/api/projects/${projectId}/rails/pr-decision`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prDeliveryId: snap.prDeliveryId, action, expectedDecision, ...(repositoryId ? { repositoryId } : {}), ...(options?.mergeUnverified ? { mergeUnverified: true } : {}) }),
      })
      const body = (await res.json().catch(() => ({}))) as Omit<RailPrActResult, 'status' | 'snapshot'> & { snapshot?: unknown }
      const authoritative = coerceRailPrStateSnapshot(body.snapshot)
      let snapshotApplication: RailPrSnapshotApplication | undefined
      if (authoritative && projRef.current === projectId) {
        snapshotApplication = applySnapshot(authoritative)
      } else if (res.status === 409 && body.error === 'stale_decision' && projRef.current === projectId) {
        // "Resolved elsewhere" without an authoritative snapshot must never
        // leave the strip showing a card the server no longer considers
        // active: re-hydrate so the user sees the real state, not a stuck one.
        void hydrate(projectId, false)
      }
      return {
        ...body,
        snapshot: authoritative,
        snapshotApplication,
        busy: res.status === 409 && body.error === 'operation_in_progress',
        operation: authoritative?.operation ?? (
          typeof body.operation === 'string' && PR_OPERATIONS.has(body.operation)
            ? body.operation as RailPrDecisionAction
            : null
        ),
        status: res.status,
        ok: res.ok && body.ok === true,
      }
    } catch (err) {
      return { status: 0, ok: false, error: 'network', detail: (err as Error).message }
    }
  }, [applySnapshot, hydrate])

  const checkout = useCallback(async (
    railIndex: number,
    expectedPrDeliveryId: string,
    repositoryId?: string,
  ): Promise<RailPrCheckoutResult> => {
    const snap = decisionsRef.current.get(railIndex)
    const projectId = projRef.current
    if (!snap || !projectId) return { status: 0, ok: false, error: 'no_delivery' }
    if (snap.prDeliveryId !== expectedPrDeliveryId) {
      return { status: 409, ok: false, error: 'stale_decision', detail: 'The delivery generation changed before checkout.' }
    }
    try {
      const res = await fetch(`/api/projects/${projectId}/rails/pr-checkout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prDeliveryId: snap.prDeliveryId, ...(repositoryId ? { repositoryId } : {}) }),
      })
      const body = (await res.json().catch(() => ({}))) as Omit<RailPrCheckoutResult, 'status'>
      return { ...body, status: res.status, ok: res.ok && body.ok === true }
    } catch (err) {
      return { status: 0, ok: false, error: 'network', detail: (err as Error).message }
    }
  }, [])

  const value = useMemo(() => ({ decisions, hydrated, act, checkout }), [decisions, hydrated, act, checkout])

  return <RailPrDecisionContext.Provider value={value}>
    {children}
    {archiveDialog && <SafetyArchiveDialog
      projectId={archiveDialog.projectId}
      paths={archiveDialog.paths}
      open
      onOpenChange={(open) => { if (!open) setArchiveDialog(null) }}
    />}
  </RailPrDecisionContext.Provider>
}
