import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
const scope = vi.hoisted(() => ({ bundled: null as string | null, source: 'bundled', error: null as string | null }))
vi.mock('../../../core-runtime', () => ({ getCoreRuntimeStatus: () => ({ runtime: scope.bundled ? { root: scope.bundled, source: scope.source } : null, error: scope.error }) }))
vi.mock('../../../path-resolver', () => ({ resolveBundledNodeExe: () => process.execPath }))
import { findCoreAgentRuntimeCli, findCoreAgentRuntimeEntry, loadCoreAgentRuntime, resetCoreAgentRuntimeApiCache, readWorkflowCatalog } from './agent-runtime-loader'
import { supportedEngines } from './agent-runtime-engines'
let root: string
beforeEach(() => { resetCoreAgentRuntimeApiCache(); root = mkdtempSync(join(tmpdir(), 'runtime loader ')); vi.stubEnv('SPECRAILS_CORE_RUNTIME_PATH', ''); vi.stubEnv('NODE_ENV', 'production') })
afterEach(() => { scope.bundled = null; scope.source = 'bundled'; scope.error = null; vi.restoreAllMocks(); vi.unstubAllEnvs(); rmSync(root, { recursive: true, force: true }) })
function file(relative: string, content = '') { const target = join(root, relative); mkdirSync(dirname(target), { recursive: true }); writeFileSync(target, content); return target }
it('finds and validates an explicit compatible API through ordinary Node with spaces', async () => {
  const entry = file('custom runtime/index.mjs', 'export const RUNTIME_API_VERSION=1;')
  vi.stubEnv('SPECRAILS_CORE_RUNTIME_PATH', entry)
  expect(findCoreAgentRuntimeEntry()).toBe(entry)
  expect(findCoreAgentRuntimeCli()).toBeNull()
  file('custom runtime/cli.js', `if(process.argv[2]==='api')console.log(JSON.stringify({type:'runtime-api',apiVersion:1}));else {const c=JSON.parse(require('node:fs').readFileSync(0,'utf8')); if(c.enabled!==true)process.exit(1); console.log(JSON.stringify({type:'runtime-config-valid'}));}`)
  expect(findCoreAgentRuntimeCli()).toBe(join(dirname(entry), 'cli.js'))
  const api = await loadCoreAgentRuntime()
  expect(api.validateRuntimeConfig({ enabled: true })).toEqual({ enabled: true })
  expect(() => api.validateRuntimeConfig({ enabled: false })).toThrow()
})
it('probes the API once per CLI file revision while validating every configuration', async () => {
  const entry = file('runtime/index.js')
  vi.stubEnv('SPECRAILS_CORE_RUNTIME_PATH', entry)
  const probes = join(root, 'probes.log')
  const cliSource = (version: number) => `const fs=require('node:fs');if(process.argv[2]==='api'){fs.appendFileSync(${JSON.stringify(probes)},'api\\n');console.log(JSON.stringify({type:'runtime-api',apiVersion:${version}}))}else{fs.appendFileSync(${JSON.stringify(probes)},'validate\\n');console.log(JSON.stringify({type:'runtime-config-valid'}))}`
  const cli = file('runtime/cli.js', cliSource(1))
  const count = (kind: string) => readFileSync(probes, 'utf8').split('\n').filter((line) => line === kind).length
  ;(await loadCoreAgentRuntime()).validateRuntimeConfig({ enabled: true })
  ;(await loadCoreAgentRuntime()).validateRuntimeConfig({ enabled: true })
  expect(count('api')).toBe(1)
  expect(count('validate')).toBe(2)
  // A rebuilt CLI (new mtime) is probed again and can fail compatibility.
  writeFileSync(cli, cliSource(0)); utimesSync(cli, new Date(Date.now() + 5000), new Date(Date.now() + 5000))
  await expect(loadCoreAgentRuntime()).rejects.toThrow('expected version 1')
  expect(count('api')).toBe(2)
})
it('does not replace a missing explicit installation with a sibling checkout', async () => {
  vi.stubEnv('SPECRAILS_CORE_RUNTIME_PATH', join(root, 'missing.js'))
  expect(findCoreAgentRuntimeEntry()).toBeNull()
  expect(findCoreAgentRuntimeCli()).toBeNull()
  await expect(loadCoreAgentRuntime()).rejects.toThrow('unavailable')
})
it('rejects an incompatible API', async () => {
  vi.stubEnv('SPECRAILS_CORE_RUNTIME_PATH', file('old.mjs', 'export const RUNTIME_API_VERSION=0;'))
  file('cli.js', 'console.log(JSON.stringify({type:"runtime-api",apiVersion:0}))')
  await expect(loadCoreAgentRuntime()).rejects.toThrow('expected version 1')
})
it('uses a bundled installation authoritatively', () => {
  scope.bundled = root
  expect(findCoreAgentRuntimeEntry()).toBeNull()
  const entry = file('dist/agent-runtime/index.js')
  expect(findCoreAgentRuntimeEntry()).toBe(entry)
})
it('respects managed Core upgrades and fails closed on a broken active package', () => {
  scope.source = 'managed'; scope.bundled = root
  vi.stubEnv('NODE_ENV', 'development')
  expect(findCoreAgentRuntimeEntry()).toBeNull()
  const entry = file('dist/agent-runtime/index.js')
  expect(findCoreAgentRuntimeEntry()).toBe(entry)
  scope.error = 'Active package missing'
  expect(findCoreAgentRuntimeEntry()).toBeNull()
})
it('allows a sibling development build only outside production', () => {
  vi.spyOn(process, 'cwd').mockReturnValue(join(root, 'desktop'))
  const entry = file('specrails-core/dist/agent-runtime/index.js')
  expect(findCoreAgentRuntimeEntry()).toBeNull()
  vi.stubEnv('NODE_ENV', 'development')
  expect(findCoreAgentRuntimeEntry()).toBe(entry)
  rmSync(entry)
  expect(findCoreAgentRuntimeEntry()).toBeNull()
})
it('resolves an installed package export before development fallback', () => {
  vi.spyOn(process, 'cwd').mockReturnValue(join(root, 'consumer'))
  file('consumer/node_modules/specrails-core/package.json', JSON.stringify({ name: 'specrails-core', exports: { './agent-runtime': './entry.js' } }))
  const entry = file('consumer/node_modules/specrails-core/entry.js')
  expect(findCoreAgentRuntimeEntry()).toBe(realpathSync(entry))
})

