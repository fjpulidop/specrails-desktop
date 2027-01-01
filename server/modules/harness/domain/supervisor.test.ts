import { describe, expect, it } from 'vitest'
import { DEFAULT_SPEC_RULES } from '../../specs/domain/spec-record'
import { RAIL_TEXTS, superviseRail, type CiState, type RailAction, type RailFacts } from './supervisor'

const facts = (over: Partial<RailFacts> = {}): RailFacts => ({ state: 'building', mode: 'alone', rules: DEFAULT_SPEC_RULES, turnLive: false, started: true, held: 'no', workedMs: 10 * 60_000, spentUsd: 1, idleTurns: 0, sameFailure: 0, harnessFailures: 0, told: {}, ...over })

describe('the supervisor of a rail', () => {
  it('watches only the checks of a delivery built with the person present, and tells its agent to bring the person in', () => {
    const live = (over: Partial<RailFacts>): RailFacts => facts({ mode: 'live', state: 'delivered', ...over })
    expect(superviseRail(facts({ mode: 'live', state: 'building' }))).toEqual({ kind: 'none' })
    expect(superviseRail(live({ ci: { state: 'pending', wokenForThis: false } }))).toEqual({ kind: 'wait', why: 'ci' })
    expect(superviseRail(live({ ci: { state: 'failing', wokenForThis: false, detail: 'lint' } }))).toEqual({ kind: 'tell', about: 'ci', text: RAIL_TEXTS.ciLive('lint') })
    expect(superviseRail(live({ ci: { state: 'failing', wokenForThis: true } }))).toEqual({ kind: 'wait', why: 'ci' })
    expect(superviseRail(live({ ci: { state: 'conflict', wokenForThis: false } }))).toMatchObject({ kind: 'tell', about: 'conflict' })
    expect(superviseRail(live({ ci: { state: 'passing', wokenForThis: false } }))).toEqual({ kind: 'finish', why: 'passing', interrupt: false })
    expect(superviseRail(live({ turnLive: true, ci: { state: 'failing', wokenForThis: false } }))).toEqual({ kind: 'none' })
    // No limit speaks to a live build, however much work went into it.
    expect(superviseRail(live({ workedMs: 10_000 * 60_000, ci: { state: 'pending', wokenForThis: false } }))).toEqual({ kind: 'wait', why: 'ci' })
  })

  it('leaves alone what is not a rail: a Spec built with the person present, or one that is not being built', () => {
    expect(superviseRail(facts({ mode: 'live' }))).toEqual({ kind: 'none' })
    for (const state of ['intent', 'saved', 'stopped', 'closed', 'discarded'] as const) expect(superviseRail(facts({ state }))).toEqual({ kind: 'none' })
  })

  it('tells the agent to go on when a turn ends without a delivery or a stop', () => {
    expect(superviseRail(facts())).toEqual({ kind: 'tell', about: 'continue', text: RAIL_TEXTS.continue })
    expect(RAIL_TEXTS.continue).toContain('decide it yourself and record it')
    expect(superviseRail(facts({ turnLive: true }))).toEqual({ kind: 'none' })
  })

  it('gives the agent its first turn, unless the places there are already full', () => {
    expect(superviseRail(facts({ started: false }))).toEqual({ kind: 'tell', about: 'start', text: RAIL_TEXTS.start })
    expect(superviseRail(facts({ started: false, queued: true }))).toEqual({ kind: 'wait', why: 'queue' })
    // One that waited gave its place to another: it asks for one as the others do.
    expect(superviseRail(facts({ queued: true }))).toEqual({ kind: 'wait', why: 'queue' })
  })

  it('with nobody to go on in its mission, what is being built stops, and a delivery is looked after until somebody would have to put it right', () => {
    const unattended = { rule: 'missionArchived' as const, reason: 'Its mission was archived.' }
    for (const over of [{}, { started: false }, { started: false, queued: true }, { held: 'quota' as const }]) expect(superviseRail(facts({ unattended, ...over }))).toEqual({ kind: 'stop', ...unattended, interrupt: false })
    // What it is saying is not cut: it may be about to deliver.
    expect(superviseRail(facts({ unattended, turnLive: true }))).toEqual({ kind: 'none' })
    const delivered = (ci?: RailFacts['ci']): RailAction => superviseRail(facts({ state: 'delivered', unattended, ...(ci ? { ci } : {}) }))
    expect(delivered({ state: 'pending', wokenForThis: false })).toEqual({ kind: 'wait', why: 'ci' })
    for (const ci of [undefined, { state: 'passing' as const, wokenForThis: false }]) expect(delivered(ci)).toEqual({ kind: 'finish', why: 'passing', interrupt: false })
    for (const state of ['failing', 'conflict'] as const) for (const wokenForThis of [false, true]) expect(delivered({ state, wokenForThis })).toEqual({ kind: 'finish', why: 'mission', interrupt: false })
  })

  it('cuts a turn for what its list leaves free of the plan, and for nothing else that only holds it', () => {
    expect(superviseRail(facts({ held: 'plan', turnLive: true }))).toEqual({ kind: 'wait', why: 'plan', interrupt: true })
    expect(superviseRail(facts({ held: 'plan' }))).toEqual({ kind: 'wait', why: 'plan' })
    for (const held of ['quota', 'limit', 'hour', 'network'] as const) expect(superviseRail(facts({ held, turnLive: true })), held).toEqual({ kind: 'none' })
    // What the person asks for goes on.
    expect(superviseRail(facts({ held: 'plan', turnLive: true, isAsked: true }))).toEqual({ kind: 'none' })
  })

  it('waits while the provider or the network holds the work', () => {
    expect(superviseRail(facts({ held: 'quota' }))).toEqual({ kind: 'wait', why: 'quota' })
    expect(superviseRail(facts({ held: 'network' }))).toEqual({ kind: 'wait', why: 'network' })
  })

  it('while a spending limit of the project or the app is used up: lets a running turn end, then starts nothing and says nothing', () => {
    expect(superviseRail(facts({ held: 'limit', turnLive: true }))).toEqual({ kind: 'none' })
    expect(superviseRail(facts({ held: 'limit' }))).toEqual({ kind: 'wait', why: 'limit' })
    expect(superviseRail(facts({ held: 'limit', started: false }))).toEqual({ kind: 'wait', why: 'limit' })
    // The Spec's own limit still speaks over it.
    expect(superviseRail(facts({ held: 'limit', turnLive: true, workedMs: 241 * 60_000 }))).toMatchObject({ kind: 'stop', rule: 'budget', interrupt: true })
  })

  it('warns once when most of the budget is used, and stops when it is gone, cutting a running turn', () => {
    const near = { workedMs: 200 * 60_000 }
    expect(superviseRail(facts({ ...near, turnLive: true }))).toEqual({ kind: 'tell', about: 'budget', text: RAIL_TEXTS.budget })
    expect(superviseRail(facts({ ...near, turnLive: true, told: { budget: true } }))).toEqual({ kind: 'none' })
    expect(superviseRail(facts({ workedMs: 240 * 60_000, turnLive: true }))).toMatchObject({ kind: 'stop', rule: 'budget', interrupt: true, reason: 'The 240 minutes of work set for this Spec are used up.' })
    expect(superviseRail(facts({ workedMs: 241 * 60_000 }))).toMatchObject({ kind: 'stop', rule: 'budget', interrupt: false })
    // Launched again without more room, it does not begin a turn that would be cut at once.
    expect(superviseRail(facts({ workedMs: 241 * 60_000, started: false }))).toMatchObject({ kind: 'stop', rule: 'budget', interrupt: false })
    expect(superviseRail(facts({ rules: { ...DEFAULT_SPEC_RULES, budget: { minutes: 1, spendUsd: null } }, workedMs: 61_000 }))).toMatchObject({ reason: 'The 1 minute of work set for this Spec is used up.' })
    const spend = { ...DEFAULT_SPEC_RULES, budget: { minutes: null, spendUsd: 10 } }
    expect(superviseRail(facts({ rules: spend, workedMs: 9_999 * 60_000, spentUsd: 9 }))).toMatchObject({ kind: 'tell', about: 'continue' })
    expect(superviseRail(facts({ rules: spend, spentUsd: 10 }))).toMatchObject({ kind: 'stop', rule: 'budget', reason: 'The 10 USD set for this Spec are spent.' })
    // A provider that does not report cost cannot run out of a spend limit; the time limit still holds.
    expect(superviseRail(facts({ rules: { ...DEFAULT_SPEC_RULES, budget: { minutes: 60, spendUsd: 1 } }, spentUsd: null, workedMs: 30 * 60_000 }))).toMatchObject({ kind: 'tell', about: 'continue' })
    expect(superviseRail(facts({ rules: { ...DEFAULT_SPEC_RULES, budget: { minutes: null, spendUsd: null } }, workedMs: 99_999 * 60_000, spentUsd: 9_999 }))).toMatchObject({ kind: 'tell', about: 'continue' })
  })

  it('says once to change approach when the same failure repeats, then stops', () => {
    expect(superviseRail(facts({ sameFailure: 2 }))).toMatchObject({ kind: 'tell', about: 'continue' })
    expect(superviseRail(facts({ sameFailure: 3 }))).toEqual({ kind: 'tell', about: 'noProgress', text: RAIL_TEXTS.noProgress })
    expect(superviseRail(facts({ sameFailure: 4, told: { noProgress: true } }))).toMatchObject({ kind: 'tell', about: 'continue' })
    expect(superviseRail(facts({ sameFailure: 6, told: { noProgress: true } }))).toMatchObject({ kind: 'stop', rule: 'noProgress', reason: 'The same verification failed 6 times on content that did not change.' })
    expect(superviseRail(facts({ idleTurns: 6, told: { noProgress: true } }))).toMatchObject({ kind: 'stop', rule: 'noProgress', reason: '6 turns in a row ended without anything changing.' })
    // The person can switch the rule off for a Spec.
    expect(superviseRail(facts({ sameFailure: 50, rules: { ...DEFAULT_SPEC_RULES, noProgress: null } }))).toMatchObject({ kind: 'tell', about: 'continue' })
    expect(superviseRail(facts({ sameFailure: 4, rules: { ...DEFAULT_SPEC_RULES, noProgress: { warnAt: 2, stopAt: 4 } } }))).toMatchObject({ kind: 'stop', rule: 'noProgress' })
  })

  it('stops with the reason of its agent when it fails one turn after another, and tries once more only what may pass by itself', () => {
    const failing = (code: NonNullable<RailFacts['failing']>['code'], times: number, agoMs = 5 * 60_000): RailAction => superviseRail(facts({ failing: { times, agoMs, code, said: 'The model does not exist.' } }))
    for (const code of ['signin', 'notStarted'] as const) {
      expect(failing(code, 1), code).toMatchObject({ kind: 'tell', about: 'continue' })
      expect(failing(code, 2), code).toMatchObject({ kind: 'stop', rule: 'noProgress', code, interrupt: false })
    }
    for (const code of ['silent', 'failed'] as const) {
      // The last try waits a little, in case it passes.
      expect(failing(code, 2, 30_000), code).toEqual({ kind: 'none' })
      expect(failing(code, 2), code).toMatchObject({ kind: 'tell', about: 'continue' })
      expect(failing(code, 3, 0), code).toMatchObject({ kind: 'stop', rule: 'noProgress', code })
    }
    expect(failing('failed', 3)).toMatchObject({ reason: 'The model does not exist.' })
    expect(failing('signin', 2)).toMatchObject({ reason: 'The provider of its agent asks the person to sign in.' })
    const three = { times: 3, agoMs: 0, code: 'failed' as const, said: 'x' }
    // The person may have switched off the rule about what the agent does over and over: this one does nothing.
    expect(superviseRail(facts({ failing: three, rules: { ...DEFAULT_SPEC_RULES, noProgress: null } }))).toMatchObject({ kind: 'stop' })
    // What holds it passes by itself, and what was delivered stands.
    expect(superviseRail(facts({ failing: three, held: 'quota' }))).toEqual({ kind: 'wait', why: 'quota' })
    expect(superviseRail(facts({ failing: three, state: 'delivered' }))).toEqual({ kind: 'finish', why: 'passing', interrupt: false })
  })

  it('stops when Specrails itself keeps failing, past the retries the Spec allows', () => {
    expect(superviseRail(facts({ harnessFailures: 1 }))).toMatchObject({ kind: 'tell', about: 'continue' })
    expect(superviseRail(facts({ harnessFailures: 2 }))).toMatchObject({ kind: 'stop', rule: 'specrailsFailure' })
    expect(superviseRail(facts({ harnessFailures: 2, rules: { ...DEFAULT_SPEC_RULES, specrailsFailure: { retries: 3 } } }))).toMatchObject({ kind: 'tell', about: 'continue' })
  })

  it('after a delivery, wakes the agent once per failure of the pull request’s checks, and finishes when they pass', () => {
    const delivered = (ci?: RailFacts['ci']) => facts({ state: 'delivered', ...(ci ? { ci } : {}) })
    expect(superviseRail(delivered({ state: 'pending', wokenForThis: false }))).toEqual({ kind: 'wait', why: 'ci' })
    expect(superviseRail(delivered({ state: 'failing', wokenForThis: false, detail: 'test: 2 failed' }))).toEqual({ kind: 'tell', about: 'ci', text: RAIL_TEXTS.ci('test: 2 failed') })
    expect(superviseRail(delivered({ state: 'failing', wokenForThis: true }))).toEqual({ kind: 'wait', why: 'ci' })
    expect(superviseRail(delivered({ state: 'conflict', wokenForThis: false }))).toMatchObject({ kind: 'tell', about: 'conflict' })
    expect(superviseRail(delivered({ state: 'passing', wokenForThis: false }))).toEqual({ kind: 'finish', why: 'passing', interrupt: false })
    expect(superviseRail(delivered({ state: 'none', wokenForThis: false }))).toEqual({ kind: 'finish', why: 'passing', interrupt: false })
    expect(superviseRail(delivered())).toEqual({ kind: 'finish', why: 'passing', interrupt: false })
    expect(superviseRail(facts({ state: 'delivered', turnLive: true, ci: { state: 'failing', wokenForThis: true } }))).toEqual({ kind: 'none' })
  })

  it('never stops what was delivered: when a rule runs out afterwards the rail ends, and the delivery stands', () => {
    for (const [why, ranOut] of [['budget', { workedMs: 241 * 60_000 }], ['specrailsFailure', { harnessFailures: 2 }]] as const) {
      const ends = (state?: CiState): RailAction => superviseRail(facts({ state: 'delivered', ...ranOut, ...(state && { ci: { state, wokenForThis: false } }) }))
      // Fixing the checks counts against the same limit; once it is used up the rail is over, though they do not pass.
      for (const state of ['failing', 'conflict', 'pending'] as const) expect(ends(state), state).toEqual({ kind: 'finish', why, interrupt: false })
      // With all of them passing, or none to pass, nothing was left to do: it is as ready as any other.
      for (const state of ['passing', 'none', undefined] as const) expect(ends(state), state).toEqual({ kind: 'finish', why: 'passing', interrupt: false })
      // A turn that is putting the checks right is cut: it has no limit left to work with.
      expect(superviseRail(facts({ state: 'delivered', turnLive: true, ...ranOut }))).toEqual({ kind: 'finish', why, interrupt: true })
    }
    // While it is still being built the same rules stop it, with the rule named.
    expect(superviseRail(facts({ workedMs: 241 * 60_000 }))).toMatchObject({ kind: 'stop', rule: 'budget' })
  })

  it('neither cuts nor speaks into a turn that the person asked for, whatever ran out', () => {
    const delivered = { state: 'delivered' as const }, over = { workedMs: 241 * 60_000 }
    for (const ranOut of [over, { workedMs: 200 * 60_000 }, { ...delivered, ...over }, { ...delivered, harnessFailures: 2 }, { ...over, undelivered: { why: 'network' as const, isDue: false } }]) {
      const about = JSON.stringify(ranOut), live = facts({ ...ranOut, turnLive: true })
      expect(superviseRail(live), about).not.toEqual({ kind: 'none' })
      expect(superviseRail({ ...live, isAsked: true }), about).toEqual({ kind: 'none' })
    }
  })
})
