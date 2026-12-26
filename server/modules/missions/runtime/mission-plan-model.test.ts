import { describe, expect, it } from 'vitest'
import {
  assignStepIds, effectiveStatus, effectiveSteps, helperLabel, normalizePlan, parseStepMarker, planAt, planNote, planOfAction, planStatus, resolveMarker,
  stepSimilarity, type HelperLink, type PlanStep,
} from './mission-plan-model'

const steps = (...items: Array<[string, string, PlanStep['status']]>): Array<PlanStep & { id: string }> => items.map(([id, content, status]) => ({ id, content, status }))
const helper = (over: Partial<HelperLink>): HelperLink => ({ kind: 'subagent', id: 'h1', stepId: 's1', label: 'x', state: 'running', via: 'marker', startedAt: '2026-12-12T10:00:00Z', endedAt: null, ...over })

describe('plan model v2: normalization', () => {
  it('accepts ids, every status spelling (blocked included) and every source field name', () => {
    expect(normalizePlan({ title: ' Cart ', steps: [
      { id: 'cart', content: 'Minecart', status: 'in-progress' },
      { step: 'Postures', status: 'blocked' },
      { text: 'Sounds', status: 'done' },
      { subject: 'Score' },
      'Credits',
      { id: 'bad id!', content: 'Bad id dropped', status: 'weird' },
      { content: '   ' },
    ] })).toEqual({ title: 'Cart', steps: [
      { id: 'cart', content: 'Minecart', status: 'in_progress' },
      { content: 'Postures', status: 'blocked' },
      { content: 'Sounds', status: 'completed' },
      { content: 'Score', status: 'pending' },
      { content: 'Credits', status: 'pending' },
      { content: 'Bad id dropped', status: 'pending' },
    ] })
    expect(planStatus('inProgress')).toBe('in_progress')
    expect(planStatus('nope')).toBeNull()
    expect(planStatus('in progress')).toBe('in_progress')
    expect(planStatus('review')).toBe('review')
  })
})

describe('plan model v2: where the agent is', () => {
  const at = (plan: ReturnType<typeof planAt>) => plan?.steps.map((step) => step.status) ?? null
  const open = { title: 'Cart', steps: steps(['s1', 'Minecart', 'in_progress'], ['s2', 'Postures', 'blocked'], ['s3', 'Sounds', 'pending'], ['s4', 'Score', 'pending']) }

  it('moves an open plan with one number: the ones before are done, a blocked one waits until the agent is at it', () => {
    expect(at(planAt(open, 3))).toEqual(['completed', 'blocked', 'in_progress', 'pending'])
    expect(at(planAt(open, 2))).toEqual(['completed', 'in_progress', 'pending', 'pending'])
    expect(at(planAt(open, 5))).toEqual(['completed', 'blocked', 'completed', 'completed'])
    // Back to one that was thought done: it is in progress again, and what was done after it stays.
    expect(at(planAt({ ...open, steps: planAt(open, 4)!.steps }, 1))).toEqual(['in_progress', 'blocked', 'completed', 'pending'])
    for (const nowhere of [0, 6, 1.5, Number.NaN]) expect(planAt(open, nowhere)).toBeNull()
  })

  it('reads a call of the plan action: the steps as lines, with where it is, or only that', () => {
    expect(at(planOfAction({ steps: ['A', 'B'] }, null))).toEqual(['in_progress', 'pending'])
    expect(at(planOfAction({ steps: ['A', 'B'], now: 2 }, null))).toEqual(['completed', 'in_progress'])
    expect(at(planOfAction({ now: 4 }, open))).toEqual(['completed', 'blocked', 'completed', 'in_progress'])
    // Sent inside input, as what the other actions take, it is the same.
    expect(planOfAction({ input: { title: 'Cart', steps: ['A', 'B'], now: 2 } }, null)).toEqual(planOfAction({ title: 'Cart', steps: ['A', 'B'], now: 2 }, null))
    expect(at(planOfAction({ input: { now: 4 } }, open))).toEqual(['completed', 'blocked', 'completed', 'in_progress'])
    // A list that says how its steps stand is taken as it is.
    expect(at(planOfAction({ steps: [{ content: 'A', status: 'completed' }, { content: 'B', status: 'pending' }] }, open))).toEqual(['completed', 'pending'])
    expect(planOfAction({ now: 1 }, null)).toBeNull()
    expect(planOfAction({ steps: [] }, null)).toBeNull()
  })
})

describe('plan model v2: stable ids', () => {
  const previous = steps(['s1', 'Build the minecart track', 'in_progress'], ['s2', 'Add the character postures', 'pending'], ['s3', 'Play sounds on jumps', 'pending'])

  it('keeps an id when a step is reworded, moved or the agent adds steps around it', () => {
    const next = [
      { content: 'Write the intro screen', status: 'pending' as const },
      { content: 'Build the minecart track with curves', status: 'in_progress' as const },
      { content: 'Play a sound on each jump', status: 'pending' as const },
      { content: 'Add character postures', status: 'pending' as const },
    ]
    const { ids, counter } = assignStepIds(previous, next, 3)
    expect(ids).toEqual(['s4', 's1', 's3', 's2'])
    expect(counter).toBe(4)
  })

  it('uses the agent\'s own ids first and never reuses an id for unrelated work', () => {
    expect(assignStepIds(previous, [{ id: 'intro', content: 'Build the minecart track' }, { content: 'Something else entirely' }], 3).ids).toEqual(['intro', 's4'])
    expect(assignStepIds([], [{ content: 'A' }, { content: 'B' }], 0).ids).toEqual(['s1', 's2'])
    // Text without spaces (CJK) still matches by character pairs.
    expect(stepSimilarity('添加登录表单', '添加登录表单和验证')).toBeGreaterThan(0.6)
    expect(stepSimilarity('Postures', 'Minecart')).toBeLessThan(0.3)
  })
})