it('loads the prompt catalog from the selected Core CLI', async () => {
  const entry = file('catalog/index.js')
  vi.stubEnv('SPECRAILS_CORE_RUNTIME_PATH', entry)
  file('catalog/cli.js', `console.log(JSON.stringify(process.argv[2] === 'api' ? {type:'runtime-api',apiVersion:1} : {type:'runtime-role-prompts',defaults:{architect:'Plan',developer:'Implement',reviewer:'Review'}}))`)
  expect((await loadCoreAgentRuntime()).rolePromptDefaults()).toEqual({ architect: 'Plan', developer: 'Implement', reviewer: 'Review' })
})

it('accepts additive engine descriptors and validates definitions through the selected Core', async () => {
  const entry = file('engine/index.js')
  vi.stubEnv('SPECRAILS_CORE_RUNTIME_PATH', entry)
  const descriptors = { engineVersion: 2, nodeKindsVersion: 1, nodeKinds: ['prompt', 'end'], builtins: [{ id: 'specrails-implementation', version: '7', deprecated: false }], capabilities: { workflowDefinitions: 1, engineV2: 1, openRoles: 1, fanOut: 1, fork: 1, steeringInbox: 1 } }
  file('engine/cli.js', `if(process.argv[2]==='api')console.log(JSON.stringify({type:'runtime-api',apiVersion:1,...${JSON.stringify(descriptors)}}));else{if(process.argv.slice(2).join(' ')!=='workflows validate --stdin --structural')process.exit(3);const input=JSON.parse(require('node:fs').readFileSync(0,'utf8'));console.log(JSON.stringify({type:'runtime-definition-validated',ok:true,version:'a'.repeat(64),definition:{...input,version:'a'.repeat(64)},graph:{nodes:[input],edges:[]}}))}`)
  const runtime = await loadCoreAgentRuntime()
  expect(runtime.api).toMatchObject(descriptors)
  expect(runtime.validateWorkflowDefinition!({ id: 'sample' })).toEqual({ ok: true, version: 'a'.repeat(64), definition: { id: 'sample', version: 'a'.repeat(64) }, graph: { nodes: [{ id: 'sample' }], edges: [] } })
})

it('returns structured definition errors from exit 1 and does not hide process failures', async () => {
  const entry = file('engine/index.js')
  vi.stubEnv('SPECRAILS_CORE_RUNTIME_PATH', entry)
  const errors = [{ code: 'piece_unknown', nodeId: 'custom', path: '/nodes/custom/kind', message: 'Unknown piece' }]
  const cli = file('engine/cli.js', `if(process.argv[2]==='api')console.log(JSON.stringify({type:'runtime-api',apiVersion:1,capabilities:{workflowDefinitions:1}}));else{console.log(JSON.stringify({type:'runtime-definition-validated',ok:false,errors:${JSON.stringify(errors)}}));process.exit(1)}`)
  expect((await loadCoreAgentRuntime()).validateWorkflowDefinition!({})).toEqual({ ok: false, errors })
  for (const output of [{ type: 'runtime-definition-validated', ok: false, errors: [{ code: 4 }] }, { type: 'runtime-result', error: 'crashed' }, { type: 'runtime-definition-validated', ok: true, version: 'a'.repeat(64), graph: { nodes: [], edges: [] } }]) {
    writeFileSync(cli, `if(process.argv[2]==='api')console.log(JSON.stringify({type:'runtime-api',apiVersion:1,capabilities:{workflowDefinitions:1}}));else{console.log(${JSON.stringify(JSON.stringify(output))});process.exit(1)}`)
    const runtime = await loadCoreAgentRuntime()
    expect(() => runtime.validateWorkflowDefinition!({})).toThrow()
  }
})

