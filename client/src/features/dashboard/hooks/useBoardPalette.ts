/**
 * The board's ⌘K palette surface (`board`): the Specs on the board and their
 * status move. The action calls the handlers the cards call, so the same rules
 * apply (manual statuses, or the Jira board's workflow for a Jira-backed Spec).
 */
import { useTranslation } from 'react-i18next'
import { useRegisterPaletteSurface } from '../../../lib/palette-bridge'
import { cloudNow } from '../../cloud-profiles/hooks/useCloud'
import { builtElsewhere } from '../../cloud-profiles/lib/profile-projects'
import { jiraApi } from '../../integrations/lib/jira-api'
import { MANUAL_STATUS_TARGETS, STATUS_LABEL_KEY, isJiraBackedTicket, moveJiraSpecToStatus } from '../../specs/lib/ticket-status-moves'
import type { LocalTicket, TicketStatus } from '../../../types'
import type { useTickets } from '../../specs/hooks/useTickets'

export function useBoardPalette(args: {
  projectId: string | null
  tickets: LocalTicket[]
  jiraConnected: boolean
  updateTicketStatus: ReturnType<typeof useTickets>['updateTicketStatus']
}): void {
  const { projectId, tickets, jiraConnected, updateTicketStatus } = args
  const { t: tTickets } = useTranslation('tickets')
  const { t: tJira } = useTranslation('jira')
  useRegisterPaletteSurface('board', {
    // One that another computer builds is not moved from here.
    specs: () => tickets.filter((tk) => tk.status !== 'done' && tk.status !== 'cancelled' && !builtElsewhere(cloudNow(), projectId, { spec: tk.id })).map((tk) => ({ id: tk.id, title: tk.title, status: tk.status })),
    statusOptions: async (ticketId) => {
      const ticket = tickets.find((tk) => tk.id === ticketId)
      if (!ticket) return []
      if (isJiraBackedTicket(ticket, jiraConnected)) {
        const { statuses } = await jiraApi.listStatuses()
        return statuses.map((s) => ({ id: s.name, label: s.name, current: s.name === (ticket.jira_status ?? '') }))
      }
      const targets = MANUAL_STATUS_TARGETS.includes(ticket.status) ? MANUAL_STATUS_TARGETS : [ticket.status, ...MANUAL_STATUS_TARGETS]
      return targets.map((st) => ({ id: st, label: tTickets(STATUS_LABEL_KEY[st]), current: st === ticket.status }))
    },
    moveStatus: (ticketId, optionId) => {
      const ticket = tickets.find((tk) => tk.id === ticketId)
      if (!ticket) return
      if (isJiraBackedTicket(ticket, jiraConnected)) void moveJiraSpecToStatus(ticketId, optionId, tJira)
      else void updateTicketStatus(ticketId, optionId as TicketStatus)
    },
  })
}
