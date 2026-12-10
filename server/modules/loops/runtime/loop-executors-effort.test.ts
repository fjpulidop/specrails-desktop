import { beforeEach, expect, it, vi } from 'vitest'
import { createLoopExecutors } from './loop-executors'
import type { LoopRunRequest } from './loop-run-manager'
import { runAgentRuntimeInvocation } from '../../agent-runtime/runtime/agent-runtime-bridge'
import { loadCoreAgentRuntime, RoleEffortUnconfirmedError } from '../../agent-runtime/runtime/agent-runtime-loader'
import { compileLoopToDefinition } from './loop-definition'
import { BROWSER_TOOL_UNAVAILABLE_LINE } from './loop-host-facts'

// The effort a definition run hands to Core: an explicit launch choice as admitted (required), the
// Settings default as a preference and only to a Core that advertises `effortPreference`
// (launch-effort.ts). Desktop probes no provider: Core decides per role invocation.
const settings = vi.hoisted(() => ({ roles: {} as Record<string, { provider: string; model?: string; effort?: string }>, env: {} as Record<string, string> }))
vi.mock('../../../core-execution', () => ({ prepareCoreExecution: () => ({ contextPath: '/frozen/context.json', env: settings.env }), checkCoreCompletion: vi.fn() }))
vi.mock('./loop-definition', async importOriginal => ({ ...await importOriginal<typeof import('./loop-definition')>(), compileLoopToDefinition: vi.fn(() => ({ compiled: true })) }))
vi.mock('../../agent-runtime/runtime/agent-runtime-bridge', () => ({
  runAgentRuntimeInvocation: vi.fn(), runAgentRuntimeControl: vi.fn(), runtimeChangeName: () => 'frozen-change',
  readFrozenRuntimeHost: vi.fn(() => ({ cwd: '/original', env: {} })),
}))
vi.mock('../../agent-runtime/runtime/agent-runtime-loader', async importOriginal => ({ ...await importOriginal<typeof import('../../agent-runtime/runtime/agent-runtime-loader')>(), loadCoreAgentRuntime: vi.fn() }))
vi.mock('../../agent-runtime/runtime/agent-runtime-settings', async importOriginal => {
  const providers = [{ id: 'claude', kind: 'cli', cli: 'claude' }, { id: 'codex', kind: 'cli', cli: 'codex' }]
  return {
    ...await importOriginal<typeof import('../../agent-runtime/runtime/agent-runtime-settings')>(),
    loadRuntimeProviders: () => providers,
    loadRuntimeConfigFile: (_file: string, provider = 'claude') => ({
      schemaVersion: 1, enabled: true, providers, verification: [],
      agents: { architect: { provider, model: 'gpt-a' }, developer: { provider, model: 'gpt-a' }, reviewer: { provider, model: 'gpt-a' }, ...settings.roles },
    }),
  }
})

const callbacks = { onLine: vi.fn(), onRuntimeEvent: vi.fn(), onSpawn: vi.fn() }
const request = (extra: Partial<LoopRunRequest> = {}): LoopRunRequest => ({
  loopId: 'saved', projectId: 'project', cwd: '/original', provider: 'codex', model: 'gpt-a', effort: 'high',
  graph: { nodes: [], edges: [], config: { maxIterations: 3, timeoutMinutes: 0 } }, ...extra,
})
const fromSettings = { effortResolution: { requested: 'high', source: 'settings-default', onUnconfirmed: 'provider-default' } }
const handedToCore = (call = 0) => vi.mocked(runAgentRuntimeInvocation).mock.calls[call][0]
const prepared = { contextPath: '/frozen/context.json', runtimeDirectory: '/frozen', definitionPath: '/frozen/definition.json', configPath: '/frozen/config.json', definitionHash: 'a'.repeat(64), definition: {}, context: {} }
const refusedAtLaunch = () => new RoleEffortUnconfirmedError("architect (base): effort 'high' is not confirmed for codex-cli. Select provider default or a supported effort.", 'architect', 'high', 'codex-cli')

