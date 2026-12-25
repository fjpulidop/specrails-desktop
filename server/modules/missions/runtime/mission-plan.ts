/**
 * The mission's work plan: the steps the agent set out to do and how far it got, shown in the mission's
 * Plan pill (client: MissionPlanPill) and readable over MCP. Two kinds of writer feed it:
 * - the agent: its own todo list when its provider has one, seen live in the turn's tool calls (Claude's
 *   task list `TaskCreate` / `TaskUpdate`, folded here per mission, or its older `TodoWrite`; Codex's
 *   `update_plan`), or Specrails' `specrails_mission(plan)` (in-app agents of any provider);
 * - Specrails itself (the overlay, source `specrails`): the helpers linked to each step (sub-agents)
 *   move a step to `in_progress` or `review` while the agent works in
 *   parallel; the agent's `completed` always wins. Overlay changes are debounced.
 *
 * Steps keep a stable id across rewordings (mission-plan-model.ts). The model is pure; this file keeps
 * the state per mission (in memory, resumed from the latest row after a restart) and publishes it.
 *
 * Stored as a silent system row (`mission-plan`, `v: 2`), so it persists, reaches every window over the
 * usual message events and keeps its history: a new plan (a different list of work, or one after the
 * previous was finished) opens a new row; updates to the current one rewrite it in place. Rows of the
 * first format (no ids, three statuses) are read as before.
 */
import type { DbInstance } from '../../../db'
import { findAgentSystemMessages } from '../../agents/runtime/agent-store'
import { getAgentChatManager } from './agent-chat-registry'
import {
  PLAN_STEP_STATUSES, continuePlanIds, effectiveSteps, helperLabel, launchLink, normalizePlan, parseStepMarker, planDone, planNote, planOfAction, planStatus,
  resolveMarker, stepId, type EffectiveStep, type HelperLink, type HelperState, type MissionPlan, type PlanStep,
  type PlanStepStatus, type StepHelper,
} from './mission-plan-model'

export { normalizePlan, parseStepMarker, planOfAction, type EffectiveStep, type HelperLink, type MissionPlan, type PlanStep, type PlanStepStatus, type StepHelper }

export const MISSION_PLAN_KIND = 'mission-plan'
/** Who wrote the latest change: the agent's todo tool, the agent through `specrails_mission plan`, or the Specrails overlay. */
type MissionPlanSource = 'todo-tool' | 'agent' | 'specrails'
export interface MissionPlanRow {
  kind: typeof MISSION_PLAN_KIND
  title: string | null
  /** Each step's effective status (the agent's own in `agentStatus` when it differs) and its helpers. */
  steps: EffectiveStep[]
  source: MissionPlanSource
  at: string
  /** When the agent last changed the plan (absent on rows of the first format). */
  agentAt?: string
  dedupeKey?: string
}

/** How long overlay changes wait before they are published together. */
const PLAN_OVERLAY_DEBOUNCE_MS = 1_200

// ─── Sources ─────────────────────────────────────────────────────────────────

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

/** Claude's task lists by conversation. */
export type TaskLists = Map<string, TaskListState>
const taskLists: TaskLists = new Map()
/** A fold of its own, apart from the live mission plans (the cost rebuild replays a journal through one). */
export const newTaskLists = (): TaskLists => new Map()
const TASK_STATUS: Record<string, PlanStepStatus | 'deleted'> = { pending: 'pending', in_progress: 'in_progress', completed: 'completed', deleted: 'deleted' }

function taskListOf(conversationId: string, lists: TaskLists): TaskListState {
  let state = lists.get(conversationId)
  if (!state) {
    state = { tasks: [], applied: new Set(), creating: new Map(), lastId: 0 }
    lists.set(conversationId, state)
  }
  return state
}

// Claude's task numbers are not plan ids: the plan derives its own (positions stay what the turn note shows).
const taskPlan = (state: TaskListState): MissionPlan | null => normalizePlan({ steps: state.tasks.map(({ content, status }) => ({ content, status })) })

