/** The build of a demo Spec: the scene's script played against the real Spec rules, up to its pull request. */
import {
  applyReview, closeSpec, markDelivered, markProofsPassed, registerProof, activeCriteria, deliveryGaps, openFindings, type SpecRecord,
} from '../../../../server/modules/specs/domain/spec-record'
import { LIVE_START_TEXT } from '../../../../server/modules/harness/domain/instructions'
import { RAIL_TEXTS } from '../../../../server/modules/harness/domain/supervisor'
import type { RailLogLine } from '../../features/specs/lib/spec-record'
import { DEMO_REPOSITORY } from './project'
import { missionWorld, type PlanStep, type TurnStage } from './mission-world'
import type { BuildScript } from './scene'
import { demoHash, specWorld, summarize, type BuildFacts } from './spec-world'

type RailStanding = 'working' | 'delivering' | 'watching-ci' | 'delivered' | 'stopped'
interface Build { facts: BuildFacts; script?: BuildScript; startedAt: number; /** Set while the agent rests: time worked does not run then. */ restedAt?: number; edits: number; merge: 'pending' | 'ready' | 'merged'; log: RailLogLine[] }

const builds = new Map<number, Build>()
let scripts: Record<number, BuildScript> = {}

export class DemoRefusal extends Error {
  constructor(readonly code: string, message: string, readonly status = 409) { super(message) }
}

const buildOf = (id: number): Build => {
  const found = builds.get(id)
  if (found) return found
  const fresh: Build = { facts: {}, script: scripts[id], startedAt: Date.now(), edits: 0, merge: 'pending', log: [] }
  builds.set(id, fresh)
  return fresh
}

function usage(build: Build, live: boolean): NonNullable<BuildFacts['usage']> {
  // The demo's minute lasts seconds: the numbers are those of a build of this size.
  const workedMs = Math.round(((build.restedAt ?? Date.now()) - build.startedAt) * 12)
  return { workedMs, spentUsd: Math.round(workedMs / 60_000 * 7) / 100, turns: 1, turnLive: live, held: 'no' }
}

/** What the supervisor of a rail writes down. */
function note(id: number, code: RailLogLine['code']): void {
  const build = buildOf(id)
  build.log = [...build.log, { at: new Date().toISOString(), code }]
  specWorld.touch(id)
}

/** The agent changed the content: what was verified or reviewed before no longer counts. */
function edited(id: number): void {
  const build = buildOf(id)
  build.edits++
  build.facts.candidateHash = demoHash(`${id}:${build.edits}`)
}

async function verify(id: number): Promise<void> {
  const build = buildOf(id), hash = build.facts.candidateHash ?? demoHash(`${id}:0`), at = new Date().toISOString()
  build.facts.candidateHash = hash
  const record = specWorld.change(id, (current, now) => markProofsPassed(current, activeCriteria(current).map(item => item.id), hash, now))
  build.facts.verification = {
    status: 'passed', deliverable: true, at, candidateHash: hash,
    checks: [
      ...(build.script?.checks ?? []).map(check => ({ kind: 'check', class: 'passed', ...check })),
      ...record.proofs.flatMap(proof => proof.command ? [{ kind: 'proof', class: 'passed', criterion: proof.criterionId, repository: DEMO_REPOSITORY.name, command: [proof.command.command, ...proof.command.args].join(' ') }] : []),
    ],
  }
  specWorld.touch(id)
}

function review(id: number): void {
  const build = buildOf(id), hash = build.facts.candidateHash ?? demoHash(`${id}:0`)
  specWorld.change(id, (record, now) => applyReview(record, {
    kind: record.reviews.length ? 'check' : 'full', candidateHash: hash, findings: [], summary: build.script?.review.summary ?? '', ...(build.script ? { reviewer: build.script.review.reviewer } : {}),
  }, now).record)
}

async function play(id: number, stage: TurnStage, alone: boolean): Promise<void> {
  const script = buildOf(id).script
  if (!script) return
  const plan = (current: number): PlanStep[] => script.steps.map((step, index) => ({ id: `s${index + 1}`, content: step.content, status: index < current ? 'completed' : index === current ? 'in_progress' : 'pending' }))
  for (const [index, step] of script.steps.entries()) {
    stage.plan(plan(index))
    if (step.says) await stage.say(step.says)
    for (const tool of step.tools) {
      await stage.tool(tool)
      if (tool.tool === 'Edit' || tool.tool === 'Write') edited(id)
    }
    for (const { criterionId, kind, command, note } of step.proofs ?? []) {
      // A criterion the visitor changed or removed is no longer the script's to prove.
      if (!activeCriteria(specWorld.get(id)!).some(item => item.id === criterionId)) continue
      specWorld.change(id, (record, now) => registerProof(record, { criterionId, kind, ...(command ? { command: { repositoryId: DEMO_REPOSITORY.id, ...command } } : {}), ...(note ? { note } : {}) }, now))
      await stage.pause(350)
    }
  }
  await verify(id)
  await stage.pause(700)
  review(id)
  stage.plan(plan(script.steps.length))
  await stage.pause(500)
  await stage.say(alone ? script.ready.alone : script.ready.live)
  if (alone) { deliver(id); note(id, 'waiting-ci') }
  buildOf(id).restedAt = Date.now()
}