/** The Core the run would start on: one that treats `effortMode: "preference"` as a preference, or the bundled release that does not. */
const coreWith = (capabilities: Record<string, number>) => vi.mocked(loadCoreAgentRuntime).mockResolvedValue({ api: { capabilities }, capabilities: probe } as never)
const probe = vi.fn()
const PREFERRED = { effort: 'high', effortMode: 'preference' }

beforeEach(() => {
  vi.clearAllMocks(); settings.roles = {}; settings.env = { SPECRAILS_BROWSE: '/tools/browse' }
  // As the bridge: it validates the launch, then reports the prepared run, then runs it.
  vi.mocked(runAgentRuntimeInvocation).mockImplementation(async options => { options.onPrepared?.(prepared); return { text: '', failed: false, runtimeStatus: 'paused' } })
  coreWith({ effortPreference: 1 })
})

it('hands the Settings default to Core as a preference on the chosen engine, says so in the run log and freezes it', async () => {
  const onPrepared = vi.fn()
  await createLoopExecutors({ env: {} }).runDefinition!({ ...callbacks, onPrepared, request: request({ runtimeProviderOverride: { provider: 'codex', model: 'gpt-a' }, launchConfig: fromSettings }), runId: 'run' })
  expect(handedToCore().providerOverride).toEqual({ provider: 'codex', model: 'gpt-a', ...PREFERRED })
  expect(callbacks.onLine.mock.calls.map(call => call[0])).toEqual(["[runtime] Reasoning effort: 'high' (Settings default for codex) is requested as a preference; each role applies it when its provider confirms the level and otherwise runs at the provider default, and says so.\n"])
  // Frozen with the run: what was asked and how it was handed over. What each role got is Core's record.
  expect(onPrepared.mock.calls[0]![0]).toMatchObject({ definitionHash: 'a'.repeat(64), launchEffort: { requested: 'high', applied: null, outcome: 'default-preferred', source: 'settings-default' } })
  // Desktop asks no provider anything: the only decision is Core's, in the process that makes the call.
  expect(probe).not.toHaveBeenCalled()
  expect(runAgentRuntimeInvocation).toHaveBeenCalledTimes(1)
})

it('reaches Core for a launch that chose no engine (the gap that left runs on the provider default)', async () => {
  await createLoopExecutors({ env: {} }).runDefinition!({ ...callbacks, request: request({ launchConfig: fromSettings }), runId: 'run' })
  expect(handedToCore().providerOverride).toEqual({ provider: 'codex', ...PREFERRED })
})

it.each([
  ['the bundled Core, which does not advertise the capability', () => coreWith({ routeOverrides: 1 })],
  ['a Core without an api report', () => vi.mocked(loadCoreAgentRuntime).mockResolvedValue({ capabilities: probe } as never)],
  ['a Core that cannot be loaded here', () => vi.mocked(loadCoreAgentRuntime).mockRejectedValue(new Error('Core runtime not found'))],
])('sends no default to %s: the launch is exactly what it was before defaults reached Core, and records that', async (_case, arrange) => {
  arrange()
  const onPrepared = vi.fn()
  const admitted = { provider: 'codex', model: 'gpt-a' }
  await createLoopExecutors({ env: {} }).runDefinition!({ ...callbacks, onPrepared, request: decider({ runtimeProviderOverride: admitted, launchConfig: fromSettings }), runId: 'run' })
  // The run is started once, with the admitted override and no effort in the override, the compiled steps or the Decider.
  expect(runAgentRuntimeInvocation).toHaveBeenCalledTimes(1)
  expect(handedToCore().providerOverride).toEqual(admitted)
  expect(compiledWith().effort).toBeUndefined()
  expect(compiledWith()).not.toHaveProperty('effortMode')
  expect(JSON.stringify(handedToCore().workflowRoleBindings)).not.toContain('high')
  expect(JSON.stringify(handedToCore().workflowRoleBindings)).not.toContain('effortMode')
  expect(callbacks.onLine).toHaveBeenCalledWith("[runtime] Reasoning effort: the Settings default 'high' for codex is not applied to this run (the installed Core cannot treat an effort as a preference; update Core to apply Settings defaults); those roles keep their own effort or the provider default.\n")
  expect(onPrepared.mock.calls[0]![0]).toMatchObject({ launchEffort: { requested: 'high', applied: null, outcome: 'default-not-forwarded', reason: 'core-unsupported', source: 'settings-default' } })
  expect(probe).not.toHaveBeenCalled()
  // No engine chosen: nothing is invented for that Core either.
  vi.mocked(runAgentRuntimeInvocation).mockClear()
  await createLoopExecutors({ env: {} }).runDefinition!({ ...callbacks, request: request({ launchConfig: fromSettings }), runId: 'run-2' })
  expect(handedToCore().providerOverride).toBeUndefined()
})

