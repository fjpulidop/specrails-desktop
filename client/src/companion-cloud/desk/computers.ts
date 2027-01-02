/**
 * The computers of the person, and what each one has: the Specs that it builds, the chains that it moves, the missions
 * that are on it. A phone has none of it, so whatever somebody has is always somebody else's.
 */
import { AT_IT_MS, GONE_AFTER_MS, lastWriter, type BuildView, type CloudView } from '../../../../server/modules/cloud-profiles/domain/contract'
import type { Buildable, SpecOwnership, ToldOfSpec } from '../../../../server/modules/specs/domain/spec-ownership'
import { progressOn, readProgress, totalProgress, whatItDid, type SpecAsks } from '../../../../server/modules/specs/domain/spec-progress'
import type { SpecRecord } from '../../../../server/modules/specs/domain/spec-record'
import { lastSaid, type ComputerSays } from '../../../../server/modules/cloud-profiles/runtime/computer-documents'
import type { MissionElsewhere } from '../../../../server/modules/agents/runtime/mission-home'
import type { Held } from '../copy'
import type { KnownComputer } from '../session'
import type { DeskProject, Projects } from './projects'

const NOBODY = { claim: async () => { throw new Error('a phone builds nothing') }, confirm: async () => { throw new Error('a phone builds nothing') }, publish: () => undefined }

