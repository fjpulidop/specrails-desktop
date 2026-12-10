import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { initDb, getJobEvents, type DbInstance } from '../../../db'
import { LoopRunManager, type LoopExecutors, type LoopRunRequest } from './loop-run-manager'
import { readLimitPause } from './loop-limit-pauses'
import type { DefinitionLoopInvocation, DefinitionPrepared, DefinitionRuntimeResult } from './loop-definition-run'
import type { LoopProviderSwitch, LoopRunAdmission } from './loop-run-contract'
import { ENGINE_ROLE_CARRIERS, rememberRoutes, rolesOnProvider, routeOverrideRequest, switchableRoleRoutes, switchedLine, switchTargetsFor, validateSwitchChoice } from './loop-provider-switch'
import { acceptedRouteOverrides, currentRoleRoutes, frozenRoleRoutes, gateRouteOverrideEffortMode, recordAcceptedRouteOverride } from '../../agent-runtime/runtime/agent-runtime-route-overrides'
import type { RuntimeConfig } from '../../agent-runtime/runtime/agent-runtime-settings'

let db: DbInstance, root: string
beforeEach(() => { db = initDb(':memory:'); root = mkdtempSync(path.join(os.tmpdir(), 'provider switch ')) })
afterEach(() => { db.close(); rmSync(root, { recursive: true, force: true }) })

/** A prepared Core run directory: the frozen config Core reads (never edited) and the definition's roles. */
function preparedRun(): DefinitionPrepared {
  const directory = path.join(root, 'pipeline', 'r1'); mkdirSync(directory, { recursive: true })
  const contextPath = path.join(directory, 'desktop-context.json')
  writeFileSync(contextPath, '{}')
  writeFileSync(path.join(directory, 'desktop-runtime-config.json'), JSON.stringify({ schemaVersion: 1, providers: [], verification: [],
    agents: { architect: { provider: 'claude', model: 'opus' }, developer: { provider: 'codex', model: 'gpt-6-sol', effort: 'high', maxTurns: 40 }, reviewer: { provider: 'claude' } },
    fixer: { provider: 'codex', model: 'gpt-6-sol' }, roles: { 'loop-decider': { provider: 'claude', access: 'read', artifacts: 'none' } } }))
  writeFileSync(path.join(directory, 'desktop-workflow-definition.json'), JSON.stringify({ roles: ['architect', 'developer', 'reviewer'] }))
  return { contextPath, runtimeDirectory: directory, definitionPath: path.join(directory, 'desktop-workflow-definition.json'), configPath: path.join(directory, 'desktop-runtime-config.json'), definitionHash: 'a'.repeat(64), definition: {}, context: {} }
}

const project: RuntimeConfig = { schemaVersion: 1, enabled: true, providers: [], verification: [],
  agents: { architect: { provider: 'claude', model: 'opus' }, developer: { provider: 'claude', model: 'haiku', effort: 'low', maxTurns: 12 }, reviewer: { provider: 'codex', model: 'gpt-6-sol' } },
  fixer: { provider: 'codex', model: 'gpt-6-sol' } } as RuntimeConfig

