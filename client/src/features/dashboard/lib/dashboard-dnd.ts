import type { UniqueIdentifier } from '@dnd-kit/core'

/**
 * Insert `itemId` immediately before `beforeId` in `arr`. Falls back to
 * appending when `beforeId` is not found. Returns the array unchanged when
 * `beforeId === itemId` so a stray self-collision during drag-end can't
 * silently displace the item to the end of the list.
 */
export function insertAt(arr: number[], itemId: number, beforeId: UniqueIdentifier): number[] {
  if (typeof beforeId === 'number' && beforeId === itemId) return arr
  if (typeof beforeId === 'number' && arr.includes(beforeId)) {
    const idx = arr.indexOf(beforeId)
    const next = [...arr]
    next.splice(idx, 0, itemId)
    return next
  }
  return [...arr, itemId]
}

/**
 * The column a Spec was dropped on, from the raw `over.id` of the drag:
 * a column's own id (`specs`, `done-specs`), or the column of the card it
 * landed on. Null when it landed on neither, so the caller keeps the source.
 */
export function resolveDestContainer(
  overId: UniqueIdentifier,
  containerIds: ReadonlySet<string>,
  findTicketContainer: (id: number) => string | null,
): string | null {
  if (typeof overId === 'string') return containerIds.has(overId) ? overId : null
  if (typeof overId === 'number') {
    const found = findTicketContainer(overId)
    return found && containerIds.has(found) ? found : null
  }
  return null
}
