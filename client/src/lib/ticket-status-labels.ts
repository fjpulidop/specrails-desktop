import type { TicketStatus } from '../types'

/** A card stands where its Spec does, so its status is told everywhere in the words of the Spec's state. */
export const STATUS_LABEL_KEY: Record<TicketStatus, string> = {
  draft: 'specPanel:state.intent',
  todo: 'specPanel:state.saved',
  in_progress: 'specPanel:state.building',
  on_review: 'specPanel:state.delivered',
  done: 'specPanel:state.closed',
  cancelled: 'specPanel:state.discarded',
}
