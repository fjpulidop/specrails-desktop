import { describe, expect, it } from 'vitest'
import { v2Catalog } from '../index'
import { translator } from './lang'
import { buildDecisionState, stateVersion, type DecisionEnv, type OfferDraft } from './decision-state'
import { projectAtRest, projectEngine, projectSpec, projectStopped } from './decision-sources'

const env = (lang: 'en' | 'es' = 'en', confirmAboveUsd = 0.5): DecisionEnv => ({ translate: translator(lang), policyFor: v2Catalog().policyFor, confirmAboveUsd })
const build: OfferDraft = { id: 'build.alone', labelKey: 'core.offer.spec.build_alone', call: { tool: 'specrails_specs', args: { action: 'record', ref: 'spec:shop/1', options: { op: 'start', mode: 'alone' } } } }
const purge: OfferDraft = { id: 'purge', labelKey: 'core.offer.spec.discard', call: { tool: 'specrails_specs', args: { action: 'purge', ref: 'spec:shop/1' } } }
const renew: OfferDraft = { id: 'renew', labelKey: 'core.offer.spec.open', call: { tool: 'specrails_missions', args: { action: 'renew', ref: 'mission:c1' } } }

describe('buildDecisionState', () => {
  it('localizes status, hold and labels and fills tier and confirmation facts from the catalog', () => {
    const state = buildDecisionState({ status: 'needs_you', hold: { kind: 'stopped', code: 'noProgress', reasonKey: 'core.hold.stopped', params: { reason: 'sin avances' }, since: '2026-11-21T10:00:00Z' }, offers: [build, purge], recommended: 'build.alone' }, env('es'))
    expect(state).toMatchObject({ status: 'needs_you', appState: 'needs-input', recommended: 'build.alone', hold: { kind: 'stopped', code: 'noProgress', since: '2026-11-21T10:00:00Z' } })
    expect(state.offers[0]).toMatchObject({ id: 'build.alone', tier: 'ai-spawn', label: 'Construirla sola', effect: 'Un agente la construye solo en un rail, dentro de sus reglas (trabajo de IA).' })
    // Lean offers: a false flag is left out.
    expect(state.offers[0]).not.toHaveProperty('irreversible')
    expect(state.offers[0]).not.toHaveProperty('external')
    expect(state.offers[1]).toMatchObject({ id: 'purge', tier: 'destructive', irreversible: true, needsConfirm: true })
    expect(state.hold?.reason).toBe('Parada: sin avances')
  })

  it('says in the language of the person why nobody goes on with a Spec whose mission is on another computer or archived, or that was deleted, and what to do', () => {
    const hold = (rule: string, lang: 'en' | 'es'): unknown => buildDecisionState(projectStopped('spec:shop/1', { rule, reason: 'Its mission goes on in Tower, so nobody builds it here.' }, ''), env(lang)).hold
    expect(hold('missionElsewhere', 'es')).toMatchObject({ kind: 'stopped', code: 'missionElsewhere', reason: expect.stringMatching(/^Otro ordenador sigue con su misión.*lanza de nuevo la Spec/) })
    expect(hold('missionArchived', 'en')).toMatchObject({ kind: 'stopped', code: 'missionArchived', reason: expect.stringMatching(/^Its mission was archived or deleted.*restore the mission/) })
    expect(hold('cardDeleted', 'es')).toMatchObject({ kind: 'stopped', code: 'cardDeleted', reason: expect.stringMatching(/^Se eliminó mientras se construía.*lánzala de nuevo/) })
  })

  it('offers to deliver a Spec that only waits for the person\'s word, and asks before it goes out with findings open', () => {
    const state = (summary: object) => buildDecisionState(projectSpec('spec:shop/1', { state: 'building', ...summary }), env('es'))
    expect(state({})).toMatchObject({ status: 'running', recommended: 'state' })
    for (const move of ['building', 'delivered']) expect(state({ state: move, waits: 'word' })).toMatchObject({ status: 'ready_for_review', recommended: 'deliver', hold: { kind: 'delivery', reason: expect.stringContaining('visto bueno') } })
    const open = state({ waits: 'findings' })
    expect(open).toMatchObject({ status: 'ready_for_review', offers: [{ id: 'deliver.with_findings' }, { id: 'open' }] })
    expect(open.recommended ?? null).toBeNull()
  })

  it('says why the agent of a stopped Spec could not work, which is what they can put right', () => {
    const hold = (code: string, reason: string): unknown => buildDecisionState(projectSpec('spec:shop/1', { state: 'stopped', stop: { rule: 'noProgress', reason, code, at: '' } }), env('es')).hold
    expect(hold('signin', 'The provider of its agent asks the person to sign in.')).toMatchObject({ kind: 'stopped', code: 'noProgress', reason: expect.stringMatching(/^Su agente no podía trabajar: tu proveedor de IA te pide que inicies sesión/) })
    expect(hold('failed', 'The model does not exist.')).toMatchObject({ reason: expect.stringContaining('«The model does not exist.»') })
    expect(hold('one-of-a-later-version', 'x')).toMatchObject({ reason: 'El mismo fallo volvía una y otra vez y nada avanzaba.' })
  })

  it('says why a rail is at rest and since when, when it tries again, and offers to do it now', () => {
    const state = (standing: string, wait?: object): ReturnType<typeof buildDecisionState> => buildDecisionState(projectAtRest('spec:shop/1', { standing, wait })!, env())
    const wait = { since: '2026-12-22T01:00:00Z', next: new Date(Date.now() + 900_000).toISOString(), said: 'API Error: 529' }
    expect(state('paused-provider', wait)).toMatchObject({ status: 'blocked', hold: { kind: 'provider', reason: "Waiting for the provider's service to work again.", since: wait.since, resumeAt: wait.next }, offers: [{ id: 'retry', tier: 'ai-spawn', call: { args: { action: 'record', ref: 'spec:shop/1', options: { op: 'retry' } } } }] })
    for (const kind of ['quota', 'network', 'engine']) expect(state(`paused-${kind}`, wait).hold).toMatchObject({ kind, resumeAt: wait.next })
    // Its hour came: it is being tried, and there is no other one until that ends.
    const tried = state('paused-provider', { ...wait, next: '2026-12-22T01:15:00Z' })
    expect([tried.hold!.resumeAt, tried.offers.map(({ id }) => id)]).toEqual([undefined, ['retry']])
    // Nothing is tried by itself until the person signs in: it is they who say when.
    const signin = state('paused-signin', { since: wait.since })
    expect(signin).toMatchObject({ status: 'needs_you', hold: { kind: 'signin', reason: 'Waiting for you to sign in.' }, recommended: 'retry' })
    expect(signin.hold).not.toHaveProperty('resumeAt')
    // A spending limit is not tried again: it resets, or they raise it.
    expect(state('paused-limit', wait)).toMatchObject({ status: 'blocked', hold: { kind: 'limit', since: null }, offers: [] })
    // In line, it goes on by itself when a place is free.
    expect(state('queued')).toMatchObject({ status: 'queued', hold: { kind: 'capacity', reason: 'Waiting for a place: other rails are working.', since: null }, offers: [] })
    for (const standing of ['working', 'delivering', 'stopped', 'delivered', 'watching-ci', undefined]) expect(projectAtRest('spec:shop/1', { standing }), standing).toBeNull()
  })

  it('asks the person to sign in with what they type for it, and repeats what was said only where nothing says better what to do', () => {
    const state = (of: string, why: 'signin' | 'engine', said: string, command?: string, lang: 'en' | 'es' = 'en'): ReturnType<typeof buildDecisionState> =>
      buildDecisionState(projectEngine('spec:shop/1', { at: '2026-12-22T01:00:00Z', title: 'Claude Code', detail: said, engine: { of, why, ...(command ? { command } : {}) } }), env(lang))
    const signin = state('claude', 'signin', '401 {"type":"error"}', 'claude auth login')
    expect(signin).toMatchObject({ status: 'needs_you', hold: { kind: 'signin' }, recommended: 'engine.retry', offers: [{ id: 'engine.retry', call: { args: { options: { op: 'retry' } } } }, { id: 'open' }] })
    expect(signin.hold?.reason).toContain('claude auth login')
    expect(state('claude', 'signin', '401', 'claude auth login', 'es').hold?.reason).toMatch(/claude auth login/)
    expect(state('gemini', 'signin', '401 {"type":"error"}').hold?.reason).toContain('Claude Code')
    for (const lang of ['en', 'es'] as const) for (const { hold } of [state('claude', 'signin', '401', 'claude auth login', lang), state('gemini', 'signin', '401', undefined, lang)]) expect(hold?.reason).not.toMatch(/401|\{\{/)
    // git said what its key needs, and an engine that fails, what it fails with.
    expect(state('git', 'signin', 'gpg failed to sign the data').hold?.reason).toBe('gpg failed to sign the data')
    expect(state('codex', 'engine', 'spawn codex ENOENT').hold).toMatchObject({ kind: 'engine', reason: 'spawn codex ENOENT' })
  })

  it('decides needsConfirm for costly offers from their cost hint and the threshold', () => {
    const cheap = buildDecisionState({ status: 'waiting', offers: [{ ...renew, costHint: [0.05, 0.2] }] }, env())
    expect(cheap.offers[0].needsConfirm).toBeUndefined()
    expect(buildDecisionState({ status: 'waiting', offers: [{ ...renew, costHint: [0.05, 0.2] }] }, env('en', 0.1)).offers[0].needsConfirm).toBe(true)
    expect(buildDecisionState({ status: 'waiting', offers: [{ ...renew, costHint: [0.05, 0.2] }] }, env()).offers[0].costHint).toEqual([0.05, 0.2])
    // Unknown cost counts as above the threshold.
    expect(buildDecisionState({ status: 'waiting', offers: [renew] }, env()).offers[0].needsConfirm).toBe(true)
  })

  it('puts the recommended offer first; the version keeps the domain order', () => {
    const plain = buildDecisionState({ status: 'needs_you', offers: [build, purge] }, env())
    const picked = buildDecisionState({ status: 'needs_you', offers: [build, purge], recommended: 'purge' }, env())
    expect(plain.offers.map((offer) => offer.id)).toEqual(['build.alone', 'purge'])
    expect(picked.offers.map((offer) => offer.id)).toEqual(['purge', 'build.alone'])
    expect(stateVersion({ status: 'needs_you', offers: [build, purge], recommended: 'purge' })).toBe(picked.version)
  })

  it('gives each offer an effect from its label key, a text, or an explicit key (none when the key is missing)', () => {
    const state = buildDecisionState({ status: 'needs_you', offers: [
      build,
      { id: 'x', labelKey: 'core.offer.spec.open', label: 'Use Node 22', effect: 'Reinstalls with Node 22.', call: build.call },
      { id: 'y', labelKey: 'core.offer.spec.discard', effectKey: 'core.choice.spec.build_alone', call: { tool: 'specrails_specs', args: { action: 'record', ref: 'spec:shop/1', options: { op: 'discard' } } } },
      { id: 'z', labelKey: 'core.nope.label', call: { tool: 'specrails_specs', args: { action: 'get', ref: 'spec:shop/1' } } },
    ] }, env())
    const alone = 'One agent builds it alone on a rail, within its rules (AI work).'
    expect(state.offers.map((offer) => offer.effect)).toEqual([alone, 'Reinstalls with Node 22.', alone, undefined])
  })

  it('has a version stable across languages and costs, and sensitive to legality and facts', () => {
    const input = { status: 'needs_you' as const, offers: [build], versionFacts: { updatedAt: 'a' } }
    const version = buildDecisionState(input, env()).version
    expect(buildDecisionState({ ...input, cost: { spentUsd: 3, estimated: false } }, env('es')).version).toBe(version)
    expect(buildDecisionState({ ...input, offers: [build, purge] }, env()).version).not.toBe(version)
    expect(buildDecisionState({ ...input, status: 'running' }, env()).version).not.toBe(version)
    expect(buildDecisionState({ ...input, versionFacts: { updatedAt: 'b' } }, env()).version).not.toBe(version)
    expect(stateVersion(input)).toBe(version)
    expect(version).toMatch(/^[0-9a-f]{16}$/)
  })

  it('refuses offers outside the catalog and duplicate ids; drops an unknown recommendation', () => {
    expect(() => buildDecisionState({ status: 'needs_you', offers: [{ ...build, call: { tool: 'specrails_runs', args: { action: 'resume' } } }] }, env())).toThrow(/unknown call/)
    expect(() => buildDecisionState({ status: 'needs_you', offers: [{ ...build, call: { tool: 'specrails_specs', args: { action: 'explode' } } }] }, env())).toThrow(/unknown call/)
    expect(() => buildDecisionState({ status: 'needs_you', offers: [build, build] }, env())).toThrow(/Duplicate/)
    expect(buildDecisionState({ status: 'needs_you', offers: [build], recommended: 'nope' }, env()).recommended).toBeUndefined()
  })

  it('prefers a chain-specific hold reason and falls back to the generic one', () => {
    expect(buildDecisionState({ status: 'paused', hold: { kind: 'chain', code: 'person', since: null }, offers: [] }, env()).hold?.reason).toBe('You held the chain; no further Spec starts.')
    expect(buildDecisionState({ status: 'paused', hold: { kind: 'chain', code: 'something_new', since: null }, offers: [] }, env()).hold?.reason).toBe('The chain waits.')
    expect(buildDecisionState({ status: 'ready_for_review', hold: { kind: 'delivery', code: 'findings', since: null }, offers: [] }, env()).hold?.reason).toMatch(/findings still block/)
  })
})
