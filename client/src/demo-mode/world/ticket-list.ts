/** GET …/tickets as the server answers it: filtered, by columns when asked (`groupBy`), or a page of it. */
import type { LocalTicket } from '../../types'

const words = (value: string | null): string[] => (value ?? '').split(',').map(item => item.trim()).filter(Boolean)
const number = (value: string | null, least: number, most: number, otherwise: number): number => {
  const given = Number.parseInt(value ?? '', 10)
  return Number.isFinite(given) ? Math.min(Math.max(given, least), most) : otherwise
}

export function ticketList(all: LocalTicket[], query: URLSearchParams) {
  const statuses = words(query.get('status')), ids = words(query.get('ids')).map(Number), text = query.get('q')?.trim().toLowerCase()
  const tickets = all
    .filter(item => (!statuses.length || statuses.includes(item.status)) && (!ids.length || ids.includes(item.id)) && (!text || `${item.id} ${item.title} ${item.description ?? ''}`.toLowerCase().includes(text)))
    .sort((a, b) => (query.get('sort') === 'id' ? a.id - b.id : b.updated_at.localeCompare(a.updated_at)))
  const columns = new Map<string, LocalTicket[]>()
  for (const item of tickets) columns.set(item.status, [...(columns.get(item.status) ?? []), item])
  const about = { revision: 1, total: all.length }
  if (query.get('groupBy') === 'status') {
    const perGroup = number(query.get('perGroup'), 0, 50, 5)
    return { groups: [...columns].map(([status, own]) => ({ status, count: own.length, tickets: own.slice(0, perGroup) })), ...about, matched: tickets.length, perGroup }
  }
  if (!query.has('limit') && !query.has('cursor') && !query.has('offset')) return { tickets, ...about }
  const from = number(query.get('cursor') ?? query.get('offset'), 0, tickets.length, 0), to = from + number(query.get('limit'), 1, 200, 200)
  return {
    tickets: tickets.slice(from, to), ...about, matched: tickets.length, statusCounts: Object.fromEntries([...columns].map(([status, own]) => [status, own.length])),
    offset: from, nextOffset: to < tickets.length ? to : null, nextCursor: to < tickets.length ? String(to) : null,
  }
}
