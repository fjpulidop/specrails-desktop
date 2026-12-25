/**
 * The demo's missions: their messages, and an agent that plays what the scene wrote.
 *
 * A turn reaches the screen by the same events a real one does (`agent_dequeued`, `agent_tool`,
 * `agent_stream`, `agent_done`), so the app draws it with its own components and timing.
 */
import type { AgentContextReference, AgentConversation, AgentMessage, AgentMessageIntent } from '../../features/missions/lib/agent-api'
import { broadcast } from './live'
import { DEMO_PROJECT } from './project'

const conversations = new Map<string, AgentConversation>()
const messages = new Map<string, AgentMessage[]>()
/** One agent per mission: a turn waits for the one before it. */
const turns = new Map<string, Promise<void>>()
const done = new Map<string, number>()
/** The missions a screen has asked for in full. */
const read = new Set<string>()
/** `key`: of the turn Specrails gave. `cut`: ends it where it is. */
interface LiveTurn { text: string; startedAt: string; key?: string; cut?: () => void }
const live = new Map<string, LiveTurn>()
/** Turns Specrails gave and took back: one that still waits does not begin. */
const takenBack = new Set<string>()
/** Missions in the trash, and since when. */
const trash = new Map<string, string>()
let sequence = 0
/** 1 is the pace a visitor can follow; 0 plays everything at once (the tests). */
let pace = 1
/** Told when a mission's agent has said or done something: what it consumed changed. */
let onWork: (conversationId: string) => void = () => undefined
/** Raised by a reset: what an earlier scene still had to play stops. */
let generation = 0

export class SceneOver extends Error {}
class TurnCut extends Error {}

export interface ToolStep { tool: string; input: string; output?: string; ms?: number }
export interface PlanStep { id: string; content: string; status: 'pending' | 'in_progress' | 'completed' }

/** What a scripted turn can do. Everything takes the time it would take to follow it. */
export interface TurnStage {
  tool(step: ToolStep): Promise<void>
  /** The agent speaks: its words arrive a few at a time. */
  say(text: string): Promise<void>
  plan(steps: PlanStep[]): void
  pause(ms: number): Promise<void>
}

const nextId = (kind: string): string => `demo-${kind}-${++sequence}`

function append(conversationId: string, row: Omit<AgentMessage, 'id' | 'conversation_id' | 'created_at'> & { id?: string }): AgentMessage {
  const message: AgentMessage = { id: row.id ?? nextId('message'), conversation_id: conversationId, created_at: new Date().toISOString(), ...row }
  messages.set(conversationId, [...(messages.get(conversationId) ?? []), message])
  return message
}

/** A mission as the app lists it: of the demo project, of another one, or of none (null). */
export function newMission(id: string, title: string | null, at: string, projectId: string | null = DEMO_PROJECT.id): AgentConversation {
  return { id, title, provider: 'claude', model: null, session_id: null, pinned_project_id: projectId, archivedAt: null, reasoning_effort: null, created_at: at, updated_at: at }
}

