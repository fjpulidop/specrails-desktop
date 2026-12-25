/**
 * The demo's missions: their messages, and an agent that plays what the scene wrote.
 *
 * A turn reaches the screen by the same events a real one does (`agent_dequeued`, `agent_tool`,
 * `agent_stream`, `agent_done`), so the app draws it with its own components and timing.
 */
import type { AgentContextReference, AgentConversation, AgentMessage, AgentMessageIntent, AgentPendingMessage } from '../../features/missions/lib/agent-api'
import { generateAutoTitle } from '../../../../server/modules/missions/runtime/auto-title'
import { broadcast } from './live'
import { DEMO_PROJECT } from './project'
import { DemoRefusal } from './refusal'

const conversations = new Map<string, AgentConversation>()
const messages = new Map<string, AgentMessage[]>()
/** One agent per mission: a turn waits for the one before it. */
const turns = new Map<string, Promise<void>>()
const done = new Map<string, number>()
/** The missions a screen has asked for in full. */
const read = new Set<string>()
const live = new Map<string, { text: string; startedAt: string }>()
/** What waits behind the turn under way. `dropped`: the person stopped the mission before its moment came. `now`: they want it told at the agent's next step; `told`: it has been. */
interface Waiting { key: string; text?: string; at?: string; dropped?: true; now?: true; told?: true }
const waiting = new Map<string, Waiting[]>()
/** Cuts the turn under way. */
const cuts = new Map<string, () => void>()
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
/** The person stopped the agent. */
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
/** For a mission opened in the page: a scene numbers its own after their Specs, and none of them is to be lost. */
function nextMission(): string { const id = nextId('mission'); return conversations.has(id) ? nextMission() : id }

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
    conversations.clear(); messages.clear(); turns.clear(); live.clear(); read.clear(); done.clear(); trash.clear(); waiting.clear(); cuts.clear()
    pace = options.pace ?? 1
  },
  add(conversation: AgentConversation, rows: AgentMessage[]): void {
    conversations.set(conversation.id, conversation)
    messages.set(conversation.id, rows)
  },
  /** A new mission; the open screens learn of it as from the server. `opening`: the agent's first words, written by the app. */
  open(title: string | null, options: { projectId?: string | null; opening?: string; /** The MCP client that made it. */ client?: string } = {}): AgentConversation {
    const at = new Date().toISOString()
    const conversation = { ...newMission(nextMission(), title, at, options.projectId), ...(options.client ? { origin: 'mcp' as const, origin_client: options.client } : {}) }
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
  /** To the trash, and back. The mission keeps its history meanwhile, unless it goes for good. */
  remove(id: string, forGood = false): boolean {
    if (!conversations.has(id)) return false
    if (forGood) { conversations.delete(id); trash.delete(id) } else trash.set(id, new Date().toISOString())
    return true
  },
  restore(id: string): AgentConversation | undefined { trash.delete(id); if (conversations.has(id)) broadcast({ type: 'agent_conversation_created', conversationId: id }); return conversations.get(id) },
  /** Set aside. Never with its agent at work. */
  archive(id: string): AgentConversation | undefined {
    if (missionWorld.busy(id)) throw new DemoRefusal('MISSION_LIVE', 'This mission is live. Wait for its work to finish before archiving.')
    return missionWorld.update(id, { archivedAt: new Date().toISOString() })
  },
  /** A new mission that starts with what this one said up to a message. */
  fork(id: string, throughMessageId: string): AgentConversation | undefined {
    const source = conversations.get(id), rows = messages.get(id) ?? [], end = rows.findIndex(row => row.id === throughMessageId)
    if (!source || end < 0) return undefined
    const { provider, model, reasoning_effort, pinned_project_id } = source, forked = nextId('mission')
    const conversation = { ...newMission(forked, null, new Date().toISOString(), pinned_project_id), provider, model, reasoning_effort, forkSource: { conversationId: id, messageId: throughMessageId, title: source.title } }
    missionWorld.add(conversation, rows.slice(0, end + 1).map(row => ({ ...row, id: nextId('message'), conversation_id: forked })))
    broadcast({ type: 'agent_conversation_created', conversationId: forked })
    return conversation
  },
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
    return { conversation, messages: messages.get(id) ?? [], pendingMessages: queued(id), live: now ? { streamingText: now.text, isStreaming: true, startedAt: now.startedAt } : { streamingText: '', isStreaming: false } }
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

  /** The person writes: the message is stored and `reply` plays once the turn before it has ended. `now`: told to the agent at its next step. */
  person(conversationId: string, text: string, queueId: string | undefined, reply: (stage: TurnStage, text: string) => Promise<void>, surface?: AgentMessage['surface'], now = false): { queued: boolean; deliveryMode?: 'steer'; message?: AgentMessage } {
    if (missionWorld.busy(conversationId)) {
      const item: Waiting & { text: string } = { key: queueId ?? nextId('queue'), text, at: new Date().toISOString(), ...(now ? { now } : {}) }, { key } = item, steers = now ? { deliveryMode: 'steer' as const } : {}
      broadcast({ type: 'agent_queued', conversationId, queueId: key, text, ...steers })
      enqueue(conversationId, stage => reply(stage, item.text), {
        item,
        begins: () => {
          if (item.told) return
          const row = append(conversationId, { role: 'user', content: item.text, delivery_status: 'delivered', queue_id: key })
          broadcast({ type: 'agent_dequeued', conversationId, queueId: key, messageId: row.id, text: item.text })
        },
      })
      return { queued: true, ...steers }
    }
    const message = append(conversationId, { role: 'user', content: text, delivery_status: 'delivered', ...(queueId ? { queue_id: queueId } : {}), ...(surface ? { surface } : {}) })
    // A mission without a name takes it from what the person writes first, as in the app.
    if (!conversations.get(conversationId)?.title) missionWorld.name(conversationId, generateAutoTitle([message as { role: 'user'; content: string }]))
    enqueue(conversationId, stage => reply(stage, text))
    return { queued: false, message }
  },
  /** What the person wrote and still waits is told to the agent at its next step. False: its moment has come. */
  tellNow(conversationId: string, key: string): boolean {
    const item = stillWaiting(conversationId, key)
    if (!item) return false
    item.now = true
    broadcast({ type: 'agent_queue_edited', conversationId, queueId: key, text: item.text, deliveryMode: 'steer' })
    return true
  },
  /** It is written again, or taken back (`null`). */
  rewrite(conversationId: string, key: string, text: string | null): boolean {
    const item = stillWaiting(conversationId, key)
    if (!item) return false
    if (text === null) item.dropped = true
    else item.text = text
    broadcast({ conversationId, ...(text === null ? { type: 'agent_queue_removed', queueId: key } : { type: 'agent_queue_edited', queueId: key, text }) })
    return true
  },
  /** Specrails gives the agent a turn by itself (a build that starts): a quiet line, not the person's words. */
  automatic(conversationId: string, key: string, text: string, play: (stage: TurnStage) => Promise<void>): Promise<void> {
    const refs = [{ kind: 'system-briefing', id: key, label: 'Specrails', token: '', metadata: { automatic: true } }] as AgentContextReference[]
    return enqueue(conversationId, play, {
      item: { key },
      begins: () => {
        const row = append(conversationId, { role: 'user', content: text, context_refs: refs, delivery_status: 'delivered', queue_id: key })
        broadcast({ type: 'agent_dequeued', conversationId, queueId: key, messageId: row.id, text, contextRefs: refs })
      },
    })
  },
  /** The person stops it: what the agent has said stays, and what waited behind goes too unless they keep it. */
  abort(conversationId: string, { keepQueue = false }: { keepQueue?: boolean } = {}): void {
    if (!keepQueue) {
      const rows = (waiting.get(conversationId) ?? []).filter(({ dropped }) => !dropped).flatMap(item => {
        item.dropped = true
        return item.text === undefined ? [] : [append(conversationId, { role: 'user', content: item.text, delivery_status: 'cancelled', queue_id: item.key })]
      })
      if (rows.length) broadcast({ type: 'agent_queue_cleared', conversationId, messages: rows })
    }
    cuts.get(conversationId)?.()
  },
}

