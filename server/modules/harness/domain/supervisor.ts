/**
 * The supervisor of a rail: what it decides, given what it sees. Pure.
 *
 * A rail is a Spec being built with nobody present. The supervisor is code, not a
 * model, and writes no code itself: it keeps the agent going and makes the rules
 * of the Spec hold. Every stop names the rule that caused it.
 */
import type { SpecMode, SpecRules, SpecState, SpecStop } from '../../specs/domain/spec-record'
import { RAIL_START_TEXT } from './instructions'

export type CiState = 'none' | 'pending' | 'passing' | 'failing' | 'conflict'
export interface RailFacts {
  state: SpecState
  mode?: SpecMode
  rules: SpecRules
  /** A turn of the agent is running now. */
  turnLive: boolean
  /** The agent has been given its first turn on this rail. */
  started: boolean
  /** Other rails already fill the places there are: this one waits its turn. */
  queued?: boolean
  /**
   * What holds the work, if anything: the provider's usage limit or the network (time that does not
   * count), or a spending limit of the project or of the app that is used up for now (`limit`):
   * nothing new is started or said until it resets or the person raises it.
   */
  held: 'no' | 'quota' | 'network' | 'limit'
  /** Time the agent has worked on this Spec, without the time it was held. */
  workedMs: number
  /** What it has spent; null when the provider does not say. */
  spentUsd: number | null
  /** Turns in a row that ended without the content changing and without a delivery. */
  idleTurns: number
  /** Its agent could not do its last turns, with nothing done in them: how many in a row, how long ago the last one failed, and why (see `SpecStop`). */
  failing?: { times: number; agoMs: number; code: NonNullable<SpecStop['code']>; said: string }
  /** How many verifications in a row ended with the same failure on the same content. */
  sameFailure: number
  /** Failures of Specrails itself in a row. */
  harnessFailures: number
  /** What the agent was already told, so it is told once. */
  told: { budget?: boolean; noProgress?: boolean }
  /** Nobody can go on in its mission until the person does something about it: why. Whatever it was told would be lost. */
  unattended?: Pick<SpecStop, 'rule' | 'reason'>
  /** After a delivery: what the pull request's checks say for the delivered commit, and whether the agent was already woken for it. */
  ci?: { state: CiState; wokenForThis: boolean; detail?: string }
}

export type RailAction =
  | { kind: 'none' }
  /** Held by the provider, the network or a spending limit, or waiting for checks or a place: nothing to do but wait. */
  | { kind: 'wait'; why: 'quota' | 'network' | 'limit' | 'ci' | 'queue' }
  /** Say something to the agent: a new turn when it is idle, a note into the turn when one is running. */
  | { kind: 'tell'; about: 'start' | 'continue' | 'budget' | 'noProgress' | 'ci' | 'conflict'; text: string }
  /** End the work without a delivery. `interrupt`: a turn is running and has to be cut first. */
  | { kind: 'stop'; rule: SpecStop['rule']; reason: string; code?: SpecStop['code']; interrupt: false }
  | { kind: 'stop'; rule: 'budget'; reason: string; code?: undefined; interrupt: true }
  /**
   * The rail is over and its delivery stands. `passing`: the checks of its pull request pass.
   * `budget`, `specrailsFailure`: a rule ran out after the delivery and they do not pass; nothing is
   * undone, the supervisor only stops looking after it. `mission`: its checks fail and there is nobody
   * to put them right. `interrupt`: a turn is running and has to be cut first, and then it is looked at again.
   */
  | { kind: 'finish'; why: 'passing' | 'mission'; interrupt: false }
  | { kind: 'finish'; why: 'budget' | 'specrailsFailure'; interrupt: boolean }

const BUDGET_WARNING_AT = 0.8
/** How many times in a row its agent may fail with nothing done. Once more is enough for what only the person puts right; anything else may pass, and the last try waits a little for it. */
const FAILED_TRIES = 3, LAST_TRY_AFTER_MS = 60_000
const FAILED: Record<NonNullable<SpecStop['code']>, string | null> = {
  signin: 'The provider of its agent asks the person to sign in.', notStarted: 'Its agent could not be started on this computer.', silent: 'Its agent ended one turn after another without an answer.', failed: null,
}