describe('provider switch pieces', () => {
  it('moves only the roles on the limited provider and keeps the frozen files untouched', () => {
    const prepared = preparedRun(), frozen = readFileSync(prepared.configPath, 'utf8')
    const routes = frozenRoleRoutes(prepared.contextPath)
    // The decider is not a role of this definition.
    expect(Object.keys(routes).sort()).toEqual(['architect', 'developer', 'fixer', 'reviewer'])
    expect(rolesOnProvider(routes, 'codex')).toEqual(['developer', 'fixer'])
    recordAcceptedRouteOverride(prepared.contextPath, routeOverrideRequest({ runId: 'r1', sequence: 1, fromProvider: 'codex', roles: ['developer', 'fixer'], choice: { provider: 'claude', model: 'haiku', effort: 'low' } }))
    recordAcceptedRouteOverride(prepared.contextPath, routeOverrideRequest({ runId: 'r1', sequence: 1, fromProvider: 'codex', roles: ['developer'], choice: { provider: 'gemini', model: 'x' } }))
    expect(acceptedRouteOverrides(prepared.contextPath)).toHaveLength(1)
    expect(currentRoleRoutes(prepared.contextPath).developer).toEqual({ provider: 'claude', model: 'haiku', effort: 'low', maxTurns: 40 })
    // A second limit, now on claude, moves every role on claude (the original architect/reviewer and the moved ones).
    expect(rolesOnProvider(currentRoleRoutes(prepared.contextPath), 'claude')).toEqual(['developer', 'fixer', 'architect', 'reviewer'])
    expect(readFileSync(prepared.configPath, 'utf8')).toBe(frozen)
  })

  it('moves the architect when the definition runs the engine role that inherits its route (Intent → Spec\'s deriver)', () => {
    // Intent → Spec: the definition names deriver, developer and reviewer; the deriver has no route of
    // its own and runs on the architect's, which the definition never names.
    const prepared = preparedRun()
    writeFileSync(prepared.definitionPath, JSON.stringify({ roles: ['deriver', 'developer', 'reviewer'] }))
    writeFileSync(prepared.configPath, JSON.stringify({ schemaVersion: 1, providers: [], verification: [],
      agents: { architect: { provider: 'codex', model: 'gpt-6-sol', effort: 'high', maxTurns: 60 }, developer: { provider: 'claude', model: 'sonnet' }, reviewer: { provider: 'claude' } },
      fixer: { provider: 'claude', model: 'sonnet' } }))
    // What the switch used to see: nothing on codex, so no offer, and the run waited for the reset.
    expect(rolesOnProvider(currentRoleRoutes(prepared.contextPath), 'codex')).toEqual([])
    const routes = switchableRoleRoutes(prepared.contextPath)
    expect(routes.architect).toEqual({ provider: 'codex', model: 'gpt-6-sol', effort: 'high', maxTurns: 60 })
    expect(rolesOnProvider(routes, 'codex')).toEqual(['architect'])
    // The request names the carrier, never the engine role: Core refuses an override for `deriver`.
    const request = routeOverrideRequest({ runId: 'r1', sequence: 1, fromProvider: 'codex', roles: rolesOnProvider(routes, 'codex'), choice: { provider: 'claude', model: 'sonnet' } })
    expect(Object.keys(request.routes)).toEqual(['architect'])
    expect(Object.keys(request.routes)).not.toContain('deriver')
    for (const carrier of Object.values(ENGINE_ROLE_CARRIERS)) expect(['architect', 'developer', 'reviewer']).toContain(carrier)
    // Once Core accepted the move, the carrier is on its new route: a later limit on codex moves nothing twice.
    recordAcceptedRouteOverride(prepared.contextPath, request)
    expect(switchableRoleRoutes(prepared.contextPath).architect).toEqual({ provider: 'claude', model: 'sonnet', maxTurns: 60 })
    expect(rolesOnProvider(switchableRoleRoutes(prepared.contextPath), 'codex')).toEqual([])
    expect(rolesOnProvider(switchableRoleRoutes(prepared.contextPath), 'claude')).toEqual(['developer', 'fixer', 'architect', 'reviewer'])
  })

  it('adds nothing for a definition without an engine role, or one that already names the carrier', () => {
    const prepared = preparedRun()
    expect(switchableRoleRoutes(prepared.contextPath)).toEqual(currentRoleRoutes(prepared.contextPath))
    writeFileSync(prepared.definitionPath, JSON.stringify({ roles: ['developer', 'reviewer'] }))
    expect(Object.keys(switchableRoleRoutes(prepared.contextPath)).sort()).toEqual(['developer', 'fixer', 'reviewer'])
    // A definition file that cannot be read changes nothing either.
    writeFileSync(prepared.definitionPath, '{not json')
    expect(switchableRoleRoutes(prepared.contextPath)).toEqual(currentRoleRoutes(prepared.contextPath))
  })

  it('offers the other installed providers that do not share the quota, starting at the project route for those roles', () => {
    const targets = switchTargetsFor({ installed: ['claude', 'codex', 'gemini'], fromProvider: 'codex', roles: ['developer', 'fixer'], config: project, refusing: id => id === 'gemini' })
    // Never the exhausted provider; gemini is refusing on its own limit.
    expect(targets).toEqual([{ provider: 'claude', model: 'haiku', effort: 'low' }])
    // No project route on that provider: the provider defaults.
    expect(switchTargetsFor({ installed: ['claude', 'codex'], fromProvider: 'claude', roles: ['developer'], config: project })).toEqual([{ provider: 'codex', model: 'gpt-6.2-sol', effort: 'medium' }])
    expect(switchTargetsFor({ installed: ['codex'], fromProvider: 'codex', roles: ['developer'], config: null })).toEqual([])
  })

  it('validates the choice against the offer and the catalogs', () => {
    const limit = { providerId: 'codex', resumeAt: null, autoResume: false, message: '', pausedAt: 't', switchable: true, switchRoles: ['developer'], switchTargets: [{ provider: 'claude', model: 'sonnet', effort: 'medium' }] }
    expect(validateSwitchChoice(limit, { provider: 'codex' })).toMatchObject({ ok: false, error: 'shares_quota' })
    expect(validateSwitchChoice(limit, { provider: 'gemini' })).toMatchObject({ ok: false, error: 'invalid_provider' })
    expect(validateSwitchChoice(limit, { provider: 'claude', model: 'gpt-6-sol' })).toMatchObject({ ok: false, error: 'invalid_model' })
    expect(validateSwitchChoice(limit, { provider: 'claude', model: 'haiku', effort: 'minimal' })).toMatchObject({ ok: false, error: 'invalid_effort' })
    expect(validateSwitchChoice({ ...limit, switchable: false }, { provider: 'claude' })).toMatchObject({ ok: false, error: 'switch_unavailable' })
    expect(validateSwitchChoice(limit, { provider: 'claude', model: 'haiku', effort: 'low', remember: true })).toEqual({ ok: true, choice: { provider: 'claude', model: 'haiku', effort: 'low', remember: true } })
  })

  it('an effort nobody picked is the offer\'s starting level as a preference; a picked one stays a must-confirm level', () => {
    const limit = { providerId: 'codex', resumeAt: null, autoResume: false, message: '', pausedAt: 't', switchable: true, switchRoles: ['developer'], switchTargets: [{ provider: 'claude', model: 'sonnet', effort: 'medium' }] }
    // The answer names no effort (the card's selector was not touched, an agent passed none).
    expect(validateSwitchChoice(limit, { provider: 'claude' })).toEqual({ ok: true, choice: { provider: 'claude', model: 'sonnet', effort: 'medium', effortMode: 'preference' } })
    expect(validateSwitchChoice(limit, { provider: 'claude', model: 'haiku', remember: true })).toMatchObject({ ok: true, choice: { provider: 'claude', model: 'haiku', effortMode: 'preference', remember: true } })
    // The person picked a level: explicit, no mark.
    const picked = validateSwitchChoice(limit, { provider: 'claude', effort: 'medium' })
    expect(picked).toEqual({ ok: true, choice: { provider: 'claude', model: 'sonnet', effort: 'medium' } })
    // `null` asks for no effort at all.
    expect(validateSwitchChoice(limit, { provider: 'claude', effort: null })).toEqual({ ok: true, choice: { provider: 'claude', model: 'sonnet' } })
    // The mark travels to Core on every moved route, to the log line and to the remembered routes.
    const preferred = { provider: 'claude', model: 'sonnet', effort: 'medium', effortMode: 'preference' as const }
    expect(routeOverrideRequest({ runId: 'r1', sequence: 1, fromProvider: 'codex', roles: ['developer', 'fixer'], choice: preferred }).routes).toEqual({
      developer: { provider: 'claude', model: 'sonnet', effort: 'medium', effortMode: 'preference' }, fixer: { provider: 'claude', model: 'sonnet', effort: 'medium', effortMode: 'preference' } })
    expect(switchedLine('codex', preferred)).toBe("Switched to Claude/sonnet (medium preferred) after Codex's usage limit")
    expect(rememberRoutes(project, { reviewer: preferred }).agents.reviewer).toEqual({ provider: 'claude', model: 'sonnet', effort: 'medium', effortMode: 'preference' })
  })

  it('sends an effort mode only to a retained Core that knows what a preference is', () => {
    const request = routeOverrideRequest({ runId: 'r1', sequence: 1, fromProvider: 'codex', roles: ['developer', 'fixer'], choice: { provider: 'claude', model: 'sonnet', effort: 'medium', effortMode: 'preference' } })
    expect(gateRouteOverrideEffortMode(request, { routeOverrides: 1, effortPreference: 1 })).toEqual({ override: request, dropped: [] })
    // An older Core rejects the unknown key and would refuse the level after the spend: neither is sent.
    for (const capabilities of [{ routeOverrides: 1 }, undefined]) {
      const gated = gateRouteOverrideEffortMode(request, capabilities)
      expect(gated.dropped).toEqual(['developer', 'fixer'])
      expect(gated.override.routes).toEqual({ developer: { provider: 'claude', model: 'sonnet' }, fixer: { provider: 'claude', model: 'sonnet' } })
      expect(gated.override).toMatchObject({ requestId: request.requestId, fromProvider: 'codex', providers: request.providers })
    }
    // An explicit level is untouched; a `required` mark is only removed.
    const explicit = routeOverrideRequest({ runId: 'r1', sequence: 1, fromProvider: 'codex', roles: ['developer'], choice: { provider: 'claude', model: 'haiku', effort: 'low' } })
    expect(gateRouteOverrideEffortMode(explicit, undefined)).toEqual({ override: explicit, dropped: [] })
    const required = { ...explicit, routes: { developer: { provider: 'claude', model: 'haiku', effort: 'low', effortMode: 'required' as const } } }
    expect(gateRouteOverrideEffortMode(required, {})).toEqual({ override: explicit, dropped: [] })
    expect(request.routes.developer).toHaveProperty('effortMode', 'preference')
  })

  it('builds the Core request, the log line and the remembered project routes', () => {
    expect(routeOverrideRequest({ runId: 'r1', sequence: 2, fromProvider: 'codex', roles: ['developer', 'fixer'], choice: { provider: 'claude', model: 'haiku', effort: 'low' } })).toEqual({
      schemaVersion: 1, requestId: 'desktop-switch:r1:2', reason: 'provider-limit', fromProvider: 'codex',
      routes: { developer: { provider: 'claude', model: 'haiku', effort: 'low' }, fixer: { provider: 'claude', model: 'haiku', effort: 'low' } },
      providers: [{ id: 'claude', kind: 'cli', cli: 'claude' }] })
    expect(switchedLine('codex', { provider: 'claude', model: 'haiku', effort: 'low' })).toBe("Switched to Claude/haiku (low) after Codex's usage limit")
    expect(switchedLine('claude', { provider: 'gemini', model: 'gemini-3.5-flash' })).toBe("Switched to Gemini/gemini-3.5-flash after Claude's usage limit")
    const remembered = rememberRoutes(project, { reviewer: { provider: 'claude', model: 'sonnet', effort: 'high' }, fixer: { provider: 'claude', model: 'haiku' }, ghost: { provider: 'claude', model: 'x' } })
    expect(remembered.agents.reviewer).toEqual({ provider: 'claude', model: 'sonnet', effort: 'high' })
    expect(remembered.fixer).toEqual({ provider: 'claude', model: 'haiku' })
    expect(remembered.agents.developer).toEqual(project.agents.developer)
    expect(remembered.roles).toBeUndefined()
  })
})

