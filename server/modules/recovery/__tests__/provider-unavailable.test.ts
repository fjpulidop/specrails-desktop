import { describe, expect, it } from 'vitest'
import { autoContinueVerdict, PROVIDER_OUTAGE_WAIT_MS } from '../continuation'
import { deriveFailureDiagnosis, parseCoreFailure, rankRemedies } from '../domain'

// The night of 2026-11-19: four codex runs refused by codex's account routing service within one minute.
const ROUTING = 'codex execution failed (exit 1). workspace routing discovery failed'

describe('provider outage (contract 5.17)', () => {
  it('reads Core 5.17 provider_unavailable as a known, continuable cause', () => {
    const core = { kind: 'provider_unavailable', confidence: 'high', phase: 'architect', resumablePhase: 'architect', detail: "The provider's service was unavailable for a moment (codex: workspace routing discovery failed); nothing about the work is wrong, and continuing re-runs the same step." }
    expect(parseCoreFailure(core)).toMatchObject({ kind: 'provider_unavailable', confidence: 'high' })
    const d = deriveFailureDiagnosis({ outcome: 'failed', core, errorText: ROUTING })
    expect(d).toMatchObject({ kind: 'provider_unavailable', resumablePhase: 'architect' })
    expect(rankRemedies(d)).toEqual(['continue', 'open-logs', 'retry'])
  })

  it('names an older Core\'s "crash" by the provider\'s own words', () => {
    const d = deriveFailureDiagnosis({ outcome: 'failed', stepId: 'reviewer', errorText: ROUTING,
      core: { kind: 'crash', confidence: 'high', phase: 'reviewer', rounds: 15, resumablePhase: 'reviewer', detail: ROUTING } })
    expect(d).toMatchObject({ kind: 'provider_unavailable', confidence: 'high', phase: 'reviewer', resumablePhase: 'reviewer', rounds: 15 })
    expect(d.detail).toBe("The provider's service was unavailable for a moment (codex: workspace routing discovery failed); nothing about the work is wrong, and continuing re-runs the same step.")
    expect(deriveFailureDiagnosis({ outcome: 'failed', errorText: 'claude execution failed (exit 1). API Error: 529 {"type":"error","error":{"type":"overloaded_error"}}' }).kind).toBe('provider_unavailable')
  })

  it('never turns a usage limit, a verification failure or a real crash into an outage', () => {
    expect(deriveFailureDiagnosis({ outcome: 'failed', errorText: 'codex execution failed (exit 1). You’ve hit your usage limit. Try again at 3:32 AM.' }).kind).toBe('provider_limit')
    expect(deriveFailureDiagnosis({ outcome: 'failed', errorText: 'Verification failed: npm test — connect ECONNRESET 127.0.0.1:5432' }).kind).not.toBe('provider_unavailable')
    expect(deriveFailureDiagnosis({ outcome: 'failed', core: { kind: 'crash', confidence: 'high', detail: 'codex exited without a successful final result' } }).kind).toBe('crash')
  })

  it('continues by itself only after waiting the outage out', () => {
    const diagnosis = deriveFailureDiagnosis({ outcome: 'failed', errorText: ROUTING, stepId: 'architect' })
    expect(autoContinueVerdict({ enabled: true, outcome: 'failed', diagnosis, chainAlreadyContinued: false }))
      .toEqual({ continue: true, reason: 'provider_unavailable', delayMs: PROVIDER_OUTAGE_WAIT_MS })
    expect(autoContinueVerdict({ enabled: true, outcome: 'failed', diagnosis, previous: diagnosis, chainAlreadyContinued: false })).toEqual({ continue: false, reason: 'repeated_failure' })
  })
})

describe('an unreachable provider API (Core contract 5.25)', () => {
  // 2026-12-13: the Mac lost its network for 8 minutes; Claude Code retried 10 times, then gave up with these words.
  const UNREACHABLE = "claude execution failed (exit 1). API Error: Can't reach the API server — check your internet or DNS (ENOTFOUND)"

  it.each([
    UNREACHABLE,
    'claude execution failed (exit 1). API Error: Connection error.',
    'claude execution failed (exit 1). API Error: Request timed out.',
    'claude execution failed (exit 1). API Error: connect ECONNREFUSED 160.79.104.10:443',
    'gemini execution failed (exit 1). [API Error: exception TypeError: fetch failed sending request]',
    'kimi execution failed (exit 1). openai.APIConnectionError: Connection error.',
  ])('reads %j from a Core that called it a crash as provider_unavailable, which waits and continues', (errorText) => {
    const diagnosis = deriveFailureDiagnosis({ outcome: 'failed', stepId: 'developer', errorText, core: { kind: 'crash', confidence: 'high', phase: 'developer', resumablePhase: 'developer', detail: errorText } })
    expect(diagnosis).toMatchObject({ kind: 'provider_unavailable', resumablePhase: 'developer' })
    expect(autoContinueVerdict({ enabled: true, outcome: 'failed', diagnosis, chainAlreadyContinued: false })).toEqual({ continue: true, reason: 'provider_unavailable', delayMs: PROVIDER_OUTAGE_WAIT_MS })
  })

  it.each([
    // A local dev server the verification starts (Core verification-flake.ts).
    'Verification failed: npm run e2e — Error: connect ECONNREFUSED 127.0.0.1:4173',
    'claude execution failed (exit 1). Error: connect ECONNREFUSED 127.0.0.1:4173',
    // The package registry from the verification environment (Core compact/environment.ts).
    'npm error code ENOTFOUND\nnpm error network request to https://registry.npmjs.org/left-pad failed, reason: getaddrinfo ENOTFOUND registry.npmjs.org',
    'codex execution failed (exit 1). npm error code ENOTFOUND registry.npmjs.org',
  ])('never reads %j as the provider being unreachable', (errorText) => {
    expect(deriveFailureDiagnosis({ outcome: 'failed', errorText }).kind).not.toBe('provider_unavailable')
  })
})

