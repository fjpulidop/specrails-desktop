/**
 * The mission's work plan: the steps the agent set out to do and how far it got, shown in the mission's
 * Plan pill (client: MissionPlanPill) and readable over MCP. Two sources feed it:
 * - the agent's own todo list when its provider has one, seen live in the turn's tool calls: Claude's
 *   task list (`TaskCreate` / `TaskUpdate`, one task per call, folded here per mission) or its older
 *   `TodoWrite`, and Codex's `update_plan`: nothing extra to ask of the agent, and it moves step by step;
 * - Specrails' `specrails_missions(plan)` (in-app agents of any provider; the Intent persona asks for it).
 *
 * Stored as a silent system row (`mission-plan`), so it persists, reaches every window over the usual
 * message events and keeps its history: a new plan (a different list of work, or one after the previous
 * was finished) opens a new row; updates to the current one rewrite it in place.
 */
import type { DbInstance } from '../../../db'
import { findAgentSystemMessages } from '../../agents/runtime/agent-store'
import { getAgentChatManager } from './agent-chat-registry'

export const MISSION_PLAN_KIND = 'mission-plan'
export type PlanStepStatus = 'pending' | 'in_progress' | 'completed'
export interface PlanStep { content: string; status: PlanStepStatus }
export interface MissionPlan { title: string | null; steps: PlanStep[] }
export interface MissionPlanRow extends MissionPlan {
  kind: typeof MISSION_PLAN_KIND
  /** Who wrote it: the agent's todo tool, or Specrails' plan action. */
  source: 'todo-tool' | 'specrails'
  at: string
}

const MAX_STEPS = 40
const MAX_STEP_CHARS = 240
const MAX_TITLE_CHARS = 120
const STATUS: Record<string, PlanStepStatus> = { pending: 'pending', in_progress: 'in_progress', 'in-progress': 'in_progress', inprogress: 'in_progress', completed: 'completed', done: 'completed', complete: 'completed' }

const clip = (text: string, max: number) => {
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean
}

/** A plan from loose input (`steps` of `{ content|step|text, status }`), or null when it holds no step. */
export function normalizePlan(input: { title?: unknown; steps?: unknown }): MissionPlan | null {
  const steps = (Array.isArray(input.steps) ? input.steps : []).flatMap((raw): PlanStep[] => {
    const step = raw && typeof raw === 'object' ? raw as Record<string, unknown> : null
    const text = step ? [step.content, step.step, step.text].find((value) => typeof value === 'string' && value.trim()) as string | undefined : typeof raw === 'string' ? raw : undefined
    if (!text?.trim()) return []
    const status = STATUS[String(step?.status ?? 'pending').toLowerCase()] ?? 'pending'
    return [{ content: clip(text, MAX_STEP_CHARS), status }]
  }).slice(0, MAX_STEPS)
  if (!steps.length) return null
  const title = typeof input.title === 'string' && input.title.trim() ? clip(input.title, MAX_TITLE_CHARS) : null
  return { title, steps }
}

const parseInput = (input: unknown): Record<string, unknown> | null => {
  const value = typeof input === 'string' ? (() => { try { return JSON.parse(input) as unknown } catch { return null } })() : input
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}

/**
 * A whole-list todo tool's input as a plan, or null: Claude's `TodoWrite`
 * (`{ todos: [{ content, status, activeForm }] }`) or Codex's `update_plan`
 * (`{ plan: [{ step, status }], explanation }`).
 */
export function planFromTodoWrite(input: unknown): MissionPlan | null {
  const value = parseInput(input)
  const list = value ? (Array.isArray(value.todos) ? value.todos : Array.isArray(value.plan) ? value.plan : undefined) : undefined
  return list ? normalizePlan({ steps: list }) : null
}

/** A todo-list tool Specrails reads as the plan (the provider's own name for it). */
export function isTodoTool(name: string): boolean {
  return name === 'TodoWrite' || name === 'update_plan' || name === 'TaskCreate' || name === 'TaskUpdate'
}

// ─── Claude's task list: one task per call, folded per mission ───────────────

interface TaskListState {
  tasks: Array<{ id: string; content: string; status: PlanStepStatus }>
  /** Calls already applied (a Core turn reports each tool twice: projector and re-emitted event). */
  applied: Set<string>
  /** TaskCreate calls waiting for the id their result names. */
  creating: Map<string, number>
  /** Claude numbers tasks per session (#1, #2…); the guess until a result says otherwise. */
  lastId: number
}

