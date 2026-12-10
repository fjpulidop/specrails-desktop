/**
 * One budget per piece of work (a lineage), not per attempt.
 *
 * A recipe bounds its own loops with counters it checks against limits
 * (`$vars.correctionAttempts < $vars.correctionLimit`). Each attempt of the
 * same work used to start those counters again, so a ticket could spend three
 * budgets in three attempts. Two things live here:
 *
 * - `recipeBudgets`: the budgets a frozen definition declares, read from its
 *   own nodes (the counter, the limit, the node that counts a round, the node
 *   that checks it and the end it takes when spent). Nothing is hard-coded to
 *   one recipe, so Implement, Intent → Spec and a custom loop are read alike.
 * - `readLineageBudget`: what every attempt of the lineage has spent so far,
 *   counted from the steps each attempt really ran (a fork's events hold only
 *   what the fork did), plus the rounds a person granted and the continuations
 *   Specrails made by itself. It is shown with the run and decides nothing.
 *
 * Carrying the budget across a fork needs no Core change, but it is not
 * automatic either: Core cuts a fork BEFORE the visit it starts from, so the
 * fork's own state holds the counters as they were then. Desktop never resets
 * them, and states them in the fork request as the run left them whenever the
 * cut predates their last update (see `run-continuation.ts`).
 */
import type { DbInstance } from '../../../db'
import type { LineageBudgetSnapshot } from '../../recovery/domain'
import { countInPlaceContinuations } from './continuation-intents'
import { readDefinitionRun } from './loop-runs-store'

export interface RecipeBudget {
  /** The run variable that counts rounds. */
  counter: string
  /** The run variable that holds the limit, and its value when the definition sets a number. */
  limitVar: string
  limit: number | null
  /** The condition that lets another round start (`counter < limit`); null when the recipe only tests it spent. */
  checkNode: string | null
  /** Assign nodes that count one round, with what each adds. */
  countNodes: Array<{ node: string; by: number }>
  /** Every condition that tests this budget (`counter < limit` or `counter >= limit`), in definition order. */
  checks: string[]
  /**
   * Failure ends the recipe takes when this budget is spent: the end a check leads to when it finds no
   * room, directly or through nodes that only route or record (never through another budget's check,
   * a question or a work step).
   */
  spentEnds: string[]
  /** The spent end the check itself leads to (its `false`); null when another budget's check or a work step decides the run is over. */
  checkSpentEnd: string | null
  /** The steps a counted round goes on to (the `next` of each count node): the work one round runs. */
  roundSteps: string[]
}

interface NodeShape { kind?: unknown; params?: { expr?: unknown; set?: unknown; increment?: unknown }; ends?: unknown }
const HAS_ROOM = /^\s*\$vars\.([A-Za-z_][A-Za-z0-9_]*)\s*<\s*\$vars\.([A-Za-z_][A-Za-z0-9_]*)\s*$/
const IS_SPENT = /^\s*\$vars\.([A-Za-z_][A-Za-z0-9_]*)\s*>=\s*\$vars\.([A-Za-z_][A-Za-z0-9_]*)\s*$/
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)

