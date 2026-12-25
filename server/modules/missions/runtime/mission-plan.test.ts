import { beforeEach, describe, expect, it, vi } from 'vitest'
import { initDesktopDb } from '../../../desktop-db'
import { addAgentMessage, createAgentConversation } from '../../agents/runtime/agent-store'

const rows = vi.hoisted(() => new Map<string, { conversationId: string; row: Record<string, unknown> }>())
vi.mock('./agent-chat-registry', () => ({
  getAgentChatManager: () => ({
    upsertSystemRow: (conversationId: string, row: Record<string, unknown>, key: string) => { rows.set(key, { conversationId, row }); return key },
    // The latest row of a mission (a restart resumes an unfinished plan from it).
    latestPlanRow: (conversationId: string) => {
      const found = [...rows.entries()].filter(([, entry]) => entry.conversationId === conversationId).at(-1)
      return found ? parseMissionPlanRow({ ...found[1].row, dedupeKey: found[0] }) : null
    },
  }),
}))

import {
  currentMissionPlan, currentPlanStep, endMissionPlan, flushPlanOverlay, forgetMissionPlan, isTodoTool, latestMissionPlan, missionPlanFacts, missionPlanNote, missionPlanView, normalizePlan,
  notePlanActivity, onPlanActivity, onPlanChanged, onStepCompleted, openPlanConversationIds, parseMissionPlanRow, planFromTodoCall, planFromTodoWrite, publishMissionPlan, subagentChanged, type PlanStepCompleted,
} from './mission-plan'

beforeEach(() => { rows.clear(); forgetMissionPlan() })
const rowOf = (conversationId: string) => [...rows.values()].filter((entry) => entry.conversationId === conversationId).at(-1)!.row as { steps: Array<Record<string, unknown>>; source: string; v: number }

