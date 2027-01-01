// A list whose rows are dragged up and down: the lifted row and what is said while it moves, the same wherever the app has one.
import type { Modifier } from '@dnd-kit/core'

/** The library's own sentences are English: the app announces its own (`lib/announce`). */
export const SILENT_DRAG = { announcements: { onDragStart: () => undefined, onDragMove: () => undefined, onDragOver: () => undefined, onDragEnd: () => undefined, onDragCancel: () => undefined } }
/** The lifted frame: a 4 px margin of the card's own colour, a hairline, then the drop shadow (shadows, so the list underneath never moves). */
export const DRAG_FRAME = '0 0 0 4px var(--color-popover), 0 0 0 5px var(--color-border), 0 14px 32px -10px rgb(0 0 0 / 0.55)'
export const verticalOnly: Modifier = ({ transform }) => ({ ...transform, x: 0 })