describe('plan model v2: markers and references', () => {
  const plan = steps(['s1', 'Minecart', 'in_progress'], ['s2', 'Postures', 'pending'], ['cart-sfx', 'Sounds', 'pending'])

  it.each([
    ['[step 2] Build the poses', 2], ['[STEP 2]: poses', 2], ['[paso 2] posturas', 2], ['[étape 2] poses', 2], ['[Schritt 2] Posen', 2],
    ['[passo 2] pose', 2], ['[第2步] 姿势', 2], ['[ステップ2] ポーズ', 2], ['[#2] poses', 2], ['[2] poses', 2], ['[step-2] poses', 2],
  ])('parses %s as step %i in any language', (description, position) => {
    const marker = parseStepMarker(description)!
    expect(marker.position).toBe(position)
    expect(resolveMarker(plan, marker)?.id).toBe('s2')
  })

  it('names a step by id, case-insensitive; no marker means none', () => {
    expect(resolveMarker(plan, parseStepMarker('[CART-SFX] jump sounds')!)?.id).toBe('cart-sfx')
    expect(resolveMarker(plan, parseStepMarker('[s1] track')!)?.id).toBe('s1')
    expect(parseStepMarker('Build the poses [step 2]')).toBeNull()
    expect(parseStepMarker('[a b c d] text')).toBeNull()
    expect(resolveMarker(plan, parseStepMarker('[step 9] nothing')!)).toBeNull()
    expect(helperLabel('[paso 2] Construye las posturas')).toBe('Construye las posturas')
  })
})

describe('plan model v2: the Specrails overlay', () => {
  it('the agent\'s completed always wins', () => {
    expect(effectiveStatus('completed', [helper({ state: 'running' })])).toBe('completed')
  })

  it('a live helper moves a step to in_progress, whatever the agent said', () => {
    expect(effectiveStatus('pending', [helper({ state: 'running' })])).toBe('in_progress')
    expect(effectiveStatus('blocked', [helper({ state: 'running' })])).toBe('in_progress')
  })

  it('every helper finished and the step not completed: review (the agent verifies)', () => {
    expect(effectiveStatus('in_progress', [helper({ state: 'done', endedAt: 't' }), helper({ id: 'h2', state: 'failed', endedAt: 't' })])).toBe('review')
    expect(effectiveStatus('pending', [helper({ state: 'done', endedAt: 't' })])).toBe('review')
  })

  it('the agent\'s own blocked stays; cancelled helpers do not count', () => {
    expect(effectiveStatus('blocked', [helper({ state: 'done' })])).toBe('blocked')
    expect(effectiveStatus('pending', [helper({ state: 'cancelled' })])).toBe('pending')
    expect(effectiveStatus('in_progress', [])).toBe('in_progress')
  })

  it('publishes each step\'s effective status, the agent\'s own when it differs, and its helpers (live first, bounded)', () => {
    const plan = steps(['s1', 'Minecart', 'in_progress'], ['s2', 'Postures', 'pending'], ['s3', 'Sounds', 'completed'])
    const many = Array.from({ length: 8 }, (_, index) => helper({ id: `old${index}`, stepId: 's3', state: 'done', endedAt: `2026-12-12T10:0${index}:00Z` }))
    const out = effectiveSteps(plan, [helper({ stepId: 's2', label: 'poses' }), ...many])
    expect(out[0]).toEqual({ id: 's1', content: 'Minecart', status: 'in_progress' })
    expect(out[1]).toEqual({ id: 's2', content: 'Postures', status: 'in_progress', agentStatus: 'pending', helpers: [{ kind: 'subagent', id: 'h1', label: 'poses', state: 'running' }] })
    expect(out[2]!.status).toBe('completed')
    expect(out[2]!.helpers).toHaveLength(6)
    expect(out[2]!.helpers![0]!.id).toBe('old7')
  })

  it('the turn note numbers the steps and shows live helpers, review and blocked in a few characters', () => {
    const note = planNote([
      { id: 's1', content: 'Minecart', status: 'in_progress', helpers: [{ kind: 'subagent', id: 'a', label: 'x', state: 'running' }, { kind: 'subagent', id: 'b', label: 'y', state: 'running' }] },
      { id: 's2', content: 'Postures', status: 'review', agentStatus: 'in_progress' },
      { id: 's3', content: 'Sounds', status: 'blocked' },
      { id: 's4', content: 'Score', status: 'pending' },
      { id: 's5', content: 'Intro', status: 'completed' },
    ])
    expect(note).toContain('1. [>] Minecart · 2 helpers live\n2. [?] Postures · helpers done: verify\n3. [!] Sounds\n4. [ ] Score\n5. [x] Intro')
    expect(note).toContain('[step N]')
  })
})
