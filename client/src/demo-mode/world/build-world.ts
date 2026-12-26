/** The build of a demo Spec: the scene's script played against the real Spec rules, up to its pull request. */
import {
  amend, applyReview, closeSpec, markDelivered, markProofsPassed, registerProof, activeCriteria, deliveryGaps, openFindings, pendingAmendments, recordDecision, stopBuilding, undoDelivery, SpecRecordError, type SpecRecord,
} from '../../../../server/modules/specs/domain/spec-record'
import { totalProgress, type SpecAsks, type SpecDone, type SpecProgress, type TotalProgress } from '../../../../server/modules/specs/domain/spec-progress'
import { commandLine } from '../../../../server/modules/accepted-commands/domain/command-line'
import { LIVE_START_TEXT } from '../../../../server/modules/harness/domain/instructions'
import { RAIL_TEXTS } from '../../../../server/modules/harness/domain/supervisor'
import type { CommandElsewhere, RailLogLine, RailStanding } from '../../features/specs/lib/spec-record'
import { anyBuild, proofOf } from './any-build'
import { minutesAgo, sinceThen, tookMs } from './clock'
import { computers, specItem } from './computers'
import { historyWorld } from './history-world'
import { projectWorld } from './project-world'
import { DemoRefusal } from './refusal'
import { missionWorld, type PlanStep, type TurnStage } from './mission-world'
import type { AfterDelivery, BuildScript, PastBuild } from './scene'
import { demoHash, specWorld, summarize, type BuildFacts } from './spec-world'

interface Build {
  facts: BuildFacts
  script?: BuildScript
  /** The steps of the script that its agent has done. */
  done: number
  /** Of the step it is at, what it had done when the person called it from another computer. */
  within?: number
  /** What its agent had asked the person is settled. */
  settled?: true
  /** What it had used before the work seen here. */
  before: { workedMs: number; spentUsd: number }
  startedAt: number
  /** Set while the agent rests: time worked does not run then. */
  restedAt?: number
  /** On a rail, waiting for one of the places. */
  queued?: boolean
  /** The turn its agent was given to begin, and where. */
  turn?: { conversation: string; key: string }
  edits: number
  merge: 'pending' | 'ready' | 'conflict' | 'merged'
  /** Its agent was asked to resolve the conflict and is at it. */
  resolving?: boolean
  /** The change the person asked for after the delivery was made. */
  corrected?: boolean
  log: RailLogLine[]
  /** What another computer did in it before it came to the one that has it. Until `isIdle` ends, nobody has worked on it since. */
  others?: TotalProgress
  isIdle?: boolean
}
/** The branch and the pull request a Spec shares with the others of its chain. */
type Shared = { chain: string; branch: string; prUrl: string }

const builds = new Map<number, Build>()
let scripts: Record<number, BuildScript> = {}
let sharedOf: (id: number) => Shared | undefined = () => undefined
let pace = 1
/** Rails that wait for a place, in the order they came. */
let waiting: Array<{ id: number; go: () => void }> = []
/** The commands of proofs that were written or accepted on this computer: one of another computer runs here only once the person says so. */
const accepted = new Set<string>()
let starts = 0
export const RAIL_CAPACITY = 2
/** The numbers are those of a build of this size. */
const DOLLARS_A_MINUTE = 0.07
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

/** What the computer that has it has used. */
function used({ queued, startedAt, restedAt, before, isIdle }: Build): SpecDone {
  if (isIdle) return { workedMs: 0, spentUsd: null, turns: 0 }
  const worked = queued ? 0 : tookMs(startedAt, restedAt)
  return { workedMs: before.workedMs + worked, spentUsd: Math.round((before.spentUsd + worked / 60_000 * DOLLARS_A_MINUTE) * 100) / 100, turns: 1 }
}
/** Its agent begins to work, now: what it rested does not count. */
function begin(build: Build): void {
  const { workedMs, spentUsd } = used(build)
  build.before = { workedMs, spentUsd: spentUsd ?? 0 }
  build.startedAt = performance.now()
  delete build.restedAt
  delete build.isIdle
}
const holderOf = (id: number): string | undefined => computers.of(specItem(id))
/** Why it waits once another computer has it, and where what was done can be found: the words of the server (`ownership-handover.ts`). */
export const takenReason = (computer: string, { delivery }: Pick<SpecRecord, 'delivery'> = {}): string => `Taken over from ${computer}. ${delivery?.prUrl ? `Its work so far is in ${delivery.prUrl}.` : 'What it had not delivered stays on that computer.'}`

