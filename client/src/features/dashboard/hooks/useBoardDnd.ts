/**
 * Drag and drop of the board: sensors, collision detection, the floating
 * overlay's subject and the drop rules between the open Specs and the closed ones.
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
import { specSummariesStore } from '../../specs/lib/spec-summaries-store'
import { cardMoves, type CardMove } from '../../specs/lib/ticket-status-moves'
import type { SpecOrderUpdater } from './useSpecOrder'

const CONTAINERS: ReadonlySet<string> = new Set(['specs', 'done-specs'])

export function useBoardDnd(args: {
  projectId: string | null
  ticketMap: ReadonlyMap<number, LocalTicket>
  specTickets: LocalTicket[]
  doneSpecTickets: LocalTicket[]
  updateSpecOrder: SpecOrderUpdater
  moveCard: (ticketId: number, move: CardMove) => void
  resetSortAfterManualReorder: () => void
}) {
  const { projectId, ticketMap, specTickets, doneSpecTickets, updateSpecOrder, moveCard, resetSortAfterManualReorder } = args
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
      // Reorder within the open Specs. The closed ones keep their own sort.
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

    // Dropped on the other list a card is closed, or taken up again. It follows its Spec: where that does not go, it stays and the person is told.
    const move = destContainer === 'done-specs' ? 'done' : 'todo'
    const card = ticketMap.get(draggedId)
    if (!card || !cardMoves(card.status, specSummariesStore.read(projectId).get(draggedId)).includes(move)) {
      toast.info(t('toasts.cardFollowsSpec'))
      return
    }
    updateSpecOrder((prev) => {
      const ids = prev ?? specTickets.map((t) => t.id)
      return move === 'done' ? ids.filter((id) => id !== draggedId) : insertAt(ids, draggedId, overId)
    })
    moveCard(draggedId, move)
  }

  const activeTicket = activeId !== null ? ticketMap.get(activeId) : undefined

  return { sensors, collisionDetection, handleDragStart, handleDragEnd, activeTicket }
}
