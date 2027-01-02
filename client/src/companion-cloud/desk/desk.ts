/**
 * What this page knows of the person's projects, in the place of Desktop's disk, databases and API. The tools of the
 * server ask it through `stand-ins/`, and it answers from the documents that the copies hold. It changes nothing.
 */
import type { DbInstance } from '../../../../server/db'
import type { ProfileCopy } from '../copy'
import type { KnownComputer } from '../session'
import { createComputers } from './computers'
import { createFiles } from './files'
import { createMissions } from './missions'
import { createProjects, type Named } from './projects'
import { createRoutes, NotKnownHere, type Answer } from './routes'
import { createSpend } from './spend'

/** The one list of a project's missions that the server asks the database for itself (`missions/runtime/mobile-view.ts`). */
const MISSIONS_OF_PROJECT = /^SELECT id FROM agent_conversations WHERE pinned_project_id = \? AND deleted_at IS NULL AND archived_at IS NULL ORDER BY updated_at DESC, id DESC LIMIT \?$/

/** What each list and each row of the schedule is read with (`schedule/adapters/store.ts`). */
const OF_SCHEDULE = /^SELECT [^;]* FROM schedule_(?:groups|items)\b/

export function createDesk({ now = Date.now }: { now?: () => number } = {}) {
  let account = ''
  const files = createFiles(), projects = createProjects(files, now), computers = createComputers(projects, now), missions = createMissions(projects, computers, now), spend = createSpend(projects, computers, now)
  const routes = createRoutes({ projects, computers, missions, spend, account: () => account, now })
  /** By call, what it asked for and is not known here (whoever asked may have gone on without it), and what it was only told in part. */
  const calls = new Map<number, { unknown: Set<string>; partial: Set<string>; on?: string }>()
  let last = 0
  spend.bind()

  return {
    files, projects, missions, computers, chainOf: routes.chainOf, startRefusal: routes.startRefusal,
    put(profiles: ReadonlyArray<{ profile: Named; copy: ProfileCopy }>, changed: ReadonlySet<string>, name: string, known: readonly KnownComputer[]): void {
      account = name; computers.put(known, profiles.flatMap(({ copy }) => copy.documents())); projects.put(profiles, changed, computers.enginesIn)
    },
    /** `on`: the computer that is asked about, for what is of one of them. Runs a call of a tool with an address of its own for the app's API: several may be going on at once. */
    async during<Value>(work: (address: number, db: DbInstance) => Promise<Value>, on?: string): Promise<{ value: Value; unknown: string[]; partial: string[] }> {
      const address = ++last, unknown = new Set<string>(), partial = new Set<string>()
      calls.set(address, { unknown, partial, ...(on ? { on } : {}) })
      const db = {
        prepare: (sql: string) => {
          const missed = (): never => { unknown.add('the database'); throw new NotKnownHere('the database') }
          // What has an hour is of one computer, which is asked for it (`specrails_specs(schedule)`): of the copy, nothing has.
          if (OF_SCHEDULE.test(sql)) return { all: () => [], get: () => undefined, run: missed }
          return { all: (project: string, limit: number) => MISSIONS_OF_PROJECT.test(sql.trim()) ? missions.ofProject(project).slice(0, limit).map(({ id }) => ({ id })) : missed(), get: missed, run: missed }
        },
      } as unknown as DbInstance
      try { return { value: await work(address, db), unknown: [...unknown], partial: [...partial] } } finally { calls.delete(address) }
    },
    /** One request of the server to the app's API. */
    async api(address: number, method: string, path: string): Promise<Answer & { ok: boolean }> {
      try {
        const { status, body } = await routes.answer(method, path, calls.get(address)?.on), unread = (body as { unread?: unknown } | null)?.unread
        if (unread) calls.get(address)?.partial.add(`${unread} missions were not searched`)
        // As it would come through the network: nobody changes what the documents hold.
        return { ok: status < 400, status, body: JSON.parse(JSON.stringify(body)) as unknown }
      } catch (error) {
        const what = path.split('?')[0]!
        // What fails is not known either: it must not pass for something that is not there.
        if (!(error instanceof NotKnownHere)) console.error('[cloud] what a tool asked for failed:', what, error)
        calls.get(address)?.unknown.add(what)
        return { ok: false, status: 501, body: { error: 'not_available' } }
      }
    },
  }
}
export type Desk = ReturnType<typeof createDesk>

let desk: Desk | null = null
/** The server's modules ask for what they need by themselves: there is one of these in a page. */
export const bindDesk = (one: Desk | null): void => { desk = one }
export function theDesk(): Desk { if (!desk) throw new Error('nothing has been read yet'); return desk }
