import type { GroupView, ItemView, LackView, ReasonView } from './view'

/**
 * What of the schedule waits for the person, for whoever gathers what does (Needs attention). It is told with codes: each one says it in
 * its own words. `missing`: a list that has not started lacks something only they put right; one for each cause, however many wait for it.
 * `over`: its hour limit came, and this did not start or was left halfway. The others stopped the whole list.
 */
export interface WaitingOfSchedule {
  projectId: string
  groupId: string
  startsAt: string
  endsAt: string
  why: 'missing' | 'over' | 'spend' | 'sameCause' | 'atOnce'
  title: string
  specId: number
  /** Rows, of the same project, it is about. `halfway`: of them, the ones that had begun. */
  count: number
  halfway?: number
  /** Since when. */
  at: string
  lack?: LackView
  reason?: ReasonView
  usd?: number
}

const aboutOf = (row: ItemView) => ({ projectId: row.project.id, title: row.title, specId: row.specs.find(({ standing }) => standing === 'saved')?.id ?? row.specs[0]?.id ?? 0 })
function byKey<T>(all: readonly T[], keyOf: (one: T) => string): T[][] {
  const groups = new Map<string, T[]>()
  for (const one of all) { const key = keyOf(one), known = groups.get(key); if (known) known.push(one); else groups.set(key, [one]) }
  return [...groups.values()]
}

function ofList(group: GroupView): WaitingOfSchedule[] {
  const { id: groupId, startsAt, endsAt, moment, hold } = group, base = { groupId, startsAt, endsAt }
  if (moment === 'over') {
    // What was launched since, or has another hour, does not wait for the person any more.
    return byKey(group.items.filter(({ waits }) => waits), ({ project }) => project.id).map(rows => {
      const first = rows[0]!, halfway = rows.filter(({ heldAt }) => heldAt).length
      return { ...base, ...aboutOf(first), why: 'over' as const, count: rows.length, ...(halfway ? { halfway } : {}), at: endsAt, ...(first.reason ? { reason: first.reason } : {}) }
    })
  }
  const waiting = group.items.filter(({ state }) => state === 'waiting')
  if (moment === 'working' && waiting.length && (hold?.code === 'spend' || hold?.code === 'sameCause')) {
    const why = hold.code === 'spend' ? 'spend' as const : hold.detail === 'atOnce' ? 'atOnce' as const : 'sameCause' as const
    return [{ ...base, ...aboutOf(waiting[0]!), why, count: waiting.length, at: hold.since ?? startsAt, ...(why === 'spend' && group.spendUsd !== null ? { usd: group.spendUsd } : {}) }]
  }
  if (moment !== 'ahead') return []
  const lacking = waiting.flatMap(row => { const lack = row.lacks.find(({ person }) => person); return lack ? [{ row, lack }] : [] })
  return byKey(lacking, ({ row, lack }) => JSON.stringify([lack.code, lack.detail ?? null, lack.code === 'signin' ? null : row.project.id])).map(rows => {
    const { row, lack } = rows[0]!
    return { ...base, ...aboutOf(row), why: 'missing' as const, count: rows.length, at: lack.since ?? group.startsAt, lack }
  })
}
export const forPerson = (groups: readonly GroupView[]): WaitingOfSchedule[] => groups.flatMap(ofList)
