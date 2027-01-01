import type { DbInstance } from '../../../db'
import { getDesktopSetting, setDesktopSetting } from '../../../desktop-db'
import { isOnTheList, type Schedule, type ScheduleGroup, type ScheduleItem } from '../domain/schedule'
import type { LastChosen, ScheduleStore } from '../ports'

const LAST_CHOSEN = 'schedule_last_v1'

/** Each column, with the name that it has here. */
const GROUPS = {
  id: 'id', starts_at: 'startsAt', ends_at: 'endsAt', time_zone: 'timeZone', spend_usd: 'spendUsd', keep_free: 'keepFree', plan_spent: 'planSpent', awake_from: 'awakeFrom', created_at: 'createdAt', created_by: 'createdBy',
  resumed_at: 'resumedAt', closed_at: 'closedAt', warned_at: 'warnedAt', told_at: 'toldAt',
} as const satisfies Record<string, keyof ScheduleGroup>
/** `spec_id` or `chain_id` is what it is; the last four are JSON. */
const ITEMS = {
  id: 'id', group_id: 'groupId', project_id: 'projectId', project_name: 'projectName', title: 'title', position: 'position', state: 'state', looked_at: 'lookedAt', tries: 'tries', next_try_at: 'nextTryAt', added_at: 'addedAt',
  launching_at: 'launchingAt', launched_at: 'launchedAt', held_at: 'heldAt', ended_at: 'endedAt', spec_id: 'spec', chain_id: 'chain', engine: 'engine', reason: 'reason', lacks: 'lacks', specs: 'specs',
} as const satisfies Record<string, keyof ScheduleItem | 'spec' | 'chain'>
type ItemRow = Omit<ScheduleItem, 'what' | 'engine' | 'reason' | 'lacks' | 'specs'> & { spec: number | null; chain: string | null; engine: string | null; reason: string | null; lacks: string; specs: string }

const readAll = (table: string, columns: Record<string, string>): string => `SELECT ${Object.entries(columns).map(([column, name]) => `${column} AS ${name}`).join(', ')} FROM ${table} ORDER BY rowid`
const writeOne = (table: string, columns: Record<string, string>): string =>
  `INSERT INTO ${table} (${Object.keys(columns).join(', ')}) VALUES (${Object.values(columns).map(name => `@${name}`).join(', ')}) ON CONFLICT (id) DO UPDATE SET ${Object.keys(columns).filter(column => column !== 'id').map(column => `${column} = excluded.${column}`).join(', ')}`

/** `plan_spent` is JSON. */
type GroupRow = Omit<ScheduleGroup, 'planSpent'> & { planSpent: string }

function itemOf({ spec, chain, engine, reason, lacks, specs, ...row }: ItemRow): ScheduleItem {
  return { ...row, what: spec === null ? { chain: chain! } : { spec }, engine: engine && JSON.parse(engine), reason: reason && JSON.parse(reason), lacks: JSON.parse(lacks), specs: JSON.parse(specs) }
}
function rowOf({ what, engine, reason, lacks, specs, ...item }: ScheduleItem): ItemRow {
  return { ...item, spec: 'spec' in what ? what.spec : null, chain: 'chain' in what ? what.chain : null, engine: engine && JSON.stringify(engine), reason: reason && JSON.stringify(reason), lacks: JSON.stringify(lacks), specs: JSON.stringify(specs) }
}

/** What is scheduled, for whoever has the database and not the service. */
export function readSchedule(db: DbInstance): Schedule {
  return { groups: (db.prepare(readAll('schedule_groups', GROUPS)).all() as GroupRow[]).map(({ planSpent, ...row }) => ({ ...row, planSpent: JSON.parse(planSpent) as ScheduleGroup['planSpent'] })), items: (db.prepare(readAll('schedule_items', ITEMS)).all() as ItemRow[]).map(itemOf) }
}

/** Only the server that has the data folder writes here, so what was read is good until it writes again. */
export function createScheduleStore(db: DbInstance): ScheduleStore {
  const group = db.prepare(writeOne('schedule_groups', GROUPS)), item = db.prepare(writeOne('schedule_items', ITEMS)), forget = db.prepare('DELETE FROM schedule_groups WHERE ends_at < ?')
  let known: Schedule | null = null
  const read = (): Schedule => known ??= readSchedule(db)
  const write = db.transaction(({ groups = [], items = [] }: Parameters<ScheduleStore['save']>[0]) => {
    for (const one of groups) group.run({ ...one, planSpent: JSON.stringify(one.planSpent) })
    // First the ones that leave their place: in the same step another may take it.
    for (const one of [...items].sort((a, b) => Number(isOnTheList(a)) - Number(isOnTheList(b)))) item.run(rowOf(one))
  })
  return {
    read,
    save(change) { write(change); known = null },
    forget(before) { if (read().groups.some(({ endsAt }) => endsAt < before)) { forget.run(before); known = null } },
    lastChosen() { const kept = getDesktopSetting(db, LAST_CHOSEN); return kept ? JSON.parse(kept) as LastChosen : null },
    keepLastChosen(last) { setDesktopSetting(db, LAST_CHOSEN, JSON.stringify(last)) },
  }
}