/** The budgets a definition declares, by counter name (a frozen definition keeps no node order). Pure. */
export function recipeBudgets(nodes: Readonly<Record<string, unknown>>): RecipeBudget[] {
  const node = (path: string): NodeShape | undefined => record(nodes[path]) ? nodes[path] as NodeShape : undefined
  const isEnd = (path: unknown): path is string => typeof path === 'string' && node(path)?.kind === 'end'
  const target = (path: string, outcome: string): unknown => record(node(path)?.ends) ? (node(path)!.ends as Record<string, unknown>)[outcome] : undefined
  const budgets = new Map<string, RecipeBudget>()
  const budget = (counter: string, limitVar: string): RecipeBudget => {
    const found = budgets.get(counter) ?? { counter, limitVar, limit: null, checkNode: null, countNodes: [], checks: [], spentEnds: [], checkSpentEnd: null, roundSteps: [] }
    budgets.set(counter, found)
    return found
  }
  const budgetExpr = (path: string): boolean => {
    const expr = node(path)?.kind === 'condition' ? node(path)?.params?.expr : undefined
    return typeof expr === 'string' && (HAS_ROOM.test(expr) || IS_SPENT.test(expr))
  }
  // The ends a spent check leads to. A recipe may route between the check and its end ("were the
  // checks green?", "may the person still be asked?"): those nodes decide nothing about the budget,
  // so the end behind them is still this budget's. Another budget's check is that budget's own.
  const endsBehind = (first: unknown): string[] => {
    const found: string[] = [], seen = new Set<string>(), queue = typeof first === 'string' ? [first] : []
    while (queue.length) {
      const path = queue.shift()!
      if (seen.has(path)) continue
      seen.add(path)
      if (isEnd(path)) { found.push(path); continue }
      const kind = node(path)?.kind
      if ((kind !== 'condition' && kind !== 'assign') || budgetExpr(path)) continue
      // An assign that counts a round starts one: nothing behind it is a spent end.
      if (kind === 'assign' && record(node(path)?.params?.increment) && Object.keys(node(path)!.params!.increment as object).length) continue
      const ends = node(path)?.ends
      if (record(ends)) for (const next of Object.values(ends)) if (typeof next === 'string') queue.push(next)
    }
    return found
  }
  for (const path of Object.keys(nodes)) {
    const shape = node(path)
    if (shape?.kind !== 'condition' || typeof shape.params?.expr !== 'string') continue
    const room = HAS_ROOM.exec(shape.params.expr), spent = room ? null : IS_SPENT.exec(shape.params.expr)
    if (room) {
      const entry = budget(room[1]!, room[2]!)
      const ends = endsBehind(target(path, 'false'))
      entry.checks.push(path)
      if (entry.checkNode === null) { entry.checkNode = path; entry.checkSpentEnd = ends[0] ?? null }
      for (const end of ends) if (!entry.spentEnds.includes(end)) entry.spentEnds.push(end)
    } else if (spent) {
      const ends = endsBehind(target(path, 'true'))
      if (ends.length) { const entry = budget(spent[1]!, spent[2]!); entry.checks.push(path); for (const end of ends) if (!entry.spentEnds.includes(end)) entry.spentEnds.push(end) }
    }
  }
  for (const path of Object.keys(nodes)) {
    const shape = node(path)
    if (shape?.kind !== 'assign') continue
    const increment = record(shape.params?.increment) ? shape.params!.increment as Record<string, unknown> : {}
    const set = record(shape.params?.set) ? shape.params!.set as Record<string, unknown> : {}
    for (const entry of budgets.values()) {
      const by = increment[entry.counter]
      if (typeof by === 'number' && Number.isSafeInteger(by) && by > 0) {
        entry.countNodes.push({ node: path, by })
        const next = target(path, 'next')
        if (typeof next === 'string' && !isEnd(next) && !entry.roundSteps.includes(next)) entry.roundSteps.push(next)
      }
      const limit = set[entry.limitVar]
      if (entry.limit === null && typeof limit === 'number' && Number.isSafeInteger(limit) && limit >= 0) entry.limit = limit
    }
  }
  // A counter nothing counts is not a budget of rounds.
  return [...budgets.values()].filter((entry) => entry.countNodes.length > 0).sort((a, b) => a.counter.localeCompare(b.counter))
}

/**
 * The budget whose spent end the run took, or null.
 *
 * One end can belong to several budgets (Intent → Spec ends at `changes-requested` from four
 * checks), so the end alone does not say which one ran out. `walked` is the path the run really
 * took (its steps in order, `walkedSteps`): the last budget check before the end is the one that
 * found no room, and the returned budget names THAT check (`checkNode`, `checkSpentEnd`). Without
 * a path the answer is given only when exactly one budget owns the end: a guess here would grant a
 * round of the wrong budget.
 */
export function spentBudgetAt(nodes: Readonly<Record<string, unknown>>, endNode: string | null | undefined, walked?: readonly string[] | null): RecipeBudget | null {
  if (!endNode) return null
  const owners = recipeBudgets(nodes).filter((entry) => entry.spentEnds.includes(endNode))
  if (!owners.length) return null
  const upTo = walked?.lastIndexOf(endNode) ?? -1
  const path = walked?.length ? (upTo >= 0 ? walked.slice(0, upTo) : walked) : []
  for (let index = path.length - 1; index >= 0; index -= 1) {
    const step = path[index]!
    const owner = owners.find((entry) => entry.checks.includes(step))
    // A `counter < limit` check that found no room is where one more round can be granted; a
    // `counter >= limit` test only reports the budget spent, so the budget stays as declared.
    if (owner) return HAS_ROOM.test(String((nodes[step] as NodeShape | undefined)?.params?.expr ?? '')) ? { ...owner, checkNode: step, checkSpentEnd: endNode } : owner
    // Routing, records and the person's own answer lie between a spent check and its end; a work
    // step does not: the path before it is another round.
    const kind = (nodes[step] as NodeShape | undefined)?.kind
    if (kind !== 'condition' && kind !== 'assign' && kind !== 'question') break
  }
  // With a path that shows no spent check before the end, the run reached it another way (a
  // person's "stop", an end several routes share): no budget is named.
  return !walked?.length && owners.length === 1 ? owners[0]! : null
}

/** The steps a run took, in order (its own `loop_step` events; a fork's hold only what the fork ran). */
export function walkedSteps(db: DbInstance, runId: string): string[] {
  try {
    const rows = db.prepare(`SELECT COALESCE(json_extract(payload,'$.nodePath'), json_extract(payload,'$.nodeId')) AS node
      FROM events WHERE job_id = ? AND event_type = 'loop_step' ORDER BY seq`).all(runId) as Array<{ node: unknown }>
    return rows.map((row) => row.node).filter((node): node is string => typeof node === 'string')
  } catch { return [] }
}