export function deliver(id: number, acceptOpenFindings = false): SpecRecord {
  const build = buildOf(id), record = specWorld.get(id)!
  const gaps = deliveryGaps(record, build.facts.candidateHash, build.facts.verification).filter(gap => !(acceptOpenFindings && gap.kind === 'findings'))
  if (gaps.length) throw new DemoRefusal('gate', gaps[0]!.text)
  const script = build.script!, number = Number(script.prUrl.split('/').pop())
  const delivered = specWorld.change(id, (current, now) => markDelivered(current, {
    branch: script.branch, prUrl: script.prUrl, prNumber: number, commit: demoHash(`${id}:commit`).slice(1, 8), candidateHash: build.facts.candidateHash,
    ...(openFindings(current, true).length ? { withOpenFindings: true } : {}),
    pullRequests: [{ repositoryId: DEMO_REPOSITORY.id, branch: script.branch, prUrl: script.prUrl }],
  }, now))
  // The checks of the pull request. On a rail they are seen running; with the person there they have
  // already passed, as the panel asks GitHub again only every half a minute.
  if (record.mode === 'live') build.merge = 'ready'
  else window.setTimeout(() => { if (builds.get(id) === build && build.merge === 'pending') { build.merge = 'ready'; note(id, 'finished') } }, 6_000)
  return delivered
}

export const buildWorld = {
  reset(next: Record<number, BuildScript>): void { builds.clear(); scripts = next },
  start(id: number, mode: 'live' | 'alone', conversationId: string | undefined): SpecRecord {
    const before = specWorld.get(id)?.state
    const record = specWorld.start(id, mode, conversationId)
    const build = buildOf(id)
    if (before === 'building') return record
    build.startedAt = Date.now()
    delete build.restedAt
    build.facts.repositories = [{ ...DEMO_REPOSITORY, branch: build.script?.branch ?? `spec-${id}`, baseBranch: 'main' }]
    if (mode === 'alone') note(id, 'started')
    if (record.conversationId) void missionWorld.automatic(record.conversationId, `${mode === 'alone' ? 'rail-start' : 'spec-live-start'}:${id}`, mode === 'alone' ? RAIL_TEXTS.start : LIVE_START_TEXT, stage => play(id, stage, mode === 'alone'))
    return record
  },
  verify, review,
  facts(record: SpecRecord): BuildFacts {
    const build = builds.get(record.id)
    if (!build) return {}
    const live = !!record.conversationId && missionWorld.busy(record.conversationId)
    return { ...build.facts, log: build.log, ...(record.state === 'intent' || record.state === 'saved' ? {} : { usage: usage(build, live && record.state === 'building') }) }
  },
  standing(record: SpecRecord): RailStanding | undefined {
    if (record.mode !== 'alone') return undefined
    if (record.state === 'building') return 'working'
    if (record.state === 'stopped') return 'stopped'
    if (record.state === 'delivered') return buildOf(record.id).merge === 'pending' ? 'watching-ci' : 'delivered'
    return undefined
  },
  rails: () => specWorld.all().flatMap(record => {
    const standing = buildWorld.standing(record)
    if (!standing) return []
    const { criteria } = summarize(record), facts = buildWorld.facts(record), rules = specWorld.rules()
    return [{ id: record.id, title: record.title, standing, ...(record.conversationId ? { conversationId: record.conversationId } : {}), workedMs: facts.usage?.workedMs ?? 0, spentUsd: facts.usage?.spentUsd ?? null,
      limit: rules.budget, criteria: { total: criteria.total, proven: criteria.proven }, ...(facts.log?.length ? { last: facts.log[facts.log.length - 1] } : {}), ...(record.delivery?.prUrl ? { prUrl: record.delivery.prUrl } : {}), updatedAt: record.updatedAt }]
  }),
  merge(record: SpecRecord) {
    if (record.state !== 'delivered' && record.state !== 'closed') return { state: 'none', reason: 'not-delivered', pullRequests: [] }
    const { merge } = buildOf(record.id)
    const state = merge === 'merged' ? 'merged' : merge === 'ready' ? 'ready' : 'waiting'
    return { state, ...(state === 'waiting' ? { reason: 'checks-pending' } : {}),
      pullRequests: [{ url: record.delivery!.prUrl!, number: record.delivery!.prNumber ?? null, state: merge === 'pending' ? 'checks-pending' : merge, draft: false, headSha: demoHash(record.delivery!.prUrl!), base: 'main' }] }
  },
  confirmMerge(id: number) {
    const build = buildOf(id), record = specWorld.get(id)!
    if (build.merge !== 'ready') throw new DemoRefusal('not-ready', 'The pull request cannot be merged yet.')
    build.merge = 'merged'
    const closed = specWorld.change(id, closeSpec)
    return { merged: [record.delivery!.prUrl!], queued: [], closed: [id], merge: buildWorld.merge(closed) }
  },
}
