/** The cards of a project as `GET /tickets` answers them: filtered, in order, and by pages or by status when it is asked. Reads nothing by itself. */
import { pageOf, parsePageQuery } from '../../../util/page-cursor'
import { filterTickets, type Ticket, type TicketStore } from './ticket-store'

const PRIORITY_RANK: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 }
const newestFirst = (a: Ticket, b: Ticket) => (b.updated_at || '').localeCompare(a.updated_at || '')

/** List order: `updated` (default, newest first), `priority` (critical first), `id` (ascending), `created` (newest first). */
function ticketOrder(sort: string | undefined): (a: Ticket, b: Ticket) => number {
  switch (sort) {
    case 'priority': return (a, b) => (PRIORITY_RANK[a.priority ?? ''] ?? 4) - (PRIORITY_RANK[b.priority ?? ''] ?? 4) || newestFirst(a, b)
    case 'id': return (a, b) => a.id - b.id
    case 'created': return (a, b) => (b.created_at || '').localeCompare(a.created_at || '') || b.id - a.id
    default: return newestFirst
  }
}

/** `query`: the parameters of the request as they came. Throws `PageCursorError` for a page that cannot be. */
export function ticketList(store: Pick<TicketStore, 'tickets' | 'revision'>, query: Record<string, unknown>): Record<string, unknown> {
  const allTickets = Object.values(store.tickets)
  const text = (key: string) => typeof query[key] === 'string' ? query[key] as string : undefined
  const filtered = filterTickets(allTickets, {
    status: text('status'),
    label: text('label'),
    q: text('q'),
    priority: text('priority'),
    labelsAll: text('labelsAll'),
    since: text('since'),
    epic: text('epic'),
    ids: text('ids'),
  })
  // Sort by updated_at descending (default), or by priority / id / creation on request.
  filtered.sort(ticketOrder(text('sort')))
  // Optional board view: per-status counts and the newest items of each.
  if (query.groupBy === 'status') {
    const requested = Number.parseInt(String(query.perGroup ?? '5'), 10)
    const perGroup = Math.min(Math.max(Number.isFinite(requested) ? requested : 5, 0), 50)
    const groups = new Map<string, { status: string; count: number; tickets: typeof filtered }>()
    for (const ticket of filtered) {
      const status = String(ticket.status ?? 'unknown')
      const group = groups.get(status) ?? { status, count: 0, tickets: [] }
      group.count += 1
      if (group.tickets.length < perGroup) group.tickets.push(ticket)
      groups.set(status, group)
    }
    return { groups: [...groups.values()], revision: store.revision, total: allTickets.length, matched: filtered.length, perGroup }
  }
  // Optional paging (limit + cursor/offset); without limit the full list is returned as before.
  const page = parsePageQuery(query, { max: 200, revision: store.revision })
  if (!page) return { tickets: filtered, revision: store.revision, total: allTickets.length }
  const statusCounts: Record<string, number> = {}
  for (const ticket of filtered) statusCounts[String(ticket.status ?? 'unknown')] = (statusCounts[String(ticket.status ?? 'unknown')] ?? 0) + 1
  const { items, ...paging } = pageOf(filtered, page, store.revision)
  return { tickets: items, revision: store.revision, total: allTickets.length, matched: filtered.length, statusCounts, ...paging }
}