interface LineageRow { id: string; lineage_id: string | null; attempt_number: number | null }

/** The attempts of a run's lineage up to and including the run, oldest first. */
export function lineageRunIds(db: DbInstance, runId: string): string[] {
  const run = db.prepare('SELECT id, lineage_id, attempt_number FROM loop_runs WHERE id = ?').get(runId) as LineageRow | undefined
  if (!run) return []
  const lineage = run.lineage_id ?? run.id
  const rows = db.prepare('SELECT id, lineage_id, attempt_number FROM loop_runs WHERE lineage_id = ? OR id = ? ORDER BY COALESCE(attempt_number, 1), started_at, id LIMIT 200').all(lineage, run.id) as LineageRow[]
  const upTo = run.attempt_number
  const ids = rows.filter((row) => row.id === run.id || upTo === null || (row.attempt_number ?? 1) <= upTo).map((row) => row.id)
  return ids.includes(run.id) ? ids : [...ids, run.id]
}

function stepCounts(db: DbInstance, runId: string): Map<string, number> {
  const rows = db.prepare(`SELECT COALESCE(json_extract(payload,'$.nodePath'), json_extract(payload,'$.nodeId')) AS node, COUNT(*) AS count
      FROM events WHERE job_id = ? AND event_type = 'loop_step' GROUP BY node`).all(runId) as Array<{ node: unknown; count: number }>
  return new Map(rows.filter((row) => typeof row.node === 'string').map((row) => [row.node as string, Number(row.count)]))
}

/** Continuations Specrails made by itself in these runs: forks it started and steps it re-ran in place. */
export function automaticContinuationsOf(db: DbInstance, runIds: readonly string[]): number {
  if (!runIds.length) return 0
  const marks = runIds.map(() => '?').join(',')
  let forks = 0
  try {
    // A continuation belongs to the attempt it started (its target), so an earlier attempt never reads a later one's.
    forks = Number((db.prepare(`SELECT COUNT(DISTINCT run_id || '>' || source_run_id) AS count FROM run_continuations WHERE automatic = 1 AND run_id IN (${marks})`)
      .get(...runIds) as { count: number }).count)
  } catch { forks = 0 }
  return forks + countInPlaceContinuations(db, runIds)
}

/**
 * What the lineage of `runId` has spent so far. Null when the run is unknown or its definition
 * declares no budget. Read-only and best-effort: a run whose events or definition cannot be read
 * contributes nothing rather than failing the caller.
 */
export function readLineageBudget(db: DbInstance, runId: string): LineageBudgetSnapshot | null {
  const ids = lineageRunIds(db, runId)
  if (!ids.length) return null
  let nodes: Record<string, unknown> = {}
  try { nodes = (readDefinitionRun(db, runId)?.metadata.definition as { nodes?: Record<string, unknown> } | undefined)?.nodes ?? {} } catch { nodes = {} }
  const budgets = recipeBudgets(nodes)
  if (!budgets.length) return null
  const counts = ids.map((id) => { try { return stepCounts(db, id) } catch { return new Map<string, number>() } })
  const marks = ids.map(() => '?').join(',')
  const granted = (entry: RecipeBudget): number => {
    // A budget no end closes (the run goes on when it is spent) is never what a person's Continue grants.
    if (!entry.spentEnds.length) return 0
    // A person's Continue of a spent budget forks from the budget's own check with one more round, or,
    // when another node decides the run is over, from the step the round runs (cause `blocked`).
    try {
      if (entry.checkNode && entry.checkSpentEnd) {
        // Any of the budget's own `counter < limit` checks: a recipe may test one budget in two places.
        const checks = entry.checks.filter((path) => HAS_ROOM.test(String((nodes[path] as NodeShape | undefined)?.params?.expr ?? '')))
        const from = checks.length ? checks : [entry.checkNode]
        return Number((db.prepare(`SELECT COUNT(*) AS count FROM run_continuations WHERE automatic = 0 AND mode = 'fork' AND from_step IN (${from.map(() => '?').join(',')}) AND run_id IN (${marks})`)
          .get(...from, ...ids) as { count: number }).count)
      }
      if (!entry.roundSteps.length) return 0
      const steps = entry.roundSteps.map(() => '?').join(',')
      return Number((db.prepare(`SELECT COUNT(*) AS count FROM run_continuations WHERE automatic = 0 AND mode = 'fork' AND cause = 'blocked' AND from_step IN (${steps}) AND run_id IN (${marks})`)
        .get(...entry.roundSteps, ...ids) as { count: number }).count)
    } catch { return 0 }
  }
  return {
    attempts: ids.length,
    budgets: budgets.map((entry) => ({
      counter: entry.counter,
      spent: counts.reduce((total, steps) => total + entry.countNodes.reduce((sum, counted) => sum + (steps.get(counted.node) ?? 0) * counted.by, 0), 0),
      limit: entry.limit,
      granted: granted(entry),
    })),
    automaticContinuations: automaticContinuationsOf(db, ids),
  }
}