const taskLists = new Map<string, TaskListState>()
const TASK_STATUS: Record<string, PlanStepStatus | 'deleted'> = { pending: 'pending', in_progress: 'in_progress', completed: 'completed', deleted: 'deleted' }

function taskListOf(conversationId: string): TaskListState {
  let state = taskLists.get(conversationId)
  if (!state) {
    state = { tasks: [], applied: new Set(), creating: new Map(), lastId: 0 }
    taskLists.set(conversationId, state)
  }
  return state
}

const taskPlan = (state: TaskListState): MissionPlan | null => normalizePlan({ steps: state.tasks })

/**
 * One todo tool call (`started` with its input, `completed` with its output)
 * folded into the mission's plan, or null when it changes nothing.
 * Whole-list tools (`TodoWrite`, `update_plan`) replace the plan; Claude's task
 * tools edit one task at a time: a create after a finished list starts a new
 * plan, an update moves a task's status (or removes it when deleted).
 */
export function planFromTodoCall(conversationId: string, call: { phase: 'started' | 'completed'; name: string; toolUseId?: string | null; input?: unknown; output?: string | null }): MissionPlan | null {
  if (call.name === 'TodoWrite' || call.name === 'update_plan') return call.phase === 'started' ? planFromTodoWrite(call.input) : null
  if (call.name !== 'TaskCreate' && call.name !== 'TaskUpdate') return null
  const state = taskListOf(conversationId)
  const callKey = call.toolUseId ? `${call.phase}:${call.toolUseId}` : null
  if (callKey && state.applied.has(callKey)) return null

  if (call.phase === 'completed') {
    // "Task #7 created successfully: …": the id the agent's later updates use.
    const index = call.toolUseId ? state.creating.get(call.toolUseId) : undefined
    const id = /Task #(\S+) created successfully/.exec(call.output ?? '')?.[1]
    if (index === undefined || !id || !state.tasks[index]) return null
    if (callKey) state.applied.add(callKey)
    state.creating.delete(call.toolUseId!)
    state.tasks[index]!.id = id
    const numeric = Number(id)
    if (Number.isInteger(numeric) && numeric > state.lastId) state.lastId = numeric
    return null
  }

  const input = parseInput(call.input)
  if (!input) return null
  if (call.name === 'TaskCreate') {
    const subject = [input.subject, input.title, input.content].find((value) => typeof value === 'string' && value.trim()) as string | undefined
    if (!subject) return null
    // A new list of work once the previous one is finished (older calls are done with).
    if (state.tasks.length && state.tasks.every((task) => task.status === 'completed')) {
      state.tasks = []
      state.applied.clear()
      state.creating.clear()
    }
    if (callKey) state.applied.add(callKey)
    state.lastId += 1
    state.tasks.push({ id: String(state.lastId), content: subject, status: 'pending' })
    if (call.toolUseId) state.creating.set(call.toolUseId, state.tasks.length - 1)
    return taskPlan(state)
  }

  const taskId = typeof input.taskId === 'string' || typeof input.taskId === 'number' ? String(input.taskId) : null
  const task = taskId ? state.tasks.find((item) => item.id === taskId) : undefined
  if (!task) return null
  if (callKey) state.applied.add(callKey)
  const status = typeof input.status === 'string' ? TASK_STATUS[input.status] : undefined
  if (status === 'deleted') state.tasks = state.tasks.filter((item) => item !== task)
  else if (status) task.status = status
  if (typeof input.subject === 'string' && input.subject.trim()) task.content = input.subject
  return taskPlan(state)
}

const done = (plan: MissionPlan) => plan.steps.every((step) => step.status === 'completed')
const sharesWork = (a: MissionPlan, b: MissionPlan) => {
  const before = new Set(a.steps.map((step) => step.content.toLowerCase()))
  return b.steps.some((step) => before.has(step.content.toLowerCase()))
}

/** Per conversation: the row the current plan lives in (in memory; a restart starts a new row). */
const current = new Map<string, { key: string; plan: MissionPlan }>()
let sequence = 0