export const missionWorld = {
  reset(options: { pace?: number; onWork?: (conversationId: string) => void } = {}): void {
    generation++
    onWork = options.onWork ?? (() => undefined)
    conversations.clear(); messages.clear(); turns.clear(); live.clear(); read.clear(); done.clear(); trash.clear(); takenBack.clear()
    pace = options.pace ?? 1
  },
  add(conversation: AgentConversation, rows: AgentMessage[]): void {
    conversations.set(conversation.id, conversation)
    messages.set(conversation.id, rows)
  },
  /** A new mission; the open screens learn of it as from the server. `opening`: the agent's first words, written by the app. */
  open(title: string | null, options: { projectId?: string | null; opening?: string; /** The MCP client that made it. */ client?: string } = {}): AgentConversation {
    const at = new Date().toISOString()
    const conversation = { ...newMission(nextId('mission'), title, at, options.projectId), ...(options.client ? { origin: 'mcp' as const, origin_client: options.client } : {}) }
    missionWorld.add(conversation, [])
    if (options.opening) append(conversation.id, { role: 'assistant', content: options.opening })
    broadcast({ type: 'agent_conversation_created', conversationId: conversation.id })
    return conversation
  },
  list: (): AgentConversation[] => [...conversations.values()].filter(({ id }) => !trash.has(id)).sort((a, b) => b.updated_at.localeCompare(a.updated_at)),
  get: (id: string): AgentConversation | undefined => conversations.get(id),
  update(id: string, patch: Partial<AgentConversation>): AgentConversation | undefined {
    const current = conversations.get(id)
    if (!current) return undefined
    const next = { ...current, ...patch }
    conversations.set(id, next)
    return next
  },
  /** To the trash, and back. The mission keeps its history meanwhile. */
  remove(id: string): boolean { if (!conversations.has(id)) return false; trash.set(id, new Date().toISOString()); return true },
  restore(id: string): AgentConversation | undefined { trash.delete(id); if (conversations.has(id)) broadcast({ type: 'agent_conversation_created', conversationId: id }); return conversations.get(id) },
  trashed: (): Array<{ conversation: AgentConversation; deletedAt: string }> => [...trash].map(([id, deletedAt]) => ({ conversation: conversations.get(id)!, deletedAt })),
  /** A card inside a message was decided: it stays decided, on every screen. */
  decide(conversationId: string, messageId: string, decision: Omit<AgentMessageIntent, 'at'>): AgentMessage | undefined {
    const rows = messages.get(conversationId) ?? [], row = rows.find(item => item.id === messageId)
    if (!row) return undefined
    const next = { ...row, intents: [...(row.intents ?? []), { ...decision, at: new Date().toISOString() }] }
    messages.set(conversationId, rows.map(item => item === row ? next : item))
    broadcast({ type: 'agent_message_updated', conversationId, messageId, intents: next.intents })
    return next
  },
  messages: (id: string): AgentMessage[] => messages.get(id) ?? [],
  wasRead: (id: string): boolean => read.has(id),
  /** Tool calls and replies so far: the length of the work, in the units a scene knows. */
  work: (id: string): number => done.get(id) ?? 0,
  busy: (id: string): boolean => turns.has(id),
  /** What GET …/conversations/:id answers. */
  snapshot(id: string) {
    const conversation = conversations.get(id)
    if (!conversation) return undefined
    read.add(id)
    const now = live.get(id)
    return { conversation, messages: messages.get(id) ?? [], pendingMessages: [], live: now ? { streamingText: now.text, isStreaming: true, startedAt: now.startedAt } : { streamingText: '', isStreaming: false } }
  },
  /** Every mission with a turn under way (GET …/active-turns). */
  activeTurns: (): string[] => [...live.keys()],

  /** A line Specrails writes in the history: what an MCP client did. */
  note(conversationId: string, content: Record<string, unknown>): void {
    const row = append(conversationId, { role: 'system', content: JSON.stringify(content) })
    broadcast({ type: 'agent_system_row', conversationId, messageId: row.id, ...content })
  },
  /** The mission gets its name, on every screen. */
  name(conversationId: string, title: string): void {
    missionWorld.update(conversationId, { title })
    broadcast({ type: 'agent_title', conversationId, title })
  },

  /** The person writes: the message is stored and `reply` plays once the turn before it has ended. */
  person(conversationId: string, text: string, queueId: string | undefined, reply: (stage: TurnStage) => Promise<void>, surface?: AgentMessage['surface']): { queued: boolean; message?: AgentMessage } {
    if (missionWorld.busy(conversationId)) {
      const key = queueId ?? nextId('queue')
      broadcast({ type: 'agent_queued', conversationId, queueId: key, text })
      enqueue(conversationId, reply, () => {
        const row = append(conversationId, { role: 'user', content: text, delivery_status: 'delivered', queue_id: key })
        broadcast({ type: 'agent_dequeued', conversationId, queueId: key, messageId: row.id, text })
      })
      return { queued: true }
    }
    const message = append(conversationId, { role: 'user', content: text, delivery_status: 'delivered', ...(queueId ? { queue_id: queueId } : {}), ...(surface ? { surface } : {}) })
    enqueue(conversationId, reply)
    return { queued: false, message }
  },
  /** Specrails gives the agent a turn by itself (a build that starts): a quiet line, not the person's words. */
  automatic(conversationId: string, key: string, text: string, play: (stage: TurnStage) => Promise<void>): Promise<void> {
    const refs = [{ kind: 'system-briefing', id: key, label: 'Specrails', token: '', metadata: { automatic: true } }] as AgentContextReference[]
    return enqueue(conversationId, play, () => {
      const row = append(conversationId, { role: 'user', content: text, context_refs: refs, delivery_status: 'delivered', queue_id: key })
      broadcast({ type: 'agent_dequeued', conversationId, queueId: key, messageId: row.id, text, contextRefs: refs })
    }, key)
  },
  /** Takes a turn of Specrails back: it does not begin, or it ends where it is, with what was said so far. */
  takeBack(conversationId: string, key: string): void {
    takenBack.add(key)
    const turn = live.get(conversationId)
    if (turn?.key === key) turn.cut?.()
  },
  /** Puts a mission away, on every screen. It keeps its history. */
  archive(id: string): void {
    if (missionWorld.update(id, { archivedAt: new Date().toISOString() })) broadcast({ type: 'agent_conversation_changed', conversationId: id })
  },
}

