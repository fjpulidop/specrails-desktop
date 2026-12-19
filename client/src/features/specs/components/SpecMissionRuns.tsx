// ─── The Spec of a conversation in the mission's run strip ─────────────────────
// A conversation defines one Spec and then builds it. That Spec is ONE entry of
// the strip above the composer, keyed by the Spec so the strip morphs in place:
//   Intent      → calm; its panel is the card the person corrects and saves. It
//                 opens by itself the first time the agent presents the Intent.
//   saved       → calm; the panel offers to build it, with the person or alone.
//   building    → running; the panel says how every criterion stands and what is
//                 left before a delivery.
//   something waits for the person (an amendment, the go-ahead of a delivery,
//   a Spec that stopped) → a decision: the panel opens and the mission list
//                 shows its attention dot.
//   delivered   → calm while its pull request waits; running while a rail still
//                 watches its checks.
// The panel is the Spec panel itself: person and agent look at the same record.

import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { FileCheck2 } from 'lucide-react'
import { formatElapsed } from '../../../lib/format-duration'
import { useAgentChat } from '../../missions/context/AgentChatContext'
import { useIsStreaming } from '../../missions/hooks/useAgentLive'
import type { MissionConversationMode, MissionConversationRef, MissionConversationSlotProps, MissionExtensions, MissionLiveRun, MissionLiveRunTone } from '../../missions/context/MissionExtensionsContext'
import type { RunState } from '../../../components/ui/run-state/run-state'
import { useConversationSpec, useSpecStanding } from '../hooks/useSpecStanding'
import { specSummariesStore } from '../lib/spec-summaries-store'
import { intentGaps, personTasks, specRunState, summaryNeedsPerson, type PersonTask, type SpecStanding, type SpecState, type SpecSummary } from '../lib/spec-record'
import { SpecPanel } from './spec-panel/SpecPanel'
import { standingLabel, stateLabel, type SpecT } from './spec-panel/spec-words'

export const specRunKey = (specId: number): string => `spec:${specId}`

const TASK_STATE: Record<PersonTask['kind'], RunState> = { amendment: 'needs-input', deliver: 'review', findings: 'blocked', stopped: 'blocked' }

function headline(t: SpecT, summary: SpecSummary, standing: SpecStanding | null, tasks: PersonTask[]): string {
  if (tasks[0]) return t(`strip.task.${tasks[0].kind}`)
  if (summary.state === 'intent') return summary.criteria.total ? t('strip.intent', { count: summary.criteria.total }) : t('strip.intentEmpty')
  if (summary.state === 'building' || summary.state === 'delivered') return standing?.standing ? standingLabel(t, standing.standing) : summary.state === 'building' ? t('strip.building') : stateLabel(t, 'delivered')
  return stateLabel(t, summary.state)
}

function meta(t: SpecT, summary: SpecSummary, standing: SpecStanding | null): string {
  if (summary.state === 'intent') {
    const gaps = standing ? intentGaps(standing.record) : []
    if (!summary.criteria.total) return ''
    return gaps.length ? t('strip.intentPending', { count: gaps.length }) : t('strip.intentReady')
  }
  const parts = [summary.state === 'saved' ? '' : t('criteria.progress', { proven: summary.criteria.proven, total: summary.criteria.total }), standing?.usage && summary.state === 'building' ? formatElapsed(standing.usage.workedMs) : '']
  return parts.filter(Boolean).join(' · ')
}

