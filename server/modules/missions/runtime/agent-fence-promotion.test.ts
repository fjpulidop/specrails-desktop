import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'
import { promoteAgentProtocolFences } from './agent-fence-promotion'

describe('generic-fence promotion', () => {
  it('re-tags a ```json workspace plan and a choices array, and leaves every other shape alone', () => {
    const plan = JSON.stringify({ project: { name: 'Shop' }, repositories: [{ name: 'api' }] })
    expect(promoteAgentProtocolFences('```json\n' + plan + '\n```')).toContain('```workspace-plan\n')
    expect(promoteAgentProtocolFences('```json\n["Yes", "No"]\n```')).toContain('```options\n')
    // Shapes of cards that no longer exist stay generic fences.
    for (const old of [
      { ticketIds: [1], railIndex: 0 },
      { title: 'T', description: 'D', labels: [], ticketIds: [1], mode: 'implement' },
      { idea: 'Prototype the onboarding', reason: 'Shape is uncertain', recommended: 'flow' },
      { problem: 'p', outcome: 'o', readings: {} },
    ]) {
      const text = '```json\n' + JSON.stringify(old) + '\n```'
      expect(promoteAgentProtocolFences(text)).toBe(text)
    }
    // A plan that names tickets is not a workspace plan.
    const withTickets = '```json\n' + JSON.stringify({ project: {}, repositories: [], ticketIds: [1] }) + '\n```'
    expect(promoteAgentProtocolFences(withTickets)).toBe(withTickets)
  })
})

describe('client mirror parity', () => {
  it('client/src/features/missions/components/agent-fence-promotion.ts is byte-identical to the server copy', () => {
    const server = fs.readFileSync(path.join(__dirname, 'agent-fence-promotion.ts'), 'utf8')
    const client = fs.readFileSync(path.resolve(__dirname, '../../../../client/src/features/missions/components/agent-fence-promotion.ts'), 'utf8')
    expect(client).toBe(server)
  })
})
