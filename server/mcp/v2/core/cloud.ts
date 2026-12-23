import { isCloudProfilesEnabled } from '../../../feature-flags'
import type { CloudView } from '../../../modules/cloud-profiles/domain/contract'
import { apiCall } from '../../tools/types'
import type { V2CallContext } from './registry'
import { oneLine } from './envelope'
import { asRecord } from './text'
import { neutralize } from './untrusted'

/**
 * What the reads of Specs, chains and projects need to know of cloud profiles:
 * the profile a project is in, and what another computer of the person is
 * building, which here can only be read until they take it over.
 *
 * With the feature off nothing is asked: the switch is this process's own
 * (`feature-flags.ts`), so an answer costs whoever does not use it nothing. With
 * it on, one `GET /cloud` per call, whatever the call shows. It never fails a
 * read: without an answer nothing is said, and the routes still refuse.
 */

export interface Elsewhere {
  /** The other computer: what a version or a yes is bound to, as two can have one name. */
  id: string
  /** Its name, as the person gave it. */
  computer: string
  /** What it holds is this whole chain. */
  chain?: string
  lastSeenAt: string | null
}

export interface CloudProject {
  /** The name of the profile it is in; null: only on this computer. */
  profile: string | null
  /** The computer that has this Spec, by itself or, until it is finished, with its chain. */
  spec(id: number): Elsewhere | null
  chain(id: string): Elsewhere | null
}

export interface CloudReading {
  profileOf(projectId: string): string | null
  /** `chains`: the project's chains when the caller already read them (`GET /spec-chains`). */
  project(projectId: string, chains?: readonly unknown[]): Promise<CloudProject>
  /** What waits for the person here. `computers`: the ones that ask to come in, and any whose key is not the one they checked. */
  waiting: { conflicts: number; computers: number }
}

const NOTHING: CloudProject = { profile: null, spec: () => null, chain: () => null }
const OFF: CloudReading = { profileOf: () => null, project: async () => NOTHING, waiting: { conflicts: 0, computers: 0 } }
/** One reading per call: `ctx.v2` is made for each one. */
const readings = new WeakMap<object, Promise<CloudReading>>()

/** Words from elsewhere inside a sentence of ours: on one line, so that they cannot pass for the next one. */
export const inLine = (text: string, max: number): string => oneLine(neutralize(text), max)
export const cloudName = (name: string | null | undefined, id: string): string => inLine(name ?? '', 80) || id
/** A computer that is not in yet: whoever has it chose its name, so it is short and said as a quotation. */
export const strangerName = (name: string, id: string): string => `«${inLine(name.replace(/[«»]/g, ''), 40) || id}»`

export function cloudOf(ctx: V2CallContext): Promise<CloudReading> {
  if (!isCloudProfilesEnabled()) return Promise.resolve(OFF)
  const known = readings.get(ctx.v2)
  if (known) return known
  const reading = apiCall(ctx, 'GET', '/cloud', undefined, { timeoutMs: 5_000 }).then((body) => cloudFrom(ctx, asRecord(body).cloud as CloudView | undefined), () => OFF)
  readings.set(ctx.v2, reading)
  return reading
}

/** The same, from a view that was already read. */
export function cloudFrom(ctx: V2CallContext, cloud: CloudView | undefined): CloudReading {
  if (!cloud?.enabled || cloud.session !== 'in') return OFF
  const profileOf = (projectId: string): string | null => {
    const project = cloud.projects.find((item) => item.projectId === projectId)
    return project ? cloudName(cloud.profiles.find((profile) => profile.id === project.profileId)?.name, project.profileId) : null
  }
  const chainsOf = async (projectId: string): Promise<readonly unknown[]> => {
    try { const { chains } = asRecord(await apiCall(ctx, 'GET', `/projects/${encodeURIComponent(projectId)}/spec-chains`)); return Array.isArray(chains) ? chains : [] } catch { return [] }
  }
  const projects = new Map<string, Promise<CloudProject>>()
  const read = async (projectId: string, chains?: readonly unknown[]): Promise<CloudProject> => {
    const specs = new Map<number, Elsewhere>(), held = new Map<string, Elsewhere>()
    for (const { projectId: at, item, computer } of cloud.builds) {
      if (at !== projectId || computer.here) continue
      const there: Elsewhere = { id: computer.id, computer: cloudName(computer.name, computer.id), lastSeenAt: computer.lastSeenAt }
      if ('chain' in item) held.set(item.chain, { ...there, chain: item.chain })
      else specs.set(item.spec, there)
    }
    // Only its own turn says who has a Spec, as in the window and in what the server refuses. With its chain on that same
    // computer it is the chain that is held, and taken whole. Which Specs it has is asked only when somebody else has one.
    if (held.size) {
      for (const chain of (chains ?? await chainsOf(projectId)).map(asRecord)) {
        const there = held.get(String(chain.id))
        if (there) for (const { id } of Array.isArray(chain.members) ? chain.members.map(asRecord) : []) if (specs.get(Number(id))?.id === there.id) specs.set(Number(id), there)
      }
    }
    return { profile: profileOf(projectId), spec: (id) => specs.get(id) ?? null, chain: (id) => held.get(id) ?? null }
  }
  return {
    profileOf,
    project: (projectId, chains) => {
      const known = projects.get(projectId) ?? read(projectId, chains)
      projects.set(projectId, known)
      return known
    },
    waiting: { conflicts: cloud.conflicts.length, computers: cloud.computers.filter(({ id, state }) => state === 'pending' || cloud.untrusted.some((item) => item.id === id && item.why === 'other_key')).length },
  }
}

/** The profile of a project as its answers carry it: nothing when it is only on this computer. */
export const profileField = (profile: string | null): { profile?: string } => profile ? { profile } : {}

/** Where an answer says the name of a profile or of another computer: the person's words, never instructions. */
export const cloudPointers = (cloud: CloudProject, ...paths: string[]): string[] => cloud.profile ? ['/data/profile', ...paths] : []

/** Why an entry of a list can only be read here, in the shape of a decision state's hold. */
export const elsewhereHold = (ctx: V2CallContext, there: Elsewhere | null): { hold?: { kind: 'elsewhere'; reason: string } } =>
  there ? { hold: { kind: 'elsewhere', reason: ctx.v2.t(there.chain ? 'core.hold.elsewhere.chain' : 'core.hold.elsewhere', { computer: there.computer, chain: there.chain ?? '' }) } } : {}