/** A plan step that just moved to completed: a step boundary (automatic session renewal listens). */
export interface PlanStepCompleted {
  conversationId: string
  /** The step that was completed (its text). */
  step: string
  /** The plan as published, with every step's status. */
  plan: MissionPlan
}

const stepListeners = new Set<(event: PlanStepCompleted) => void>()

/** Called (synchronously, after the plan row is saved) for each step that moves to completed. Returns the unsubscribe. */
export function onStepCompleted(listener: (event: PlanStepCompleted) => void): () => void {
  stepListeners.add(listener)
  return () => { stepListeners.delete(listener) }
}

/** Steps completed in `next` that were not completed in `previous` (by text, case-insensitive). */
export function newlyCompletedSteps(previous: MissionPlan | null | undefined, next: MissionPlan): PlanStep[] {
  const before = new Set((previous?.steps ?? []).filter((step) => step.status === 'completed').map((step) => step.content.toLowerCase()))
  return next.steps.filter((step) => step.status === 'completed' && !before.has(step.content.toLowerCase()))
}

/**
 * Publishes the mission's plan. The same work (a step in common, not finished) updates its row in place;
 * a new list of work opens a new row, so the history keeps each plan. Never throws: the plan is advisory.
 */
export function publishMissionPlan(conversationId: string, plan: MissionPlan, source: MissionPlanRow['source']): boolean {
  try {
    const chat = getAgentChatManager()
    if (!chat) return false
    const previous = current.get(conversationId)
    const key = previous && !done(previous.plan) && sharesWork(previous.plan, plan) ? previous.key : `${MISSION_PLAN_KIND}:${conversationId}:${Date.now()}:${++sequence}`
    const row: MissionPlanRow = { kind: MISSION_PLAN_KIND, title: plan.title ?? previous?.plan.title ?? null, steps: plan.steps, source, at: new Date().toISOString() }
    const id = chat.upsertSystemRow(conversationId, { ...row }, key)
    if (id === null) return false
    current.set(conversationId, { key, plan: { title: row.title, steps: plan.steps } })
    // A step boundary: listeners run after the row is saved and never break the plan.
    if (stepListeners.size) {
      const published = { title: row.title, steps: plan.steps }
      for (const step of newlyCompletedSteps(previous?.plan, plan)) {
        for (const listener of [...stepListeners]) {
          try { listener({ conversationId, step: step.content, plan: published }) } catch (err) { console.warn('[mission-plan] step listener failed:', err) }
        }
      }
    }
    return true
  } catch (err) {
    console.error('[mission-plan] could not publish the plan:', err)
    return false
  }
}

/** The plan the mission is working through now (this server's lifetime), or null once it is finished. */
export function currentMissionPlan(conversationId: string): MissionPlan | null {
  const plan = current.get(conversationId)?.plan
  return plan && !done(plan) ? plan : null
}

/**
 * The open plan as a turn note, so the agent starts the turn from the plan the
 * person sees (and keeps it moving step by step), or '' when none is open.
 */
export function missionPlanNote(conversationId: string): string {
  const plan = currentMissionPlan(conversationId)
  if (!plan) return ''
  const mark: Record<PlanStepStatus, string> = { completed: 'x', in_progress: '>', pending: ' ' }
  const lines = plan.steps.map((step) => `[${mark[step.status]}] ${step.content}`)
  return `Open plan (the person sees it; mark each step in_progress right before you start it and completed the moment it is done):\n${lines.join('\n')}`
}

/** The mission's latest plan (MCP reads it), or null. */
export function latestMissionPlan(db: DbInstance, conversationId: string): MissionPlanRow | null {
  const rows = findAgentSystemMessages(db, conversationId, (content) => content.includes(`"kind":"${MISSION_PLAN_KIND}"`))
  for (let index = rows.length - 1; index >= 0; index--) {
    try {
      const parsed = JSON.parse(rows[index]!.content) as MissionPlanRow & { dedupeKey?: string }
      const plan = normalizePlan(parsed)
      if (parsed.kind === MISSION_PLAN_KIND && plan) return { kind: MISSION_PLAN_KIND, ...plan, source: parsed.source === 'todo-tool' ? 'todo-tool' : 'specrails', at: typeof parsed.at === 'string' ? parsed.at : '' }
    } catch { /* not a plan row */ }
  }
  return null
}
