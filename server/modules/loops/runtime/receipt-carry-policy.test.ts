import { beforeEach, describe, expect, it } from 'vitest'
import { initDb, type DbInstance } from '../../../db'
import {
  ReceiptCarrySettingsError, applyReceiptCarryOutcome, applyReceiptCarrySettings, emptyReceiptCarryState, parseReceiptCarrySettingsPatch, parseReceiptCarryState, readReceiptCarryState,
  receiptCarryModeFor, receiptCarryView, recordReceiptCarryOutcome, resolveReceiptCarryMode, updateReceiptCarrySettings,
  receiptCarryTrustKey, type ReceiptCarryOutcome, type ReceiptCarryState,
} from './receipt-carry-policy'

const IMPLEMENT = 'factory:implement', FLOW = 'factory:flow-spec'
const CAPABLE = { receiptCarry: 1 }
let counter = 0
const settled = (comparison: 'agreed' | 'disagreed' | 'inconclusive' | null, over: Partial<ReceiptCarryOutcome> & { carried?: boolean; planHash?: string } = {}): ReceiptCarryOutcome => ({
  loopId: over.loopId ?? IMPLEMENT, runId: over.runId ?? `run-${++counter}`, outcome: over.outcome ?? 'success', at: over.at ?? '2026-12-02T10:00:00.000Z',
  carry: over.carry !== undefined ? over.carry : { carried: over.carried ?? false, comparison, planHash: over.planHash ?? 'plan-1' },
})
const after = (state: ReceiptCarryState, ...outcomes: ReceiptCarryOutcome[]): ReceiptCarryState => outcomes.reduce((current, outcome) => applyReceiptCarryOutcome(current, outcome).state, state)
const agreedTimes = (n: number, over: Parameters<typeof settled>[1] = {}) => Array.from({ length: n }, () => settled('agreed', over))
/** A project whose person set automatic promotion themselves (it is on by default). */
const optedIn = (): ReceiptCarryState => applyReceiptCarrySettings(emptyReceiptCarryState(), { autoPromote: true }, 'now')

beforeEach(() => { counter = 0 })

