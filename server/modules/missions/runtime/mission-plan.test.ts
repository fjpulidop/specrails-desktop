import { beforeEach, describe, expect, it, vi } from 'vitest'
import { initDesktopDb } from '../../../desktop-db'
import { addAgentMessage, createAgentConversation } from '../../agents/runtime/agent-store'

const rows = vi.hoisted(() => new Map<string, { conversationId: string; row: Record<string, unknown> }>())
vi.mock('./agent-chat-registry', () => ({
  getAgentChatManager: () => ({
    upsertSystemRow: (conversationId: string, row: Record<string, unknown>, key: string) => { rows.set(key, { conversationId, row }); return key },
  }),
}))

import { currentMissionPlan, isTodoTool, latestMissionPlan, missionPlanNote, normalizePlan, onStepCompleted, planFromTodoCall, planFromTodoWrite, publishMissionPlan, type PlanStepCompleted } from './mission-plan'

beforeEach(() => { rows.clear() })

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
    publishMissionPlan('c1', { title: 'Login', steps: [step('Form', 'in_progress'), step('Tests', 'pending')] }, 'specrails')
    publishMissionPlan('c1', { title: null, steps: [step('Form', 'completed'), step('Tests', 'in_progress')] }, 'specrails')
    expect(rows.size).toBe(1)
    const [first] = [...rows.values()]
    expect(first!.row).toMatchObject({ kind: 'mission-plan', title: 'Login', source: 'specrails', steps: [step('Form', 'completed'), step('Tests', 'in_progress')] })
    publishMissionPlan('c1', { title: null, steps: [step('Form', 'completed'), step('Tests', 'completed')] }, 'specrails')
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
    expect(latestMissionPlan(db, conversation.id)).toEqual({ kind: 'mission-plan', title: null, steps: [{ content: 'B', status: 'in_progress' }], source: 'todo-tool', at: '2' })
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
    expect(missionPlanNote('note-1')).toContain('[x] Form\n[>] Tests\n[ ] Docs')
    publishMissionPlan('note-1', { title: null, steps: [step('Form', 'completed'), step('Tests', 'completed'), step('Docs', 'completed')] }, 'todo-tool')
    expect(missionPlanNote('note-1')).toBe('')
  })

  it('a step moving to completed is a step boundary: listeners hear each one once, after the row is saved', () => {
    const heard: PlanStepCompleted[] = []
    const stop = onStepCompleted((event) => { heard.push(event); expect(rows.size).toBeGreaterThan(0) })
    const step = (content: string, status: 'pending' | 'in_progress' | 'completed') => ({ content, status })
    try {
      publishMissionPlan('boundary', { title: 'Board', steps: [step('Schema', 'in_progress'), step('API', 'pending')] }, 'specrails')
      expect(heard).toEqual([])
      publishMissionPlan('boundary', { title: null, steps: [step('Schema', 'completed'), step('API', 'in_progress')] }, 'todo-tool')
      expect(heard.map((event) => [event.conversationId, event.step])).toEqual([['boundary', 'Schema']])
      expect(heard[0]!.plan.steps[1]).toEqual(step('API', 'in_progress'))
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