it("leaves the project's own role effort in charge", async () => {
  settings.roles = { reviewer: { provider: 'codex', model: 'gpt-a', effort: 'low' } }
  await createLoopExecutors({ env: {} }).runDefinition!({ ...callbacks, request: request({ launchConfig: fromSettings }), runId: 'run' })
  expect(handedToCore().providerOverride).toBeUndefined()
  expect(probe).not.toHaveBeenCalled()
  expect(callbacks.onLine).toHaveBeenCalledWith(expect.stringContaining("the Settings default 'high' for codex is not applied to this run (the role settings choose their own effort)"))
})

it('hands an explicit launch effort to Core untouched, unmarked, without reading Core or extra log lines', async () => {
  const explicit = { provider: 'codex', model: 'gpt-a', effort: 'high' }
  await createLoopExecutors({ env: {} }).runDefinition!({ ...callbacks, request: request({ runtimeProviderOverride: explicit, launchConfig: { reasoning_effort: 'high', effortResolution: { requested: 'high', source: 'launch', onUnconfirmed: 'refuse' } } }), runId: 'run' })
  // No `effortMode`: Core treats it as required and refuses an unconfirmed level at launch, as today.
  expect(handedToCore().providerOverride).toEqual(explicit)
  // A run with no record (launched before the record existed) behaves as before.
  await createLoopExecutors({ env: {} }).runDefinition!({ ...callbacks, request: request(), runId: 'run-2' })
  expect(vi.mocked(runAgentRuntimeInvocation).mock.calls[1][0].providerOverride).toBeUndefined()
  expect(loadCoreAgentRuntime).not.toHaveBeenCalled()
  expect(callbacks.onLine).not.toHaveBeenCalled()
})

// ── A launch that fails is never about the default, and is never retried ─────

it('still refuses an explicit effort the launch cannot confirm, and passes every launch error through once', async () => {
  const explicit = { provider: 'codex', model: 'gpt-a', effort: 'high' }
  vi.mocked(runAgentRuntimeInvocation).mockRejectedValueOnce(refusedAtLaunch())
  await expect(createLoopExecutors({ env: {} }).runDefinition!({ ...callbacks, request: request({ runtimeProviderOverride: explicit, launchConfig: { reasoning_effort: 'high', effortResolution: { requested: 'high', source: 'launch', onUnconfirmed: 'refuse' } } }), runId: 'run' }))
    .rejects.toThrow(/effort 'high' is not confirmed for codex-cli/)
  expect(runAgentRuntimeInvocation).toHaveBeenCalledTimes(1)
  vi.mocked(runAgentRuntimeInvocation).mockReset().mockRejectedValueOnce(new Error('definition_invalid: /entry: missing node'))
  await expect(createLoopExecutors({ env: {} }).runDefinition!({ ...callbacks, request: request({ launchConfig: fromSettings }), runId: 'run-2' })).rejects.toThrow('definition_invalid')
  expect(runAgentRuntimeInvocation).toHaveBeenCalledTimes(1)
  // Another role's own (required) level that the launch refuses is refused, with the preferred default alongside.
  vi.mocked(runAgentRuntimeInvocation).mockReset().mockRejectedValueOnce(new RoleEffortUnconfirmedError("reviewer (base): effort 'max' is not confirmed", 'reviewer', 'max', 'codex-cli'))
  await expect(createLoopExecutors({ env: {} }).runDefinition!({ ...callbacks, request: request({ launchConfig: fromSettings }), runId: 'run-3' })).rejects.toThrow(/effort 'max'/)
  expect(runAgentRuntimeInvocation).toHaveBeenCalledTimes(1)
})

