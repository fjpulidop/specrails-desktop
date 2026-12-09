import { describe, expect, it } from 'vitest'
import { BROWSER_PLAN_AVAILABLE, BROWSER_PLAN_UNAVAILABLE, BROWSER_REVIEW_UNAVAILABLE, HOST_BROWSER_PLAN_TOKEN, HOST_BROWSER_REVIEW_TOKEN, resolveHostFact } from './loop-host-facts'
import { compileLoopToDefinition } from './loop-definition'
import type { LoopGraph } from './loop-graph'

describe('resolveHostFact', () => {
  it('states the browser tool as available unless the launch says it is not', () => {
    expect(resolveHostFact(HOST_BROWSER_PLAN_TOKEN)).toBe(BROWSER_PLAN_AVAILABLE)
    expect(resolveHostFact(HOST_BROWSER_PLAN_TOKEN, {})).toBe(BROWSER_PLAN_AVAILABLE)
    expect(resolveHostFact(HOST_BROWSER_PLAN_TOKEN, { browserToolAvailable: true })).toBe(BROWSER_PLAN_AVAILABLE)
    expect(resolveHostFact(HOST_BROWSER_PLAN_TOKEN, { browserToolAvailable: false })).toBe(BROWSER_PLAN_UNAVAILABLE)
    expect(resolveHostFact(HOST_BROWSER_REVIEW_TOKEN, { browserToolAvailable: true })).toBe('')
    expect(resolveHostFact(HOST_BROWSER_REVIEW_TOKEN, { browserToolAvailable: false })).toBe(BROWSER_REVIEW_UNAVAILABLE)
  })
  it('tolerates spacing and never leaks an unknown token to the model', () => {
    expect(resolveHostFact('{{ host:browser-plan }}', { browserToolAvailable: false })).toBe(BROWSER_PLAN_UNAVAILABLE)
    expect(resolveHostFact('{{host:unknown-fact}}', { browserToolAvailable: false })).toBe('')
    expect(resolveHostFact('{{host:constructor}}')).toBe('')
  })
  it('never asks for work the run cannot do when the tool is missing', () => {
    expect(BROWSER_PLAN_UNAVAILABLE).toContain('never write a task, and never propose a verification command, that needs one')
    expect(BROWSER_PLAN_UNAVAILABLE).toContain('follows the human-check rule below')
    // Neither text may introduce a template token of its own.
    for (const text of [BROWSER_PLAN_AVAILABLE, BROWSER_PLAN_UNAVAILABLE, BROWSER_REVIEW_UNAVAILABLE]) expect(text).not.toContain('{{')
  })
})

describe('host tokens in a compiled definition', () => {
  const graph: LoopGraph = {
    nodes: [
      { id: 'start', type: 'start', position: { x: 0, y: 0 } },
      { id: 'work', type: 'core', position: { x: 0, y: 100 }, data: { kind: 'prompt', params: { text: `Plan. ${HOST_BROWSER_PLAN_TOKEN} Then {{host:unknown-fact}}stop. Keep {{run.changeId}}.`, access: 'write', sentinel: 'blocked' } } },
      { id: 'done', type: 'end', position: { x: 0, y: 200 }, data: { outcome: 'success' } },
      { id: 'failed', type: 'end', position: { x: 200, y: 200 }, data: { outcome: 'failure' } },
    ],
    edges: [
      { id: 'e-start', source: 'start', target: 'work' },
      { id: 'e-next', source: 'work', target: 'done', label: 'next' },
      { id: 'e-failed', source: 'work', target: 'failed', label: 'failed' },
      { id: 'e-blocked', source: 'work', target: 'failed', label: 'blocked' },
    ],
    config: { maxIterations: 3, maxTransitions: 20, timeoutMinutes: 0, aiStepTimeoutMinutes: 0, change: 'none' },
  }
  const text = (browserToolAvailable?: boolean) => String(compileLoopToDefinition(graph, { id: 'sample', title: 'Sample', provider: 'claude', constants: {},
    ...(browserToolAvailable === undefined ? {} : { hostFacts: { browserToolAvailable } }) }).nodes.work.params.text)

  it('resolves the fact for this launch and leaves Core tokens alone', () => {
    expect(text(false)).toBe(`Plan. ${BROWSER_PLAN_UNAVAILABLE} Then stop. Keep {{run.changeId}}.`)
    expect(text(true)).toBe(`Plan. ${BROWSER_PLAN_AVAILABLE} Then stop. Keep {{run.changeId}}.`)
    // A caller that knows nothing about the host (preview, sample validation) describes the normal case.
    expect(text()).toBe(text(true))
  })
})
