/**
 * Which commands of a project may run on this computer: its checks, what prepares a checkout and the proofs of its Specs.
 *
 * What is written here is accepted with it, and so is all that was here before anybody asked. What another computer or a
 * phone writes waits until the person accepts it here: meanwhile the checks in use (`agent-runtime.json`) go on being the
 * last ones accepted, and the ones that wait are what the person sees and edits, and what the other computers are told.
 * The accepted ones are kept in the database of the project and never leave this computer.
 */
import { randomUUID } from 'crypto'
import { isDeepStrictEqual } from 'util'
import type { DbInstance } from '../../../db/types'
import { AgentRuntimeConfigError, loadProjectChecks, saveProjectChecks, validateProjectChecks, type ProjectChecks } from '../../agent-runtime/runtime/agent-runtime-settings'
import { listSpecRecords } from '../../specs/runtime/spec-record-store'
import { commandHash, proofCommandsOf, type RunnableCommand } from '../domain/command-hash'

/** In `queue_state`. */
const SINCE_KEY = 'commands.accepted_since'
export const WAITING_CHECKS_KEY = 'commands.waiting_checks'
export const CHECK_LISTS = ['verification', 'setup'] as const
export type CheckList = (typeof CHECK_LISTS)[number]
type Check = ProjectChecks['verification'][number]

/** Who wrote the checks that wait. `computer`: its name, or '' when it is not known. */
export type ChecksFrom = { computer: string } | { phone: true }
export interface WaitingChecks {
  /** Another one each time the list changes: whoever accepts it accepts the one they saw. */
  id: string
  at: string
  from: ChecksFrom
  checks: ProjectChecks
  /** By the hash of a command as it is here, the one it had when it came: its paths are said in another way on each computer. */
  came: Record<string, string>
}
/** One of them that is not accepted yet. `hash`: as it came. */
export interface WaitingCheck { list: CheckList; hash: string; check: Check }

const checksOf = (checks: ProjectChecks): Check[] => CHECK_LISTS.flatMap(list => checks[list] ?? [])
const inFull = ({ verification, setup = [] }: ProjectChecks): Required<ProjectChecks> => ({ verification, setup })
/** Its hash here. A phone can write the value of a variable, which changes what a command does as much as an argument: of those, the values count too. */
const hashOf = (check: Check, from: ChecksFrom | undefined): string => commandHash(from && 'phone' in from && check.env ? { ...check, env: Object.entries(check.env).map(([name, value]) => `${name}=${value}`) } : check)

/** The variables of one that waits, as they are shown: the values a phone wrote came with it, and the others are of this computer and are not told. */
export const variablesShown = (env: Readonly<Record<string, string>>, from: ChecksFrom | undefined): string[] => Object.entries(env).map(([name, value]) => from && 'phone' in from ? `${name}=${value}` : name)

