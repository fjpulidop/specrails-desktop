import { describe, expect, it } from 'vitest'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { toJsonSchemaCompat } from '@modelcontextprotocol/sdk/server/zod-json-schema-compat.js'
import { BUILD_INSTRUCTIONS } from '../../../modules/harness/domain/instructions'
import { registerTieredTool, type McpToolContext } from '../../tools/types'
import { missionTools } from './mission'

/** What an agent is handed of its tool: its brief and its fields, never the whole description of it. */
function handed(options?: { delegates: boolean }): { description: string; schema: string } {
  let config: { description: string; inputSchema: Parameters<typeof toJsonSchemaCompat>[0] } | undefined
  registerTieredTool({ registerTool: (_name: string, given: typeof config) => { config = given } } as unknown as McpServer, {} as McpToolContext, missionTools(options)[0]!)
  return { description: config!.description, schema: JSON.stringify(toJsonSchemaCompat(config!.inputSchema)) }
}

describe('what the agent of a mission receives of its tool', () => {
  it('fits in what a provider keeps of a tool, and names each of its actions', () => {
    const { description, schema } = handed()
    expect(description.length).toBeLessThan(4_000)
    expect(schema.length).toBeLessThan(4_000)
    for (const action of ['plan', 'intent', 'agree', 'undo', 'spec', 'review', 'deliver', 'prove', 'decide', 'amend', 'verify', 'stop']) { expect(description).toContain(action); expect(schema).toContain(`"${action}"`) }
  })

  it('has what is for sub-agents only where Specrails launches them: anywhere else those actions would be refused', () => {
    const own = handed(), delegates = handed({ delegates: true })
    for (const text of [own.description, own.schema, missionTools()[0]!.description]) expect(text).not.toMatch(/sub-?agent/i)
    for (const action of ['subagent_start', 'subagent_wait', 'subagent_list', 'subagent_stop']) for (const text of [delegates.description, delegates.schema, missionTools({ delegates: true })[0]!.description]) expect(text).toContain(action)
    const [less, more] = [own, delegates].map(({ schema }) => JSON.parse(schema) as { properties: Record<string, { enum?: string[] }> })
    const fields = ['description', 'instructions', 'agentType', 'contextTurns', 'subagentIds', 'timeoutSeconds']
    expect(Object.keys(more!.properties).filter((name) => !(name in less!.properties)).sort()).toEqual([...fields].sort())
    expect(more!.properties.action!.enum!.filter((action) => !action.startsWith('subagent_'))).toEqual(less!.properties.action!.enum)
  })

  it('has beside it, while it builds, how each action is sent: the tool itself does not say it', () => {
    expect(handed().description).not.toContain('shows:')
    for (const shape of ['review and deliver: { proofs: [{ command:', 'prove: { proofs }', 'decide: { text, reason }', 'amend: { change:', 'verify: nothing, or { only:', 'stop: { reason }', 'steps: ["…", "…"]', 'now: its number']) expect(BUILD_INSTRUCTIONS).toContain(shape)
  })
})