function budgetUsed(facts: RailFacts): { fraction: number; over: string | null } {
  const { minutes, spendUsd } = facts.rules.budget
  const time = minutes === null ? 0 : facts.workedMs / (minutes * 60_000)
  const spend = spendUsd === null || facts.spentUsd === null ? 0 : facts.spentUsd / spendUsd
  const over = time >= 1 ? `The ${minutes} ${minutes === 1 ? 'minute' : 'minutes'} of work set for this Spec ${minutes === 1 ? 'is' : 'are'} used up.` : spend >= 1 ? `The ${spendUsd} USD set for this Spec are spent.` : null
  return { fraction: Math.max(time, spend), over }
}

export const RAIL_TEXTS = {
  start: RAIL_START_TEXT,
  continue: 'Nobody is here to answer. If you were waiting for an answer, decide it yourself and record it with decide. You have neither delivered nor stopped: look at spec to see what is left and go on. Use stop only if you need something that only a person has.',
  budget: 'Most of the time or spend set for this Spec is used. Put what matters first: get to a delivery.',
  noProgress: 'The same failure keeps coming back and nothing is moving. Stop repeating it: look at it another way, or take a different approach.',
  ci: (detail: string): string => `The checks of your pull request failed.${detail ? `\n\n${detail}` : ''}\n\nPut it right and call deliver again: the new commits go to the same pull request.`,
  conflict: (detail: string): string => `The branch your work started from moved on and your pull request no longer merges cleanly.${detail ? `\n\n${detail}` : ''}\n\nBring your branch up to date with it, resolve the conflicts, and call deliver again.`,
  /** A live delivery: the person is here, so the fix is told and their yes asked before it goes out. */
  ciLive: (detail: string): string => `The checks of the pull request you delivered failed.${detail ? `\n\n${detail}` : ''}\n\nPut it right. The person is here: tell them what failed and what you changed, and ask before you deliver again; the new commits go to the same pull request.`,
  /** The person pressed the button that asks the agent to put its delivered pull request right; their press is the yes to deliver it again. */
  resolveConflict: (url: string, base: string): string => `The person asked you to resolve the conflicts of your pull request ${url} with ${base}: ${base} moved on since you delivered, and it no longer merges cleanly.\n\nBring ${base} into your branch with a merge (never a rebase: what was pushed stays as it is), resolve the conflicts so that both changes hold, run the tests, and call deliver: the new commits go to the same pull request. The person already said yes to delivering this.`,
  /** The same where there is no remote, and so no pull request. */
  resolveHere: (branch: string, base: string): string => `The person asked you to resolve the conflicts of your branch ${branch} with ${base}: ${base} moved on since you delivered, and it no longer merges cleanly. There is no remote: both are on this computer.\n\nBring ${base} into your branch with a merge (never a rebase: what was delivered stays as it is), resolve the conflicts so that both changes hold, run the tests, and call deliver: the new commits go to the same branch. The person already said yes to delivering this.`,
  fixChecks: (url: string, failing: string): string => `The person asked you to fix the failing checks of your pull request ${url}.${failing ? ` Failing: ${failing}.` : ''}\n\nFind out why they fail, put it right, run them, and call deliver: the new commits go to the same pull request. The person already said yes to delivering this.`,
  bringUpToDate: (url: string, base: string): string => `The person asked you to bring your pull request ${url} up to date with ${base}: the repository asks for it before merging.\n\nBring ${base} into your branch with a merge (never a rebase: what was pushed stays as it is), run the tests, and call deliver: the new commits go to the same pull request. The person already said yes to delivering this.`,
  conflictLive: (detail: string): string => `The branch your work started from moved on and the pull request you delivered no longer merges cleanly.${detail ? `\n\n${detail}` : ''}\n\nBring your branch up to date and resolve the conflicts. The person is here: tell them, and ask before you deliver again.`,
} as const