export function useSpecLiveRuns({ conversationId, projectId }: MissionConversationSlotProps): readonly MissionLiveRun[] {
  const { t } = useTranslation('specPanel')
  const { spec } = useConversationSpec(projectId, conversationId)
  const { standing } = useSpecStanding(spec ? projectId : null, spec?.id ?? null)
  const { active } = useAgentChat()
  const streaming = useIsStreaming() && active?.id === conversationId
  return useMemo((): readonly MissionLiveRun[] => {
    if (!spec || !projectId) return []
    // The standing follows the Spec a moment after its summary: until it is the same Spec, only the summary speaks.
    const known = standing && standing.record.id === spec.id ? standing : null
    const summary = known?.summary ?? spec.summary
    if (summary.state === 'closed' || summary.state === 'discarded') return []
    const tasks = known ? personTasks(known) : []
    const building = summary.state === 'building'
    const watching = summary.state === 'delivered' && known?.standing !== undefined && known.standing !== 'delivered'
    const tone: MissionLiveRunTone = tasks.length ? 'decision' : building || watching ? (known?.standing === 'paused-quota' || known?.standing === 'paused-network' ? 'paused' : 'running') : 'info'
    const state: RunState = tasks[0] ? TASK_STATE[tasks[0].kind] : summary.state === 'intent' && summary.criteria.total > 0 ? 'review' : specRunState(summary.state, known?.standing)
    const working = (building || watching) && (streaming || known?.usage?.turnLive === true || known?.delivering === true)
    return [{
      key: specRunKey(spec.id),
      label: summary.state === 'intent' ? t('strip.labelIntent') : t('strip.label'),
      tone, state, working,
      headline: <span data-testid="spec-strip-headline">{headline(t, summary, known, tasks)}</span>,
      meta: meta(t, summary, known) || undefined,
      panel: <SpecPanel projectId={projectId} specId={spec.id} conversationId={conversationId} className="px-0.5" />,
      // It opens by itself when the agent first presents the Intent, and whenever something new waits for the person.
      autoOpenToken: tasks.length ? `task:${spec.id}:${tasks.map((task) => task.kind === 'amendment' ? task.amendment.id : task.kind).join(',')}` : summary.state === 'intent' && summary.criteria.total > 0 ? `intent:${spec.id}` : null,
      // Build and Deliver stay one click away while the panel is folded.
      wantsPrimary: summary.state === 'saved',
      mode: { label: t('strip.label'), icon: FileCheck2 },
      attributes: { 'data-spec-id': String(spec.id), 'data-spec-state': summary.state },
    }]
  }, [spec, standing, projectId, conversationId, streaming, t])
}

/** A conversation that builds a Spec works in the Spec's own checkout: the git strip shows that branch, and a message sent mid-turn reaches the agent at its next step. */
/** States in which the conversation talks to the Spec's builder, in the Spec's checkout (server: build-turns). */
const withBuilder = (state: SpecState): boolean => state === 'building' || state === 'delivered' || state === 'stopped'
export function useSpecConversationMode(conversationId: string | null, projectId: string | null): MissionConversationMode | null {
  const { t } = useTranslation('specPanel')
  const { spec } = useConversationSpec(projectId, conversationId)
  const { standing } = useSpecStanding(spec && withBuilder(spec.state) ? projectId : null, spec?.id ?? null)
  const branch = standing && standing.record.id === spec?.id && withBuilder(standing.record.state) ? standing.workspace?.repositories[0]?.branch : undefined
  return useMemo(() => branch ? { attributes: { 'data-spec-build': 'true' }, gitBranch: { branch, label: t('strip.branchLabel') }, interruptWhileBusy: true } : null, [branch, t])
}

/** Conversations whose Spec waits for the person (the mission list's attention dot), in every project whose Specs are known. */
export function useSpecRunAttention(conversations: readonly MissionConversationRef[]): ReadonlyMap<string, ReadonlySet<string>> {
  const version = useSyncExternalStore(specSummariesStore.subscribeAll, specSummariesStore.version)
  const projects = useMemo(() => [...new Set(conversations.map((conversation) => conversation.pinned_project_id).filter((id): id is string => !!id))].sort().join('\n'), [conversations])
  useEffect(() => { for (const projectId of projects.split('\n').filter(Boolean)) void specSummariesStore.ensure(projectId) }, [projects])
  return useMemo(() => {
    const waiting = new Map<string, ReadonlySet<string>>()
    const listed = new Set(conversations.map((conversation) => conversation.id))
    for (const projectId of projects.split('\n').filter(Boolean)) {
      for (const summary of specSummariesStore.read(projectId).values()) {
        if (summary.conversationId && listed.has(summary.conversationId) && summaryNeedsPerson(summary)) waiting.set(summary.conversationId, new Set([specRunKey(summary.id)]))
      }
    }
    return waiting
    // `version` moves whenever any summary does.
  }, [conversations, projects, version]) // eslint-disable-line react-hooks/exhaustive-deps
}

export const SPEC_MISSION_EXTENSIONS: MissionExtensions = Object.freeze({
  useLiveRuns: useSpecLiveRuns,
  useConversationMode: useSpecConversationMode,
  useRunAttention: useSpecRunAttention,
})