describe('the mode a launch gets', () => {
  it('starts every project in compare and never trusts a loop that has not earned it', () => {
    const state = emptyReceiptCarryState()
    expect(state.settings).toEqual({ mode: 'compare', autoPromote: true, promoteAfter: 5, sampleEvery: 20 })
    expect(receiptCarryModeFor(state, IMPLEMENT)).toBe('compare')
    // The person allowing trust does not skip the earning.
    expect(receiptCarryModeFor(applyReceiptCarrySettings(state, { mode: 'trusted' }, 'now'), IMPLEMENT)).toBe('compare')
    expect(receiptCarryModeFor(applyReceiptCarrySettings(state, { mode: 'off' }, 'now'), IMPLEMENT)).toBe('off')
  })

  it('trusts a loop by itself once it earned it, and never over the person\'s own no', () => {
    const start = emptyReceiptCarryState()
    expect(after(start, ...agreedTimes(5)).settings.mode).toBe('trusted')
    for (const no of [{ mode: 'off' }, { mode: 'compare' }, { autoPromote: false }] as const) {
      // `compare` is already the default mode: setting it by hand is still the person's choice.
      const kept = after(applyReceiptCarrySettings(start, no, 'now'), ...agreedTimes(40))
      expect([kept.settings.mode, receiptCarryModeFor(kept, IMPLEMENT) === 'trusted'], JSON.stringify(no)).toEqual(['mode' in no ? no.mode : 'compare', false])
      expect(kept.history.some(entry => entry.event === 'promoted')).toBe(false)
    }
    const measured = after(applyReceiptCarrySettings(start, { mode: 'compare' }, 'now'), ...agreedTimes(40))
    expect(receiptCarryModeFor(applyReceiptCarrySettings(measured, { mode: 'trusted' }, 'now'), IMPLEMENT)).toBe('trusted')
    expect(applyReceiptCarryOutcome(applyReceiptCarrySettings(measured, { autoPromote: true }, 'now'), settled('agreed'))).toMatchObject({ transition: 'promoted', state: { settings: { mode: 'trusted' } } })
    expect(applyReceiptCarrySettings(start, { mode: 'compare', autoPromote: true }, 'now').settings).toMatchObject({ mode: 'compare', autoPromote: true })
  })

  it('earns its trust again after a disagreement, by itself', () => {
    const demoted = after(emptyReceiptCarryState(), ...agreedTimes(5), settled('disagreed'))
    expect(demoted.settings).toMatchObject({ mode: 'compare', autoPromote: true })
    expect(after(demoted, ...agreedTimes(4)).settings.mode).toBe('compare')
    expect(after(demoted, ...agreedTimes(5)).settings.mode).toBe('trusted')
  })

  it('promotes a loop after the configured consecutive agreements, and only that loop', () => {
    const four = after(optedIn(), ...agreedTimes(4))
    expect([four.settings.mode, receiptCarryModeFor(four, IMPLEMENT)]).toEqual(['compare', 'compare'])
    const fifth = applyReceiptCarryOutcome(four, settled('agreed'))
    expect(fifth.transition).toBe('promoted')
    expect(fifth.state.settings.mode).toBe('trusted')
    expect(receiptCarryModeFor(fifth.state, IMPLEMENT)).toBe('trusted')
    // Another recipe of the same project has proven nothing yet.
    expect(receiptCarryModeFor(fifth.state, FLOW)).toBe('compare')
    expect(fifth.state.history.at(-1)).toMatchObject({ event: 'promoted', reason: 'agreements', loopId: IMPLEMENT, mode: 'trusted' })
  })

  it('honours a configured threshold and the automatic promotion switch', () => {
    const quick = applyReceiptCarrySettings(optedIn(), { promoteAfter: 2 }, 'now')
    expect(after(quick, ...agreedTimes(2)).settings.mode).toBe('trusted')
    const manual = after(applyReceiptCarrySettings(optedIn(), { autoPromote: false }, 'now'), ...agreedTimes(7))
    expect([manual.settings.mode, receiptCarryModeFor(manual, IMPLEMENT)]).toEqual(['compare', 'compare'])
    // The loop earned it; the person's `trusted` is what was missing.
    expect(receiptCarryModeFor(applyReceiptCarrySettings(manual, { mode: 'trusted' }, 'now'), IMPLEMENT)).toBe('trusted')
  })

  it('counts an agreement only on a delivery, and nothing for an inconclusive comparison', () => {
    const state = after(emptyReceiptCarryState(), settled('agreed', { outcome: 'failed' }), settled('inconclusive'), settled('agreed'), settled('inconclusive'))
    expect(state.loops[IMPLEMENT]).toMatchObject({ agreed: 1, lastResult: 'inconclusive' })
    expect(state.settings.mode).toBe('compare')
  })

  it('ignores a run that carried and compared nothing, an invalid loop id and a run already counted', () => {
    const state = after(emptyReceiptCarryState(), settled('agreed', { runId: 'same' }))
    for (const outcome of [settled(null, { carry: null }), settled(null), settled('agreed', { loopId: 'not a loop id' }), settled('agreed', { runId: 'same' })]) {
      expect(applyReceiptCarryOutcome(state, outcome)).toEqual({ state, transition: null })
    }
  })
})