// ── What the compiled steps and the legacy Decider carry ─────────────────────

const compiledWith = (call = 0) => { handedToCore(call).prepareDefinition!({ roles: {} } as never); return vi.mocked(compileLoopToDefinition).mock.calls.at(-1)![1] }
const decider = (extra: Partial<LoopRunRequest> = {}) => request({ graph: { nodes: [], edges: [], config: { maxIterations: 3, timeoutMinutes: 0, legacyDeciderRole: 'loop-decider' } } as never, ...extra })

it('gives prompt steps and the legacy Decider a Settings default only with its preference mark', async () => {
  await createLoopExecutors({ env: {} }).runDefinition!({ ...callbacks, request: decider({ runtimeProviderOverride: { provider: 'codex', model: 'gpt-a' }, launchConfig: fromSettings }), runId: 'run' })
  // Never the bare level: an unmarked 'high' would be a required effort Core could refuse.
  expect(compiledWith()).toMatchObject(PREFERRED)
  expect(handedToCore().workflowRoleBindings).toEqual({ 'loop-decider': { provider: 'codex', model: 'gpt-a', ...PREFERRED, access: 'read', artifacts: 'none' } })
})

it('gives them an explicit choice unmarked, as before', async () => {
  await createLoopExecutors({ env: {} }).runDefinition!({ ...callbacks, request: decider({ runtimeProviderOverride: { provider: 'codex', model: 'gpt-a', effort: 'high' }, launchConfig: { reasoning_effort: 'high', effortResolution: { requested: 'high', source: 'launch', onUnconfirmed: 'refuse' } } }), runId: 'run' })
  expect(compiledWith().effort).toBe('high')
  expect(compiledWith()).not.toHaveProperty('effortMode')
  expect(handedToCore().workflowRoleBindings!['loop-decider']).toEqual({ provider: 'codex', model: 'gpt-a', effort: 'high', access: 'read', artifacts: 'none' })
  // A run launched before the record existed keeps its request effort.
  vi.clearAllMocks()
  await createLoopExecutors({ env: {} }).runDefinition!({ ...callbacks, request: decider(), runId: 'run-2' })
  expect(compiledWith().effort).toBe('high')
  expect(compiledWith()).not.toHaveProperty('effortMode')
})

it('gives them nothing when the default is not forwarded (a closer setting owns the effort)', async () => {
  settings.roles = { reviewer: { provider: 'codex', model: 'gpt-a', effort: 'low' } }
  await createLoopExecutors({ env: {} }).runDefinition!({ ...callbacks, request: decider({ launchConfig: fromSettings }), runId: 'run' })
  expect(compiledWith().effort).toBeUndefined()
  expect(JSON.stringify(handedToCore().workflowRoleBindings)).not.toContain('high')
})

// ── Launch doors that freeze no launch config (a standalone loop, Fix PR CI, the mobile test) ──

