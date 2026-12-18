import { describe, expect, it } from 'vitest'
import { decideRenewal, renewalContextPercent, renewalThresholdReached, renewalWaitsOn, type RenewalInput, type RenewalLiveWork } from '../domain/renewal-policy'
import { SESSION_RENEWAL_DEFAULTS, parseSessionRenewalSetting, readSessionRenewalSetting, resolveSessionRenewal } from '../../../shared/session-renewal-settings'

const idle: RenewalLiveWork = { turn: false, backgroundTurn: false, queuedInputs: 0, liveSubagents: 0 }
const busy: RenewalLiveWork = { turn: true, backgroundTurn: true, queuedInputs: 2, liveSubagents: 1 }
const settings = { ...SESSION_RENEWAL_DEFAULTS }
const input = (patch: Partial<RenewalInput>): RenewalInput => ({ settings, context: { usedTokens: 130_000, windowTokens: 200_000 }, trigger: 'step-boundary', pending: null, live: idle, ...patch })

describe('decideRenewal: the policy table', () => {
  const rows: Array<[string, Partial<RenewalInput>, ReturnType<typeof decideRenewal>]> = [
    ['boundary past the share, safe point → renew', {}, { kind: 'renew', reason: 'threshold' }],
    ['boundary past the share, work live → pending with what it waits on', { live: busy }, { kind: 'pending', reason: 'threshold', waitsOn: ['turn', 'background-turn', 'queued-input', 'sub-agents'] }],
    ['boundary below both thresholds → none', { context: { usedTokens: 40_000, windowTokens: 200_000 } }, { kind: 'none', reason: 'below-threshold' }],
    ['boundary past the ABSOLUTE tokens on a large window → renew', { context: { usedTokens: 210_000, windowTokens: 1_000_000 } }, { kind: 'renew', reason: 'threshold' }],
    ['boundary with a measured percent only → it decides', { context: { usedTokens: null, windowTokens: null, percent: 61 } }, { kind: 'renew', reason: 'threshold' }],
    ['boundary with tokens but no window, below the absolute count → none', { context: { usedTokens: 150_000, windowTokens: null } }, { kind: 'none', reason: 'below-threshold' }],
    ['boundary unmeasured → none (never estimated)', { context: null }, { kind: 'none', reason: 'unmeasured' }],
    ['boundary with an empty measurement → none', { context: { usedTokens: null, windowTokens: 200_000 } }, { kind: 'none', reason: 'unmeasured' }],
    ['mode off → none even past the threshold', { settings: { ...settings, mode: 'off' } }, { kind: 'none', reason: 'off' }],
    ['mode off drops a threshold request pending from before', { settings: { ...settings, mode: 'off' }, trigger: 'recheck', pending: 'threshold' }, { kind: 'none', reason: 'off' }],
    ['re-check with nothing pending → none (only a boundary requests)', { trigger: 'recheck' }, { kind: 'none', reason: 'no-boundary' }],
    ['re-check of a pending request, still live → pending', { trigger: 'recheck', pending: 'threshold', live: { ...idle, liveSubagents: 2 } }, { kind: 'pending', reason: 'threshold', waitsOn: ['sub-agents'] }],
    ['re-check of a pending request, safe → renew (no new measurement needed)', { trigger: 'recheck', pending: 'threshold', context: null }, { kind: 'renew', reason: 'threshold' }],
    ['forced while idle → renew whatever the mode and context', { trigger: 'force', settings: { ...settings, mode: 'off' }, context: null }, { kind: 'renew', reason: 'forced' }],
    ['forced while live → pending', { trigger: 'force', live: { ...idle, queuedInputs: 1 } }, { kind: 'pending', reason: 'forced', waitsOn: ['queued-input'] }],
    ['a forced request pending survives mode off', { trigger: 'recheck', pending: 'forced', settings: { ...settings, mode: 'off' } }, { kind: 'renew', reason: 'forced' }],
  ]
  it.each(rows)('%s', (_name, patch, expected) => {
    expect(decideRenewal(input(patch))).toEqual(expected)
  })

  it('reads the context share from the tokens or the measured percent', () => {
    expect(renewalContextPercent({ usedTokens: 63_000, windowTokens: 100_000 })).toBe(63)
    expect(renewalContextPercent({ usedTokens: 63_000, windowTokens: 100_000, percent: 70 })).toBe(70)
    expect(renewalContextPercent({ usedTokens: 63_000, windowTokens: null })).toBeNull()
    expect(renewalThresholdReached(settings, { usedTokens: 120_000, windowTokens: 200_000 })).toBe(true)
    expect(renewalThresholdReached(settings, { usedTokens: 118_000, windowTokens: 200_000 })).toBe(false)
    expect(renewalWaitsOn(idle)).toEqual([])
  })
})

describe('session renewal settings', () => {
  it('Intent is on by default, plain missions are off', () => {
    expect(resolveSessionRenewal({ surface: 'intent' })).toMatchObject({ mode: 'step-boundary', atPercent: 60, atTokens: 200_000, source: { mode: 'default' } })
    expect(resolveSessionRenewal({ surface: 'mission', app: { mode: 'step-boundary' } })).toMatchObject({ mode: 'off' })
  })

  it('project override > app value > default, key by key', () => {
    const resolved = resolveSessionRenewal({ surface: 'intent', app: { atPercent: 50, atTokens: 150_000 }, project: { atTokens: 300_000 } })
    expect(resolved).toEqual({ mode: 'step-boundary', atPercent: 50, atTokens: 300_000, resumeWith: 'handoff', source: { mode: 'default', atPercent: 'app', atTokens: 'project', resumeWith: 'default' } })
    expect(resolveSessionRenewal({ surface: 'intent', app: { resumeWith: 'history' } })).toMatchObject({ resumeWith: 'history', source: { resumeWith: 'app' } })
    expect(resolveSessionRenewal({ surface: 'intent', app: { resumeWith: 'history' }, project: { resumeWith: 'handoff' } })).toMatchObject({ resumeWith: 'handoff', source: { resumeWith: 'project' } })
    expect(resolveSessionRenewal({ surface: 'intent', app: { mode: 'off' } }).mode).toBe('off')
    expect(resolveSessionRenewal({ surface: 'intent', app: { mode: 'off' }, project: { mode: 'step-boundary' } }).mode).toBe('step-boundary')
  })

  it('parses strictly and reads tolerantly', () => {
    expect(parseSessionRenewalSetting({ mode: 'off', atPercent: 70 })).toEqual({ mode: 'off', atPercent: 70 })
    expect(parseSessionRenewalSetting({ resumeWith: 'history' })).toEqual({ resumeWith: 'history' })
    expect(parseSessionRenewalSetting(null)).toBeNull()
    expect(parseSessionRenewalSetting({})).toBeNull()
    for (const bad of [{ mode: 'always' }, { atPercent: 5 }, { atPercent: 60.5 }, { atTokens: 1000 }, { other: 1 }, { resumeWith: 'summary' }, 'on', []]) {
      expect(() => parseSessionRenewalSetting(bad)).toThrow(/sessionRenewal/)
    }
    expect(readSessionRenewalSetting('{"atTokens":250000}')).toEqual({ atTokens: 250_000 })
    expect(readSessionRenewalSetting('{"atTokens":1}')).toBeNull()
    expect(readSessionRenewalSetting('not json')).toBeNull()
  })
})
