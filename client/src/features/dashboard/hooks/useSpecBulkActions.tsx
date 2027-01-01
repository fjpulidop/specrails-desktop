import { useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { BulkResult } from '../../specs/hooks/useTickets'
import type { SpecBulkHandlers } from '../../specs/lib/bulk-actions'
import { reportBulk } from '../../specs/lib/bulk-report'
import type { CardMove } from '../../specs/lib/ticket-status-moves'
import type { LocalTicket, TicketPriority } from '../../../types'

interface Deps {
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
 * delete (each Spec through the same function, one grouped Undo). A Spec is launched from its own panel, with its rules,
 * or as part of a chain: never in bulk from here.
 */
export function useSpecBulkActions(deps: Deps): { handlers: SpecBulkHandlers } {
  const { t } = useTranslation('specs')
  const { allLabels, store } = deps

  const onStatus = useCallback<SpecBulkHandlers['onStatus']>(async (ids, status) => {
    if (ids.length === 0) return
    const r = await store.bulkUpdateStatus(ids, status)
    reportBulk(t, 'moved', { ok: r.ok.length, failed: r.failed.length, undoable: r.undoable })
  }, [store, t])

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
    allLabels,
    onStatus,
    onLabel,
    onPriority,
    onDelete,
  }), [allLabels, onStatus, onLabel, onPriority, onDelete])

  return { handlers }
}
