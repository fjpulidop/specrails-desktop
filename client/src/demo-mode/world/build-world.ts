/** The build of a demo Spec: the scene's script played against the real Spec rules, up to its pull request. */
import {
  applyReview, closeSpec, markDelivered, markProofsPassed, registerProof, activeCriteria, deliveryGaps, openFindings, stopBuilding, undoDelivery, SpecRecordError, type SpecRecord,
} from '../../../../server/modules/specs/domain/spec-record'
import { LIVE_START_TEXT } from '../../../../server/modules/harness/domain/instructions'
import { RAIL_TEXTS } from '../../../../server/modules/harness/domain/supervisor'
import type { RailLogLine } from '../../features/specs/lib/spec-record'
import { anyBuild, proofOf } from './any-build'
import { projectWorld } from './project-world'
import { DemoRefusal } from './refusal'
import { missionWorld, type PlanStep, type TurnStage } from './mission-world'
import type { AfterDelivery, BuildScript, PastBuild } from './scene'
import { demoHash, specWorld, summarize, type BuildFacts } from './spec-world'

type RailStanding = 'queued' | 'working' | 'delivering' | 'watching-ci' | 'delivered' | 'stopped'
interface Build {
  facts: BuildFacts
  script?: BuildScript
  /** The steps of the script that its agent has done. */
  done: number
  /** What it had used before the work seen here. */
  before: { workedMs: number; spentUsd: number }
  startedAt: number
  /** Set while the agent rests: time worked does not run then. */
  restedAt?: number
  /** On a rail, waiting for one of the places. */
  queued?: boolean
  edits: number
  merge: 'pending' | 'ready' | 'conflict' | 'merged'
  /** Its agent was asked to resolve the conflict and is at it. */
  resolving?: boolean
  /** The change the person asked for after the delivery was made. */
  corrected?: boolean
  log: RailLogLine[]
}
/** The branch and the pull request a Spec shares with the others of its chain. */
type Shared = { chain: string; branch: string; prUrl: string }

const builds = new Map<number, Build>()
let scripts: Record<number, BuildScript> = {}
let sharedOf: (id: number) => Shared | undefined = () => undefined
let pace = 1
/** Rails that wait for a place, in the order they came. */
let waiting: Array<{ id: number; go: () => void }> = []
export const RAIL_CAPACITY = 2
/** What the client says in the words of the person (`spec-words.ts`), as the server writes it (`stop-build.ts`). */
const STOPPED_BY_PERSON = 'The person stopped the build.'

export { DemoRefusal }

/** The Spec's repositories; `at` picks one by its name, the main one otherwise. */
const repositoriesOf = (id: number) => projectWorld.repositoriesOf(specWorld.get(id)!)
const repositoryOf = (id: number, name?: string) => { const all = repositoriesOf(id); return all.find(item => item.name === name) ?? all[0]! }
const worktrees = (id: number, branch: string) => repositoriesOf(id).map(({ id: repositoryId, name, path }) => ({ id: repositoryId, name, path, branch, baseBranch: 'main' }))
/** One pull request per repository: the script's in the main one, and one with the same name beside it in each other. */
function pullRequests(id: number, branch: string, prUrl: string, numbers: Record<string, number> = {}): Array<{ repositoryId: string; branch: string; prUrl: string }> {
  return repositoriesOf(id).map((repository, index) => ({ repositoryId: repository.id, branch, prUrl: index === 0 ? prUrl : `${prUrl.replace(/[^/]+\/pull\/\d+$/, '')}${repository.name}/pull/${numbers[repository.name] ?? 1}` }))
}

const buildOf = (id: number): Build => {
  const found = builds.get(id)
  if (found) return found
  // At rest until its agent begins: what it waits for its turn is nobody's work.
  const now = performance.now()
  const fresh: Build = { facts: {}, script: scripts[id], done: 0, before: { workedMs: 0, spentUsd: 0 }, startedAt: now, restedAt: now, edits: 0, merge: 'pending', log: [] }
  builds.set(id, fresh)
  return fresh
}

function usage(build: Build, live: boolean): NonNullable<BuildFacts['usage']> {
  // The demo's minute lasts seconds: the numbers are those of a build of this size.
  const worked = build.queued ? 0 : Math.round(((build.restedAt ?? performance.now()) - build.startedAt) * 12)
  return { workedMs: build.before.workedMs + worked, spentUsd: Math.round((build.before.spentUsd + worked / 60_000 * 0.07) * 100) / 100, turns: 1, turnLive: live, held: 'no' }
}