it('treats a Settings default declared on the request as a preference: it cannot fail the launch and is recorded as one', async () => {
  const onPrepared = vi.fn()
  await createLoopExecutors({ env: {} }).runDefinition!({ ...callbacks, onPrepared, request: decider({ effortSource: 'settings-default' }), runId: 'run' })
  expect(handedToCore().providerOverride).toEqual({ provider: 'codex', ...PREFERRED })
  // Never the bare level on the compiled prompt steps or the Decider: unmarked it would be a must-confirm effort.
  expect(compiledWith()).toMatchObject(PREFERRED)
  expect(handedToCore().workflowRoleBindings).toEqual({ 'loop-decider': { provider: 'codex', model: 'gpt-a', ...PREFERRED, access: 'read', artifacts: 'none' } })
  expect(onPrepared.mock.calls[0]![0]).toMatchObject({ launchEffort: { requested: 'high', applied: null, outcome: 'default-preferred', source: 'settings-default' } })
  // A loop with its own agents: its inherit roles take the launch engine with the same mark.
  vi.clearAllMocks()
  const loopAgents = { agents: { architect: { provider: 'inherit' }, developer: { provider: 'inherit' }, reviewer: { provider: 'inherit' } } }
  await createLoopExecutors({ env: {} }).runDefinition!({ ...callbacks, request: request({ effortSource: 'settings-default', graph: { nodes: [], edges: [], config: { maxIterations: 3, timeoutMinutes: 0, agents: loopAgents } } as never }), runId: 'run-2' })
  expect(handedToCore().providerOverride).toEqual({ provider: 'codex', model: 'gpt-a', ...PREFERRED })
})

it('sends such a default to a Core without the capability nowhere, and records that it was not applied', async () => {
  coreWith({ routeOverrides: 1 })
  const onPrepared = vi.fn()
  await createLoopExecutors({ env: {} }).runDefinition!({ ...callbacks, onPrepared, request: decider({ effortSource: 'settings-default' }), runId: 'run' })
  expect(handedToCore().providerOverride).toBeUndefined()
  expect(compiledWith().effort).toBeUndefined()
  expect(JSON.stringify(handedToCore().workflowRoleBindings)).not.toContain('high')
  expect(onPrepared.mock.calls[0]![0]).toMatchObject({ launchEffort: { requested: 'high', applied: null, outcome: 'default-not-forwarded', reason: 'core-unsupported', source: 'settings-default' } })
})

it('keeps an effort the launch door says the person chose as a must-confirm level, and records it', async () => {
  const onPrepared = vi.fn()
  await createLoopExecutors({ env: {} }).runDefinition!({ ...callbacks, onPrepared, request: decider({ effortSource: 'launch' }), runId: 'run' })
  expect(compiledWith().effort).toBe('high')
  expect(compiledWith()).not.toHaveProperty('effortMode')
  expect(handedToCore().workflowRoleBindings!['loop-decider']).toEqual({ provider: 'codex', model: 'gpt-a', effort: 'high', access: 'read', artifacts: 'none' })
  expect(onPrepared.mock.calls[0]![0]).toMatchObject({ launchEffort: { requested: 'high', applied: 'high', outcome: 'explicit', source: 'launch' } })
  expect(loadCoreAgentRuntime).not.toHaveBeenCalled()
  // The record a rail launch froze wins over the request's own declaration.
  vi.clearAllMocks()
  await createLoopExecutors({ env: {} }).runDefinition!({ ...callbacks, request: decider({ effortSource: 'launch', launchConfig: fromSettings }), runId: 'run-2' })
  expect(compiledWith()).toMatchObject(PREFERRED)
})

// ── The Loop Decider of a roles launch ───────────────────────────────────────

