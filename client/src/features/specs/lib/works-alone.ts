import { specSummariesStore } from './spec-summaries-store'

/** Whether a Spec of this mission is built with nobody there, or was until it stopped or was delivered. What it says at night can wait for the morning. */
export const worksAlone = (conversationId: string | null | undefined): boolean => !!conversationId && specSummariesStore.loadedProjects().some((projectId) =>
  [...specSummariesStore.read(projectId).values()].some((summary) => summary.conversationId === conversationId && isBuiltAlone(projectId, summary.id)))

export function isBuiltAlone(projectId: string, specId: number | undefined): boolean {
  const summary = specId === undefined ? undefined : specSummariesStore.read(projectId).get(specId)
  return summary?.mode === 'alone' && (summary.state === 'building' || summary.state === 'stopped' || summary.state === 'delivered')
}
