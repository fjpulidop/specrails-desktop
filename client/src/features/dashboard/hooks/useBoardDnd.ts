/**
 * Drag and drop of the board: sensors, collision detection, the floating
 * overlay's subject and the drop rules between Specs and Done.
 */
import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  closestCorners,
  pointerWithin,
  rectIntersection,
  getFirstCollision,
  PointerSensor,
  KeyboardSensor,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragStartEvent,
  type DragEndEvent,
} from '@dnd-kit/core'
import { arrayMove } from '@dnd-kit/sortable'
import { toast } from 'sonner'
import type { LocalTicket } from '../../../types'
import { insertAt, resolveDestContainer } from '../lib/dashboard-dnd'
import type { useTickets } from '../../specs/hooks/useTickets'
import type { SpecOrderUpdater } from './useSpecOrder'

const CONTAINERS: ReadonlySet<string> = new Set(['specs', 'done-specs'])

export function useBoardDnd(args: {
  tickets: LocalTicket[]
  ticketMap: ReadonlyMap<number, LocalTicket>
  specTickets: LocalTicket[]
  doneSpecTickets: LocalTicket[]
  updateSpecOrder: SpecOrderUpdater
  updateTicket: ReturnType<typeof useTickets>['updateTicket']
  resetSortAfterManualReorder: () => void
}) {
  const { tickets, ticketMap, specTickets, doneSpecTickets, updateSpecOrder, updateTicket, resetSortAfterManualReorder } = args
  const { t } = useTranslation('dashboard')
  const [activeId, setActiveId] = useState<number | null>(null)

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor),
  )

  // pointerWithin is the most natural fit for a drop on another column; rect and
  // closest-corners are fallbacks for the edge of the window or a scrolled list.
  const collisionDetection: CollisionDetection = useCallback((args) => {
    const pointerCols = pointerWithin(args)
    if (getFirstCollision(pointerCols)) return pointerCols
    const rectCols = rectIntersection(args)
    if (getFirstCollision(rectCols)) return rectCols
    return closestCorners(args)
  }, [])

  const findContainer = useCallback(
    (ticketId: number): string | null => {
      if (specTickets.some((t) => t.id === ticketId)) return 'specs'
      if (doneSpecTickets.some((t) => t.id === ticketId)) return 'done-specs'
      return null
    },
    [specTickets, doneSpecTickets],
  )

  function handleDragStart({ active }: DragStartEvent) {
    setActiveId(active.id as number)
  }

  function handleDragEnd({ active, over }: DragEndEvent) {
    setActiveId(null)
    if (!over) return

    const draggedId = active.id as number
    const overId = over.id

    const sourceContainer = findContainer(draggedId)
    if (!sourceContainer) return
    const destContainer = resolveDestContainer(overId, CONTAINERS, findContainer) ?? sourceContainer

    if (sourceContainer === destContainer) {
      // Reorder within the Specs column. Done keeps its own sort.
      if (destContainer !== 'specs') return
      const ids = specTickets.map((t) => t.id)
      const oldIdx = ids.indexOf(draggedId)
      const newIdx = ids.indexOf(overId as number)
      if (oldIdx !== -1 && newIdx !== -1 && oldIdx !== newIdx) {
        const nextIds = arrayMove(ids, oldIdx, newIdx)
        updateSpecOrder(() => nextIds)
        resetSortAfterManualReorder()
      }
      return
    }

    // Specs → Done. The server follows the card's Spec, and refuses what its Spec does not allow.
    if (sourceContainer === 'specs' && destContainer === 'done-specs') {
      if (tickets.find((tk) => tk.id === draggedId)?.status === 'on_review') {
        toast.info(t('toasts.onReviewCannotMoveToRail'))
        return
      }
      updateSpecOrder((prev) => (prev ?? specTickets.map((t) => t.id)).filter((id) => id !== draggedId))
      updateTicket(draggedId, { status: 'done' })
      return
    }
    // Done → Specs.
    updateTicket(draggedId, { status: 'todo' })
    updateSpecOrder((prev) => insertAt(prev ?? specTickets.map((t) => t.id), draggedId, overId))
  }

  const activeTicket = activeId !== null ? ticketMap.get(activeId) : undefined

  return { sensors, collisionDetection, handleDragStart, handleDragEnd, activeTicket }
}