describe('demotion', () => {
  it('sends the project back to compare on one disagreement and makes every loop start over', () => {
    const trusted = after(optedIn(), ...agreedTimes(5), ...agreedTimes(3, { loopId: FLOW }))
    const result = applyReceiptCarryOutcome(trusted, settled('disagreed', { loopId: FLOW, outcome: 'failed', runId: 'red' }))
    expect(result.transition).toBe('demoted')
    expect(result.state.settings.mode).toBe('compare')
    expect([result.state.loops[IMPLEMENT]!.agreed, result.state.loops[FLOW]!.agreed]).toEqual([0, 0])
    expect(result.state.loops[FLOW]).toMatchObject({ lastResult: 'disagreed', lastRunId: 'red' })
    expect(receiptCarryModeFor(result.state, IMPLEMENT)).toBe('compare')
    expect(result.state.history.at(-1)).toMatchObject({ event: 'demoted', reason: 'disagreed', loopId: FLOW, runId: 'red', mode: 'compare' })
    // Trust is earned again from zero, not from where it was.
    expect(after(result.state, ...agreedTimes(4)).settings.mode).toBe('compare')
    expect(after(result.state, ...agreedTimes(5)).settings.mode).toBe('trusted')
  })

  it('resets the streak on a disagreement in compare mode and never turns an off project on', () => {
    const state = after(emptyReceiptCarryState(), ...agreedTimes(3))
    const result = applyReceiptCarryOutcome(state, settled('disagreed'))
    expect([result.transition, result.state.settings.mode, result.state.loops[IMPLEMENT]!.agreed]).toEqual([null, 'compare', 0])
    const off = applyReceiptCarrySettings(state, { mode: 'off' }, 'now')
    expect(applyReceiptCarryOutcome(off, settled('disagreed')).state.settings.mode).toBe('off')
  })

  it('starts a loop over when its verification plan changes', () => {
    const trusted = after(optedIn(), ...agreedTimes(5))
    const changed = applyReceiptCarryOutcome(trusted, settled('agreed', { planHash: 'plan-2' }))
    expect(changed.transition).toBe('plan_changed')
    expect(changed.state.loops[IMPLEMENT]).toMatchObject({ planHash: 'plan-2', agreed: 1 })
    // The project stays allowed to trust, but this loop no longer has: its next launch compares.
    expect([changed.state.settings.mode, receiptCarryModeFor(changed.state, IMPLEMENT)]).toEqual(['trusted', 'compare'])
    // A comparison that names no plan is not a plan change.
    expect(applyReceiptCarryOutcome(trusted, settled('agreed', { carry: { carried: false, comparison: 'agreed' } })).state.loops[IMPLEMENT]).toMatchObject({ planHash: 'plan-1', agreed: 6 })
  })

  it('binds trust to the project\'s own plan: a proposal that differs from ticket to ticket is not a plan change', () => {
    // Every ticket's architect proposes another command, so Core's planHash differs on each run; the configured checks never change.
    const ticket = (index: number, configuredPlanHash = 'configured-1') => settled('agreed', { runId: `ticket-${index}`, carry: { carried: false, comparison: 'agreed', planHash: `full-plan-${index}`, configuredPlanHash } })
    let state = optedIn()
    const transitions: unknown[] = []
    for (let index = 1; index <= 5; index += 1) { const result = applyReceiptCarryOutcome(state, ticket(index)); state = result.state; transitions.push(result.transition) }
    expect(transitions).toEqual([null, null, null, null, 'promoted'])
    expect(state.loops[IMPLEMENT]).toMatchObject({ agreed: 5, planHash: 'configured-1' })
    expect(state.history.filter(entry => entry.event === 'plan_changed')).toEqual([])
    expect(receiptCarryModeFor(state, IMPLEMENT)).toBe('trusted')
    expect(receiptCarryTrustKey({ planHash: 'full', configuredPlanHash: 'configured' })).toBe('configured')
    // A trusted run of yet another ticket keeps the trust: its configured plan is the one the trust was earned on.
    const carried = applyReceiptCarryOutcome(state, settled(null, { runId: 'ticket-6', carry: { carried: true, comparison: null, planHash: 'full-plan-6', configuredPlanHash: 'configured-1' } }))
    expect([carried.transition, carried.state.loops[IMPLEMENT]!.agreed, carried.state.loops[IMPLEMENT]!.carriedSinceAudit]).toEqual([null, 5, 1])
    // The project changed its configured checks: that IS another plan, compared or carried.
    const compared = applyReceiptCarryOutcome(state, ticket(7, 'configured-2'))
    expect([compared.transition, compared.state.loops[IMPLEMENT]!.agreed, compared.state.loops[IMPLEMENT]!.planHash]).toEqual(['plan_changed', 1, 'configured-2'])
    const trustedRun = applyReceiptCarryOutcome(state, settled(null, { runId: 'ticket-8', carry: { carried: true, comparison: null, planHash: 'full-plan-8', configuredPlanHash: 'configured-2' } }))
    expect([trustedRun.transition, trustedRun.state.loops[IMPLEMENT]!.agreed]).toEqual(['plan_changed', 0])
    expect(receiptCarryModeFor(trustedRun.state, IMPLEMENT)).toBe('compare')
  })

  it('earns no trust when Core cannot name the project\'s own plan: the full plan is the key, and it moves with every proposal', () => {
    // A plan made only of proposals (or a Core that does not publish the field): fail closed.
    const ticket = (index: number) => settled('agreed', { runId: `ticket-${index}`, carry: { carried: false, comparison: 'agreed', planHash: `full-plan-${index}` } })
    let state = optedIn()
    for (let index = 1; index <= 8; index += 1) state = applyReceiptCarryOutcome(state, ticket(index)).state
    expect(state.loops[IMPLEMENT]!.agreed).toBe(1)
    expect(state.settings.mode).toBe('compare')
    expect(receiptCarryTrustKey({ planHash: 'full' })).toBe('full')
    expect(receiptCarryTrustKey({})).toBeNull()
    // A run that names the configured plan after runs that did not is a change of key too, never trust inherited.
    const named = applyReceiptCarryOutcome(state, settled('agreed', { runId: 'named', carry: { carried: false, comparison: 'agreed', planHash: 'full-plan-9', configuredPlanHash: 'configured-1' } }))
    expect([named.transition, named.state.loops[IMPLEMENT]!.agreed]).toEqual(['plan_changed', 1])
  })

  it('stops trusting a loop whose plan changed under a TRUSTED run, where nothing was compared', () => {
    // The project added a check: the carried receipt names another plan than the trust was earned on.
    const trusted = after(optedIn(), ...agreedTimes(5), settled(null, { carried: true }))
    expect(receiptCarryModeFor(trusted, IMPLEMENT)).toBe('trusted')
    const changed = applyReceiptCarryOutcome(trusted, settled(null, { carried: true, planHash: 'plan-2', runId: 'new-plan' }))
    expect(changed.transition).toBe('plan_changed')
    expect(changed.state.loops[IMPLEMENT]).toMatchObject({ planHash: 'plan-2', agreed: 0, carriedSinceAudit: 0, lastResult: 'carried' })
    // The very next launch compares again, and trust is earned from zero on the new plan.
    expect(receiptCarryModeFor(changed.state, IMPLEMENT)).toBe('compare')
    expect(changed.state.history.at(-1)).toMatchObject({ event: 'plan_changed', loopId: IMPLEMENT, runId: 'new-plan' })
    expect(receiptCarryModeFor(after(changed.state, ...agreedTimes(4, { planHash: 'plan-2' })), IMPLEMENT)).toBe('compare')
    expect(receiptCarryModeFor(after(changed.state, ...agreedTimes(5, { planHash: 'plan-2' })), IMPLEMENT)).toBe('trusted')
    // A carried receipt that names no plan, or the same one, changes nothing.
    expect(applyReceiptCarryOutcome(trusted, settled(null, { carry: { carried: true, comparison: null } })).transition).toBeNull()
    expect(applyReceiptCarryOutcome(trusted, settled(null, { carried: true })).transition).toBeNull()
  })

  it('starts every loop over when the person sets compare by hand', () => {
    const trusted = after(optedIn(), ...agreedTimes(5))
    const pinned = applyReceiptCarrySettings(trusted, { mode: 'compare' }, '2026-12-03T00:00:00.000Z')
    expect([pinned.settings.mode, pinned.loops[IMPLEMENT]!.agreed, receiptCarryModeFor(pinned, IMPLEMENT)]).toEqual(['compare', 0, 'compare'])
    expect(pinned.history.at(-1)).toEqual({ at: '2026-12-03T00:00:00.000Z', event: 'set', reason: 'person', mode: 'compare' })
    // Changing a number alone neither resets nor logs a mode change.
    const tuned = applyReceiptCarrySettings(trusted, { sampleEvery: 10 }, 'now')
    expect([tuned.loops[IMPLEMENT]!.agreed, tuned.history.length]).toEqual([5, trusted.history.length])
  })
})

