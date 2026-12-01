import { describe, it, expect } from 'vitest'
import { promoteAgentProtocolFences, detectProtocolShape } from '../agent-fence-promotion'
import { extractAgentOptions } from '../agent-options'
import { extractAgentProblemFrame } from '../agent-problem-frame'

const FRAME = JSON.stringify({ restated: { reading: 'A', touches: [] }, alternative: { reading: 'B', touches: [] }, discriminator: 'which?', assumptions: [], unknowns: [] })

describe('promoteAgentProtocolFences', () => {
  it('re-tags a ```json options array so chips render', () => {
    const text = 'Pick one:\n```json\n["implement-now", "review-first"]\n```'
    const out = promoteAgentProtocolFences(text)
    expect(out).toContain('```options\n')
    expect(extractAgentOptions(out).options).toEqual(['implement-now', 'review-first'])
  })
  it('re-tags a bare/json fence carrying a problem frame', () => {
    const out = promoteAgentProtocolFences('Framing:\n```\n' + FRAME + '\n```')
    expect(out).toContain('```problem-frame\n')
    expect(extractAgentProblemFrame(out).frame).not.toBeNull()
  })
  it('re-tags a workspace plan', () => {
    const plan = { project: { mode: 'create', name: 'Checkout' }, repositories: [{ url: 'acme/web' }] }
    expect(detectProtocolShape(plan)).toBe('workspace-plan')
    expect(promoteAgentProtocolFences('```json\n' + JSON.stringify(plan) + '\n```')).toContain('```workspace-plan\n')
    expect(detectProtocolShape({ project: {}, repositories: [], ticketIds: [1] })).not.toBe('workspace-plan')
  })
  it('re-tags a spec-draft-shaped object', () => {
    const body = JSON.stringify({ title: 'T', description: 'D', labels: ['x'], priority: 'high', acceptanceCriteria: ['a'] })
    expect(promoteAgentProtocolFences('```json\n' + body + '\n```')).toContain('```spec-draft\n')
  })
  it('re-tags a flow-offer-shaped object and ignores an unknown recommendation', () => {
    const offer = JSON.stringify({ idea: 'Try a darker dashboard', reason: 'Visual and exploratory', recommended: 'flow' })
    expect(detectProtocolShape(JSON.parse(offer))).toBe('flow-offer')
    expect(promoteAgentProtocolFences('```json\n' + offer + '\n```')).toContain('```flow-offer\n')
    expect(detectProtocolShape({ idea: 'x', recommended: 'spike' })).toBeNull()
    expect(detectProtocolShape({ idea: 'x', recommended: 'implement', reason: 'well defined' })).toBe('flow-offer')
    // Today's neutral offer: an idea and its reason, no recommendation.
    expect(detectProtocolShape({ idea: 'x', reason: 'The look is still open' })).toBe('flow-offer')
    // An offer for an existing spec carries its ticketId (reason optional), never a rail-launch.
    expect(detectProtocolShape({ idea: 'Calmer onboarding', ticketId: 12 })).toBe('flow-offer')
    expect(detectProtocolShape({ idea: 'Calmer onboarding', reason: 'It exists', ticketId: 12 })).toBe('flow-offer')
    expect(detectProtocolShape({ idea: 'x', reason: 'r', title: 't', description: 'd', priority: 'high' })).toBe('spec-draft')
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
