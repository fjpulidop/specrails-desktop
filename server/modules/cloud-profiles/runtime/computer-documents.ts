/**
 * What each computer says of itself in every profile, for whoever shows it to the person: its version, from whom it accepts orders,
 * which projects of the profile it has open and how the notices that it sends to each phone go. Nobody is let do anything because of
 * it: each computer decides that by itself.
 */
import { compareVersions, isValidVersion } from '../../../semver-lite'
import type { Json, PhoneNotices } from '../domain/contract'
import { plansSaid, type PlansSaid } from '../domain/plans'
import { noticesSaid } from '../domain/shapes'
import type { CloudStore } from './store'

export interface ComputerSays {
  /** The version of Specrails. */
  app: string
  /** The computers and phones it accepts orders from, by their id. */
  accepts: string[]
  /** By their id in the cloud. */
  projects: string[]
  /** Of each phone whose letters were compared there, by its id. Absent: that Specrails sends no notices. */
  notices?: Record<string, PhoneNotices>
  /** It gives the pictures of its missions, and takes the ones of a message. Absent: that Specrails does not. */
  pictures?: true
  /** It does what a phone does when it is connected to it directly. Absent: that Specrails only does what is on the list of orders. */
  calls?: true
  /** A phone can have a direct line with it. Absent: that Specrails only looks at the mailbox. */
  live?: true
  /** The agents that can work on it, in any project. Absent: it has not looked yet, or that Specrails does not say it. */
  engines?: string[]
  /** What is left of the plans that its agents run on. Absent: it has not read them, or that Specrails does not say it. */
  plans?: PlansSaid
}
export interface ComputerDocumentsDeps {
  store: CloudStore
  here(): string | null
  /** This computer, also under the identity it had before signing in again. */
  isOurs(id: string): boolean
  version(): string
  accepts(): string[]
  /** The cloud of today does not carry orders: until it does, nothing is said. */
  isWanted(): boolean
  isLeaving(): boolean
  /** Of each phone whose letters were compared here, how the notices that this computer sends it go. */
  notices(): Record<string, PhoneNotices>
  /** The agents that can work here. Null: it has not been looked at yet since the app began. */
  engines?(): string[] | null
  /** What is left of its plans. `before`: what it said last. */
  plans?(before: PlansSaid | undefined): PlansSaid | undefined
}
/** The first Specrails that goes on when the keys change. No earlier one says which it is. */
const KEYS_CHANGE_SINCE = '4.2.0'
const nameOf = (id: string): string => `computer/${id}`
const enginesSaid = (engines: unknown): string[] | undefined => Array.isArray(engines) ? engines.filter((id): id is string => typeof id === 'string' && /^[a-z][a-z0-9-]{0,39}$/.test(id)).slice(0, 20) : undefined
export const isComputerDocument = (name: string): boolean => name.startsWith('computer/')

/** What it said last, in whichever profile, and what it has open in all of them. */
export function lastSaid(said: ReadonlyArray<ComputerSays & { at: number }>): ComputerSays | null {
  const [last] = [...said].sort((a, b) => b.at - a.at), notices = noticesSaid(last?.notices), plans = plansSaid(last?.plans), engines = enginesSaid(last?.engines)
  return last ? { app: last.app, accepts: last.accepts, projects: said.flatMap(({ projects }) => projects), ...(notices && { notices }), ...(last.pictures === true && { pictures: true as const }), ...(last.calls === true && { calls: true as const }), ...(last.live === true && { live: true as const }), ...(engines && { engines }), ...(plans && { plans }) } : null
}

export type ComputerDocuments = ReturnType<typeof createComputerDocuments>
export function createComputerDocuments({ store, here, isOurs, version, accepts, isWanted, isLeaving, notices, engines, plans }: ComputerDocumentsDeps) {
  const says = (profileId: string, agents: string[] | undefined, own: PlansSaid | undefined): ComputerSays => ({ app: version(), accepts: [...accepts()].sort(), projects: store.projects().flatMap(({ id, profileId: profile, projectId }) => profile === profileId && projectId ? [id] : []).sort(), notices: notices(), pictures: true, calls: true, live: true, ...(agents && { engines: agents }), ...(own && { plans: own }) })
  const of = (id: string): ComputerSays | null => lastSaid(store.profiles().flatMap(profile => { const document = store.document(profile.id, nameOf(id)); return document?.content ? [{ at: document.changedAt, ...document.content as unknown as ComputerSays }] : [] }))
  /** Null: it has never said it, as one that has a Specrails from before this. */
  const versionOf = (id: string): string | null => of(id)?.app ?? null
  return {
    /** What this computer writes in a profile: of itself, and that who it was before is no more. */
    own(profileId: string): Array<{ name: string; content: Json }> {
      const id = here(), leaving = isLeaving()
      if (!id || !isWanted()) return []
      const before = of(id)
      const over = store.documents(profileId, 'computer/').filter(({ name, content }) => content !== null && isOurs(name.slice('computer/'.length)) && (leaving || name !== nameOf(id)))
      return [...(leaving ? [] : [{ name: nameOf(id), content: says(profileId, enginesSaid(engines?.()) ?? before?.engines, plans?.(before?.plans)) as unknown as Json }]), ...over.map(({ name }) => ({ name, content: null }))]
    },
    of,
    versionOf,
    /** Whether it would go on if the keys changed. Not when it has said nothing, or nothing that is a version: the person is told of one too many, never of one too few. */
    followsKeys: (id: string): boolean => { const app = versionOf(id); return typeof app === 'string' && isValidVersion(app) && compareVersions(app, KEYS_CHANGE_SINCE) >= 0 },
  }
}