function enqueue(conversationId: string, play: (stage: TurnStage) => Promise<void>, before?: () => void, key?: string): Promise<void> {
  const mine = generation
  const run = (turns.get(conversationId) ?? Promise.resolve()).then(async () => {
    if (mine !== generation || (key && takenBack.has(key))) return
    before?.()
    try { await playTurn(conversationId, mine, play, key) } catch (error) { if (!(error instanceof SceneOver)) throw error }
  })
  const settled = run.finally(() => { if (turns.get(conversationId) === settled) turns.delete(conversationId) })
  turns.set(conversationId, settled)
  return settled
}

async function playTurn(conversationId: string, mine: number, play: (stage: TurnStage) => Promise<void>, key?: string): Promise<void> {
  const state: LiveTurn = { text: '', startedAt: new Date().toISOString(), ...(key ? { key } : {}) }
  const pause = async (ms: number): Promise<void> => {
    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(resolve, ms * pace)
      state.cut = () => { window.clearTimeout(timer); reject(new TurnCut()) }
    })
    if (mine !== generation) throw new SceneOver()
  }
  live.set(conversationId, state)
  const stage: TurnStage = {
    pause,
    async tool({ tool, input, output, ms = 900 }) {
      const toolId = nextId('tool')
      broadcast({ type: 'agent_tool', conversationId, tool, input, detail: input, toolId })
      await pause(ms)
      broadcast({ type: 'agent_tool_result', conversationId, toolId, output: output ?? '' })
      done.set(conversationId, (done.get(conversationId) ?? 0) + 1)
      onWork(conversationId)
      await pause(180)
    },
    async say(text) {
      const lead = state.text ? '\n\n' : ''
      for (const word of `${lead}${text}`.match(/\s*\S+/g) ?? []) {
        state.text += word
        broadcast({ type: 'agent_stream', conversationId, delta: word })
        await pause(38)
      }
    },
    plan(steps) {
      const at = new Date().toISOString()
      missionWorld.note(conversationId, { kind: 'mission-plan', v: 2, title: null, steps: steps.map(step => ({ ...step, helpers: [] })), at })
    },
  }
  let wasCut = false
  try {
    await pause(500)
    await play(stage)
  } catch (error) {
    if (!(error instanceof TurnCut)) throw error
    wasCut = true
  } finally {
    live.delete(conversationId)
  }
  // One that was cut before it said anything leaves no message.
  const row = wasCut && !state.text ? undefined : append(conversationId, { role: 'assistant', content: state.text })
  if (row) missionWorld.update(conversationId, { updated_at: row.created_at })
  broadcast({ type: 'agent_done', conversationId, ...(row ? { messageId: row.id } : {}), fullText: state.text })
  onWork(conversationId)
}
