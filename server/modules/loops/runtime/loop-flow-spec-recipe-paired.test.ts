import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, it } from 'vitest'
import { compileLoopToDefinition } from './loop-definition'
import { CORE_NODE_KINDS } from './loop-graph'
import { flowSpecFeatures, flowSpecGraph, type FlowSpecOptions } from './loop-flow-spec-recipe'
import { DEFINITION_ENGINE_CAPABILITIES, recipeCapabilitySets } from './loop-recipe-core-compat'

// The Intent → Spec recipe through the validator of a REAL built Core (SPECRAILS_CORE_SOURCE_DIR): its
// schemas, its routing rules, its expression parser and its interpolation checks. Whatever that Core
// advertises decides what the recipe sends it, so the same test holds for the pinned release (it must
// accept the definition it always received) and for a phase-1 Core (it must accept every new node,
// param and edge, with each capability removed in turn and with each launcher option).
const core = process.env.SPECRAILS_CORE_SOURCE_DIR ?? process.env.SPECRAILS_EFFICIENCY_CORE_ROOT
const cli = core ? path.join(core, 'dist/agent-runtime/cli.js') : ''
const coreMissing = !core || !existsSync(cli)
// The trace piece is gated on this Desktop's node-kind list too; complete it so a Core that has the piece is sent it.
if (!(CORE_NODE_KINDS as readonly string[]).includes('requirement-trace')) (CORE_NODE_KINDS as unknown as string[]).push('requirement-trace')

const roles = { deriver: { access: 'read' as const }, developer: { access: 'write' as const }, reviewer: { access: 'read' as const } }
const OPTION_SETS: Array<[string, FlowSpecOptions]> = [['defaults', {}], ['open findings', { openFindingsDelivery: true }], ['trusted carry', { carryReceipt: 'trusted' }], ['no carry', { carryReceipt: 'off' }]]

it.skipIf(coreMissing)('the installed Core admits the recipe for what it advertises, without each capability, and with each launcher option', async () => {
  const api = JSON.parse(execFileSync(process.execPath, [cli, 'api'], { encoding: 'utf8' }).trim().split('\n').at(-1)!) as { coreVersion: string; capabilities: Record<string, number> }
  if (Object.entries(DEFINITION_ENGINE_CAPABILITIES).some(([name, value]) => api.capabilities[name] !== value) || api.capabilities.deriveChange !== 1) return
  const { validateWorkflowDefinition } = await import(pathToFileURL(path.join(core!, 'dist/agent-runtime/engine/definition-validator.js')).href) as { validateWorkflowDefinition(definition: unknown, registry: unknown, roles: unknown): { ok: boolean; errors?: unknown } }
  const { validationPieceRegistry } = await import(pathToFileURL(path.join(core!, 'dist/agent-runtime/engine/pieces/index.js')).href) as { validationPieceRegistry(): unknown }
  const seen = new Set<string>()
  for (const { label, capabilities } of recipeCapabilitySets(api.capabilities)) {
    for (const [name, options] of OPTION_SETS) {
      for (const constants of [{}, { VERIFY_IN_CI: '1' }]) {
        const definition = compileLoopToDefinition(flowSpecGraph({ ...capabilities, deriveChange: 1 }, options), { id: 'factory:flow-spec', title: 'Intent → Spec', provider: 'claude', constants, roles })
        const key = JSON.stringify(definition)
        if (seen.has(key)) continue
        seen.add(key)
        const admitted = validateWorkflowDefinition(definition, validationPieceRegistry(), roles)
        expect(admitted.ok, `Core ${api.coreVersion}, ${label}, ${name}: ${JSON.stringify(admitted.errors)}`).toBe(true)
      }
    }
  }
  // A phase-1 Core is really sent the phase-1 recipe (the check above would also pass on the old graph alone).
  if (api.capabilities.endStopCode === 1) expect(flowSpecFeatures(api.capabilities)).toMatchObject({ typedEnds: true })
  expect(seen.size).toBeGreaterThan(0)
}, 120_000)