export function createComputers(projects: Projects, now: () => number = Date.now) {
  let known = new Map<string, KnownComputer>(), says = new Map<string, ComputerSays | null>()

  /** It is not in the account any more. */
  const hasLeft = (id: string): boolean => !known.has(id)
  const isGone = (id: string): boolean => { const computer = known.get(id); return !computer || now() - Date.parse(computer.lastSeenAt) > GONE_AFTER_MS }
  const nameOf = (id: string): string => known.get(id)?.name ?? ''
  /** Of one that left, nobody says the name any more. */
  const called = (id: string): string => nameOf(id) || 'Another computer'
  /** The agents that can work on one. An earlier Specrails does not say it: they are then the ones whose plans it has read. */
  const enginesOf = (id: string): string[] => { const said = says.get(id); return said?.engines ?? said?.plans?.providers.map(({ providerId }) => providerId) ?? [] }
  function holderOf(project: DeskProject, item: Buildable): string | null {
    const paper = 'chain' in item ? project.chains.get(item.chain) : project.specs.get(item.spec)
    return paper ? project.copy.turnOf(paper.held.id) : null
  }
  /** What each computer that worked on a Spec says of it (`cloud-profiles/runtime/turns.ts` tells the same). */
  function told(project: DeskProject, spec: number): ToldOfSpec {
    const holder = holderOf(project, { spec }), parts = Object.entries(readProgress(project.specs.get(spec)?.content.progress))
    const there = parts.find(([computer]) => computer === holder)?.[1] ?? null, others = parts.filter(([computer]) => computer !== holder).map(([, part]) => part), gone = !!holder && isGone(holder)
    return { ...(holder ? { there: there && gone ? whatItDid(there) : there } : {}), ...(gone ? { gone } : {}), ...(others.length ? { others: totalProgress(others) } : {}) }
  }
  /** The same as there (`isAtIt`). Whoever wrote it is a computer: a phone writes nothing. */
  function isAtIt(project: DeskProject, spec: number): boolean {
    const held = project.specs.get(spec)?.held, writer = held && lastWriter(held.writes)
    return !!writer && !isGone(writer) && now() - held.changedAt < AT_IT_MS
  }

  return {
    /** `documents`: what there is in every profile. */
    put(computers: readonly KnownComputer[], documents: readonly Held[]): void {
      known = new Map(computers.map(computer => [computer.id, computer]))
      says = new Map(computers.map(({ id }) => [id, lastSaid(documents.flatMap(({ name, content, changedAt }) => name === `computer/${id}` ? [{ at: changedAt, ...content as unknown as ComputerSays }] : []))]))
    },
    nameOf, hasLeft, isGone, holderOf,
    seenAt: (id: string): number => Date.parse(known.get(id)?.lastSeenAt ?? '') || 0,
    /** Of the ones that say how their plans are, the one that was heard of last: with a project, among the ones that have it open. */
    withPlans(projectId?: string): string | undefined {
      const all = [...known.values()].filter(({ id }) => says.get(id)?.plans).sort((a, b) => Date.parse(b.lastSeenAt) - Date.parse(a.lastSeenAt))
      return (all.find(({ id }) => projectId && says.get(id)!.projects.includes(projectId)) ?? all[0])?.id
    },
    /** The agents that can work in a project, on any of the computers that have it open. */
    enginesIn: (projectId: string): string[] => [...new Set([...known.keys()].filter(id => says.get(id)?.projects.includes(projectId)).flatMap(enginesOf))],
    ids: (): string[] => [...known.keys()],
    /** What one says of itself. Null: nothing, as one with an older version. */
    saysOf: (id: string): ComputerSays | null => says.get(id) ?? null,
    ownershipOf: (project: DeskProject): SpecOwnership => ({
      ...NOBODY,
      builds: () => false,
      elsewhere: item => { const holder = holderOf(project, item); return holder ? called(holder) : null },
      abandoned: item => { const holder = holderOf(project, item); return !!holder && hasLeft(holder) },
      told: spec => told(project, spec), isAtIt: spec => isAtIt(project, spec),
    }),
    /**
     * The same for what waits for the person. A computer asks for it only of what it builds itself, and leaves the rest to the
     * others: a phone has nothing of its own, so it says what all of them ask, and apart what nobody goes on with.
     */
    askedOf: (project: DeskProject): SpecOwnership => {
      const left = (item: Buildable): string | null => { const holder = holderOf(project, item); return holder && hasLeft(holder) ? holder : null }
      return { ...NOBODY, builds: () => false, elsewhere: item => left(item) && 'Another computer', abandoned: item => left(item) !== null, told: spec => told(project, spec), isAtIt: spec => isAtIt(project, spec) }
    },
    /**
     * The delivery of a Spec that waits for the person, and the computer that says it: what was verified is there, so nobody else knows.
     * Also when that one does nothing that this phone asks: that it waits is so all the same. What a computer said last stays after
     * another one ended the Spec, so it counts only where a delivery may wait (`delivery-waiting.ts`).
     */
    deliveryOf(project: DeskProject, spec: number): { by: string; asked: NonNullable<SpecAsks['delivery']> } | null {
      const { record, trashedAt, progress } = project.specs.get(spec)?.content ?? {}, { state, mode, delivery } = (record ?? {}) as Partial<SpecRecord>, holder = holderOf(project, { spec })
      if (trashedAt || (mode ?? 'live') !== 'live' || !(state === 'building' || (state === 'delivered' && delivery?.candidateHash))) return null
      return Object.entries(readProgress(progress)).flatMap(([by, { asks }]) => asks?.delivery && !hasLeft(by) && (holder ?? by) === by ? [{ by, asked: asks.delivery }] : [])[0] ?? null
    },
    /** Which computer has a mission, as the row of a mission says it (`agents/runtime/mission-home.ts`). */
    homeOf: (home: string, workingSince: string | undefined): MissionElsewhere => ({ computerId: home, name: nameOf(home), ...(workingSince ? { workingSince, ...(isGone(home) ? { gone: true as const } : {}) } : {}) }),
    /** As `GET /cloud` tells it. What the person is asked about their computers (collisions, one that wants to come in) is for a computer to ask, and what is asked of them from here has its own calls (`orders.ts`). */
    view(account: string): CloudView {
      const builds = projects.all().flatMap(project => {
        const build = (item: Buildable): BuildView[] => {
          const id = holderOf(project, item)
          if (!id) return []
          const said = 'spec' in item ? progressOn(id, readProgress(project.specs.get(item.spec)?.content.progress)) : null, progress = said && isGone(id) ? whatItDid(said) : said
          return [{ projectId: project.row.id, item, computer: { id, name: nameOf(id), here: false, lastSeenAt: known.get(id)?.lastSeenAt ?? null }, ...(progress ? { progress } : {}) }]
        }
        return [...[...project.specs.keys()].flatMap(spec => build({ spec })), ...[...project.chains.keys()].flatMap(chain => build({ chain }))]
      })
      const profiles = new Map(projects.all().map(({ profile }) => [profile.id, profile]))
      return {
        enabled: true, session: 'in', account: { name: account }, approvers: [], recovery: { exists: true }, untrusted: [], active: 'all', opening: null, orders: { ready: false, from: [], sent: [] }, conflicts: [], recent: [],
        computers: [...known.values()].map(({ id, name, platform, lastSeenAt }) => ({ id, name, platform, state: 'approved' as const, here: false, lastSeenAt })),
        left: [...new Set(builds.map(({ computer }) => computer.id))].filter(hasLeft),
        profiles: [...profiles.values()].map(({ id, name }) => ({ id, name, sync: { state: 'synced' as const, at: null, pending: 0 } })),
        projects: projects.all().map(({ row, profile }) => ({ id: row.id, profileId: profile.id, name: row.name, projectId: row.id, remote: null })),
        builds,
      }
    },
  }
}
export type Computers = ReturnType<typeof createComputers>
