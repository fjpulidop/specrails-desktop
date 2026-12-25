import { useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { jiraApi } from '../../integrations/lib/jira-api'
import type { BulkResult } from '../../specs/hooks/useTickets'
import type { SpecBulkHandlers } from '../../specs/lib/bulk-actions'
import { reportBulk } from '../../specs/lib/bulk-report'
import { moveJiraSpecToStatus, type CardMove } from '../../specs/lib/ticket-status-moves'
import type { LocalTicket, TicketPriority } from '../../../types'

interface Deps {
  jiraConnected: boolean
  allLabels: readonly string[]
  /** Bulk mutations of the ticket store (they run the per-spec handlers and push ONE grouped Undo). */
  store: {
    bulkDelete: (ids: readonly number[]) => Promise<BulkResult>
    bulkUpdateStatus: (ids: readonly number[], status: CardMove) => Promise<BulkResult>
    bulkUpdatePriority: (ids: readonly number[], priority: LocalTicket['priority']) => Promise<BulkResult>
    bulkUpdateLabels: (ids: readonly number[], change: { add?: readonly string[]; remove?: readonly string[] }) => Promise<BulkResult>
  }
}

/**
 * Bulk actions of the Specs board. Every member reuses a handler the
 * single-Spec UI already has: the ticket store's status, label, priority and
 * delete (each Spec through the same function, one grouped Undo) and the Jira
 * "Move to" outbox call. A Spec is launched from its own panel, with its rules,
 * or as part of a chain: never in bulk from here.
 */
export function useSpecBulkActions(deps: Deps): { handlers: SpecBulkHandlers } {
  const { t } = useTranslation('specs')
  const { t: tJira } = useTranslation('jira')
  const { jiraConnected, allLabels, store } = deps

  const onStatus = useCallback<SpecBulkHandlers['onStatus']>(async (ids, target) => {
    if (ids.length === 0) return
    if (target.kind === 'local') {
      const r = await store.bulkUpdateStatus(ids, target.status)
      reportBulk(t, 'moved', { ok: r.ok.length, failed: r.failed.length, undoable: r.undoable })
      return
    }
    // Jira-backed specs move through the board's real workflow: each one queues an
    // outbox transition (the same call as the spec's "Move to"); there is nothing to undo locally.
    let ok = 0
    let failed = 0
    for (const id of ids) {
      if (await moveJiraSpecToStatus(id, target.status, tJira, { quiet: true })) ok += 1
      else failed += 1
    }
    reportBulk(t, 'moved', { ok, failed })
  }, [store, t, tJira])

  const onLabel = useCallback<SpecBulkHandlers['onLabel']>(async (ids, label, mode) => {
    const r = await store.bulkUpdateLabels(ids, mode === 'add' ? { add: [label] } : { remove: [label] })
    reportBulk(t, 'labeled', { ok: r.ok.length, failed: r.failed.length, undoable: r.undoable })
  }, [store, t])

  const onPriority = useCallback(async (ids: number[], priority: TicketPriority) => {
    const r = await store.bulkUpdatePriority(ids, priority)
    reportBulk(t, 'prioritized', { ok: r.ok.length, failed: r.failed.length, undoable: r.undoable })
  }, [store, t])

  const onDelete = useCallback(async (ids: number[]) => {
    const r = await store.bulkDelete(ids)
    reportBulk(t, 'deleted', { ok: r.ok.length, failed: r.failed.length, undoable: r.undoable })
  }, [store, t])

  const handlers = useMemo<SpecBulkHandlers>(() => ({
    jiraConnected,
    loadJiraStatuses: async () => (await jiraApi.listStatuses()).statuses.map((s) => s.name),
    allLabels,
    onStatus,
    onLabel,
    onPriority,
    onDelete,
  }), [jiraConnected, allLabels, onStatus, onLabel, onPriority, onDelete])

  return { handlers }
}