describe('audit of a trusted loop', () => {
  it('compares again once every sampleEvery deliveries, inside the run', () => {
    let state = applyReceiptCarrySettings(after(optedIn(), ...agreedTimes(5)), { sampleEvery: 3 }, 'now')
    expect(receiptCarryModeFor(state, IMPLEMENT)).toBe('trusted')
    state = after(state, settled(null, { carried: true }))
    expect(receiptCarryModeFor(state, IMPLEMENT)).toBe('trusted')
    state = after(state, settled(null, { carried: true }))
    // Two carried deliveries: the third launch is the audit.
    expect([state.loops[IMPLEMENT]!.carriedSinceAudit, receiptCarryModeFor(state, IMPLEMENT)]).toEqual([2, 'compare'])
    expect(receiptCarryView(state).loops[0]).toMatchObject({ loopId: IMPLEMENT, nextMode: 'compare', earned: true, auditDue: true, remaining: 0 })
    // An audit that learnt nothing stays due; one that agreed restores the carry.
    expect(receiptCarryModeFor(after(state, settled('inconclusive')), IMPLEMENT)).toBe('compare')
    const audited = after(state, settled('agreed'))
    expect([audited.loops[IMPLEMENT]!.carriedSinceAudit, receiptCarryModeFor(audited, IMPLEMENT)]).toEqual([0, 'trusted'])
    // An audit that disagreed demotes.
    expect(applyReceiptCarryOutcome(state, settled('disagreed'))).toMatchObject({ transition: 'demoted', state: { settings: { mode: 'compare' } } })
  })

  it('does not count a failed run that carried towards the audit', () => {
    const state = after(emptyReceiptCarryState(), ...agreedTimes(5), settled(null, { carried: true, outcome: 'failed' }))
    expect(state.loops[IMPLEMENT]).toMatchObject({ carriedSinceAudit: 0, lastResult: 'carried' })
  })
})