type Command = NonNullable<SpecRecord['proofs'][number]['command']>
const hashOf = (command: Command): string => demoHash(JSON.stringify([command.repositoryId, command.command, command.args]))
/** Of the proofs of a Spec, the ones whose command nobody has accepted here. */
const notAccepted = (record: SpecRecord) => record.proofs.flatMap(({ criterionId, command }) => command && !accepted.has(hashOf(command)) ? [{ criterionId, command, hash: hashOf(command) }] : [])
/** Its agent proves a criterion. Its commands are of the computer where they are written. */
function prove(id: number, proof: Omit<Parameters<typeof registerProof>[1], 'command'>, command: { command: string; args: string[] } | undefined, repository?: string): void {
  const own = command && { repositoryId: repositoryOf(id, repository).id, ...command }
  if (own && !holderOf(id)) accepted.add(hashOf(own))
  specWorld.change(id, (record, now) => registerProof(record, { ...proof, ...(own ? { command: own } : {}) }, now))
}
/** The computer that has it is not in the account any more: nobody goes on with it there. */
const isGone = (id: number): boolean => { const holder = holderOf(id); return !!holder && computers.hasLeft(holder) }
/** Its agent is at it now, on whichever computer it is. */
const isAtIt = (record: SpecRecord): boolean => (record.state === 'building' || record.state === 'delivered') && !!record.conversationId && missionWorld.busy(record.conversationId)
/** The step of its plan the agent is on. */
function stepOf({ script, done }: Build): SpecProgress['step'] {
  const steps = script?.steps ?? [], at = Math.min(done, steps.length - 1)
  return steps[at] && { number: at + 1, of: steps.length, text: steps[at].content }
}
/** What another computer tells of the build is what its agent does now; of this one, only what it has used. */
function usage(record: SpecRecord, build: Build): NonNullable<BuildFacts['usage']> {
  const own = used(build), live = record.state === 'building' && isAtIt(record), step = record.state === 'building' ? stepOf(build) : undefined
  return { ...own, turnLive: live, held: 'no', ...(holderOf(record.id) ? { ...(live ? { workingSince: sinceThen(build.startedAt) } : {}), ...(step ? { step } : {}) } : {}), ...(build.others ? { total: totalProgress([own, build.others]) } : {}) }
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
  // From its first change on, its start is not taken back.
  if (build.edits === 1) specWorld.touch(id)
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
/** What its agent had asked is settled: the Spec keeps it. */
function settle(id: number, decided: string, answer: string, reason: string): void {
  buildOf(id).settled = true
  specWorld.change(id, (record, now) => recordDecision(record, { text: decided.replace('{answer}', () => answer.slice(0, 2_000)), reason, by: 'agent' }, now).record)
}
/** The person answers what its agent asked them, whether it is being built or it waits. */
async function hear(id: number, said: string, stage: TurnStage): Promise<void> {
  const { settled, script } = buildOf(id), asked = script?.steps.find(step => step.asked)?.asked
  if (settled || !asked) return
  settle(id, asked.decided, said.trim(), asked.reason)
  await stage.say(asked.heard)
}

/** The plan of its agent once it has done some of its steps. */
export const planOf = ({ steps }: BuildScript, done: number): PlanStep[] => steps.map((step, index) => ({ id: `s${index + 1}`, content: step.content, status: index < done ? 'completed' : index === done ? 'in_progress' : 'pending' }))

/** Its automatic turns are keyed as in the app, which names each one by its key. */
const turnKey = (name: 'rail' | 'resolve', id: number, about: string): string => `${name}:${projectWorld.homeOf(id)}:${id}:${about}`
/** On a rail its supervisor makes it go on. */
function carryOn(id: number, conversationId: string): void {
  void missionWorld.automatic(conversationId, turnKey('rail', id, `continue:${buildOf(id).log.length}`), RAIL_TEXTS.continue, stage => { note(id, 'continued'); return play(id, stage) })
}
/**
 * Its agent does what is left of it, after what it has to say to the person (`first`). With them there, it goes no further than ready.
 * What they write to one on another computer is not seen here while it waits, so its turn ends at its next pause: it hears them, and goes on.
 */
async function play(id: number, stage: TurnStage, first?: () => Promise<void>): Promise<void> {
  const build = buildOf(id), { script } = build
  if (!script) return
  delete build.restedAt
  try {
    await first?.()
    for (const [index, step] of script.steps.entries()) {
      if (index < build.done) continue
      const { within = 0 } = build
      delete build.within
      if (!within) {
        stage.plan(planOf(script, index))
        // How far it is, is all that is seen from another computer.
        if (holderOf(id)) specWorld.touch(id)
        if (step.asked && !build.settled) {
          const { decided, unsaid: { answer, reason, says } } = step.asked
          settle(id, decided, answer, reason)
          await stage.say(says)
        }
        if (step.says) await stage.say(step.says)
      }
      for (const [at, tool] of step.tools.entries()) {
        if (at < within) continue
        await stage.tool(tool)
        if (tool.tool === 'Edit' || tool.tool === 'Write') edited(id)
        if (!holderOf(id) || !stage.called()) continue
        build.within = at + 1
        if (isAlone(id)) carryOn(id, specWorld.get(id)!.conversationId!)
        return
      }
      for (const { criterionId, kind, command, note, repository } of step.proofs ?? []) {
        // A criterion the visitor changed or removed is no longer the script's to prove, nor one that is theirs to judge now.
        const criterion = activeCriteria(specWorld.get(id)!).find(item => item.id === criterionId)
        if (!criterion || (criterion.kind === 'judgement') !== (kind === 'note')) continue
        await stage.pause(350)
        prove(id, { criterionId, kind, ...(note ? { note } : {}) }, command, repository)
      }
      build.done = index + 1
    }
    // What the visitor added on the way is proven too, as the agent would: nothing goes out without its proof.
    for (const criterion of activeCriteria(specWorld.get(id)!)) {
      if (specWorld.get(id)!.proofs.some(proof => proof.criterionId === criterion.id)) continue
      const { command, ...proof } = proofOf(criterion, (script.checks[script.checks.length - 1]?.command ?? 'npm test').split(' '))
      prove(id, { criterionId: criterion.id, ...proof }, command)
    }
    await verify(id)
    await stage.pause(700)
    review(id)
    stage.plan(planOf(script, script.steps.length))
    await stage.pause(500)
    await stage.say(isAlone(id) ? script.ready.alone : script.ready.live)
  } finally { build.restedAt = performance.now() }
  if (isAlone(id)) { deliver(id); note(id, 'waiting-ci') }
}

/** Work after a delivery: it is proven (`prove`) and verified, and waits to go out again. */
async function putRight(id: number, stage: TurnStage, { says, tools }: AfterDelivery, prove?: () => void): Promise<void> {
  await stage.say(says)
  for (const tool of tools) {
    await stage.tool(tool)
    if (tool.tool === 'Edit' || tool.tool === 'Write') edited(id)
  }
  prove?.()
  await verify(id)
}

/** The rails with an agent at them, on this computer or on another one: each has its own places. */
const working = (computer?: string): number => specWorld.all().filter(record => record.mode === 'alone' && record.state === 'building' && !builds.get(record.id)?.queued && holderOf(record.id) === computer).length
/** A place on the rails came free: the first that waits for it takes it. */
function nextInLine(): void {
  for (const next of [...waiting]) {
    if (working(holderOf(next.id)) >= RAIL_CAPACITY) continue
    waiting = waiting.filter(other => other !== next)
    next.go()
  }
}
/** Its agent stops where it is, and it does not wait for a place any more. */
function leave(id: number): void {
  const { conversationId } = specWorld.get(id)!
  waiting = waiting.filter(other => other.id !== id)
  buildOf(id).queued = false
  if (conversationId) missionWorld.abort(conversationId)
  nextInLine()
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
  else window.setTimeout(() => { if (builds.get(id) === build && build.merge === 'pending' && !isGone(id)) { build.merge = 'ready'; note(id, 'finished') } }, pace * 6_000)
  nextInLine()
  return delivered
}

/** What is missing before it can go out, as the computer that has it knows. */
const gapsOf = (record: SpecRecord) => { const { candidateHash, verification } = buildOf(record.id).facts; return deliveryGaps(record, candidateHash, verification) }
/** Of what another computer lets the person decide: what was there when it said so. An answer to something else does nothing. */
const seenOf = (what: string, record: SpecRecord): string => demoHash(`${what}:${record.id}:${record.state}:${buildOf(record.id).edits}`)

const pullsOf = ({ delivery }: SpecRecord): string[] => delivery!.pullRequests?.length ? delivery!.pullRequests.map(item => item.prUrl!) : [delivery!.prUrl!]

/** Somebody has worked on it, and it is not over. */
export const isBegun = (state: SpecRecord['state']): boolean => state === 'building' || state === 'stopped' || state === 'delivered'

/** What needs the person first, then what works, then what is over. */
const STANDINGS: readonly RailStanding[] = ['stopped', 'working', 'delivering', 'paused-network', 'queued', 'watching-ci', 'delivered']

export const buildWorld = {
  reset(next: Record<number, BuildScript>, options: { pace?: number; past?: Record<number, PastBuild>; shared?: (id: number) => Shared | undefined } = {}): void {
    builds.clear()
    accepted.clear()
    for (const record of specWorld.all()) if (!holderOf(record.id)) for (const { hash } of notAccepted(record)) accepted.add(hash)
    waiting = []
    scripts = next
    pace = options.pace ?? 1
    sharedOf = options.shared ?? (() => undefined)
    for (const [key, past] of Object.entries(options.past ?? {})) {
      const id = Number(key), record = specWorld.get(id)!, build = buildOf(id), { delivery } = record
      build.before = { workedMs: past.minutes * 60_000, spentUsd: past.spentUsd }
      build.done = past.done ?? 0
      build.edits = past.done ?? 0
      build.log = past.log
      build.merge = past.checks === 'passing' ? 'ready' : 'pending'
      build.facts = { candidateHash: demoHash(`${id}:past`), repositories: worktrees(id, delivery?.branch ?? build.script?.branch ?? `spec-${id}`) }
      if (delivery) build.facts.verification = passed(id, record, scriptOf(id), build.facts.candidateHash!, delivery.deliveredAt)
      else if (past.verified) void verify(id)
      if (!past.atIt) continue
      // Its agent has been at it all that time, and goes on.
      build.before = { workedMs: 0, spentUsd: past.spentUsd - past.minutes * DOLLARS_A_MINUTE }
      build.startedAt = minutesAgo(past.minutes)
      void missionWorld.goOn(record.conversationId!, build.startedAt, stage => play(id, stage))
    }
  },
  /**
   * On the computer that has the Spec, which has its mission too from then on. `own`: in a mission of its own, so that the
   * person goes on with the one they are in.
   */
  start(id: number, mode: 'live' | 'alone', conversationId: string | undefined, { own = false } = {}): SpecRecord {
    const { state: before, title, conversationId: current } = specWorld.get(id) ?? {}, holder = holderOf(id)
    // A Spec that has no mission yet gets one, named after it, as the server does.
    const conversation = (own ? undefined : conversationId ?? current) ?? missionWorld.open(title ?? null, { projectId: projectWorld.homeOf(id), ...(holder ? { computer: holder } : {}) }).id
    missionWorld.move(conversation, holder ?? null)
    const mission = missionWorld.get(conversation)
    if (mission && !mission.title) missionWorld.update(conversation, { title: specWorld.get(id)!.title })
    const alone = mode === 'alone', build = buildOf(id)
    scriptOf(id)
    build.queued = alone && before !== 'building' && working(holder) >= RAIL_CAPACITY
    const record = specWorld.start(id, mode, conversation)
    // One that waited for the person goes on by itself once they leave it alone.
    if (before === 'delivered' || (before === 'building' && !(alone && !missionWorld.busy(conversation)))) return record
    begin(build)
    if (!holder) build.facts.repositories = worktrees(id, sharedOf(id)?.branch ?? build.script?.branch ?? `spec-${id}`)
    build.turn = { conversation, key: alone ? turnKey('rail', id, `start:${++starts}`) : `spec-live-start:${id}:${++starts}` }
    const { key } = build.turn
    const go = (): void => {
      build.queued = false
      build.startedAt = performance.now()
      if (alone) note(id, 'started')
      void missionWorld.automatic(conversation, key, alone ? RAIL_TEXTS.start : LIVE_START_TEXT, stage => play(id, stage))
    }
    if (build.queued) { waiting.push({ id, go }); note(id, 'waiting-queue') } else go()
    return record
  },
  /** The person stops it. Its work stays where it is: started again, it goes on from there. */
  stop(id: number): SpecRecord {
    if (specWorld.get(id)?.state !== 'building') throw new SpecRecordError('not-building', 'Nothing is being built for this Spec.')
    const stopped = specWorld.change(id, (record, now) => stopBuilding(record, { rule: 'person', reason: STOPPED_BY_PERSON }, now))
    leave(id)
    if (stopped.mode === 'alone') note(id, 'stopped')
    return stopped
  },
  leave,
  /** The person cut its agent's turn, in its mission. On a rail its supervisor makes it go on; with them there, it waits for what they say (`goOn`). */
  interrupted(conversationId: string): void {
    const build = [...builds].find(([id]) => specWorld.get(id)?.conversationId === conversationId && specWorld.get(id)?.state === 'building')
    if (!build || !isAlone(build[0]) || build[1].queued) return
    const [id, own] = build
    window.setTimeout(() => {
      if (builds.get(id) !== own || specWorld.get(id)?.state !== 'building' || !isAlone(id) || missionWorld.busy(conversationId)) return
      begin(own)
      carryOn(id, conversationId)
    }, pace * 2_500)
  },
  /** The person writes in the mission of a live build that is not ready: the answer to what its agent asked, or only that it goes on. `answer`: what it says when it was called from what it was doing. False: there is nothing left to do in it. */
  async goOn(id: number, said: string, stage: TurnStage, answer: () => Promise<void>): Promise<boolean> {
    const record = specWorld.get(id), build = buildOf(id)
    if (record?.state !== 'building' || !build.script || isAlone(id) || !gapsOf(record).length) return false
    begin(build)
    await play(id, stage, async () => {
      await hear(id, said, stage)
      if (build.within !== undefined) await answer()
    })
    return true
  },
  hear,
  /**
   * It changes hands (`null`: it is this computer's now). Of what was not delivered nothing goes with it, so whoever has it now begins
   * from the beginning, and what was done until then is told apart. `why`: what it says when it was being built, and waits now.
   */
  pass(id: number, computer: string | null, why?: string): void {
    const item = specItem(id), from = computers.of(item) ?? null, { state } = specWorld.get(id)!
    if (from === computer) return
    computers.give(item, computer)
    if (state === 'building') historyWorld.asSpecrails(() => specWorld.change(id, (record, now) => stopBuilding(record, { rule: 'person', reason: why ?? takenReason(computers.name(from), record) }, now)))
    if (isBegun(state)) {
      const build = buildOf(id)
      build.others = totalProgress([used(build), ...(build.others ? [build.others] : [])])
      Object.assign(build, { isIdle: true, done: 0, within: undefined, before: { workedMs: 0, spentUsd: 0 }, facts: {} })
      leave(id)
    }
    specWorld.touch(id)
  },
  /**
   * This copy of its project goes on alone, while the computer that has the Spec goes on there: here it waits, and `why` says so.
   * Answers how it is again what that computer has, unless somebody has touched it here since.
   */
  apart(id: number, why: string): () => void {
    const item = specItem(id), holder = computers.of(item) ?? null, record = specWorld.get(id)!, { conversationId } = record, build = { ...buildOf(id) }, goesOn = !!build.queued || isAtIt(record)
    buildWorld.pass(id, null, why)
    const alone = specWorld.get(id)
    return () => {
      if (specWorld.get(id) !== alone) return
      computers.give(item, holder)
      builds.set(id, { ...build, queued: false })
      if (conversationId) missionWorld.move(conversationId, holder)
      historyWorld.asSpecrails(() => specWorld.change(id, () => record))
      if (goesOn) void missionWorld.goOn(conversationId!, build.startedAt, stage => play(id, stage))
    }
  },
  /** The commands of their proofs that nobody has accepted on this computer, as the person reads them. */
  toAccept: (ids: readonly number[]): CommandElsewhere[] => ids.flatMap(id => notAccepted(specWorld.get(id)!).map(({ criterionId, command, hash }) => ({ hash, kind: 'proof' as const, spec: id, criterionId, line: commandLine(command) }))),
  accept(ids: readonly number[], hashes: readonly string[]): void {
    for (const { hash } of buildWorld.toAccept(ids)) if (hashes.includes(hash)) accepted.add(hash)
    for (const id of ids) specWorld.touch(id)
  },
  /** Nothing is written or proven yet: its start can still be taken back. */
  untouched: (id: number): boolean => !buildOf(id).edits && !specWorld.get(id)!.proofs.length,
  /** Its start was taken back: its agent stops, and the next one in line has its place. */
  forgetStart(id: number): void {
    const { turn } = buildOf(id)
    waiting = waiting.filter(item => item.id !== id)
    builds.delete(id)
    if (turn) missionWorld.takeBack(turn.conversation, turn.key)
    nextInLine()
  },
  /** The person takes a delivery back: its pull request is closed and the Spec waits, stopped. */
  takeBack(id: number, reason: string): SpecRecord {
    Object.assign(buildOf(id), { merge: 'pending', done: 0 })
    return specWorld.change(id, (record, now) => undoDelivery(record, reason, now))
  },
  /** The person asks for a change in what was delivered, in their words (`said`): whether its agent had one to make. */
  async correct(id: number, stage: TurnStage, said: string): Promise<boolean> {
    const build = buildOf(id), correction = build.script?.correction
    if (!correction || build.corrected || specWorld.get(id)?.state !== 'delivered') return false
    build.corrected = true
    // The Spec says it first: it is built and proven as everything else in it.
    const { text, shown, test } = correction.asks
    const { amendments } = specWorld.change(id, (record, now) => amend(record, { change: 'added', text, shown, reason: said, by: 'person', said: { text: said, at: now } }, record.mode ?? 'live', now).record)
    const { criterionId } = amendments[amendments.length - 1]!
    await putRight(id, stage, correction, () => prove(id, { criterionId, kind: 'test' }, test))
    await stage.say(correction.ready)
    return true
  },
  /** The person asks its agent to resolve the conflict: a turn in its mission, and it goes out again. */
  resolve(id: number) {
    const build = buildOf(id), record = specWorld.get(id)!, conflict = build.script?.conflict
    if (build.merge !== 'conflict' || !conflict) throw new DemoRefusal('nothing-to-resolve', 'Nothing holds this merge back that its agent can put right.')
    build.resolving = true
    void missionWorld.automatic(record.conversationId!, turnKey('resolve', id, 'conflict'), RAIL_TEXTS.resolveConflict(record.delivery!.prUrl!, 'main'), async stage => {
      try { await putRight(id, stage, conflict); deliver(id) } finally { build.resolving = false; specWorld.touch(id) }
      await stage.say(conflict.ready)
    })
    specWorld.touch(id)
    return buildWorld.merge(record)
  },
  /** How many rails have an agent at them on a computer: this one when none is said. */
  working,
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
    const { delivering, ...own } = build.facts, isUsed = record.state !== 'intent' && record.state !== 'saved', unaccepted = own.repositories ? notAccepted(record).map(({ criterionId }) => criterionId) : []
    return {
      // Of its checkout, and of what was verified in it, only the computer that has it knows.
      ...(holderOf(record.id) ? { isAway: isUsed } : { ...own, ...(unaccepted.length ? { notAccepted: unaccepted } : {}) }),
      ...(delivering ? { delivering } : {}), log: build.log, ...(isUsed ? { usage: usage(record, build) } : {}),
    }
  },
  /** It is being verified and put in its pull request. */
  delivering(id: number, is: boolean): void { buildOf(id).facts.delivering = is; specWorld.touch(id) },
  /** Built with the person: nothing is left between it and its delivery but their word. */
  waitsForWord(record: SpecRecord): boolean {
    const build = builds.get(record.id)
    return record.state === 'building' && record.mode !== 'alone' && !!build?.facts.verification && !build.facts.delivering && !isAtIt(record) && !gapsOf(record).length
  },
  /** How it goes on the computer that has it, as that one tells the others, with what all of them have worked and spent. */
  progress(record: SpecRecord): SpecProgress {
    const build = buildOf(record.id), { workedMs, spentUsd, turns } = used(build), live = isAtIt(record), step = record.state === 'building' ? stepOf(build) : undefined
    const changes = pendingAmendments(record).map(({ id }) => ({ id, seen: seenOf(id, record) }))
    const asks: SpecAsks = {
      ...(record.state === 'building' ? { build: seenOf('stop', record) } : {}), ...(changes.length ? { changes } : {}),
      ...(buildWorld.waitsForWord(record) ? { delivery: { waits: 'word', seen: seenOf('deliver', record) } } : {}),
    }
    const own: SpecProgress = live ? { workedMs: build.before.workedMs, spentUsd, turns: turns - 1, workingSince: sinceThen(build.startedAt) } : { workedMs, spentUsd, turns }
    return {
      ...own, ...(build.others ? totalProgress([own, build.others]) : {}),
      ...(build.facts.delivering ? { delivering: true } : {}), ...(step ? { step } : {}), ...(Object.keys(asks).length ? { asks } : {}),
    }
  },
  standing(record: SpecRecord): RailStanding | undefined {
    if (record.mode !== 'alone') return undefined
    const build = builds.get(record.id)
    if (record.state === 'stopped') return 'stopped'
    if (record.state !== 'building' && record.state !== 'delivered') return undefined
    if (build?.facts.delivering) return 'delivering'
    // A computer that is not there neither works nor follows its pull request.
    if (isGone(record.id) && (record.state === 'building' || build?.merge === 'pending')) return 'paused-network'
    if (record.state === 'building') return build?.queued ? 'queued' : 'working'
    return buildOf(record.id).merge === 'pending' ? 'watching-ci' : 'delivered'
  },
  rails: (projectId: string) => specWorld.all().filter(record => projectWorld.homeOf(record.id) === projectId).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).flatMap(record => {
    const standing = buildWorld.standing(record)
    if (!standing) return []
    const facts = buildWorld.facts(record), { criteria } = summarize(record, facts.notAccepted), rules = specWorld.rules(), { workedMs = 0, spentUsd = null, workingSince, step, total } = facts.usage ?? {}
    return [{ id: record.id, title: record.title, standing, ...(record.conversationId ? { conversationId: record.conversationId } : {}), ...(record.state === 'stopped' && record.stop ? { stop: record.stop } : {}), workedMs, spentUsd,
      ...(workingSince ? { workingSince } : {}), ...(total ? { total } : {}), ...(step ? { step } : {}),
      limit: rules.budget, criteria: { total: criteria.total, proven: criteria.proven }, ...(facts.log?.length ? { last: facts.log[facts.log.length - 1] } : {}), ...(record.delivery?.prUrl ? { prUrl: record.delivery.prUrl } : {}), updatedAt: record.updatedAt }]
  }).sort((a, b) => STANDINGS.indexOf(a.standing) - STANDINGS.indexOf(b.standing)),
  /** The files its agent has written so far on this computer: those of the steps whose criterion has its proof. */
  touched(record: SpecRecord) {
    if (holderOf(record.id)) return []
    const { script, others, done } = buildOf(record.id), proven = new Set(record.proofs.map(proof => proof.criterionId)), at = Date.parse(record.updatedAt)
    const files = new Map<string, { step: BuildScript['steps'][number]; kind: 'created' | 'modified' }>()
    // Of one that came from another computer, what was proven there says nothing of what is written here.
    for (const step of (script?.steps ?? []).filter(({ proofs }, index) => others ? index < done : proofs?.some(proof => proven.has(proof.criterionId)))) {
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