export function superviseRail(facts: RailFacts): RailAction {
  const building = facts.state === 'building', delivered = facts.state === 'delivered'
  // Built with the person: only its delivery is watched. Its checks speak to the agent, which tells the person;
  // no limit, queue or progress rule applies (the person is there).
  if (facts.mode === 'live') {
    if (!delivered || facts.turnLive) return { kind: 'none' }
    const ci = facts.ci
    if (!ci || ci.state === 'none' || ci.state === 'passing') return { kind: 'finish', why: 'passing', interrupt: false }
    if (ci.state === 'pending' || ci.wokenForThis) return { kind: 'wait', why: 'ci' }
    return ci.state === 'conflict' ? { kind: 'tell', about: 'conflict', text: RAIL_TEXTS.conflictLive(ci.detail ?? '') } : { kind: 'tell', about: 'ci', text: RAIL_TEXTS.ciLive(ci.detail ?? '') }
  }
  if (facts.mode !== 'alone' || !(building || delivered)) return { kind: 'none' }
  const budget = budgetUsed(facts)
  // Once delivered, a rail never "stops": the delivery stands. When a rule runs out it just ends,
  // and it ends once, so nothing is said to the agent again and again. With its checks passing, or none
  // to pass, nothing was left to do: it is as ready as any other. While a turn runs they are not known.
  if (delivered && (budget.over || facts.harnessFailures > facts.rules.specrailsFailure.retries)) {
    const isReady = !facts.turnLive && (!facts.ci || facts.ci.state === 'none' || facts.ci.state === 'passing')
    return isReady ? { kind: 'finish', why: 'passing', interrupt: false } : { kind: 'finish', why: budget.over ? 'budget' : 'specrailsFailure', interrupt: facts.turnLive }
  }
  if (facts.turnLive) {
    // A turn is running: only the limits speak. The rest waits until it ends.
    if (budget.over) return { kind: 'stop', rule: 'budget', reason: budget.over, interrupt: true }
    if (budget.fraction >= BUDGET_WARNING_AT && !facts.told.budget) return { kind: 'tell', about: 'budget', text: RAIL_TEXTS.budget }
    return { kind: 'none' }
  }
  if (facts.unattended) {
    if (building) return { kind: 'stop', ...facts.unattended, interrupt: false }
    if (facts.ci?.state === 'pending') return { kind: 'wait', why: 'ci' }
    return { kind: 'finish', why: facts.ci?.state === 'failing' || facts.ci?.state === 'conflict' ? 'mission' : 'passing', interrupt: false }
  }
  if (facts.held !== 'no') return { kind: 'wait', why: facts.held }
  const { failing } = facts
  if (building && failing) {
    const { times, code, said } = failing
    if (times >= (code === 'signin' || code === 'notStarted' ? 2 : FAILED_TRIES)) return { kind: 'stop', rule: 'noProgress', code, reason: FAILED[code] ?? said, interrupt: false }
    if (times === FAILED_TRIES - 1 && failing.agoMs < LAST_TRY_AFTER_MS) return { kind: 'none' }
  }
  if (!facts.started) return facts.queued ? { kind: 'wait', why: 'queue' } : { kind: 'tell', about: 'start', text: RAIL_TEXTS.start }
  if (facts.harnessFailures > facts.rules.specrailsFailure.retries) return { kind: 'stop', rule: 'specrailsFailure', reason: `Specrails itself failed ${facts.harnessFailures} times in a row.`, interrupt: false }
  if (budget.over) return { kind: 'stop', rule: 'budget', reason: budget.over, interrupt: false }
  if (delivered) {
    const ci = facts.ci
    if (!ci || ci.state === 'none' || ci.state === 'passing') return { kind: 'finish', why: 'passing', interrupt: false }
    if (ci.state === 'pending' || ci.wokenForThis) return { kind: 'wait', why: 'ci' }
    return ci.state === 'conflict' ? { kind: 'tell', about: 'conflict', text: RAIL_TEXTS.conflict(ci.detail ?? '') } : { kind: 'tell', about: 'ci', text: RAIL_TEXTS.ci(ci.detail ?? '') }
  }
  const stuck = facts.rules.noProgress
  if (stuck) {
    const repeats = Math.max(facts.sameFailure, facts.idleTurns)
    if (repeats >= stuck.stopAt) return { kind: 'stop', rule: 'noProgress', interrupt: false, reason: facts.sameFailure >= stuck.stopAt ? `The same verification failed ${facts.sameFailure} times on content that did not change.` : `${facts.idleTurns} turns in a row ended without anything changing.` }
    if (repeats >= stuck.warnAt && !facts.told.noProgress) return { kind: 'tell', about: 'noProgress', text: RAIL_TEXTS.noProgress }
  }
  return { kind: 'tell', about: 'continue', text: RAIL_TEXTS.continue }
}