it('gives a fallback Decider engine the launch decision, never the default as a bare level', async () => {
  const fallback = { provider: 'codex', model: 'gpt-a', takesLaunchEffort: true as const }
  await createLoopExecutors({ env: {} }).runDefinition!({ ...callbacks, request: decider({ deciderEngine: fallback, launchConfig: fromSettings }), runId: 'run' })
  expect(handedToCore().workflowRoleBindings).toEqual({ 'loop-decider': { provider: 'codex', model: 'gpt-a', ...PREFERRED, access: 'read', artifacts: 'none' } })
  // Not forwarded (the bundled Core, or a closer setting owns the effort): the Decider carries no level either.
  vi.clearAllMocks(); coreWith({ routeOverrides: 1 })
  await createLoopExecutors({ env: {} }).runDefinition!({ ...callbacks, request: decider({ deciderEngine: fallback, launchConfig: fromSettings }), runId: 'run-2' })
  expect(handedToCore().workflowRoleBindings).toEqual({ 'loop-decider': { provider: 'codex', model: 'gpt-a', access: 'read', artifacts: 'none' } })
})

it("keeps the Decider's own stored engine and effort as they are", async () => {
  await createLoopExecutors({ env: {} }).runDefinition!({ ...callbacks, request: decider({ deciderEngine: { provider: 'claude', model: 'opus', effort: 'low' }, launchConfig: fromSettings }), runId: 'run' })
  expect(handedToCore().workflowRoleBindings).toEqual({ 'loop-decider': { provider: 'claude', model: 'opus', effort: 'low', access: 'read', artifacts: 'none' } })
  // A stored engine without an effort keeps none: the launch default is not laid over a role's own setting.
  vi.clearAllMocks()
  await createLoopExecutors({ env: {} }).runDefinition!({ ...callbacks, request: decider({ deciderEngine: { provider: 'claude', model: 'opus' }, launchConfig: fromSettings }), runId: 'run-2' })
  expect(handedToCore().workflowRoleBindings).toEqual({ 'loop-decider': { provider: 'claude', model: 'opus', access: 'read', artifacts: 'none' } })
  // An explicit launch effort written into the fallback at plan time is the engine's own, unmarked.
  vi.clearAllMocks()
  await createLoopExecutors({ env: {} }).runDefinition!({ ...callbacks, request: decider({ deciderEngine: { provider: 'codex', model: 'gpt-a', effort: 'high' }, launchConfig: { reasoning_effort: 'high', effortResolution: { requested: 'high', source: 'launch', onUnconfirmed: 'refuse' } } }), runId: 'run-3' })
  expect(handedToCore().workflowRoleBindings).toEqual({ 'loop-decider': { provider: 'codex', model: 'gpt-a', effort: 'high', access: 'read', artifacts: 'none' } })
})

// ── Host facts of the run: the browser tool ──────────────────────────────────

it('compiles the run for the browser tool its processes really get, says so in the log and freezes it', async () => {
  const onPrepared = vi.fn()
  await createLoopExecutors({ env: {} }).runDefinition!({ ...callbacks, onPrepared, request: request(), runId: 'with-tool' })
  expect(compiledWith().hostFacts).toEqual({ browserToolAvailable: true })
  // The request's own effort with no declared source is an explicit level: the steps carry it and the run records it.
  expect(onPrepared.mock.calls[0]![0]).toMatchObject({ hostFacts: { browserToolAvailable: true }, launchEffort: { outcome: 'explicit', requested: 'high', applied: 'high' } })
  expect(callbacks.onLine).not.toHaveBeenCalled()
  vi.clearAllMocks()
  // No launcher in the env the run's processes receive (Playwright could not be provisioned, or no port lease).
  settings.env = {}
  await createLoopExecutors({ env: {} }).runDefinition!({ ...callbacks, onPrepared, request: request(), runId: 'without-tool' })
  expect(compiledWith().hostFacts).toEqual({ browserToolAvailable: false })
  expect(onPrepared.mock.calls[0]![0]).toMatchObject({ hostFacts: { browserToolAvailable: false } })
  expect(callbacks.onLine.mock.calls.map(call => call[0])).toEqual([BROWSER_TOOL_UNAVAILABLE_LINE])
  expect(BROWSER_TOOL_UNAVAILABLE_LINE).toBe('[runtime] browser tool unavailable: no agent in this run can look at rendered UI ($SPECRAILS_BROWSE is not set); visual checks go to the person.\n')
})