describe('settings validation', () => {
  it('accepts known keys in range and rejects everything else', () => {
    expect(parseReceiptCarrySettingsPatch({ mode: 'trusted', autoPromote: false, promoteAfter: 2, sampleEvery: 200 })).toEqual({ mode: 'trusted', autoPromote: false, promoteAfter: 2, sampleEvery: 200 })
    expect(parseReceiptCarrySettingsPatch({})).toEqual({})
    for (const input of [null, [], 'off', { mode: 'on' }, { mode: null }, { autoPromote: 1 }, { promoteAfter: 1 }, { promoteAfter: 51 }, { promoteAfter: 2.5 }, { promoteAfter: '5' }, { sampleEvery: 1 }, { sampleEvery: 201 }, { unknown: true }]) {
      expect(() => parseReceiptCarrySettingsPatch(input), JSON.stringify(input)).toThrow(ReceiptCarrySettingsError)
    }
  })

  it('reads a damaged stored value as compare with nothing earned, never as trust', () => {
    // Settings that cannot be read may hold the person's "no": no promotion.
    expect(parseReceiptCarryState('{broken', 'also broken')).toEqual({ ...emptyReceiptCarryState(), settings: { ...emptyReceiptCarryState().settings, autoPromote: false } })
    const state = parseReceiptCarryState(JSON.stringify({ mode: 'always', promoteAfter: 0, sampleEvery: 'x', autoPromote: 'no' }), JSON.stringify({ loops: { 'bad id!': { agreed: 9 }, [IMPLEMENT]: { agreed: -3, planHash: 7, lastResult: 'won' } }, countedRuns: 'x', history: [{ at: 1 }, { at: 'now', event: 'promoted', mode: 'trusted', reason: 'agreements' }] }))
    expect(state.settings).toEqual({ mode: 'compare', autoPromote: false, promoteAfter: 5, sampleEvery: 20 })
    expect(state.loops).toEqual({ [IMPLEMENT]: { planHash: null, agreed: 0, carriedSinceAudit: 0, lastResult: null, lastRunId: null, lastAt: null } })
    expect(state.history).toEqual([{ at: 'now', event: 'promoted', mode: 'trusted', reason: 'agreements' }])
  })
})