describe('mission plan', () => {
  it('normalizes loose steps: text fields, status spellings, empty steps dropped, long text clipped', () => {
    expect(normalizePlan({ title: '  Login  ', steps: [{ content: 'Add the form', status: 'done' }, { step: 'Validate', status: 'in-progress' }, { text: '' }, 'Write tests'] })).toEqual({
      title: 'Login',
      steps: [{ content: 'Add the form', status: 'completed' }, { content: 'Validate', status: 'in_progress' }, { content: 'Write tests', status: 'pending' }],
    })
    expect(normalizePlan({ steps: [] })).toBeNull()
    expect(normalizePlan({ steps: [{ content: 'x'.repeat(500) }] })!.steps[0]!.content).toHaveLength(240)
  })

  it('[spec:mission-plan/todo-tool] reads Claude\'s TodoWrite list (object or JSON text) as the plan', () => {
    const input = { todos: [{ content: 'Read the screen', status: 'completed', activeForm: 'Reading' }, { content: 'Add the button', status: 'in_progress', activeForm: 'Adding' }] }
    expect(isTodoTool('TodoWrite')).toBe(true)
    expect(isTodoTool('Write')).toBe(false)
    expect(planFromTodoWrite(input)?.steps).toEqual([{ content: 'Read the screen', status: 'completed' }, { content: 'Add the button', status: 'in_progress' }])
    expect(planFromTodoWrite(JSON.stringify(input))?.steps).toHaveLength(2)
    // A preview cut short is not a plan.
    expect(planFromTodoWrite('{"todos":[{"content":"Read the scr')).toBeNull()
  })

  it('[spec:mission-plan/progress] updates the same work in place and opens a new row for new work or after it was finished', () => {
    const step = (content: string, status: 'pending' | 'in_progress' | 'completed') => ({ content, status })
    publishMissionPlan('c1', { title: 'Login', steps: [step('Form', 'in_progress'), step('Tests', 'pending')] }, 'agent')
    publishMissionPlan('c1', { title: null, steps: [step('Form', 'completed'), step('Tests', 'in_progress')] }, 'agent')
    expect(rows.size).toBe(1)
    const [first] = [...rows.values()]
    expect(first!.row).toMatchObject({ kind: 'mission-plan', v: 2, title: 'Login', source: 'agent', steps: [{ id: 's1', ...step('Form', 'completed') }, { id: 's2', ...step('Tests', 'in_progress') }] })
    publishMissionPlan('c1', { title: null, steps: [step('Form', 'completed'), step('Tests', 'completed')] }, 'agent')
    expect(rows.size).toBe(1)
    // Finished: the next plan is a new row (the history keeps the old one).
    publishMissionPlan('c1', { title: 'Dark mode', steps: [step('Theme', 'pending')] }, 'todo-tool')
    expect(rows.size).toBe(2)
    // Different work while unfinished: also a new row. Another mission never shares a row.
    publishMissionPlan('c1', { title: null, steps: [step('Unrelated', 'pending')] }, 'todo-tool')
    publishMissionPlan('c2', { title: null, steps: [step('Theme', 'pending')] }, 'todo-tool')
    expect(rows.size).toBe(4)
  })

  it('reads the latest plan of a mission from its rows', () => {
    const db = initDesktopDb(':memory:')
    const conversation = createAgentConversation(db, {})
    expect(latestMissionPlan(db, conversation.id)).toBeNull()
    addAgentMessage(db, { conversationId: conversation.id, role: 'system', content: JSON.stringify({ kind: 'mission-plan', title: 'Old', steps: [{ content: 'A', status: 'completed' }], source: 'specrails', at: '1' }) })
    addAgentMessage(db, { conversationId: conversation.id, role: 'system', content: JSON.stringify({ kind: 'other' }) })
    addAgentMessage(db, { conversationId: conversation.id, role: 'system', content: JSON.stringify({ kind: 'mission-plan', title: null, steps: [{ content: 'B', status: 'in_progress' }], source: 'todo-tool', at: '2' }) })
    expect(latestMissionPlan(db, conversation.id)).toEqual({ kind: 'mission-plan', title: null, steps: [{ id: 's1', content: 'B', status: 'in_progress' }], source: 'todo-tool', at: '2' })
    // A first-format row from the plan action (`specrails` then) reads as the agent's; a v2 overlay row keeps `specrails`.
    expect(parseMissionPlanRow(JSON.stringify({ kind: 'mission-plan', title: null, steps: [{ content: 'C', status: 'done' }], source: 'specrails', at: '3' }))!.source).toBe('agent')
    expect(parseMissionPlanRow({ kind: 'mission-plan', v: 2, title: null, steps: [{ id: 'x', content: 'C', status: 'review', agentStatus: 'in_progress', helpers: [{ kind: 'subagent', id: 'a1', label: 'poses', state: 'done', at: '4' }, { kind: 'bogus' }] }], source: 'specrails', at: '3', agentAt: '1' }))
      .toEqual({ kind: 'mission-plan', title: null, steps: [{ id: 'x', content: 'C', status: 'review', agentStatus: 'in_progress', helpers: [{ kind: 'subagent', id: 'a1', label: 'poses', state: 'done', at: '4' }] }], source: 'specrails', at: '3', agentAt: '1' })
  })

  it('reads Codex update_plan as a whole-list todo tool', () => {
    expect(isTodoTool('update_plan')).toBe(true)
    expect(planFromTodoWrite({ explanation: 'x', plan: [{ step: 'Read', status: 'completed' }, { step: 'Fix', status: 'inProgress' }] })).toEqual({ title: null, steps: [{ content: 'Read', status: 'completed' }, { content: 'Fix', status: 'in_progress' }] })
  })

  it("folds Claude's task list call by call, so each step moves as the agent works", () => {
    const id = `tasks-${Math.random()}`
    const statuses = (plan: ReturnType<typeof planFromTodoCall>) => plan?.steps.map((step) => `${step.content}:${step.status}`)
    expect(isTodoTool('TaskCreate') && isTodoTool('TaskUpdate')).toBe(true)
    expect(statuses(planFromTodoCall(id, { phase: 'started', name: 'TaskCreate', toolUseId: 'a', input: { subject: 'Board', description: 'grid' } }))).toEqual(['Board:pending'])
    // The same call seen twice (Core projector + re-emitted event) is applied once.
    expect(planFromTodoCall(id, { phase: 'started', name: 'TaskCreate', toolUseId: 'a', input: JSON.stringify({ subject: 'Board' }) })).toBeNull()
    // Its result names the real id the agent's updates use.
    planFromTodoCall(id, { phase: 'completed', name: 'TaskCreate', toolUseId: 'a', output: 'Task #4 created successfully: Board' })
    expect(statuses(planFromTodoCall(id, { phase: 'started', name: 'TaskCreate', toolUseId: 'b', input: { subject: 'Pieces' } }))).toEqual(['Board:pending', 'Pieces:pending'])
    expect(statuses(planFromTodoCall(id, { phase: 'started', name: 'TaskUpdate', toolUseId: 'c', input: { taskId: '4', status: 'in_progress' } }))).toEqual(['Board:in_progress', 'Pieces:pending'])
    expect(statuses(planFromTodoCall(id, { phase: 'started', name: 'TaskUpdate', toolUseId: 'd', input: { taskId: '4', status: 'completed' } }))).toEqual(['Board:completed', 'Pieces:pending'])
    // Unknown task: nothing to change.
    expect(planFromTodoCall(id, { phase: 'started', name: 'TaskUpdate', toolUseId: 'e', input: { taskId: '99', status: 'completed' } })).toBeNull()
    expect(statuses(planFromTodoCall(id, { phase: 'started', name: 'TaskUpdate', toolUseId: 'f', input: { taskId: '5', status: 'completed' } }))).toEqual(['Board:completed', 'Pieces:completed'])
    // A create after a finished list starts a new plan; deleted removes a task.
    expect(statuses(planFromTodoCall(id, { phase: 'started', name: 'TaskCreate', toolUseId: 'g', input: { subject: 'Score' } }))).toEqual(['Score:pending'])
    planFromTodoCall(id, { phase: 'started', name: 'TaskCreate', toolUseId: 'h', input: { subject: 'Sound' } })
    expect(statuses(planFromTodoCall(id, { phase: 'started', name: 'TaskUpdate', toolUseId: 'i', input: { taskId: 6, status: 'deleted' } }))).toEqual(['Sound:pending'])
    // Whole-list tools still replace the plan on start only.
    expect(planFromTodoCall(id, { phase: 'completed', name: 'TodoWrite', toolUseId: 'j', output: 'ok' })).toBeNull()
    expect(statuses(planFromTodoCall(id, { phase: 'started', name: 'TodoWrite', toolUseId: 'j', input: { todos: [{ content: 'X', status: 'pending' }] } }))).toEqual(['X:pending'])
  })

  it('tells the agent the open plan at the start of a turn, nothing once finished', () => {
    const step = (content: string, status: 'pending' | 'in_progress' | 'completed') => ({ content, status })
    expect(missionPlanNote('note-1')).toBe('')
    publishMissionPlan('note-1', { title: null, steps: [step('Form', 'completed'), step('Tests', 'in_progress'), step('Docs', 'pending')] }, 'todo-tool')
    expect(currentMissionPlan('note-1')?.steps).toHaveLength(3)
    expect(missionPlanNote('note-1')).toContain('1. [x] Form\n2. [>] Tests\n3. [ ] Docs')
    publishMissionPlan('note-1', { title: null, steps: [step('Form', 'completed'), step('Tests', 'completed'), step('Docs', 'completed')] }, 'todo-tool')
    expect(missionPlanNote('note-1')).toBe('')
  })

  it('a step moving to completed is a step boundary: listeners hear each one once, after the row is saved', () => {
    const heard: PlanStepCompleted[] = []
    const stop = onStepCompleted((event) => { heard.push(event); expect(rows.size).toBeGreaterThan(0) })
    const step = (content: string, status: 'pending' | 'in_progress' | 'completed') => ({ content, status })
    try {
      publishMissionPlan('boundary', { title: 'Board', steps: [step('Schema', 'in_progress'), step('API', 'pending')] }, 'agent')
      expect(heard).toEqual([])
      publishMissionPlan('boundary', { title: null, steps: [step('Schema', 'completed'), step('API', 'in_progress')] }, 'todo-tool')
      expect(heard.map((event) => [event.conversationId, event.step])).toEqual([['boundary', 'Schema']])
      expect(heard[0]!.plan.steps[1]).toMatchObject(step('API', 'in_progress'))
      // The same state again is not a new boundary; a throwing listener never breaks the plan.
      const broken = onStepCompleted(() => { throw new Error('listener') })
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      expect(publishMissionPlan('boundary', { title: null, steps: [step('Schema', 'completed'), step('API', 'in_progress')] }, 'todo-tool')).toBe(true)
      expect(heard).toHaveLength(1)
      expect(publishMissionPlan('boundary', { title: null, steps: [step('Schema', 'completed'), step('API', 'completed')] }, 'todo-tool')).toBe(true)
      expect(heard.map((event) => event.step)).toEqual(['Schema', 'API'])
      broken()
    } finally {
      stop()
    }
  })
})

