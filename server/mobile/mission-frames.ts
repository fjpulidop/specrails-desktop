import { liveTurnsOf, sendableText } from '../modules/missions/runtime/mission-live'
import { planInNews, workCard } from '../modules/missions/runtime/mobile-view'
import { parseTurnWork } from '../modules/missions/runtime/turn-rows'
import type { WsMessage } from '../types'
import { redact } from './mobile-redact'

/**
 * What the agent of a mission says and does, for the phones that follow it. A text that is being written goes a part at
 * a time, each saying what message it is of and where in it, so that a phone puts it together without comparing. It is
 * taken whole from the live record and redacted whole: a path that came in two parts is only a path in the text. The
 * frames are the same for every phone; one that begins to look in the middle reads the rest. Tool inputs, commands,
 * paths and outputs never leave: only what kind of work, and how much.
 */

/** News are gathered for this long (a frame for each word floods the link). */
const GATHER_MS = 200
/** Of the text in one frame. */
const PART_MAX = 16_000
/** A text longer than this is not followed while it is written: the phone reads it when it is whole. */
const FOLLOWED_MAX = 80_000
/** The tools of a mission are told at most this often, the last news always. */
const TOOLS_EVERY_MS = 500
/** What comes when a turn is over. */
const ENDS: ReadonlySet<string> = new Set(['agent_done', 'agent_turn_done', 'agent_error', 'agent_live'])

type Heard<Type extends WsMessage['type']> = Extract<WsMessage, { type: Type }>
type Fields = Record<string, unknown>
type Send = (event: string, fields: Fields) => void

/** A socket that takes news of missions. */
export interface MissionFollower {
  /** The missions on the phone's screen; null: a phone that does not say (it follows them all). */
  watchedMissions: ReadonlySet<string> | null
}

interface MissionFramesDeps<Follower extends MissionFollower> {
  clock: () => number
  projectOf: (conversationId: string) => string | null
  /** The sockets that may have what happens in the missions of a project, as they are now. */
  followersOf: (projectId: string) => Follower[]
  send: (follower: Follower, frame: string) => void
}

/** A message that is being written, or has just been. `whose`: what the first frame of it says. */
interface Text { id: string; text: string; whose: { turnId?: string; origin?: string; startedAt: string } }

interface FollowedMission {
  /** What was sent of each text that is being written, by its message. */
  sent: Map<string, string>
  /** Some of what is being written has not been sent yet. */
  isBehind: boolean
  /** The last news of its tools, when others have just gone. */
  tools: { event: string; turnId: string; workId?: string; fields: Fields } | null
  toolsAt: number
}

export class MissionFrames<Follower extends MissionFollower> {
  private readonly missions = new Map<string, FollowedMission>()
  private timer: ReturnType<typeof setTimeout> | null = null

  constructor(private readonly deps: MissionFramesDeps<Follower>) {}

  stop(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.missions.clear()
  }

  hear(conversationId: string, msg: WsMessage): void {
    const projectId = this.deps.projectOf(conversationId), followers = projectId ? this.deps.followersOf(projectId) : []
    if (!projectId || !followers.length) return
    switch (msg.type) {
      case 'agent_stream': case 'agent_message': case 'agent_tool': case 'agent_tool_result': {
        // Whoever has another mission on the screen only needs to know that this one began and ended.
        const send = this.sender(projectId, conversationId, followers)
        if (!send) return
        const mission = this.missions.get(conversationId) ?? { sent: new Map(), isBehind: false, tools: null, toolsAt: -Infinity }
        this.missions.set(conversationId, mission)
        if (msg.type === 'agent_stream') this.textGrew(mission, msg)
        else if (msg.type === 'agent_message') this.messageCame(mission, msg, send)
        else this.toolsMoved(mission, msg, send)
        if (mission.isBehind || mission.tools) this.wait()
        return
      }
    }
    const { type, timestamp, code, messageId, receipt } = msg as { type: string; timestamp?: string; code?: string; messageId?: string; receipt?: string }
    if (ENDS.has(type) && !liveTurnsOf(conversationId).length) this.missions.delete(conversationId)
    // Hints that something changed, never what: the snapshot says it. Two come many times in a turn, and a read for each would
    // weigh more than all that the agent says: how far its plan is, and that it has got or read a message of the person.
    this.send(followers, projectId, conversationId, type, {
      timestamp,
      ...(type === 'agent_session_notice' && code === 'provider.retrying' ? { code } : {}),
      ...(type === 'agent_input_receipt' && messageId ? { messageId, receipt } : {}),
      // The text that a phone has begun to write, and that is not of the agent.
      ...(type === 'agent_message_withdrawn' ? { messageId } : {}),
      ...(type === 'agent_system_row' ? planInNews(msg) : {}),
    })
  }

  private textGrew(mission: FollowedMission, { conversationId, messageId, offset }: Heard<'agent_stream'>): void {
    if (!mission.sent.has(messageId)) {
      // Whoever begins to look in the middle of it has read, or is about to read, what came before.
      const before = offset > 0 ? this.openTexts(conversationId).find(({ id }) => id === messageId)?.text.slice(0, offset) : ''
      mission.sent.set(messageId, redact(sendableText(before ?? '', 0)).slice(0, FOLLOWED_MAX))
    }
    mission.isBehind = true
  }

