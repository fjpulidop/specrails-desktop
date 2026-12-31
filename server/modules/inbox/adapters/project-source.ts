import type { DbInstance } from '../../../db'
import type { CapStatus } from '../../execution'
import { getLinkByIssueId, listOutbox } from '../../../jira/jira-db'
import { inboxItemId, oneLine, toIso, type InboxItem } from '../domain'
import type { ProjectInboxSource } from '../ports'
import { missionCardItems } from './mission-source'
import { specInboxItems, waitingOnLimit, type SpecInboxHandle } from './spec-source'
import type { LimitWaiting } from '../domain'

/** Dead Jira operations listed per project (newest first). */
const MAX_DEAD_JIRA_OPS = 20

interface InboxProjectHandle {
  project: { id: string; name: string }
  db: DbInstance
  /** The project's Specs and chains (absent in bare contexts: then they ask nothing). */
  specs?: Omit<SpecInboxHandle, 'project'>
  /** Every configured spend limit this project answers for (its own, plus the
   *  app-wide ones when this project is the one that speaks for them). */
  caps?: () => CapStatus[]
  /** The app database (missions live above projects): only this project's mission cards are read from it. */
  desktopDb?: DbInstance
  /**
   * This project's mission cards from a read shared by every project of the
   * request (`createInboxSources`); used instead of reading `desktopDb` alone.
   */
  missionCards?: (nowMs: number) => InboxItem[]
  /**
   * What waits behind an app-wide limit, across every project (it belongs to no one project);
   * absent: only this project's Specs are counted.
   */
  appWaiting?: () => LimitWaiting
}

/** "2 Specs on rails and 1 chain wait for it." (null when nothing waits). */
function waitingLine(waiting: LimitWaiting | undefined): string | null {
  if (!waiting || (!waiting.rails && !waiting.chains)) return null
  const rails = waiting.rails ? `${waiting.rails} ${waiting.rails === 1 ? 'Spec on a rail' : 'Specs on rails'}` : ''
  const chains = waiting.chains ? `${waiting.chains} ${waiting.chains === 1 ? 'chain' : 'chains'}` : ''
  const both = [rails, chains].filter(Boolean)
  return `${both.join(' and ')} ${both.length > 1 || waiting.rails > 1 || (!waiting.rails && waiting.chains > 1) ? 'wait' : 'waits'} for it.`
}

function jiraItems(handle: InboxProjectHandle, nowIso: string): InboxItem[] {
  return listOutbox(handle.db, { state: 'dead', limit: MAX_DEAD_JIRA_OPS }).map((op) => {
    const key = getLinkByIssueId(handle.db, op.jiraIssueId)?.jiraKey ?? op.jiraIssueId
    return {
      id: inboxItemId(handle.project.id, 'jira', String(op.id)),
      projectId: handle.project.id,
      projectName: handle.project.name,
      kind: 'jira' as const,
      title: `${key} · ${op.opType}`,
      detail: oneLine(op.deadReason ?? op.lastError),
      at: toIso(op.updatedAt, nowIso),
      version: `dead:${op.attempts}:${op.updatedAt}`,
      action: 'retry-jira' as const,
      subjectId: String(op.id),
      conversationId: null,
    }
  })
}

/**
 * A spend limit that is reached right now (daily, weekly or monthly; project or
 * app-wide). The item stays while the limit is spent and leaves on its own
 * once it is raised or the period rolls over; its version includes both, so a
 * dismissal never hides the next period's crossing.
 */
function limitItems(handle: InboxProjectHandle, nowIso: string): InboxItem[] {
  const caps = (handle.caps?.() ?? []).filter((cap) => cap.exhausted)
  if (!caps.length) return []
  const own = handle.specs ? waitingOnLimit({ project: handle.project, ...handle.specs }) : undefined
  let app: LimitWaiting | undefined
  const waitingFor = (scope: 'project' | 'desktop') => scope === 'desktop' && handle.appWaiting ? (app ??= handle.appWaiting()) : own
  return caps.map((cap) => ({
    id: inboxItemId(handle.project.id, 'limit', `${cap.scope}-${cap.period}`),
    projectId: handle.project.id,
    projectName: handle.project.name,
    kind: 'limit' as const,
    title: `${cap.scope === 'project' ? 'Project' : 'App-wide'} ${cap.period === 'day' ? 'daily' : cap.period === 'week' ? 'weekly' : 'monthly'} limit reached`,
    detail: waitingLine(waitingFor(cap.scope)),
    at: nowIso,
    version: `limit:${cap.budgetUsd}:${cap.resetsAt}`,
    action: 'raise-limit' as const,
    subjectId: `${cap.scope}:${cap.period}`,
    conversationId: null,
    limit: { scope: cap.scope, period: cap.period, limitUsd: cap.budgetUsd, spentUsd: cap.spentUsd, resetsAt: cap.resetsAt, ...(waitingFor(cap.scope) ? { waiting: waitingFor(cap.scope) } : {}) },
  }))
}

export function createProjectInboxSource(handle: InboxProjectHandle, now: () => number = Date.now): ProjectInboxSource {
  return {
    projectId: handle.project.id,
    projectName: handle.project.name,
    collect() {
      const nowMs = now()
      const nowIso = new Date(nowMs).toISOString()
      const items: InboxItem[] = []
      const guard = (label: string, fn: () => InboxItem[]): void => {
        try { items.push(...fn()) } catch (err) { console.warn(`[inbox] ${handle.project.id} ${label} unavailable:`, err instanceof Error ? err.message : err) }
      }
      if (handle.specs) {
        const specs = handle.specs
        guard('specs', () => specInboxItems({ project: handle.project, ...specs }, nowIso))
      }
      guard('jira', () => jiraItems(handle, nowIso))
      guard('limits', () => limitItems(handle, nowIso))
      if (handle.missionCards) {
        const missionCards = handle.missionCards
        guard('missions', () => missionCards(nowMs))
      } else if (handle.desktopDb) {
        const desktopDb = handle.desktopDb
        guard('missions', () => missionCardItems({ project: handle.project, db: desktopDb }, nowMs))
      }
      return items
    },
  }
}