/** What the person wrote and its agent has not got to yet. */
const queued = (conversationId: string): AgentPendingMessage[] =>
  (waiting.get(conversationId) ?? []).flatMap(({ key, text, at, dropped, now, told }) => text === undefined || dropped || told ? [] : [{ queueId: key, text, deliveryMode: now ? 'steer' : 'queue', ...(at ? { timestamp: at } : {}) }])
const stillWaiting = (conversationId: string, key: string): Waiting | undefined =>
  waiting.get(conversationId)?.find(item => item.key === key && item.text !== undefined && !item.dropped && !item.now)

/** Between two steps the agent hears what the person wants told now: what it has said so far closes, and it goes on. */
function hear(conversationId: string, state: { text: string }): void {
  for (const item of waiting.get(conversationId) ?? []) {
    if (!item.now || item.told || item.dropped) continue
    item.told = true
    const said = state.text ? append(conversationId, { role: 'assistant', content: state.text }) : undefined
    const { id, created_at } = append(conversationId, { role: 'user', content: item.text!, delivery_status: 'delivered', queue_id: item.key })
    state.text = ''
    broadcast({
      type: 'agent_steered', conversationId, queueId: item.key, messageId: id, text: item.text, deliveryStatus: 'delivered', timestamp: created_at,
      ...(said ? { assistantSegment: { id: said.id, content: said.content, created_at: said.created_at } } : {}),
    })
  }
}

