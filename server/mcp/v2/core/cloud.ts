import { isCloudProfilesEnabled } from '../../../feature-flags'
import { GONE_AFTER_MS, type CloudView } from '../../../modules/cloud-profiles/domain/contract'
import type { SpecProgress } from '../../../modules/specs/domain/spec-progress'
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
  /** Nobody knows its name any more: “another computer” is there instead. */
  nameless?: true
  /** What it holds is this whole chain. */
  chain?: string
  lastSeenAt: string | null
  /** It has not been seen for a while: nothing of what it said last is told as what it does now. In a sentence, when. */
  gone?: string
  /** It is not in the account any more: nobody builds it or answers for it there. */
  left?: true
  /** How a Spec goes there. */
  progress?: SpecProgress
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
export const strangerName = (name: string, id: string): string => `«${quotedName(name, id)}»`
/** What goes between the quotation marks of a sentence that has its own: it cannot close them. */
export const quotedName = (name: string, id: string): string => inLine(name.replace(/[«»“”„"「」]/g, ''), 40) || id

/** A phone paired directly with this computer, with when it was last here: every phone's browser gives the same name. */
export interface PairedPhone { id: string; name: string; seenAt: string | null }
export function pairedPhone(row: Record<string, unknown>): PairedPhone {
  // The database's own times: UTC, without saying so.
  const at = [row.lastSeenAt, row.createdAt].find((time): time is string => typeof time === 'string' && time !== '')
  return { id: String(row.id), name: typeof row.name === 'string' ? row.name : '', seenAt: at ? at.replace(/^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d)$/, '$1T$2Z') : null }
}
export const pairedName = (ctx: V2CallContext, { id, name, seenAt }: PairedPhone): string => {
  const phone = strangerName(name, id)
  return seenAt ? ctx.v2.t('cloud.effect.paired_seen', { phone, at: minute(seenAt)! }) : phone
}

export const minute = (iso: string | null): string | null => iso ? iso.replace(/:\d\d(\.\d+)?Z$/, 'Z') : null
const rounded = (usd: number): number => Math.round(usd * 100) / 100
/** The step of its plan an agent is on, in a few words: `3/7 Put the total in the cart`. */
export const stepLine = (step: SpecProgress['step']): { step?: string } => step ? { step: `${step.number}/${step.of} ${inLine(step.text, 80)}` } : {}
/** How a build goes on another computer, in the few words of a list: its step, what all the computers have worked and spent in it, and why it waits. */
export function progressLine({ progress, gone }: Pick<Elsewhere, 'progress' | 'gone'>, now = Date.now()): Record<string, unknown> {
  if (!progress) return {}
  const { workedMs, spentUsd, workingSince, held, why, delivering, limitSpent, step } = progress, waits = why ?? held ?? (limitSpent ? 'limit' : undefined)
  return {
    ...(gone ? {} : { ...(delivering ? { delivering } : workingSince ? { working: true } : waits ? { waits } : {}), ...stepLine(step) }),
    workedMin: Math.round((workedMs + (workingSince && !gone ? Math.max(0, now - Date.parse(workingSince)) : 0)) / 60_000), ...(spentUsd === null ? {} : { spentUsd: rounded(spentUsd) }),
  }
}

export function cloudOf(ctx: V2CallContext): Promise<CloudReading> {
  if (!isCloudProfilesEnabled()) return Promise.resolve(OFF)
  const known = readings.get(ctx.v2)
  if (known) return known
  const reading = apiCall(ctx, 'GET', '/cloud', undefined, { timeoutMs: 5_000 }).then((body) => cloudFrom(ctx, asRecord(body).cloud as CloudView | undefined), () => OFF)
  readings.set(ctx.v2, reading)
  return reading
}

/** When a computer that has not been seen for a while was: nothing for one that is there. */
export const goneSince = (ctx: V2CallContext, lastSeenAt: string | null): { gone?: string } =>
  lastSeenAt && Date.now() - Date.parse(lastSeenAt) > GONE_AFTER_MS ? { gone: ctx.v2.t('cloud.effect.last_seen', { at: minute(lastSeenAt)! }) } : {}

/** The same, from a view that was already read. */
export function cloudFrom(ctx: V2CallContext, cloud: CloudView | undefined): CloudReading {
  if (!cloud?.enabled) return OFF
  // Without the account nothing of it is known, and what two computers changed at once still waits for the person.
  if (cloud.session !== 'in') return { ...OFF, waiting: { ...OFF.waiting, conflicts: cloud.conflicts.length } }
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
    for (const { projectId: at, item, computer, progress } of cloud.builds) {
      if (at !== projectId || computer.here) continue
      const name = inLine(computer.name, 80)
      const there: Elsewhere = { id: computer.id, computer: name || ctx.v2.t('core.refused.another_computer'), ...(name ? {} : { nameless: true as const }), lastSeenAt: computer.lastSeenAt, ...goneSince(ctx, computer.lastSeenAt), ...(cloud.left.includes(computer.id) ? { left: true as const } : {}), ...(progress ? { progress } : {}) }
      if ('chain' in item) held.set(item.chain, { ...there, chain: item.chain })
      else specs.set(item.spec, there)
    }
    // Only its own turn says who has a Spec, as in the window and in what the server refuses. With its chain on that same
    // computer it is the chain that is held, and taken whole. Which Specs it has is asked only when somebody else has one.
    if (held.size) {
      for (const chain of (chains ?? await chainsOf(projectId)).map(asRecord)) {
        const there = held.get(String(chain.id))
        if (there) for (const { id } of Array.isArray(chain.members) ? chain.members.map(asRecord) : []) { const own = specs.get(Number(id)); if (own?.id === there.id) specs.set(Number(id), { ...own, ...there }) }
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

/** Which words say that another computer has it: that it builds it, or that it had it and is not one of the person's any more. */
export const holdKey = ({ chain, left, nameless }: Pick<Elsewhere, 'chain' | 'left' | 'nameless'>): string =>
  left ? `core.hold.elsewhere.left${nameless ? '_nameless' : ''}${chain ? '_chain' : ''}` : chain ? 'core.hold.elsewhere.chain' : 'core.hold.elsewhere'
/** The words of the hold of what another computer has. */
export const holdParams = (there: Elsewhere): { computer: string; chain: string; seen: string } => ({ computer: there.computer, chain: there.chain ?? '', seen: there.gone ?? '' })

/** Why an entry of a list can only be read here, in the shape of a decision state's hold. */
export const elsewhereHold = (ctx: V2CallContext, there: Elsewhere | null): { hold?: { kind: 'elsewhere'; reason: string } } =>
  there ? { hold: { kind: 'elsewhere', reason: ctx.v2.t(holdKey(there), holdParams(there)) } } : {}