it('requires the definition capability before invoking an old Core', async () => {
  vi.stubEnv('SPECRAILS_CORE_RUNTIME_PATH', file('engine/index.js'))
  file('engine/cli.js', `if(process.argv[2]!=='api')throw Error('unexpected command');console.log(JSON.stringify({type:'runtime-api',apiVersion:1}))`)
  const runtime = await loadCoreAgentRuntime()
  expect(() => runtime.validateWorkflowDefinition!({})).toThrow('Installed Core does not support workflow definitions')
})

it('accepts an empty version-zero catalog before engine rollout', async () => {
  vi.stubEnv('SPECRAILS_CORE_RUNTIME_PATH', file('engine/index.js'))
  file('engine/cli.js', `console.log(JSON.stringify({type:'runtime-api',apiVersion:1,nodeKindsVersion:0,nodeKinds:[],builtins:[]}))`)
  expect((await loadCoreAgentRuntime()).api).toMatchObject({ nodeKindsVersion: 0, nodeKinds: [] })
})

it.each([
  { engineVersion: 0 }, { engineVersion: '2' }, { nodeKindsVersion: 1.5 },
  { nodeKinds: 'prompt' }, { nodeKinds: ['prompt', 'prompt'] }, { nodeKinds: [42] },
  { builtins: [{}] }, { builtins: [{ id: 'builtin', version: '7', deprecated: 'false' }] },
  { capabilities: { engineV2: false } },
  { engines: [] }, { engines: [2, 2] }, { engines: [0] }, { engines: ['2'] }, { engines: 2 },
])('rejects malformed advertised engine metadata %j', async fields => {
  vi.stubEnv('SPECRAILS_CORE_RUNTIME_PATH', file('engine/index.js'))
  file('engine/cli.js', `console.log(${JSON.stringify(JSON.stringify({ type: 'runtime-api', apiVersion: 1, ...fields }))})`)
  await expect(loadCoreAgentRuntime()).rejects.toThrow('malformed')
})

it('rejects unsupported feature requests on old API1 and validates exact role capability responses', async () => {
  const { requireRuntimeCapabilities, validateRoleCapabilities, validateRequestedRoleEfforts } = await import('./agent-runtime-loader')
  const config = { agents: { architect: { provider: 'p', model: 'a' }, developer: { provider: 'p', model: 'd', effort: 'medium' }, reviewer: { provider: 'p', model: 'r' } }, verification: [] }
  expect(() => requireRuntimeCapabilities({ type: 'runtime-api', apiVersion: 1 }, config)).toThrow('unsupported')
  const roles = Object.entries(config.agents).map(([role, choice]) => ({ role, tier: 'base', provider: choice.provider, model: choice.model, requestedEffort: 'effort' in choice ? choice.effort : null, transport: 'test', continuation: 'unknown', effortSupport: 'unknown', supportedEfforts: null, observedModel: false, observedEffort: false }))
  const result = { type: 'runtime-capabilities', schemaVersion: 1, roles }
  expect(() => validateRoleCapabilities(result, config)).not.toThrow()
  expect(() => validateRoleCapabilities({ ...result, roles: [...roles.slice(0, 2), roles[1]] }, config)).toThrow('malformed')
  expect(() => validateRoleCapabilities({ ...result, roles: roles.map(role => ({ ...role, model: 'different' })) }, config)).toThrow('malformed')
  expect(() => validateRequestedRoleEfforts({ RUNTIME_API_VERSION: 1, capabilities: () => result, rolePromptDefaults: () => ({ architect: '', developer: '', reviewer: '' }), validateRuntimeConfig: value => value, validateWorkflowDefinition: () => { throw Error('unsupported') } }, config)).toThrow('not confirmed')
})

