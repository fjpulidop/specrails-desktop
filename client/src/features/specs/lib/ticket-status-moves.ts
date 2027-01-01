import type { LocalTicket, TicketStatus } from '../../../types'
import type { SpecSummary } from './spec-record'
import { STATUS_LABEL_KEY } from '../../../lib/ticket-status-labels'

/** What a person can do with a card by hand: take its Spec up again, close it or discard it. */
export type CardMove = Extract<TicketStatus, 'todo' | 'done' | 'cancelled'>

/** Each move in the words of the state it leads to; a Spec taken up again goes back to where it stood. */
export const CARD_MOVE_LABEL: Record<CardMove, string> = { todo: 'specPanel:actions.restore', done: STATUS_LABEL_KEY.done, cancelled: STATUS_LABEL_KEY.cancelled }

/**
 * Where a card can be moved by hand. It follows its Spec, so the server refuses what means nothing
 * for that Spec (`followCardMove`). A delivered one is discarded from its panel, which first takes the
 * delivery back: moving the card alone would leave its pull request open. A card from before Specs
 * had a record is only a card: it goes where the person says.
 */
export function cardMoves(status: TicketStatus, spec: Pick<SpecSummary, 'state'> | undefined): CardMove[] {
  if (!spec) return status === 'done' || status === 'cancelled' ? ['todo'] : ['done', 'cancelled']
  switch (spec.state) {
    case 'closed': return []
    case 'discarded': return ['todo']
    case 'delivered': return ['done']
    default: return ['cancelled']
  }
}

/** The moves that all of these cards take. */
export function sharedCardMoves(tickets: readonly Pick<LocalTicket, 'id' | 'status'>[], specs: ReadonlyMap<number, Pick<SpecSummary, 'state'>>): CardMove[] {
  const [first = [], ...rest] = tickets.map((ticket) => cardMoves(ticket.status, specs.get(ticket.id)))
  return first.filter((move) => rest.every((moves) => moves.includes(move)))
}