/** Its agent begins to work, now: what it rested does not count. */
function begin(build: Build): void {
  const { workedMs, spentUsd } = usage(build, false)
  build.before = { workedMs, spentUsd: spentUsd ?? 0 }
  build.startedAt = performance.now()
  delete build.restedAt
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

/** What a verification that passed says: the project's own checks and the proof of each criterion. */
const passed = (id: number, record: SpecRecord, script: BuildScript, candidateHash: string, at: string): NonNullable<BuildFacts['verification']> => ({
  status: 'passed', deliverable: true, at, candidateHash,
  checks: [
    ...script.checks.map(check => ({ kind: 'check', class: 'passed', ...check })),
    ...record.proofs.flatMap(proof => proof.command ? [{ kind: 'proof', class: 'passed', criterion: proof.criterionId, repository: repositoriesOf(id).find(item => item.id === proof.command!.repositoryId)?.name ?? repositoryOf(id).name, command: [proof.command.command, ...proof.command.args].join(' ') }] : []),
  ],
})
const scriptOf = (id: number): BuildScript => buildOf(id).script ??= anyBuild(specWorld.get(id)!, repositoryOf(id).name)

async function verify(id: number): Promise<void> {
  const build = buildOf(id), hash = build.facts.candidateHash ?? demoHash(`${id}:0`), at = new Date().toISOString()
  build.facts.candidateHash = hash
  const record = specWorld.change(id, (current, now) => markProofsPassed(current, activeCriteria(current).map(item => item.id), hash, now))
  build.facts.verification = passed(id, record, scriptOf(id), hash, at)
  specWorld.touch(id)
}

function review(id: number): void {
  const build = buildOf(id), hash = build.facts.candidateHash ?? demoHash(`${id}:0`)
  specWorld.change(id, (record, now) => applyReview(record, {
    kind: record.reviews.length ? 'check' : 'full', candidateHash: hash, findings: [], summary: build.script?.review.summary ?? '', ...(build.script ? { reviewer: build.script.review.reviewer } : {}),
  }, now).record)
}

const isAlone = (id: number): boolean => specWorld.get(id)?.mode === 'alone'

/** Its agent does what is left of it, and rests however its turn ends. */
async function play(id: number, stage: TurnStage): Promise<void> {
  const build = buildOf(id)
  if (!build.script) return
  try { await work(id, build.script, build, stage) } finally { build.restedAt = performance.now() }
  if (isAlone(id)) { deliver(id); note(id, 'waiting-ci') }
}
async function work(id: number, script: BuildScript, build: Build, stage: TurnStage): Promise<void> {
  const plan = (current: number): PlanStep[] => script.steps.map((step, index) => ({ id: `s${index + 1}`, content: step.content, status: index < current ? 'completed' : index === current ? 'in_progress' : 'pending' }))
  for (const [index, step] of script.steps.entries()) {
    // What it had done before the person stopped it is done.
    if (index < build.done) continue
    stage.plan(plan(index))
    if (step.says) await stage.say(step.says)
    for (const tool of step.tools) {
      await stage.tool(tool)
      if (tool.tool === 'Edit' || tool.tool === 'Write') edited(id)
    }
    for (const { criterionId, kind, command, note, repository } of step.proofs ?? []) {
      // A criterion the visitor changed or removed is no longer the script's to prove, nor one that is theirs to judge now.
      const criterion = activeCriteria(specWorld.get(id)!).find(item => item.id === criterionId)
      if (!criterion || (criterion.kind === 'judgement') !== (kind === 'note')) continue
      await stage.pause(350)
      specWorld.change(id, (record, now) => registerProof(record, { criterionId, kind, ...(command ? { command: { repositoryId: repositoryOf(id, repository).id, ...command } } : {}), ...(note ? { note } : {}) }, now))
    }
    build.done = index + 1
  }
  // What the visitor added on the way is proven too, as the agent would: nothing goes out without its proof.
  for (const criterion of activeCriteria(specWorld.get(id)!)) {
    if (specWorld.get(id)!.proofs.some(proof => proof.criterionId === criterion.id)) continue
    const { command, ...proof } = proofOf(criterion, (script.checks[script.checks.length - 1]?.command ?? 'npm test').split(' '))
    specWorld.change(id, (record, now) => registerProof(record, { criterionId: criterion.id, ...proof, ...(command ? { command: { repositoryId: repositoryOf(id).id, ...command } } : {}) }, now))
  }
  await verify(id)
  await stage.pause(700)
  review(id)
  stage.plan(plan(script.steps.length))
  await stage.pause(500)
  await stage.say(isAlone(id) ? script.ready.alone : script.ready.live)
}

/** Work after a delivery: it is verified, and waits to go out again. */
async function putRight(id: number, stage: TurnStage, { says, tools }: AfterDelivery): Promise<void> {
  await stage.say(says)
  for (const tool of tools) {
    await stage.tool(tool)
    if (tool.tool === 'Edit' || tool.tool === 'Write') edited(id)
  }
  await verify(id)
}

const working = (): number => specWorld.all().filter(record => record.mode === 'alone' && record.state === 'building' && !builds.get(record.id)?.queued).length
/** A place on the rails came free: the first that waits takes it. */
function nextInLine(): void {
  while (waiting.length && working() < RAIL_CAPACITY) waiting.shift()!.go()
}

export function deliver(id: number, acceptOpenFindings = false): SpecRecord {
  const build = buildOf(id), again = specWorld.get(id)!.state === 'delivered'
  // Delivering again asks the review to look at what is new.
  if (again) review(id)
  const record = specWorld.get(id)!
  const gaps = deliveryGaps(record, build.facts.candidateHash, build.facts.verification).filter(gap => !(acceptOpenFindings && gap.kind === 'findings'))
  if (gaps.length) throw new DemoRefusal('gate', gaps[0]!.text)
  const { branch, prUrl } = sharedOf(id) ?? build.script!, number = Number(prUrl.split('/').pop())
  const delivered = specWorld.change(id, (current, now) => markDelivered(current, {
    branch, prUrl, prNumber: number, commit: demoHash(`${id}:commit:${build.edits}`).slice(1, 8), candidateHash: build.facts.candidateHash,
    ...(openFindings(current, true).length ? { withOpenFindings: true } : {}),
    pullRequests: pullRequests(id, branch, prUrl, build.script?.pulls),
  }, now))
  // The checks of the pull request. On a rail they are seen running; with the person there they have
  // already passed, as the panel asks GitHub again only every half a minute.
  const { conflict } = build.script ?? {}
  if (conflict && !build.resolving && delivered.delivery!.commits.length === conflict.deliveries) build.merge = 'conflict'
  else if (again || record.mode === 'live') build.merge = 'ready'
  else window.setTimeout(() => { if (builds.get(id) === build && build.merge === 'pending') { build.merge = 'ready'; note(id, 'finished') } }, pace * 6_000)
  nextInLine()
  return delivered
}

const pullsOf = ({ delivery }: SpecRecord): string[] => delivery!.pullRequests?.length ? delivery!.pullRequests.map(item => item.prUrl!) : [delivery!.prUrl!]

/** What needs the person first, then what works, then what is over. */
const STANDINGS: readonly RailStanding[] = ['stopped', 'working', 'delivering', 'queued', 'watching-ci', 'delivered']

export const buildWorld = {
  reset(next: Record<number, BuildScript>, options: { pace?: number; past?: Record<number, PastBuild>; shared?: (id: number) => Shared | undefined } = {}): void {
    builds.clear()
    waiting = []
    scripts = next
    pace = options.pace ?? 1
    sharedOf = options.shared ?? (() => undefined)
    for (const [key, past] of Object.entries(options.past ?? {})) {
      const id = Number(key), record = specWorld.get(id)!, build = buildOf(id), { delivery } = record
      build.before = { workedMs: past.minutes * 60_000, spentUsd: past.spentUsd }
      build.log = past.log
      build.merge = past.checks === 'passing' ? 'ready' : 'pending'
      build.facts = { candidateHash: demoHash(`${id}:past`), repositories: worktrees(id, delivery?.branch ?? build.script?.branch ?? `spec-${id}`) }
      if (delivery) build.facts.verification = passed(id, record, scriptOf(id), build.facts.candidateHash!, delivery.deliveredAt)
      else if (past.verified) void verify(id)
    }
  },
  start(id: number, mode: 'live' | 'alone', conversationId: string | undefined): SpecRecord {
    const before = specWorld.get(id)?.state
    // A Spec that has no mission yet gets one, named after it, as the server does.
    const conversation = conversationId ?? specWorld.get(id)?.conversationId ?? missionWorld.open(specWorld.get(id)?.title ?? null).id
    const mission = missionWorld.get(conversation)
    if (mission && !mission.title) missionWorld.update(conversation, { title: specWorld.get(id)!.title })
    const alone = mode === 'alone', build = buildOf(id)
    scriptOf(id)
    build.queued = alone && before !== 'building' && working() >= RAIL_CAPACITY
    const record = specWorld.start(id, mode, conversation)
    if (before === 'building' || before === 'delivered') return record
    begin(build)
    build.facts.repositories = worktrees(id, sharedOf(id)?.branch ?? build.script?.branch ?? `spec-${id}`)
    const go = (): void => {
      build.queued = false
      build.startedAt = performance.now()
      if (alone) note(id, 'started')
      void missionWorld.automatic(conversation, `${alone ? 'rail-start' : 'spec-live-start'}:${id}`, alone ? RAIL_TEXTS.start : LIVE_START_TEXT, stage => play(id, stage))
    }
    if (build.queued) { waiting.push({ id, go }); note(id, 'waiting-queue') } else go()
    return record
  },
  /** The person stops it. Its work stays where it is: started again, it goes on from there. */
  stop(id: number): SpecRecord {
    const stopped = specWorld.change(id, (record, now) => {
      if (record.state !== 'building') throw new SpecRecordError('not-building', 'Nothing is being built for this Spec.')
      return stopBuilding(record, { rule: 'person', reason: STOPPED_BY_PERSON }, now)
    })
    buildOf(id).queued = false
    waiting = waiting.filter(other => other.id !== id)
    if (stopped.conversationId) missionWorld.abort(stopped.conversationId)
    if (stopped.mode === 'alone') note(id, 'stopped')
    nextInLine()
    return stopped
  },
  /** The person cut its agent's turn, in its mission. On a rail its supervisor makes it go on; with them there, it waits for what they say (`goOn`). */
  interrupted(conversationId: string): void {
    const found = [...builds].find(([id]) => specWorld.get(id)?.conversationId === conversationId && specWorld.get(id)?.state === 'building')
    if (!found || !isAlone(found[0]) || found[1].queued) return
    const [id, build] = found
    window.setTimeout(() => {
      if (builds.get(id) !== build || specWorld.get(id)?.state !== 'building' || !isAlone(id) || missionWorld.busy(conversationId)) return
      begin(build)
      note(id, 'continued')
      void missionWorld.automatic(conversationId, `rail-continue:${id}:${build.log.length}`, RAIL_TEXTS.continue, stage => play(id, stage))
    }, pace * 2_500)
  },
  /** The person writes in the mission of a live build that is not ready: its agent goes on with it. False: there is nothing left to do in it. */
  async goOn(id: number, stage: TurnStage): Promise<boolean> {
    const record = specWorld.get(id), build = buildOf(id)
    if (record?.state !== 'building' || !build.script || isAlone(id) || !deliveryGaps(record, build.facts.candidateHash, build.facts.verification).length) return false
    begin(build)
    await play(id, stage)
    return true
  },
  /** The person takes a delivery back: its pull request is closed and the Spec waits, stopped. */
  takeBack(id: number, reason: string): SpecRecord {
    Object.assign(buildOf(id), { merge: 'pending', done: 0 })
    return specWorld.change(id, (record, now) => undoDelivery(record, reason, now))
  },
  /** The person asks for a change in what was delivered: whether its agent had one to make. */
  async correct(id: number, stage: TurnStage): Promise<boolean> {
    const build = buildOf(id), correction = build.script?.correction
    if (!correction || build.corrected || specWorld.get(id)?.state !== 'delivered') return false
    build.corrected = true
    await putRight(id, stage, correction)
    await stage.say(correction.ready)
    return true
  },
  /** The person asks its agent to resolve the conflict: a turn in its mission, and it goes out again. */
  resolve(id: number) {
    const build = buildOf(id), record = specWorld.get(id)!, conflict = build.script?.conflict
    if (build.merge !== 'conflict' || !conflict) throw new DemoRefusal('nothing-to-resolve', 'Nothing holds this merge back that its agent can put right.')
    build.resolving = true
    void missionWorld.automatic(record.conversationId!, `resolve:${id}`, RAIL_TEXTS.resolveConflict(record.delivery!.prUrl!, 'main'), async stage => {
      try { await putRight(id, stage, conflict); deliver(id) } finally { build.resolving = false; specWorld.touch(id) }
      await stage.say(conflict.ready)
    })
    specWorld.touch(id)
    return buildWorld.merge(record)
  },
  /** Nothing is left to do on its rail: its pull request's checks passed. */
  finished: (id: number): boolean => builds.has(id) && buildOf(id).merge !== 'pending',
  /** The pull request a chain shares went in: every Spec of it is closed. */
  mergedInChain(ids: readonly number[]): number[] {
    return ids.filter(id => {
      if (specWorld.get(id)?.state !== 'delivered') return false
      buildOf(id).merge = 'merged'
      specWorld.change(id, closeSpec)
      return true
    })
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
    if (record.state === 'building') return builds.get(record.id)?.queued ? 'queued' : 'working'
    if (record.state === 'stopped') return 'stopped'
    if (record.state === 'delivered') return buildOf(record.id).merge === 'pending' ? 'watching-ci' : 'delivered'
    return undefined
  },
  rails: (projectId: string) => specWorld.all().filter(record => projectWorld.homeOf(record.id) === projectId).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).flatMap(record => {
    const standing = buildWorld.standing(record)
    if (!standing) return []
    const { criteria } = summarize(record), facts = buildWorld.facts(record), rules = specWorld.rules()
    return [{ id: record.id, title: record.title, standing, ...(record.conversationId ? { conversationId: record.conversationId } : {}), ...(record.state === 'stopped' && record.stop ? { stop: record.stop } : {}), workedMs: facts.usage?.workedMs ?? 0, spentUsd: facts.usage?.spentUsd ?? null,
      limit: rules.budget, criteria: { total: criteria.total, proven: criteria.proven }, ...(facts.log?.length ? { last: facts.log[facts.log.length - 1] } : {}), ...(record.delivery?.prUrl ? { prUrl: record.delivery.prUrl } : {}), updatedAt: record.updatedAt }]
  }).sort((a, b) => STANDINGS.indexOf(a.standing) - STANDINGS.indexOf(b.standing)),
  /** The files its agent has written so far: those of the steps whose criterion has its proof. */
  touched(record: SpecRecord) {
    const proven = new Set(record.proofs.map(proof => proof.criterionId)), at = Date.parse(record.updatedAt)
    const files = new Map<string, { step: BuildScript['steps'][number]; kind: 'created' | 'modified' }>()
    for (const step of (buildOf(record.id).script?.steps ?? []).filter(({ proofs }) => proofs?.some(proof => proven.has(proof.criterionId)))) {
      // One it wrote is still new when it comes back to it.
      for (const { tool, input } of step.tools) if ((tool === 'Edit' || tool === 'Write') && !files.has(input)) files.set(input, { step, kind: tool === 'Write' ? 'created' : 'modified' })
    }
    return [...files].map(([path, { step, kind }], index) => {
      const { id, name } = repositoryOf(record.id, step.proofs?.[0]?.repository)
      return { id: record.id * 100 + index, repositoryId: id, repositoryName: name, path, jobId: null, ticketId: record.id, kind, at, hasPatch: false, patchTruncated: false }
    })
  },
  merge(record: SpecRecord) {
    if (record.state !== 'delivered' && record.state !== 'closed') return { state: 'none', reason: 'not-delivered', pullRequests: [] }
    const chain = sharedOf(record.id)?.chain
    if (chain) return { state: 'none', reason: 'in-chain', chain, pullRequests: [] }
    const { merge: own, resolving } = buildOf(record.id), merge = record.state === 'closed' ? 'merged' : own
    const state = merge === 'merged' ? 'merged' : merge === 'ready' ? 'ready' : 'waiting'
    return { state, ...(merge === 'conflict' ? { reason: 'conflict', resolver: record.id, ...(resolving ? { resolving: { reason: 'conflict', spec: record.id } } : {}) } : state === 'waiting' ? { reason: 'checks-pending' } : {}),
      pullRequests: pullsOf(record).map(url => ({ url, number: Number(url.split('/').pop()), state: merge === 'pending' ? 'checks-pending' : merge, draft: false, headSha: demoHash(url), base: 'main' })) }
  },
  confirmMerge(id: number) {
    const build = buildOf(id), record = specWorld.get(id)!
    if (build.merge !== 'ready') throw new DemoRefusal('not-ready', 'The pull request cannot be merged yet.')
    build.merge = 'merged'
    const closed = specWorld.change(id, closeSpec)
    return { merged: pullsOf(record), queued: [], closed: [id], merge: buildWorld.merge(closed) }
  },
}