/**
 * One todo tool call (`started` with its input, `completed` with its output)
 * folded into the mission's plan, or null when it changes nothing.
 * Whole-list tools (`TodoWrite`, `update_plan`) replace the plan; Claude's task
 * tools edit one task at a time: a create after a finished list starts a new
 * plan, an update moves a task's status (or removes it when deleted).
 */
export function planFromTodoCall(conversationId: string, call: { phase: 'started' | 'completed'; name: string; toolUseId?: string | null; input?: unknown; output?: string | null }, lists: TaskLists = taskLists): MissionPlan | null {
  if (call.name === 'TodoWrite' || call.name === 'update_plan') return call.phase === 'started' ? planFromTodoWrite(call.input) : null
  if (call.name !== 'TaskCreate' && call.name !== 'TaskUpdate') return null
  const state = taskListOf(conversationId, lists)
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

// ─── Stored rows ─────────────────────────────────────────────────────────────

function parseHelpers(value: unknown): StepHelper[] | undefined {
  if (!Array.isArray(value)) return undefined
  const helpers = value.flatMap((raw): StepHelper[] => {
    const helper = raw && typeof raw === 'object' ? raw as Record<string, unknown> : null
    // A helper of a kind that no longer exists (a row of an older version) is not read back.
    const kind = helper?.kind === 'subagent' ? helper.kind : null
    const state = typeof helper?.state === 'string' && ['running', 'done', 'failed', 'cancelled'].includes(helper.state) ? helper.state as HelperState : null
    if (!helper || !kind || !state || typeof helper.id !== 'string') return []
    return [{ kind, id: helper.id, label: typeof helper.label === 'string' ? helper.label : '', state, ...(typeof helper.at === 'string' ? { at: helper.at } : {}) }]
  })
  return helpers.length ? helpers : undefined
}

/**
 * A stored plan row (either format) as the v2 view, or null when it is not one.
 * First-format rows have no ids (derived from the position, `s1`…) and their
 * `specrails` source was the agent's plan action.
 */
export function parseMissionPlanRow(value: unknown): MissionPlanRow | null {
  const row = typeof value === 'string' ? parseInput(value) : value && typeof value === 'object' ? value as Record<string, unknown> : null
  if (!row || row.kind !== MISSION_PLAN_KIND || !Array.isArray(row.steps)) return null
  const v2 = row.v === 2
  const steps = row.steps.flatMap((raw, index): EffectiveStep[] => {
    const step = raw && typeof raw === 'object' ? raw as Record<string, unknown> : null
    const text = step ? [step.content, step.step, step.text].find((item) => typeof item === 'string' && item.trim()) as string | undefined : typeof raw === 'string' ? raw : undefined
    if (!text?.trim()) return []
    const status = planStatus(step?.status) ?? 'pending'
    const agentStatus = planStatus(step?.agentStatus)
    const helpers = parseHelpers(step?.helpers)
    return [{ id: stepId(step?.id) ?? `s${index + 1}`, content: text, status, ...(agentStatus && agentStatus !== status ? { agentStatus } : {}), ...(helpers ? { helpers } : {}) }]
  })
  if (!steps.length) return null
  const source: MissionPlanSource = row.source === 'todo-tool' ? 'todo-tool' : v2 && row.source === 'specrails' ? 'specrails' : 'agent'
  return {
    kind: MISSION_PLAN_KIND, title: typeof row.title === 'string' && row.title.trim() ? row.title : null, steps, source,
    at: typeof row.at === 'string' ? row.at : '', ...(typeof row.agentAt === 'string' ? { agentAt: row.agentAt } : {}),
    ...(typeof row.dedupeKey === 'string' ? { dedupeKey: row.dedupeKey } : {}),
  }
}

/** The mission's latest plan row (MCP and the route read it), or null. */
export function latestMissionPlan(db: DbInstance, conversationId: string): MissionPlanRow | null {
  const rows = findAgentSystemMessages(db, conversationId, (content) => content.includes(`"kind":"${MISSION_PLAN_KIND}"`))
  for (let index = rows.length - 1; index >= 0; index--) {
    const parsed = parseMissionPlanRow(rows[index]!.content)
    if (parsed) {
      const { dedupeKey: _key, ...row } = parsed
      return row
    }
  }
  return null
}

// ─── State per mission ───────────────────────────────────────────────────────

type IdStep = PlanStep & { id: string }

interface HelperRecord extends HelperLink {
  /** What links it (a description with a marker), kept to link it later. */
  target: string
  stepId: string
}

interface PlanState {
  /** The row the plan lives in; null until the agent published one. */
  key: string | null
  title: string | null
  /** The agent's steps and statuses. */
  steps: IdStep[]
  counter: number
  source: MissionPlanSource
  /** Epoch ms of the agent's latest change. */
  agentAt: number
  helpers: Map<string, HelperRecord>
  /** The effective plan last written (skips a write that changes nothing). */
  published: string | null
  timer: ReturnType<typeof setTimeout> | null
  /** Tool calls the agent made since it last changed the plan (activity for the stale nudge). */
  toolCalls: number
  /** When the row was last written. */
  writtenAt: string
}

const states = new Map<string, PlanState>()
let sequence = 0
const UNLINKED = ''

function emptyState(): PlanState {
  return { key: null, title: null, steps: [], counter: 0, source: 'agent', agentAt: Date.now(), helpers: new Map(), published: null, timer: null, toolCalls: 0, writtenAt: '' }
}

/** The mission's plan state, resumed from its latest unfinished row after a restart. */
function stateOf(conversationId: string): PlanState {
  const known = states.get(conversationId)
  if (known) return known
  let row: MissionPlanRow | null = null
  try { row = getAgentChatManager()?.latestPlanRow?.(conversationId) ?? null } catch { row = null }
  // A miss is remembered too: a mission without an open plan is not read again on every turn.
  const state = emptyState()
  if (row && !planDone(row.steps) && row.dedupeKey) {
    state.key = row.dedupeKey
    state.title = row.title
    // The agent's own statuses (it never says `review`: that is the overlay's).
    state.steps = row.steps.map((step) => {
      const status = step.agentStatus ?? step.status
      return { id: step.id, content: step.content, status: status === 'review' ? 'in_progress' : status }
    })
    state.source = row.source
    state.agentAt = Date.parse(row.agentAt ?? row.at) || Date.now()
    state.published = JSON.stringify({ title: row.title, steps: row.steps })
    state.writtenAt = row.at
    for (const step of row.steps) {
      for (const helper of step.helpers ?? []) {
        // A sub-agent of a process that is gone is no longer running.
        const stale = helper.state === 'running'
        state.helpers.set(`${helper.kind}:${helper.id}`, {
          kind: helper.kind, id: helper.id, stepId: step.id, label: helper.label, state: stale ? 'failed' : helper.state, via: 'marker',
          startedAt: helper.at ?? row.at, endedAt: helper.at ?? (stale ? row.at : null), target: '',
        })
      }
    }
  }
  states.set(conversationId, state)
  return state
}

const effective = (state: PlanState): EffectiveStep[] => effectiveSteps(state.steps, [...state.helpers.values()].filter((helper) => helper.stepId !== UNLINKED))
const signature = (state: PlanState, steps: EffectiveStep[]) => JSON.stringify({ title: state.title, steps })

function writeRow(conversationId: string, state: PlanState, steps: EffectiveStep[]): boolean {
  const chat = getAgentChatManager()
  if (!chat || !state.key) return false
  const row = { kind: MISSION_PLAN_KIND, v: 2, title: state.title, steps, source: state.source, at: new Date().toISOString(), agentAt: new Date(state.agentAt).toISOString() }
  if (chat.upsertSystemRow(conversationId, row, state.key) === null) return false
  state.published = signature(state, steps)
  state.writtenAt = row.at
  for (const listener of [...planListeners]) {
    try { listener(conversationId) } catch (err) { console.warn('[mission-plan] plan listener failed:', err) }
  }
  return true
}

const planListeners = new Set<(conversationId: string) => void>()

/** Called (synchronously, after its row is saved) each time the plan of a mission changes. Returns the unsubscribe. */
export function onPlanChanged(listener: (conversationId: string) => void): () => void {
  planListeners.add(listener)
  return () => { planListeners.delete(listener) }
}

/** Link a helper's target (its marker) to a step of the plan, or leave it unlinked. */
function linkTarget(state: PlanState, helper: Pick<HelperRecord, 'kind' | 'target'>): { stepId: string; via: HelperLink['via'] } | null {
  if (!state.steps.length || !helper.target) return null
  const marker = parseStepMarker(helper.target)
  const step = marker ? resolveMarker(state.steps, marker) : null
  return step?.id ? { stepId: step.id, via: 'marker' } : null
}

// ─── Step boundaries ─────────────────────────────────────────────────────────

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

/** Steps completed in `next` that were not completed in `previous` (by id when both have one, else by text). */
function newlyCompletedSteps(previous: MissionPlan | null | undefined, next: MissionPlan): PlanStep[] {
  const before = (previous?.steps ?? []).filter((step) => step.status === 'completed')
  const ids = new Set(before.map((step) => step.id).filter(Boolean))
  const texts = new Set(before.map((step) => step.content.toLowerCase()))
  return next.steps.filter((step) => step.status === 'completed' && !(step.id ? ids.has(step.id) || texts.has(step.content.toLowerCase()) : texts.has(step.content.toLowerCase())))
}

// ─── Publishing ──────────────────────────────────────────────────────────────

/**
 * Publishes the agent's plan (its todo tool, or the plan action). Ids stay
 * stable across rewordings; the same work (a step in common, not finished)
 * updates its row in place; a new list of work opens a new row, so the history
 * keeps each plan. The overlay is applied at once. Never throws: the plan is advisory.
 */
export function publishMissionPlan(conversationId: string, plan: MissionPlan, source: Exclude<MissionPlanSource, 'specrails'>): boolean {
  try {
    if (!getAgentChatManager()) return false
    const state = stateOf(conversationId)
    const before = state.key && state.steps.length ? { title: state.title, steps: effective(state) } : null
    const next = continuePlanIds({ steps: state.key ? state.steps : [], counter: state.counter }, plan)
    const sameWork = next.sameWork
    if (!sameWork) {
      // A new list of work: a new row; helpers still running are linked again by their markers.
      state.key = `${MISSION_PLAN_KIND}:${conversationId}:${Date.now()}:${++sequence}`
      state.title = null
      state.published = null
      for (const [key, helper] of state.helpers) {
        if (helper.state === 'running') helper.stepId = UNLINKED
        else state.helpers.delete(key)
      }
    }
    state.steps = next.steps
    state.counter = next.counter
    state.title = plan.title ?? state.title
    state.source = source
    state.agentAt = Date.now()
    state.toolCalls = 0
    for (const helper of state.helpers.values()) {
      if (helper.stepId !== UNLINKED && state.steps.some((step) => step.id === helper.stepId)) continue
      const link = linkTarget(state, helper)
      helper.stepId = link?.stepId ?? UNLINKED
      if (link) helper.via = link.via
    }
    if (state.timer) { clearTimeout(state.timer); state.timer = null }
    const steps = effective(state)
    if (!writeRow(conversationId, state, steps)) return false
    // A step boundary: listeners run after the row is saved and never break the plan.
    if (stepListeners.size) {
      const published = { title: state.title, steps }
      // A new list of work restarts its ids: compare it with the previous one by text only.
      const prior = before && !sameWork ? { title: before.title, steps: before.steps.map(({ content, status }) => ({ content, status })) } : before
      for (const step of newlyCompletedSteps(prior, published)) {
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

/** Publish the overlay now if it changed what the person sees (source `specrails`). Tests call it to skip the debounce. */
export function flushPlanOverlay(conversationId: string): boolean {
  const state = states.get(conversationId)
  if (!state) return false
  if (state.timer) { clearTimeout(state.timer); state.timer = null }
  if (!state.key || !state.steps.length) return false
  const steps = effective(state)
  if (signature(state, steps) === state.published) return false
  const previous = state.source
  state.source = 'specrails'
  if (!writeRow(conversationId, state, steps)) { state.source = previous; return false }
  return true
}

function scheduleOverlay(conversationId: string, state: PlanState): void {
  if (state.timer || !state.key) return
  state.timer = setTimeout(() => {
    state.timer = null
    try { flushPlanOverlay(conversationId) } catch (err) { console.warn('[mission-plan] overlay publish failed:', err) }
  }, PLAN_OVERLAY_DEBOUNCE_MS)
  state.timer.unref?.()
}

// ─── Helpers: sub-agents ─────────────────────────────────────────────────────

const SUBAGENT_STATE: Record<string, HelperState> = { running: 'running', idle: 'done', failed: 'failed', killed: 'failed', interrupted: 'failed', stopped: 'cancelled' }

/**
 * A sub-agent of the mission was launched or changed (Claude `Agent`, Codex
 * sub-agents, delegated runtime). At launch it is linked to the step its
 * description names (`[step 3]`, `[paso 3]`, `[<id>]`), else to the single step
 * in progress, else to none. Returns the linked step (cost attribution), or null.
 */
export function subagentChanged(conversationId: string, subagent: { id: string; description: string; phase: string; startedAt?: string | null; endedAt?: string | null }): { title: string | null; step: string } | null {
  try {
    const state = stateOf(conversationId)
    const key = `subagent:${subagent.id}`
    let helper = state.helpers.get(key)
    const isNew = !helper
    if (!helper) {
      helper = {
        kind: 'subagent', id: subagent.id, stepId: UNLINKED, label: helperLabel(subagent.description), state: 'running', via: 'marker',
        startedAt: subagent.startedAt ?? new Date().toISOString(), endedAt: null, target: subagent.description,
      }
      const link = launchLink(state.steps, subagent.description)
      if (link) { helper.stepId = link.step.id; helper.via = link.via }
      state.helpers.set(key, helper)
    }
    const next = SUBAGENT_STATE[subagent.phase] ?? 'running'
    const changed = next !== helper.state
    helper.state = next
    helper.endedAt = next === 'running' ? null : helper.endedAt ?? subagent.endedAt ?? new Date().toISOString()
    if ((isNew || changed) && helper.stepId !== UNLINKED) scheduleOverlay(conversationId, state)
    const step = state.steps.find((item) => item.id === helper!.stepId)
    return step ? { title: state.title, step: step.content } : null
  } catch (err) {
    console.warn('[mission-plan] sub-agent link failed:', err)
    return null
  }
}

/** The agent made a tool call (not a plan update): activity the stale-plan nudge weighs. */
export function notePlanActivity(conversationId: string): void {
  const state = states.get(conversationId)
  if (!state?.key || !state.steps.length) return
  state.toolCalls += 1
  for (const listener of [...activityListeners]) {
    try { listener({ conversationId, toolCalls: state.toolCalls }) } catch (err) { console.warn('[mission-plan] activity listener failed:', err) }
  }
}

/** A tool call started while a plan is open: how many since the plan last changed. */
export interface PlanActivity { conversationId: string; toolCalls: number }
const activityListeners = new Set<(event: PlanActivity) => void>()

/** Called (synchronously) on each tool call that counts as work on the open plan. Returns the unsubscribe. */
export function onPlanActivity(listener: (event: PlanActivity) => void): () => void {
  activityListeners.add(listener)
  return () => { activityListeners.delete(listener) }
}

// ─── Reading ─────────────────────────────────────────────────────────────────

/** The plan the mission is working through now (effective statuses), or null once it is finished. */
export function currentMissionPlan(conversationId: string): MissionPlan | null {
  const state = stateOf(conversationId)
  if (!state?.key || !state.steps.length || planDone(state.steps)) return null
  return { title: state.title, steps: effective(state) }
}

/** The open plan as the agent left it, without what Specrails sees over it; null once it is finished. */
export function ownMissionPlan(conversationId: string): MissionPlan | null {
  const state = stateOf(conversationId)
  return state.key && state.steps.length && !planDone(state.steps) ? { title: state.title, steps: state.steps } : null
}

/** How many steps the mission's last plan had, once all of them are done; 0 with one still open, or without any. */
export function donePlanSteps(conversationId: string): number {
  const { key, steps } = stateOf(conversationId)
  return key && planDone(steps) ? steps.length : 0
}

/**
 * The work of the open plan is delivered: the steps the agent was at are done. The ones it never said it was at stay as
 * they are and are given back, for it to say. Nothing when the agent has not touched the plan since `since`: it is of something else.
 */
export function endMissionPlan(conversationId: string, since?: string): string[] {
  const state = stateOf(conversationId), open = ownMissionPlan(conversationId)
  if (!open || (since && state.agentAt < Date.parse(since))) return []
  const steps = open.steps.map((step) => step.status === 'in_progress' ? { ...step, status: 'completed' as const } : step)
  publishMissionPlan(conversationId, { ...open, steps }, 'agent')
  return steps.filter((step) => step.status !== 'completed').map((step) => step.content)
}

/**
 * The step a mission's open plan is on: the one the agent works on, else the one that waits for its review, is blocked or
 * comes next. Null without an open plan, or when the agent has not touched it since `since`: that one was of something else.
 */
export function currentPlanStep(conversationId: string, since?: string): { number: number; of: number; text: string } | null {
  const state = stateOf(conversationId)
  if (!state.key || !state.steps.length || planDone(state.steps) || (since && state.agentAt < Date.parse(since))) return null
  const steps = effective(state)
  const at = (['in_progress', 'review', 'blocked', 'pending'] as const).map((status) => steps.findIndex((step) => step.status === status)).find((index) => index >= 0)
  return at === undefined ? null : { number: at + 1, of: steps.length, text: steps[at]!.content }
}

/** The open plan as a turn note (numbered, effective, live helpers per step), or '' when none is open. */
export function missionPlanNote(conversationId: string): string {
  const plan = currentMissionPlan(conversationId)
  return plan ? planNote(plan.steps as EffectiveStep[]) : ''
}

/** The live facts of a mission's open plan (the stale-plan nudge decides on them), or null. */
interface MissionPlanFacts {
  /** Epoch ms of the agent's latest change. */
  agentAt: number
  toolCalls: number
  steps: Array<EffectiveStep & { position: number; agentStatus: PlanStepStatus; live: number; liveSince: number | null; doneAt: number | null }>
}

export function missionPlanFacts(conversationId: string): MissionPlanFacts | null {
  const state = states.get(conversationId)
  if (!state?.key || !state.steps.length || planDone(state.steps)) return null
  const steps = effective(state).map((step, index) => {
    const own = [...state.helpers.values()].filter((helper) => helper.stepId === step.id && helper.state !== 'cancelled')
    const running = own.filter((helper) => helper.state === 'running')
    const ended = own.filter((helper) => helper.endedAt).map((helper) => Date.parse(helper.endedAt!)).filter(Number.isFinite)
    return {
      ...step, position: index + 1, agentStatus: state.steps[index]!.status, live: running.length,
      liveSince: running.length ? Math.min(...running.map((helper) => Date.parse(helper.startedAt) || Date.now())) : null,
      doneAt: !running.length && ended.length ? Math.max(...ended) : null,
    }
  })
  return { agentAt: state.agentAt, toolCalls: state.toolCalls, steps }
}

/** Missions with an open plan in memory (the supervisor checks them for a stale plan). */
export function openPlanConversationIds(): string[] {
  return [...states.entries()].filter(([, state]) => state.key && state.steps.length && !planDone(state.steps)).map(([id]) => id)
}

/** A mission's plan as the route and MCP read it: the live state when there is one, else the latest row. */
export function missionPlanView(db: DbInstance, conversationId: string): (MissionPlanRow & { done: number; total: number }) | null {
  const state = states.get(conversationId)
  const row: MissionPlanRow | null = state?.key && state.steps.length
    ? { kind: MISSION_PLAN_KIND, title: state.title, steps: effective(state), source: state.source, at: state.writtenAt, agentAt: new Date(state.agentAt).toISOString() }
    : latestMissionPlan(db, conversationId)
  if (!row) return null
  return { ...row, done: row.steps.filter((step) => step.status === 'completed').length, total: row.steps.length }
}

/** Forget a mission's plan state (deleted mission; tests). */
export function forgetMissionPlan(conversationId?: string): void {
  for (const [id, state] of states) {
    if (conversationId !== undefined && id !== conversationId) continue
    if (state.timer) clearTimeout(state.timer)
    states.delete(id)
    taskLists.delete(id)
  }
}

export { PLAN_STEP_STATUSES }