describe('mission plan v2: parallel steps, stable ids and the Specrails overlay', () => {
  const step = (content: string, status: 'pending' | 'in_progress' | 'completed' | 'blocked', id?: string) => ({ ...(id ? { id } : {}), content, status })
  const statuses = (conversationId: string) => rowOf(conversationId).steps.map((item) => `${item.id}:${item.status}${item.agentStatus ? `(${String(item.agentStatus)})` : ''}`)

  it('every source normalizes to the same v2 row: TodoWrite, update_plan, the task list and the plan action (ids, blocked, several in progress)', () => {
    publishMissionPlan('src-1', planFromTodoWrite({ todos: [{ content: 'Track', status: 'in_progress' }, { content: 'Poses', status: 'in_progress' }] })!, 'todo-tool')
    publishMissionPlan('src-2', planFromTodoWrite({ plan: [{ step: 'Track', status: 'in_progress' }, { step: 'Poses', status: 'pending' }] })!, 'todo-tool')
    planFromTodoCall('src-3', { phase: 'started', name: 'TaskCreate', toolUseId: 'a', input: { subject: 'Track' } })
    publishMissionPlan('src-3', planFromTodoCall('src-3', { phase: 'started', name: 'TaskCreate', toolUseId: 'b', input: { subject: 'Poses' } })!, 'todo-tool')
    publishMissionPlan('src-4', normalizePlan({ steps: [{ id: 'track', content: 'Track', status: 'in_progress' }, { content: 'Poses', status: 'blocked' }] })!, 'agent')
    expect(statuses('src-1')).toEqual(['s1:in_progress', 's2:in_progress'])
    expect(statuses('src-2')).toEqual(['s1:in_progress', 's2:pending'])
    expect(statuses('src-3')).toEqual(['s1:pending', 's2:pending'])
    expect(statuses('src-4')).toEqual(['track:in_progress', 's1:blocked'])
    expect(rowOf('src-1')).toMatchObject({ v: 2, source: 'todo-tool' })
    expect(rowOf('src-4')).toMatchObject({ v: 2, source: 'agent' })
  })

  it('a reworded step keeps its id and its row; the turn note follows', () => {
    publishMissionPlan('reword', { title: 'Cart', steps: [step('Build the minecart track', 'in_progress'), step('Add the character postures', 'pending')] }, 'todo-tool')
    publishMissionPlan('reword', { title: null, steps: [step('Write the intro', 'pending'), step('Build the minecart track with curves', 'completed'), step('Add character postures', 'in_progress')] }, 'todo-tool')
    expect(rows.size).toBe(1)
    expect(statuses('reword')).toEqual(['s3:pending', 's1:completed', 's2:in_progress'])
    expect(missionPlanNote('reword')).toContain('1. [ ] Write the intro\n2. [x] Build the minecart track with curves\n3. [>] Add character postures')
  })

  it('links sub-agents by their marker (any language), else to the single step in progress, and publishes the overlay as source specrails', () => {
    vi.useFakeTimers()
    try {
      publishMissionPlan('ovl', { title: 'Cart', steps: [step('Minecart', 'in_progress'), step('Postures', 'pending'), step('Sounds', 'pending')] }, 'todo-tool')
      // Fallback: exactly one step in progress at launch.
      expect(subagentChanged('ovl', { id: 'a1', description: 'Explore the track code', phase: 'running', startedAt: '2026-12-12T10:00:00Z' })).toEqual({ title: 'Cart', step: 'Minecart' })
      expect(subagentChanged('ovl', { id: 'a2', description: '[paso 2] Construye las posturas', phase: 'running', startedAt: '2026-12-12T10:00:01Z' })).toEqual({ title: 'Cart', step: 'Postures' })
      expect(subagentChanged('ovl', { id: 'a3', description: '[Étape 3] sons', phase: 'running', startedAt: '2026-12-12T10:00:02Z' })).toEqual({ title: 'Cart', step: 'Sounds' })
      // Nothing written yet: overlay changes are debounced together.
      expect(rowOf('ovl').source).toBe('todo-tool')
      vi.advanceTimersByTime(1_300)
      expect(rowOf('ovl').source).toBe('specrails')
      expect(statuses('ovl')).toEqual(['s1:in_progress', 's2:in_progress(pending)', 's3:in_progress(pending)'])
      expect(rowOf('ovl').steps[1]!.helpers).toEqual([{ kind: 'subagent', id: 'a2', label: 'Construye las posturas', state: 'running' }])
      // The helpers of step 2 finish: review until the agent verifies it; the agent's completed wins.
      subagentChanged('ovl', { id: 'a2', description: '[paso 2] Construye las posturas', phase: 'idle', endedAt: '2026-12-12T10:05:00Z' })
      flushPlanOverlay('ovl')
      expect(statuses('ovl')[1]).toBe('s2:review(pending)')
      publishMissionPlan('ovl', { title: null, steps: [step('Minecart', 'in_progress'), step('Postures', 'completed'), step('Sounds', 'pending')] }, 'todo-tool')
      expect(statuses('ovl')).toEqual(['s1:in_progress', 's2:completed', 's3:in_progress(pending)'])
      expect(rowOf('ovl').source).toBe('todo-tool')
      // Nothing changed: no write.
      expect(flushPlanOverlay('ovl')).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('leaves a helper unlinked when several steps are in progress and it names none', () => {
    publishMissionPlan('two', { title: null, steps: [step('A', 'in_progress'), step('B', 'in_progress')] }, 'agent')
    expect(subagentChanged('two', { id: 'x', description: 'Look around', phase: 'running' })).toBeNull()
    expect(flushPlanOverlay('two')).toBe(false)
    expect(statuses('two')).toEqual(['s1:in_progress', 's2:in_progress'])
  })

  it('does not read back a helper of a kind that no longer exists (a delegated step an older version stored)', () => {
    const row = parseMissionPlanRow(JSON.stringify({
      kind: 'mission-plan', v: 2, title: null, source: 'specrails', at: 't',
      steps: [{ id: 's1', content: 'Postures', status: 'in_progress', helpers: [
        { kind: 'step', id: 'd1', label: 'Postures', state: 'blocked', ref: 'step:app/d1' },
        { kind: 'subagent', id: 'a1', label: 'poses', state: 'running' },
      ] }],
    }))
    expect(row?.steps[0]!.helpers).toEqual([{ kind: 'subagent', id: 'a1', label: 'poses', state: 'running' }])
  })

  it('resumes an unfinished plan after a restart: same row, same ids, helpers that died are no longer running', () => {
    publishMissionPlan('restart', { title: 'Cart', steps: [step('Minecart', 'in_progress'), step('Postures', 'pending')] }, 'agent')
    subagentChanged('restart', { id: 'a1', description: '[step 2] poses', phase: 'running' })
    flushPlanOverlay('restart')
    const key = [...rows.keys()][0]
    forgetMissionPlan() // a restart forgets the in-memory state
    expect(currentMissionPlan('restart')?.steps.map((item) => `${item.id}:${item.status}`)).toEqual(['s1:in_progress', 's2:review'])
    publishMissionPlan('restart', { title: null, steps: [step('Minecart work', 'in_progress'), step('Postures', 'in_progress')] }, 'agent')
    expect([...rows.keys()]).toEqual([key])
    expect(statuses('restart')).toEqual(['s1:in_progress', 's2:review(in_progress)'])
  })

  it('tells its listeners of each tool call on an open plan, with the count since the plan last changed', () => {
    const heard: Array<[string, number]> = []
    const stop = onPlanActivity(({ conversationId, toolCalls }) => heard.push([conversationId, toolCalls]))
    try {
      publishMissionPlan('busy', { title: null, steps: [step('A', 'in_progress'), step('B', 'pending')] }, 'agent')
      notePlanActivity('busy'); notePlanActivity('busy')
      // No open plan: nothing to tell.
      notePlanActivity('no-plan')
      // The plan changed: the count starts over.
      publishMissionPlan('busy', { title: null, steps: [step('A', 'completed'), step('B', 'in_progress')] }, 'agent')
      notePlanActivity('busy')
      expect(heard).toEqual([['busy', 1], ['busy', 2], ['busy', 1]])
    } finally { stop() }
    notePlanActivity('busy')
    expect(heard).toHaveLength(3)
  })

  it('counts the agent\'s activity since its last plan change and exposes the live facts and view', () => {
    publishMissionPlan('facts', { title: null, steps: [step('A', 'in_progress'), step('B', 'pending')] }, 'agent')
    notePlanActivity('facts'); notePlanActivity('facts')
    notePlanActivity('no-plan')
    subagentChanged('facts', { id: 'h', description: '[step 2] b', phase: 'running', startedAt: '2026-12-12T10:00:00Z' })
    const facts = missionPlanFacts('facts')!
    expect(facts.toolCalls).toBe(2)
    expect(facts.steps[1]).toMatchObject({ id: 's2', position: 2, status: 'in_progress', agentStatus: 'pending', live: 1, liveSince: Date.parse('2026-12-12T10:00:00Z'), doneAt: null })
    expect(openPlanConversationIds()).toContain('facts')
    expect(missionPlanFacts('no-plan')).toBeNull()
    const db = initDesktopDb(':memory:')
    expect(missionPlanView(db, 'facts')).toMatchObject({ done: 0, total: 2, source: 'agent', steps: [{ id: 's1', status: 'in_progress' }, { id: 's2', status: 'in_progress', agentStatus: 'pending' }] })
    publishMissionPlan('facts', { title: null, steps: [step('A', 'completed'), step('B', 'completed')] }, 'agent')
    expect(missionPlanFacts('facts')).toBeNull()
    expect(openPlanConversationIds()).not.toContain('facts')
  })

  it('ends with the work it was of: the step the agent was at is done, and the ones it never said are given back', () => {
    const plan = { title: 'Export', steps: [{ content: 'Read', status: 'completed' as const }, { content: 'Write', status: 'in_progress' as const }, { content: 'Header', status: 'pending' as const }] }
    publishMissionPlan('end', plan, 'agent')
    // A plan nobody touched since the build began is of something else: it stays as it is.
    expect(endMissionPlan('end', new Date(Date.now() + 60_000).toISOString())).toEqual([])
    expect(rowOf('end').steps.map((step) => step.status)).toEqual(['completed', 'in_progress', 'pending'])
    expect(endMissionPlan('end', new Date(Date.now() - 60_000).toISOString())).toEqual(['Header'])
    expect(rowOf('end').steps.map((step) => step.status)).toEqual(['completed', 'completed', 'pending'])
    // Without one, or once it is finished, there is nothing to say.
    publishMissionPlan('end', { ...plan, steps: plan.steps.map((step) => ({ ...step, status: 'completed' as const })) }, 'agent')
    expect([endMissionPlan('end'), endMissionPlan('nobody')]).toEqual([[], []])
  })

  it('names the step a plan is on, and tells each time that a plan changes', () => {
    const heard: string[] = [], stop = onPlanChanged((conversationId) => { heard.push(conversationId) })
    try {
      expect(currentPlanStep('steps')).toBeNull()
      publishMissionPlan('steps', { title: null, steps: [step('A', 'completed'), step('B', 'pending'), step('C', 'in_progress')] }, 'agent')
      expect(currentPlanStep('steps')).toEqual({ number: 3, of: 3, text: 'C' })
      publishMissionPlan('steps', { title: null, steps: [step('A', 'completed'), step('B', 'pending'), step('C', 'completed')] }, 'agent')
      expect(currentPlanStep('steps')).toEqual({ number: 2, of: 3, text: 'B' })
      expect(heard).toEqual(['steps', 'steps'])
      // A plan the agent has not touched since then was of something else.
      expect(currentPlanStep('steps', new Date(Date.now() + 60_000).toISOString())).toBeNull()
      expect(currentPlanStep('steps', '2026-01-01T00:00:00.000Z')).not.toBeNull()
    } finally { stop() }
    publishMissionPlan('steps', { title: null, steps: [step('A', 'completed'), step('B', 'completed'), step('C', 'completed')] }, 'agent')
    expect([currentPlanStep('steps'), heard.length]).toEqual([null, 2])
  })
})