/** `begins`: what is written when its moment comes. */
function enqueue(conversationId: string, play: (stage: TurnStage) => Promise<void>, { item = { key: '' }, begins }: { item?: Waiting; begins?: () => void } = {}): Promise<void> {
  const mine = generation
  waiting.set(conversationId, [...(waiting.get(conversationId) ?? []), item])
  const run = (turns.get(conversationId) ?? Promise.resolve()).then(async () => {
    if (mine !== generation) return
    waiting.set(conversationId, (waiting.get(conversationId) ?? []).filter(other => other !== item))
    if (item.dropped) return
    begins?.()
    try { await playTurn(conversationId, mine, play) } catch (error) { if (!(error instanceof SceneOver)) throw error }
  })
  const settled = run.finally(() => { if (turns.get(conversationId) === settled) turns.delete(conversationId) })
  turns.set(conversationId, settled)
  return settled
}

async function playTurn(conversationId: string, mine: number, play: (stage: TurnStage) => Promise<void>): Promise<void> {
  let isCut = false, wake = (): void => undefined
  const pause = async (ms: number): Promise<void> => {
    await new Promise<void>(resolve => { wake = resolve; window.setTimeout(resolve, ms * pace) })
    if (mine !== generation) throw new SceneOver()
    if (isCut) throw new TurnCut()
  }
  const cut = (): void => { isCut = true; wake() }
  cuts.set(conversationId, cut)
  const state = { text: '', startedAt: new Date().toISOString() }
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
      hear(conversationId, state)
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
  try {
    await pause(500)
    await play(stage)
  } catch (error) {
    if (!(error instanceof TurnCut)) throw error
  } finally {
    live.delete(conversationId)
    if (cuts.get(conversationId) === cut) cuts.delete(conversationId)
  }
  // Cut before it said anything, there is nothing to keep of it.
  const row = state.text ? append(conversationId, { role: 'assistant', content: state.text }) : undefined
  if (row) missionWorld.update(conversationId, { updated_at: row.created_at })
  broadcast({ type: 'agent_done', conversationId, ...(row ? { messageId: row.id } : {}), fullText: state.text })
  onWork(conversationId)
}
