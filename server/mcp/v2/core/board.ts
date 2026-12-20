import { apiCall, type McpToolContext } from '../../tools/types'
import type { ProjectRow } from '../../../desktop-db'

/**
 * One project's board in one read: the cards by status (a card stands where
 * its Spec does), the Specs being built with nobody present (its rails) and its
 * chains. Three independent loopback reads; a failing one marks the answer
 * `partial` and names itself in `sources`.
 */

type Row = Record<string, unknown>
const record = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {}
const rows = (value: unknown): Row[] => Array.isArray(value) ? value.map(record) : []

const BOARD_COLUMNS = ['draft', 'todo', 'in_progress', 'on_review', 'done', 'cancelled'] as const

interface BoardColumn { status: string; count: number; top: Row[] }

interface BoardSnapshot {
  projectId: string
  projectName: string
  columns: BoardColumn[]
  total: number
  /** The Specs on a rail, as the harness shows them (`GET /spec-rails`). */
  rails: Row[]
  /** How many Specs may be built alone at once. */
  capacity: number | null
  /** The chains of the project, what waits for the person first (`GET /spec-chains`). */
  chains: Row[]
  partial: boolean
  sources: Record<string, string>
}

async function attempt<T>(sources: Record<string, string>, name: string, read: () => Promise<T>): Promise<T | null> {
  try {
    const value = await read()
    sources[name] = 'ok'
    return value
  } catch (err) {
    sources[name] = err instanceof Error ? err.message.slice(0, 160) : 'failed'
    return null
  }
}

const compactSpec = (ticket: Row): Row => ({ id: ticket.id, title: ticket.title, status: ticket.status, priority: ticket.priority, updatedAt: ticket.updated_at ?? ticket.updatedAt })

/** Cards by status with counts and the newest of each (`GET /tickets?groupBy=status`). */
async function readBoardColumns(ctx: McpToolContext, base: string, perColumn: number): Promise<{ columns: BoardColumn[]; total: number }> {
  const result = record(await apiCall(ctx, 'GET', `${base}/tickets?${new URLSearchParams({ groupBy: 'status', perGroup: String(perColumn) }).toString()}`))
  const groups = new Map(rows(result.groups).map((group) => [String(group.status), group]))
  const order = [...BOARD_COLUMNS, ...[...groups.keys()].filter((status) => !(BOARD_COLUMNS as readonly string[]).includes(status))]
  const columns = order.map((status) => {
    const group = groups.get(status)
    return { status, count: typeof group?.count === 'number' ? group.count : 0, top: rows(group?.tickets).map(compactSpec) }
  })
  return { columns, total: typeof result.total === 'number' ? result.total : 0 }
}

export async function collectBoard(ctx: McpToolContext, project: Pick<ProjectRow, 'id' | 'name'>, options: { perColumn?: number } = {}): Promise<BoardSnapshot> {
  const base = `/projects/${encodeURIComponent(project.id)}`
  const sources: Record<string, string> = {}
  const [board, railsData, chainsData] = await Promise.all([
    attempt(sources, 'backlog', () => readBoardColumns(ctx, base, options.perColumn ?? 0)),
    attempt(sources, 'rails', async () => record(await apiCall(ctx, 'GET', `${base}/spec-rails`))),
    attempt(sources, 'chains', async () => record(await apiCall(ctx, 'GET', `${base}/spec-chains`))),
  ])
  return {
    projectId: project.id,
    projectName: project.name,
    columns: board?.columns ?? [],
    total: board?.total ?? 0,
    rails: rows(railsData?.rails),
    capacity: typeof railsData?.capacity === 'number' ? railsData.capacity : null,
    chains: rows(chainsData?.chains),
    partial: Object.values(sources).some((status) => status !== 'ok'),
    sources,
  }
}