  private messageCame(mission: FollowedMission, { message, timestamp }: Heard<'agent_message'>, send: Send): void {
    const { id, role, created_at, turn_origin, core_turn_id } = message
    const about = { id, role, created_at, turn_origin, core_turn_id }
    const work = parseTurnWork(message)
    if (work) {
      if (mission.tools?.workId === id) mission.tools = null
      send('agent_message', { timestamp, complete: true, message: { ...about, card: workCard(work) } })
      return
    }
    const text = redact(message.content).trimEnd(), sent = mission.sent.get(id)
    mission.sent.delete(id)
    let isComplete = role === 'assistant' && !message.attachment_ids?.length && text.length <= FOLLOWED_MAX
    if (isComplete && sent !== undefined) {
      if (text.startsWith(sent)) this.sendRest({ id, text, whose: { turnId: core_turn_id, origin: turn_origin, startedAt: `${created_at.replace(' ', 'T')}Z` } }, sent, send)
      else isComplete = sent.trimEnd() === text
    }
    send('agent_message', { timestamp, complete: isComplete, message: { ...about, length: text.length } })
  }

  private toolsMoved(mission: FollowedMission, msg: Heard<'agent_tool' | 'agent_tool_result'>, send: Send): void {
    const { type: event, turnId, origin, workId, work, timestamp } = msg
    mission.tools = { event, turnId, workId, fields: {
      timestamp, turnId, origin,
      ...(event === 'agent_tool' ? { tool: msg.tool.slice(0, 100) } : {}),
      // Without them, the call is still being written.
      ...(workId && work ? { do: msg.do, workId, ...(event === 'agent_tool' ? { startedAt: timestamp } : {}), work: workCard(work) } : {}),
    } }
    this.tellTools(mission, send)
  }

  private tellTools(mission: FollowedMission, send: Send): void {
    if (!mission.tools || this.deps.clock() - mission.toolsAt < TOOLS_EVERY_MS) return
    send(mission.tools.event, mission.tools.fields)
    mission.tools = null
    mission.toolsAt = this.deps.clock()
  }

  /** What is gathered goes now: before a read that already has it. */
  tellNow(): void {
    if (!this.timer) return
    clearTimeout(this.timer)
    this.timer = null
    this.tell()
  }

  /** Every mission with something that has not gone yet. */
  private tell(): void {
    for (const [conversationId, mission] of this.missions) {
      if (!mission.isBehind && !mission.tools) continue
      const projectId = this.deps.projectOf(conversationId)
      const send = projectId && this.sender(projectId, conversationId, this.deps.followersOf(projectId))
      if (!send) continue
      if (mission.isBehind) this.tellTexts(conversationId, mission, send)
      // What a turn that is over did is in its messages.
      if (!liveTurnsOf(conversationId).some(({ turnId }) => turnId === mission.tools?.turnId)) mission.tools = null
      this.tellTools(mission, send)
      if (mission.isBehind || mission.tools) this.wait()
    }
  }

  private tellTexts(conversationId: string, mission: FollowedMission, send: Send): void {
    mission.isBehind = false
    for (const { quietMs, ...open } of this.openTexts(conversationId)) {
      const sent = mission.sent.get(open.id)
      if (sent === undefined || sent.length >= FOLLOWED_MAX) continue
      const ready = sendableText(open.text, quietMs)
      if (ready.length < open.text.length) mission.isBehind = true
      const text = redact(ready).slice(0, FOLLOWED_MAX)
      // A word that is held back may have gone already, when it seemed to be the last one.
      if (sent.startsWith(text)) continue
      if (text.startsWith(sent)) this.sendRest({ ...open, text }, sent, send)
      else send('agent_text_changed', {})
      mission.sent.set(open.id, text)
    }
  }

  private openTexts(conversationId: string): Array<Text & { quietMs: number }> {
    return liveTurnsOf(conversationId).flatMap(({ turnId, origin, piece }) =>
      piece?.kind === 'said' ? [{ id: piece.id, text: piece.text, whose: { turnId, origin, startedAt: piece.startedAt }, quietMs: this.deps.clock() - Date.parse(piece.grewAt) }] : [])
  }

  private sendRest({ id, text, whose }: Text, sent: string, send: Send): void {
    for (let offset = sent.length; offset < text.length; offset += PART_MAX) {
      send('agent_stream', { messageId: id, offset, delta: text.slice(offset, offset + PART_MAX), ...(offset === 0 ? whose : {}) })
    }
  }

  /** For the phones that have the mission on the screen; null when none does, and what was sent is forgotten. */
  private sender(projectId: string, conversationId: string, followers: Follower[]): Send | null {
    const watching = followers.filter(({ watchedMissions }) => watchedMissions === null || watchedMissions.has(conversationId))
    if (!watching.length) { this.missions.delete(conversationId); return null }
    return (event, fields) => this.send(watching, projectId, conversationId, event, fields)
  }

  /** A part of a text goes as it is: it was redacted with the rest, and alone it could look like something else. */
  private send(followers: Follower[], projectId: string, conversationId: string, event: string, { delta, ...fields }: Fields): void {
    const frame = JSON.stringify({ ...redact({ type: 'mission.updated', projectId, conversationId, event, ...fields }), delta })
    for (const follower of followers) this.deps.send(follower, frame)
  }

  private wait(): void {
    if (this.timer) return
    this.timer = setTimeout(() => { this.timer = null; this.tell() }, GATHER_MS)
    this.timer.unref?.()
  }
}
