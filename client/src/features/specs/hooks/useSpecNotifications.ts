import { useEffect, useRef } from 'react'
import i18n from '../../../lib/i18n'
import { appAttention } from '../../../lib/attention/app-attention'
import { isMissionOnScreen } from '../../../lib/attention/mission-screen'
import type { AttentionEvent } from '../../../lib/attention/attention-center'
import { requestOpenMission } from '../../../lib/mission-events'
import { cloudNow } from '../../cloud-profiles/hooks/useCloud'
import { builtElsewhere } from '../../cloud-profiles/lib/profile-projects'
import { specSummariesStore } from '../lib/spec-summaries-store'
import { specChainsStore } from '../lib/spec-chains-store'
import type { SpecChain, SpecSummary } from '../lib/spec-record'
import { useSpecSummariesSync, type SpecRecordUpdatedMessage } from './useSpecSummaries'
import { useSpecChainsSync } from './useSpecChains'

const t = (key: string, options?: Record<string, unknown>): string => String(i18n.t(`specPanel:${key}`, options))

/**
 * What a change of a Spec is worth telling the person, given how it stood before: a rail
 * that delivered, a Spec that stopped (with the rule that stopped it), or an amendment that
 * now waits for their answer. Null: nothing to tell. Pure, so the wording is tested alone.
 * `elsewhere`: another computer builds it. What it asks is asked there; that it is delivered is news everywhere.
 * `endsPlan`: it was the last one of a plan. The news then is that the plan ended, and the inbox tells it.
 */
export function specAttention(previous: SpecSummary | undefined, summary: SpecSummary, projectId: string, projectName: string, elsewhere = false, endsPlan = false): Omit<AttentionEvent, 'open' | 'isOnScreen'> | null {
  // The first time a Spec is seen says nothing about what just happened to it.
  if (!previous) return null
  const subject = summary.title || `#${summary.id}`
  const body = projectName ? `[${projectName}] ${subject}` : subject
  if (!elsewhere && summary.state === 'stopped' && previous.state !== 'stopped' && summary.stop) {
    const category = summary.stop.rule === 'budget' ? 'budget' : summary.stop.rule === 'personOnly' ? 'question' : 'failed'
    return { key: `spec:${projectId}:${summary.id}:stopped:${summary.stop.at}`, subjectKey: `stopped:spec:${projectId}:${summary.id}`, category, projectId, title: t('notify.stopped', { rule: t(`rules.name.${summary.stop.rule}`) }), body, copy: { kind: 'stopped', project: projectName, subject } }
  }
  // Delivered by a rail: with the person present they are the one who said "deliver".
  if (summary.state === 'delivered' && previous.state !== 'delivered' && summary.mode === 'alone' && !endsPlan) {
    return { key: `spec:${projectId}:${summary.id}:delivered`, subjectKey: `review:spec:${projectId}:${summary.id}`, category: 'done', projectId, title: t('notify.delivered'), body, copy: { kind: 'review', project: projectName, subject } }
  }
  if (!elsewhere && summary.amendments.pending > previous.amendments.pending) {
    return { key: `spec:${projectId}:${summary.id}:amendment:${summary.amendments.pending + summary.amendments.applied}`, subjectKey: `question:spec:${projectId}:${summary.id}`, category: 'question', projectId, title: t('strip.task.amendment'), body, copy: { kind: 'approval', project: projectName, subject } }
  }
  return null
}

/** Every other Spec of its plan is finished. */
export const isLastOfPlan = (chains: readonly SpecChain[], specId: number): boolean =>
  chains.some(({ state, members }) => state !== 'draft' && members.some(({ id }) => id === specId) && members.every(({ id, finished }) => id === specId || finished))

/**
 * Keeps every project's Spec summaries current and tells the person what happened to a Spec
 * while they were not looking at it. Mount it once, in the main window.
 */
export function useSpecNotifications({ projectsById }: { projectsById: ReadonlyMap<string, string> }): void {
  const names = useRef(projectsById)
  names.current = projectsById
  // A change is news only against how the Spec stood before: hold every project's summaries from the start.
  useEffect(() => { for (const projectId of projectsById.keys()) void specSummariesStore.ensure(projectId) }, [projectsById])
  // The chains ride with the Specs they are made of: the same window keeps both current.
  useSpecChainsSync()
  useSpecSummariesSync((message: SpecRecordUpdatedMessage, previous) => {
    const { projectId, summary } = message, elsewhere = builtElsewhere(cloudNow(), projectId, { spec: summary.id }) !== null
    const event = specAttention(previous, summary, projectId, names.current.get(projectId) ?? '', elsewhere, !elsewhere && isLastOfPlan(specChainsStore.read(projectId), summary.id))
    if (!event) return
    const { conversationId } = summary
    void appAttention.dispatch({
      ...event,
      alone: summary.mode === 'alone',
      ...(conversationId ? { open: () => requestOpenMission(conversationId), isOnScreen: (focus) => isMissionOnScreen(conversationId, focus) } : {}),
    })
  })
}