describe('storage in the project database', () => {
  let db: DbInstance
  beforeEach(() => { db = initDb(':memory:') })

  it('passes off to a Core that does not announce the capability, whatever the project earned', () => {
    updateReceiptCarrySettings(db, { autoPromote: true })
    for (const outcome of agreedTimes(5)) recordReceiptCarryOutcome(db, outcome)
    expect(resolveReceiptCarryMode(db, IMPLEMENT, CAPABLE)).toBe('trusted')
    expect([resolveReceiptCarryMode(db, IMPLEMENT, {}), resolveReceiptCarryMode(db, IMPLEMENT, undefined), resolveReceiptCarryMode(db, IMPLEMENT, { receiptCarry: 0 })]).toEqual(['off', 'off', 'off'])
    expect(resolveReceiptCarryMode(db, FLOW, CAPABLE)).toBe('compare')
  })

  it('persists outcomes and the person\'s changes, and counts a run once', () => {
    expect(resolveReceiptCarryMode(db, IMPLEMENT, CAPABLE)).toBe('compare')
    expect(recordReceiptCarryOutcome(db, settled('agreed', { runId: 'a' })).state.loops[IMPLEMENT]!.agreed).toBe(1)
    expect(recordReceiptCarryOutcome(db, settled('agreed', { runId: 'a' }))).toMatchObject({ transition: null, state: { loops: { [IMPLEMENT]: { agreed: 1 } } } })
    expect(recordReceiptCarryOutcome(db, settled(null, { carry: null, runId: 'b' })).transition).toBeNull()
    expect(readReceiptCarryState(db)).toMatchObject({ countedRuns: ['a'], loops: { [IMPLEMENT]: { agreed: 1, lastRunId: 'a' } } })
    expect(updateReceiptCarrySettings(db, { mode: 'off', promoteAfter: 3 }, '2026-12-03T00:00:00.000Z').settings).toMatchObject({ mode: 'off', promoteAfter: 3 })
    expect(resolveReceiptCarryMode(db, IMPLEMENT, CAPABLE)).toBe('off')
    // A refused change writes nothing.
    expect(() => updateReceiptCarrySettings(db, { mode: 'trusted', promoteAfter: 0 })).toThrow(ReceiptCarrySettingsError)
    expect(readReceiptCarryState(db).settings).toMatchObject({ mode: 'off', promoteAfter: 3 })
    expect(receiptCarryView(readReceiptCarryState(db))).toMatchObject({ mode: 'off', loops: [{ loopId: IMPLEMENT, nextMode: 'off', agreed: 1, remaining: 2, earned: false, auditDue: false }] })
  })

  it('reads the default when the project database has no state table', () => {
    const broken = { prepare: () => { throw new Error('no such table: queue_state') } } as unknown as DbInstance
    expect(readReceiptCarryState(broken)).toEqual(emptyReceiptCarryState())
    expect(resolveReceiptCarryMode(broken, IMPLEMENT, CAPABLE)).toBe('compare')
  })
})