describe('a Core run paused at a usage limit continues on another provider', () => {
  const request = (): LoopRunRequest => ({ runId: 'r1', loopId: 'implement', projectId: 'p1', cwd: '/repo', provider: 'codex', model: 'gpt-6-sol', graph: { nodes: [
    { id: 'start', type: 'start', position: { x: 0, y: 0 } }, { id: 'a', type: 'core', position: { x: 0, y: 100 }, data: { kind: 'prompt', params: { text: 'Read', access: 'read', engine: { provider: 'codex' } } } },
    { id: 'end', type: 'core', position: { x: 0, y: 200 }, data: { kind: 'end', params: { outcome: 'success' } } }], edges: [{ id: 's', source: 'start', target: 'a' }, { id: 'e', source: 'a', target: 'end', label: 'next' }], config: { maxIterations: 3, timeoutMinutes: 0 } } })
  const limited: DefinitionRuntimeResult = { text: '', runtimeStatus: 'failed', failed: true, errorText: 'codex usage limit reached (five_hour window, resets 2099-01-01T00:00:00.000Z).',
    failure: { kind: 'provider_limit', confidence: 'high', resetsAt: '2099-01-01T00:00:00.000Z', provider: 'codex' } }
  const done: DefinitionRuntimeResult = { text: 'done', runtimeStatus: 'succeeded', completion: { ok: true, verified: true, reasons: [] } }

  function harness(supports: boolean, first: DefinitionRuntimeResult = limited) {
    const prepared = preparedRun()
    const run = vi.fn<(input: DefinitionLoopInvocation) => Promise<DefinitionRuntimeResult>>()
      .mockImplementationOnce(async input => { input.onPrepared?.(prepared); return first })
      .mockResolvedValueOnce(done)
    const executors: LoopExecutors = { runDefinition: run, runAiStep: vi.fn(), runShell: vi.fn(), runDecider: vi.fn(), supportsRouteOverrides: vi.fn(async () => supports) }
    const remember = vi.fn()
    const providerSwitch: LoopProviderSwitch = { targets: vi.fn(() => [{ provider: 'claude', model: 'sonnet', effort: 'medium' }]), remember }
    const reassign = vi.fn()
    const admission: LoopRunAdmission = { acquire: vi.fn(async () => () => {}), waiting: () => null, reassign }
    const manager = new LoopRunManager(db, () => {}, executors, undefined, { providerSwitch: () => providerSwitch, admission: () => admission })
    return { prepared, run, manager, remember, reassign, providerSwitch, admission }
  }
  const paused = async (manager: LoopRunManager) => { for (let i = 0; i < 400 && !manager.limitPause('r1'); i++) await new Promise(resolve => setTimeout(resolve, 5)) }

  it('offers the roles on the limited provider and the targets, resumes Core with the override, logs the switch and cancels the automatic resume', async () => {
    const h = harness(true)
    const running = h.manager.run(request())
    await paused(h.manager)
    expect(h.manager.limitPause('r1')).toMatchObject({ providerId: 'codex', autoResume: true, switchable: true, switchRoles: ['developer', 'fixer'], switchTargets: [{ provider: 'claude', model: 'sonnet', effort: 'medium' }] })
    expect(h.providerSwitch.targets).toHaveBeenCalledWith({ fromProvider: 'codex', roles: ['developer', 'fixer'] })
    expect(readLimitPause(db, 'r1')).toMatchObject({ switchRoles: ['developer', 'fixer'] })
    // Never the exhausted provider, never one the card did not offer.
    expect(h.manager.resolveLimitPause('r1', { action: 'switch', provider: 'codex', model: 'gpt-6-sol' })).toBe(false)
    expect(h.manager.resolveLimitPause('r1', { action: 'switch', provider: 'gemini', model: 'gemini-3.5-flash' })).toBe(false)
    expect(h.manager.resolveLimitPause('r1', { action: 'switch', provider: 'claude', model: 'haiku', effort: 'low', remember: true })).toBe(true)
    expect((await running).outcome).toBe('success')
    expect(h.run).toHaveBeenCalledTimes(2)
    expect(h.run.mock.calls[1]![0]).toMatchObject({ resume: true, routeOverrides: { schemaVersion: 1, requestId: 'desktop-switch:r1:1', reason: 'provider-limit', fromProvider: 'codex',
      routes: { developer: { provider: 'claude', model: 'haiku', effort: 'low' }, fixer: { provider: 'claude', model: 'haiku', effort: 'low' } } } })
    // The switch answered the pause: nothing is left to resume by itself at the old provider's reset.
    expect(h.manager.limitPause('r1')).toBeNull()
    expect(readLimitPause(db, 'r1')).toBeNull()
    expect(h.reassign).toHaveBeenCalledWith('r1', 'claude')
    expect(h.remember).toHaveBeenCalledWith({ developer: { provider: 'claude', model: 'haiku', effort: 'low' }, fixer: { provider: 'claude', model: 'haiku', effort: 'low' } })
    const events = getJobEvents(db, 'r1')
    const log = events.filter(event => event.event_type === 'log').map(event => String(event.payload)).join('\n')
    expect(log).toContain("Switched to Claude/haiku (low) after Codex's usage limit")
    expect(events.find(event => event.event_type === 'provider_switched')?.payload).toContain('"roles":["developer","fixer"]')
  })

  it('continues with the starting effort as a preference when the answer picked none', async () => {
    const h = harness(true)
    const running = h.manager.run(request())
    await paused(h.manager)
    expect(h.manager.resolveLimitPause('r1', { action: 'switch', provider: 'claude', model: 'sonnet', effort: 'medium', effortMode: 'preference', remember: true })).toBe(true)
    expect((await running).outcome).toBe('success')
    const preferred = { provider: 'claude', model: 'sonnet', effort: 'medium', effortMode: 'preference' }
    expect(h.run.mock.calls[1]![0].routeOverrides?.routes).toEqual({ developer: preferred, fixer: preferred })
    expect(h.remember).toHaveBeenCalledWith({ developer: preferred, fixer: preferred })
    const events = getJobEvents(db, 'r1')
    expect(JSON.parse(String(events.find(event => event.event_type === 'provider_switched')?.payload))).toMatchObject({ provider: 'claude', effort: 'medium', effortMode: 'preference' })
    expect(events.filter(event => event.event_type === 'log').map(event => String(event.payload)).join('\n')).toContain("Switched to Claude/sonnet (medium preferred) after Codex's usage limit")
  })

  it('an older Core without routeOverrides keeps the plain card: no switch is offered or accepted', async () => {
    const h = harness(false)
    const running = h.manager.run(request())
    await paused(h.manager)
    expect(h.manager.limitPause('r1')).toMatchObject({ switchable: false })
    expect(h.manager.limitPause('r1')?.switchTargets).toBeUndefined()
    expect(h.manager.resolveLimitPause('r1', { action: 'switch', provider: 'claude', model: 'haiku' })).toBe(false)
    expect(h.manager.resolveLimitPause('r1', { action: 'resume' })).toBe(true)
    expect((await running).outcome).toBe('success')
    expect(h.run.mock.calls[1]![0].routeOverrides).toBeUndefined()
  })

  it('names the refusing CLI from its execution failure, not the run\'s own provider', async () => {
    // A run launched on claude whose codex roles refused: Core's untyped execution failure carries Codex's own sentence.
    const h = harness(true, { text: '', runtimeStatus: 'failed', failed: true, errorText: "codex execution failed (exit 1). ERROR: You've hit your usage limit. Try again in 1 minute.", failure: { kind: 'provider_limit', confidence: 'high' } })
    const running = h.manager.run({ ...request(), provider: 'claude', model: 'haiku' })
    await paused(h.manager)
    expect(h.manager.limitPause('r1')).toMatchObject({ providerId: 'codex', switchRoles: ['developer', 'fixer'] })
    expect(h.manager.resolveLimitPause('r1', { action: 'resume' })).toBe(true)
    expect((await running).outcome).toBe('success')
  })
})
