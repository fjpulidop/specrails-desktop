import { Info } from 'lucide-react'
import { useSchedule, useWords } from '../hooks/useSchedule'
import { isAtWork, type ScheduleView } from '../lib/view'

/** What writing here does to a Spec of a mission that is being built alone. Over the message box, before it is sent. */
export function MessageHint({ conversationId }: { conversationId: string }) {
  const { s } = useWords(), isShown = useSchedule(({ view }) => isAlone(view, conversationId))
  return isShown ? <p className="flex items-start gap-1.5 px-1 pb-1.5 text-label font-normal text-muted-foreground" data-testid="message-hint"><Info className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden />{s('message.running')}</p> : null
}
/** On its rail, whoever launched it. One that its hour limit left halfway waits for the person already. */
export const isAlone = (view: ScheduleView | null, conversationId: string): boolean =>
  !!view && [...view.groups.flatMap(({ items }) => items), ...view.byHand].some(({ specs, heldAt }) => !heldAt && specs.some((spec) => spec.mission === conversationId && isAtWork(spec)))
