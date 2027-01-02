import { inboxItemId, type InboxItem, type InboxSchedule } from '../domain'

/**
 * What is scheduled, as the inbox reads it: what of it waits for the person, and which Specs and chains have an hour. The app gives the
 * reader as it starts (the inbox knows nothing of the schedule); in tests, and until then, there is none of it.
 */
export interface ScheduledWork {
  waiting: ReadonlyArray<InboxSchedule & { projectId: string; title: string; specId: number; at: string }>
  /** With an hour: what could not be started waits for it, and not for the person. */
  hasHour(projectId: string, what: { spec: number } | { chain: string }): boolean
}
let reader: (() => ScheduledWork) | null = null
export function setScheduledWork(read: (() => ScheduledWork) | null): void { reader = read }
/** Read once for all the projects of a request. */
export const readScheduledWork = (): ScheduledWork | null => reader?.() ?? null

/** One for each cause and list, or for each list that is over. */
function itemsOf(work: ScheduledWork, project: { id: string; name: string }): InboxItem[] {
  return work.waiting.filter(({ projectId }) => projectId === project.id).map(({ projectId, title, specId, at, ...schedule }) => {
    const kind = schedule.why === 'missing' ? 'missing' as const : 'left' as const, cause = schedule.lack ? `:${schedule.lack.code}:${schedule.lack.detail ?? ''}` : ''
    return {
      id: inboxItemId(projectId, kind, `${schedule.groupId}${cause}`), projectId, projectName: project.name, kind, title, detail: null, at,
      version: `${kind}:${schedule.why}:${schedule.count}:${schedule.halfway ?? 0}`, action: 'open-schedule', subjectId: schedule.groupId, conversationId: null, specId, schedule,
    }
  })
}

/** What a project asks, with what its schedule asks. What another item says already is not said twice, and what has an hour again does not wait for the person. */
export function withSchedule(items: readonly InboxItem[], work: ScheduledWork, project: { id: string; name: string }, nameOf: (provider: string) => string): InboxItem[] {
  const signedOut = new Set(items.flatMap(({ engine }) => (engine?.why === 'signin' ? [nameOf(engine.of)] : [])))
  return [
    ...items.filter(({ kind, specId, action, subjectId }) => kind !== 'start' || !(work.hasHour(project.id, action === 'open-chain' ? { chain: subjectId } : { spec: specId! }))),
    ...itemsOf(work, project).filter(({ schedule }) => schedule!.lack?.code !== 'signin' || !signedOut.has(schedule!.lack.detail ?? '')),
  ]
}
