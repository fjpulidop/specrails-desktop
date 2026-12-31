/**
 * The board's ⌘K palette surface (`board`): the Specs on the board and their
 * status move. The action calls the handlers the cards call, so the same rules
 * apply (what the card's Spec allows, or the Jira board's workflow for a Jira-backed Spec).
 */
import { useTranslation } from 'react-i18next'
import { useRegisterPaletteSurface } from '../../../lib/palette-bridge'
import { cloudNow } from '../../cloud-profiles/hooks/useCloud'
import { builtElsewhere } from '../../cloud-profiles/lib/profile-projects'
import { jiraApi } from '../../integrations/lib/jira-api'
import { cardSpecState } from '../../specs/components/SpecStateBadge'
import { specSummariesStore } from '../../specs/lib/spec-summaries-store'
import { CARD_MOVE_LABEL, cardMoves, isJiraBackedTicket, moveJiraSpecToStatus, type CardMove } from '../../specs/lib/ticket-status-moves'
import type { LocalTicket } from '../../../types'

export function useBoardPalette(args: {
  projectId: string | null
  tickets: LocalTicket[]
  jiraConnected: boolean
  moveCard: (ticketId: number, move: CardMove) => void
}): void {
  const { projectId, tickets, jiraConnected, moveCard } = args
  const { t } = useTranslation('specPanel')
  const { t: tJira } = useTranslation('jira')
  const specOf = (ticketId: number) => specSummariesStore.read(projectId).get(ticketId)
  useRegisterPaletteSurface('board', {
    // One that another computer builds is not moved from here.
    specs: () => tickets.filter((tk) => tk.status !== 'done' && tk.status !== 'cancelled' && !builtElsewhere(cloudNow(), projectId, { spec: tk.id })).map((tk) => ({ id: tk.id, title: tk.title, status: t(`state.${cardSpecState(tk.status, specOf(tk.id))}`) })),
    statusOptions: async (ticketId) => {
      const ticket = tickets.find((tk) => tk.id === ticketId)
      if (!ticket) return []
      if (isJiraBackedTicket(ticket, jiraConnected)) {
        const { statuses } = await jiraApi.listStatuses()
        return statuses.map((s) => ({ id: s.name, label: s.name, current: s.name === (ticket.jira_status ?? '') }))
      }
      return cardMoves(ticket.status, specOf(ticketId)).map((move) => ({ id: move, label: t(CARD_MOVE_LABEL[move]), current: false }))
    },
    moveStatus: (ticketId, optionId) => {
      const ticket = tickets.find((tk) => tk.id === ticketId)
      if (!ticket) return
      if (isJiraBackedTicket(ticket, jiraConnected)) void moveJiraSpecToStatus(ticketId, optionId, tJira)
      else moveCard(ticketId, optionId as CardMove)
    },
  })
}