it('reads the authoritative piece catalog through Core and rejects malformed outcomes', async () => {
  const entry = file('catalog/index.js')
  vi.stubEnv('SPECRAILS_CORE_RUNTIME_PATH', entry)
  const catalog = { type: 'runtime-workflows', definitionSchema: { type: 'object' }, nodeKindsVersion: 1, builtins: [], nodeKinds: [{ kind: 'condition', paramsSchema: { type: 'object' }, outcomes: ['true', 'false'], effect: 'read', requiresAI: false }] }
  const script = (value: unknown) => `console.log(JSON.stringify(process.argv[2] === 'api' ? {type:'runtime-api',apiVersion:1,capabilities:{workflowDefinitions:1,engineV2:1}} : ${JSON.stringify(value)}))`
  const cli = file('catalog/cli.js', script(catalog))
  expect((await loadCoreAgentRuntime()).listWorkflows!()).toEqual(catalog)
  catalog.nodeKinds[0].outcomes.push('true')
  writeFileSync(cli, script(catalog))
  expect(() => (readWorkflowCatalog(catalog))).toThrow('malformed workflow catalog')
})

it('reads advertised engines and derives them for Cores that predate the field', async () => {
  vi.stubEnv('SPECRAILS_CORE_RUNTIME_PATH', file('engine/index.js'))
  file('engine/cli.js', `console.log(JSON.stringify({type:'runtime-api',apiVersion:1,engines:[2],capabilities:{engineV2:1}}))`)
  expect(supportedEngines((await loadCoreAgentRuntime()).api)).toEqual([2])
  expect(supportedEngines({ type: 'runtime-api', apiVersion: 1, capabilities: { engineV2: 1 } })).toEqual([1, 2])
  expect(supportedEngines({ type: 'runtime-api', apiVersion: 1 })).toEqual([1])
  expect(supportedEngines(undefined)).toEqual([1])
})
it('accepts the same configuration and definition again without a Core process, per package revision; never keeps a rejection', async () => {
  const entry = file('runtime/index.js')
  vi.stubEnv('SPECRAILS_CORE_RUNTIME_PATH', entry)
  const probes = join(root, 'probes.log')
  const cliSource = `const fs=require('node:fs');const a=process.argv.slice(2);fs.appendFileSync(${JSON.stringify(probes)},a[0]+'\\n');
if(a[0]==='api'){console.log(JSON.stringify({type:'runtime-api',apiVersion:1,capabilities:{workflowDefinitions:1}}));process.exit(0)}
const input=JSON.parse(fs.readFileSync(0,'utf8'));
if(a[0]==='validate'){if(input.enabled!==true)process.exit(1);console.log(JSON.stringify({type:'runtime-config-valid'}));process.exit(0)}
if(input.bad){console.log(JSON.stringify({type:'runtime-definition-validated',ok:false,errors:[{code:'x',message:'bad'}]}));process.exit(1)}
const v='a'.repeat(64);console.log(JSON.stringify({type:'runtime-definition-validated',ok:true,version:v,definition:{...input,version:v},graph:{nodes:[],edges:[]}}))`
  const cli = file('runtime/cli.js', cliSource)
  const count = (kind: string) => readFileSync(probes, 'utf8').split('\n').filter((line) => line === kind).length
  const config = file('run-a/config.json', '{"roles":{}}')
  const runtime = await loadCoreAgentRuntime()
  await runtime.validateRuntimeConfigAsync!({ enabled: true })
  await runtime.validateRuntimeConfigAsync!({ enabled: true })
  expect(count('validate')).toBe(1)
  await expect(runtime.validateRuntimeConfigAsync!({ enabled: false })).rejects.toThrow()
  await expect(runtime.validateRuntimeConfigAsync!({ enabled: false })).rejects.toThrow()
  expect(count('validate')).toBe(3)
  const first = await runtime.validateWorkflowDefinitionAsync!({ id: 'd' }, { configPath: config, structural: false })
  // Another run's copy of the same configuration (another path, same bytes) is the same input.
  const again = await runtime.validateWorkflowDefinitionAsync!({ id: 'd' }, { configPath: file('run-b/config.json', '{"roles":{}}'), structural: false })
  expect(again).toEqual(first)
  expect(count('workflows')).toBe(1)
  // Other configuration bytes, another definition or a rejection reach Core.
  await runtime.validateWorkflowDefinitionAsync!({ id: 'd' }, { configPath: file('run-c/config.json', '{"roles":{"x":{}}}'), structural: false })
  expect((await runtime.validateWorkflowDefinitionAsync!({ bad: true }, { configPath: config, structural: false })).ok).toBe(false)
  expect((await runtime.validateWorkflowDefinitionAsync!({ bad: true }, { configPath: config, structural: false })).ok).toBe(false)
  expect(count('workflows')).toBe(4)
  // A rebuilt Core validates again.
  writeFileSync(cli, cliSource + '\n'); utimesSync(cli, new Date(Date.now() + 5000), new Date(Date.now() + 5000))
  await (await loadCoreAgentRuntime()).validateRuntimeConfigAsync!({ enabled: true })
  expect(count('validate')).toBe(4)
})
