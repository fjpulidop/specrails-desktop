// The rows of a list, in the order they are given. Before the hour the order is the person's: dragged, or with the keyboard from the same grip.

import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent, type DragOverEvent } from '@dnd-kit/core'
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import type { ComponentProps } from 'react'
import { useReducedMotion } from '../../../hooks/useReducedMotion'
import { announce } from '../../../lib/announce'
import { DRAG_FRAME, SILENT_DRAG, verticalOnly } from '../../../lib/vertical-drag'
import { cn } from '../../../lib/utils'
import type { Acts } from '../lib/acts'
import { SHARED } from '../lib/row-grid'
import type { Words } from '../lib/said'
import type { GroupView, ItemView } from '../lib/view'
import { ItemRow } from './ItemRow'

function DraggableRow(props: ComponentProps<typeof ItemRow>) {
  const isStill = useReducedMotion(), { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: props.item.id, ...(isStill ? { transition: null } : {}) })
  return <ItemRow {...props} drag={{ ref: setNodeRef, style: { transform: CSS.Translate.toString(transform), transition, ...(isDragging ? { boxShadow: DRAG_FRAME } : null) }, attributes, listeners, isDragging }} />
}

/** `isHourSaid`: the heading over it already says when it was launched by hand. */
export function ItemList({ items, group, name, words, acts, isHourSaid }: { items: ItemView[]; group: GroupView | null; name: string; words: Words; acts: Acts; isHourSaid?: boolean }) {
  const { s } = words, isAhead = group?.moment === 'ahead', isOnlyOne = items.filter(({ waits }) => waits).length === 1
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }))
  const list = cn('border-t border-border/50 outline-none', SHARED)
  if (!isAhead || items.length < 2) return <ul aria-label={s('a11y.listOf', { group: name })} className={list}>{items.map((item) => <ItemRow key={item.id} item={item} group={group} words={words} acts={acts} isOnlyOne={isOnlyOne} isHourSaid={isHourSaid} />)}</ul>
  const indexOf = (id: unknown): number => items.findIndex((item) => item.id === id)
  const onDragOver = ({ active, over }: DragOverEvent): void => { const to = indexOf(over?.id); if (to >= 0) announce(s('a11y.moved', { name: items[indexOf(active.id)]!.title, position: to + 1, total: items.length }), 'schedule-drag') }
  const onDragEnd = ({ active, over }: DragEndEvent): void => { const from = indexOf(active.id), to = indexOf(over?.id); if (from >= 0 && to >= 0 && from !== to) acts.reorder(group, items[from]!, to - from) }
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} modifiers={[verticalOnly]} onDragOver={onDragOver} onDragEnd={onDragEnd} accessibility={{ ...SILENT_DRAG, screenReaderInstructions: { draggable: s('a11y.dragHint') } }}>
      <SortableContext items={items.map(({ id }) => id)} strategy={verticalListSortingStrategy}>
        <ul aria-label={s('a11y.listOf', { group: name })} className={list}>
          {items.map((item, index) => <DraggableRow key={item.id} item={item} group={group} words={words} acts={acts} place={{ index, total: items.length }} />)}
        </ul>
      </SortableContext>
    </DndContext>
  )
}
