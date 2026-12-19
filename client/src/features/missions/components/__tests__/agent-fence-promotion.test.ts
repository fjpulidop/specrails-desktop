import { describe, it, expect } from 'vitest'
import { promoteAgentProtocolFences, detectProtocolShape } from '../agent-fence-promotion'
import { extractAgentOptions } from '../agent-options'

describe('promoteAgentProtocolFences', () => {
  it('re-tags a ```json options array so chips render', () => {
    const text = 'Pick one:\n```json\n["implement-now", "review-first"]\n```'
    const out = promoteAgentProtocolFences(text)
    expect(out).toContain('```options\n')
    expect(extractAgentOptions(out).options).toEqual(['implement-now', 'review-first'])
  })
  it('re-tags a workspace plan', () => {
    const plan = { project: { mode: 'create', name: 'Checkout' }, repositories: [{ url: 'acme/web' }] }
    expect(detectProtocolShape(plan)).toBe('workspace-plan')
    expect(promoteAgentProtocolFences('```json\n' + JSON.stringify(plan) + '\n```')).toContain('```workspace-plan\n')
    expect(detectProtocolShape({ project: {}, repositories: [], ticketIds: [1] })).not.toBe('workspace-plan')
  })
  it('leaves the shapes of cards that no longer exist as plain code', () => {
    const draft = '```json\n' + JSON.stringify({ title: 'T', description: 'D', labels: ['x'], priority: 'high', acceptanceCriteria: ['a'] }) + '\n```'
    expect(promoteAgentProtocolFences(draft)).toBe(draft)
    expect(detectProtocolShape({ idea: 'Try a darker dashboard', reason: 'Visual and exploratory' })).toBeNull()
    expect(detectProtocolShape({ ticketIds: [1], railIndex: 0, mode: 'implement' })).toBeNull()
    expect(detectProtocolShape({ problem: 'p', outcome: 'o', readings: {} })).toBeNull()
  })
  it('leaves ambiguous json, invalid json, protocol-tagged and quoted fences alone', () => {
    const plain = '```json\n{"foo": 1}\n```'
    expect(promoteAgentProtocolFences(plain)).toBe(plain)
    const bad = '```json\n{oops\n```'
    expect(promoteAgentProtocolFences(bad)).toBe(bad)
    const tagged = '```options\n["a","b"]\n```'
    expect(promoteAgentProtocolFences(tagged)).toBe(tagged)
    const quoted = '````json\n["a","b"]\n```'
    expect(promoteAgentProtocolFences(quoted)).toBe(quoted)
    expect(promoteAgentProtocolFences('')).toBe('')
  })
  it('detectProtocolShape rejects oversized or non-string option arrays', () => {
    expect(detectProtocolShape(['a'])).toBeNull()
    expect(detectProtocolShape(['a', 2])).toBeNull()
    expect(detectProtocolShape(['a', 'x'.repeat(81)])).toBeNull()
    expect(detectProtocolShape({ title: 'T', description: 'D' })).toBeNull()
    expect(detectProtocolShape(null)).toBeNull()
  })
})