export interface ProjectCommandsDeps { db: DbInstance; project: () => { slug: string; path: string }; projectHome: string }
export type ProjectCommands = ReturnType<typeof createProjectCommands>
export function createProjectCommands({ db, project, projectHome }: ProjectCommandsDeps) {
  const read = (key: string): string | undefined => (db.prepare('SELECT value FROM queue_state WHERE key = ?').get(key) as { value: string } | undefined)?.value
  const write = (key: string, value: string): void => { db.prepare('INSERT OR REPLACE INTO queue_state (key, value) VALUES (?, ?)').run(key, value) }
  const add = (hashes: Iterable<string>): void => { const insert = db.prepare('INSERT OR IGNORE INTO accepted_commands (hash, accepted_at) VALUES (?, ?)'), at = new Date().toISOString(); for (const hash of hashes) insert.run(hash, at) }

  /** The checks in use. Throws when their file cannot be read. */
  const inUse = (): ProjectChecks => loadProjectChecks(project())
  /** A file nobody can read has none: they are accepted, and saved, again. */
  const inUseOrNone = (): ProjectChecks => { try { return inUse() } catch (error) { if (error instanceof AgentRuntimeConfigError) return { verification: [] }; throw error } }

  let isKnown = false
  /** All that is here the first time anybody asks was used here before: it stays accepted. Asked before anything enters from elsewhere. */
  function ready(): void {
    if (isKnown) return
    if (read(SINCE_KEY) === undefined) db.transaction(() => {
      add([...checksOf(inUseOrNone()), ...listSpecRecords(projectHome).flatMap(proofCommandsOf)].map(commandHash))
      write(SINCE_KEY, new Date().toISOString())
    })()
    isKnown = true
    // Closed between writing the ones that were accepted and forgetting that they waited, they would wait with nothing in them to accept.
    useWaiting()
  }
  const has = (hash: string): boolean => db.prepare('SELECT 1 FROM accepted_commands WHERE hash = ?').get(hash) !== undefined
  const isAccepted = (command: RunnableCommand): boolean => { ready(); return has(commandHash(command)) }

  function waiting(): WaitingChecks | undefined {
    const value = read(WAITING_CHECKS_KEY)
    return value === undefined ? undefined : JSON.parse(value) as WaitingChecks
  }
  const keep = (next: WaitingChecks | undefined): void => { if (next) write(WAITING_CHECKS_KEY, JSON.stringify(next)); else db.prepare('DELETE FROM queue_state WHERE key = ?').run(WAITING_CHECKS_KEY) }
  /** Those of a list that may not run yet. One that is in use may, also when the person wrote it in the file by hand. */
  function notAccepted({ checks, came, from }: Pick<WaitingChecks, 'checks' | 'came'> & { from?: ChecksFrom }, using: ProjectChecks): WaitingCheck[] {
    const used = new Set(checksOf(using).map(check => hashOf(check, from)))
    return CHECK_LISTS.flatMap(list => (checks[list] ?? []).flatMap(check => {
      const hash = hashOf(check, from), original = came[hash] ?? hash
      return used.has(hash) || has(hash) || has(original) ? [] : [{ list, hash: original, check }]
    }))
  }
  /** Those that wait become the ones in use once there is nothing in them to accept. */
  function useWaiting(): boolean {
    const before = waiting()
    if (!before || notAccepted(before, inUseOrNone()).length) return false
    saveProjectChecks(project(), before.checks)
    keep(undefined)
    return true
  }

  return {
    ready, isAccepted, inUse,
    waiting(): WaitingChecks | undefined { ready(); return waiting() },
    /** What the person sees and edits, and what the other computers are told. */
    published(): ProjectChecks { ready(); return waiting()?.checks ?? inUse() },
    /** Written, or seen and accepted, on this computer. True: the checks in use are others now. */
    accept(hashes: Iterable<string>): boolean { ready(); return db.transaction(() => { add(hashes); return useWaiting() })() },
    /** What of the checks waits for the person. */
    waitingChecks(): WaitingCheck[] { ready(); const before = waiting(); return before ? notAccepted(before, inUseOrNone()) : [] },
    /** The person accepts the list they were shown. False: it is another one now, or there is none. */
    acceptWaiting(id: string): boolean {
      ready()
      const before = waiting()
      if (before?.id !== id) return false
      return db.transaction(() => { add(checksOf(before.checks).flatMap(check => [commandHash(check), hashOf(check, before.from)])); return useWaiting() })()
    },
    /**
     * A change of the person on this computer: what they write (`written`) is accepted with it, and what else was waiting
     * goes on waiting, with the change in it too.
     */
    change(edit: (checks: ProjectChecks) => ProjectChecks, written: (checks: ProjectChecks) => readonly Check[]): ProjectChecks {
      ready()
      const before = waiting(), next = validateProjectChecks(edit(before?.checks ?? inUseOrNone()))
      return db.transaction(() => {
        add(written(next).flatMap(check => [commandHash(check), hashOf(check, before?.from)]))
        if (before && notAccepted({ ...before, checks: next }, inUseOrNone()).length) { saveProjectChecks(project(), edit(inUseOrNone())); keep({ ...before, id: randomUUID(), checks: next }) }
        else { saveProjectChecks(project(), next); keep(undefined) }
        return next
      })()
    },
    /**
     * A list that was written somewhere else. It is used at once when there is nothing in it to accept, and waits otherwise.
     * True: what is in use, or what waits, is not what it was.
     */
    offer(input: ProjectChecks, from: ChecksFrom | undefined, came: Record<string, string> = {}): boolean {
      ready()
      const checks = validateProjectChecks(input), before = waiting(), using = inUse(), isSame = (other: ProjectChecks): boolean => isDeepStrictEqual(inFull(checks), inFull(other))
      if (isSame(using)) { keep(undefined); return before !== undefined }
      if (!notAccepted({ checks, came, from }, using).length) { saveProjectChecks(project(), checks); keep(undefined); return true }
      if (before && isSame(before.checks)) return false
      keep({ id: randomUUID(), at: new Date().toISOString(), from: from ?? before?.from ?? { computer: '' }, checks, came })
      return true
    },
  }
}
