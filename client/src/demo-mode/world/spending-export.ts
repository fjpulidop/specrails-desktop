/** What was spent, as a file to keep: its sums or its turns, with the parts that the app writes and the columns that have something in them. */
import { projectWorld } from './project-world'
import { DemoRefusal } from './refusal'
import { spendingWorld } from './spending-world'

const TURN = ['id', 'surface', 'surface_ref_id', 'ticket_id', 'ticket_title', 'conversation_id', 'provider', 'model', 'status', 'started_at', 'finished_at', 'duration_ms', 'duration_api_ms', 'tokens_in', 'tokens_out', 'tokens_cache_read', 'tokens_cache_create', 'total_cost_usd', 'total_cost_usd_estimated', 'num_turns', 'session_id']

/** What a route answers when it gives a file instead of data. */
export class DemoFile { constructor(readonly name: string, readonly type: string, readonly text: string) {} }

/** Quoted when it needs it; a text is never a formula for the sheet that opens it. */
function cell(value: unknown): string {
  const text = typeof value === 'string' ? value.replace(/^[=+\-@\t\r]/, "'$&") : String(value ?? '')
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}
const table = (columns: string[], rows: readonly object[]): string => [columns.join(','), ...rows.map(row => columns.map(column => cell((row as Record<string, unknown>)[column])).join(','))].join('\n')

function sums(projectId: string, query: URLSearchParams): string {
  const { summary, dailyTimeline, byCategory, bySurface, byModel, topTickets, elsewhere } = spendingWorld.spending(projectId, query)
  const SPENT = ['count', 'costUsd', 'estimatedCostUsd', 'tokens']
  return [
    ['Totals', table(['totalCostUsd', 'totalRuns', 'prevTotalCostUsd', 'deltaPct'], [summary])],
    ['Daily timeline', table(['date', 'fileSummaryCostUsd', 'missionCostUsd', 'totalCostUsd'], dailyTimeline)],
    ['By category', table(['category', 'count', 'costUsd', 'estimatedCostUsd', 'tokens'], byCategory ?? [])],
    ['By surface', table(['surface', 'count', 'costUsd'], bySurface)],
    ['By model', table(['model', 'count', 'costUsd'], byModel)],
    // Everything above is of this computer; what the others spent is told apart, and adds to it.
    ...(elsewhere?.computers.length ? [
      ['Other computers', table(['computer', ...SPENT], elsewhere.computers.map(({ name, ...spent }) => ({ ...spent, computer: name || '(another computer)' })))],
      ['Other computers by day', table(['date', ...SPENT], elsewhere.byDay)],
    ] : []),
    ['Top tickets', table(['ticketId', 'ticketTitle', 'totalCostUsd', 'totalRuns'], topTickets)],
  ].map(([title, body]) => `# ${title}\n${body}`).join('\n\n')
}

/** GET …/analytics/export of a project: `mode` summary or raw, `format` csv or json, over the period and the filters of the screen. */
export function spendingFile(projectId: string, query: URLSearchParams): DemoFile {
  const project = projectWorld.list().find(({ id }) => id === projectId)
  if (!project) throw new DemoRefusal('project_not_found', 'Project not found', 404)
  const raw = query.get('mode') === 'raw', csv = query.get('format') === 'csv'
  const turns = () => spendingWorld.invocations(projectId, new URLSearchParams([...query, ['limit', '10000']]))
  const body = csv ? (raw ? table(TURN, turns().rows) : sums(projectId, query)) : JSON.stringify(raw ? turns() : spendingWorld.spending(projectId, query))
  const name = `${project.slug}-${raw ? 'invocations' : 'analytics'}-${query.get('period') ?? '30d'}-${new Date().toISOString().slice(0, 10)}`
  return csv ? new DemoFile(`${name}.csv`, 'text/csv', body) : new DemoFile(`${name}.json`, 'application/json', body)
}
