/**
 * The agent session host the harness runs its own agents through (the reviewer).
 * The instance is created at server start; this is the reference path to it, so
 * the harness never imports the server's entry point. Null in tests and until the
 * server has started.
 */
import type { AgentSessionHost } from './agent-run'

let host: AgentSessionHost | null = null
export function setHarnessSessionHost(value: AgentSessionHost | null): void { host = value }
export function getHarnessSessionHost(): AgentSessionHost | null { return host }

/**
 * What a conversation has worked and spent, as the rail supervisor reads it. Routes
 * that show a Spec's usage read it from here. Null in tests and until the server
 * has started: the usage is then simply not shown.
 */
import type { ConversationFactsReader } from './rail-view'
import type { Gap } from '../../power/awake'
let conversationFacts: ConversationFactsReader | null = null
export function setHarnessConversationFacts(value: ConversationFactsReader | null): void { conversationFacts = value }
export function getHarnessConversationFacts(): ConversationFactsReader | null { return conversationFacts }

/** When nothing ran on this computer: it slept, or the app was closed. */
let gaps: () => readonly Gap[] = () => []
export function setHarnessGaps(value: () => readonly Gap[]): void { gaps = value }
export const getHarnessGaps = (): readonly Gap[] => gaps()

/**
 * The missions where Intents are defined, as reading one needs them: whether their agent is at work, and telling it
 * something in a turn of its own. Null in tests and until the server has started: nobody is told anything then.
 */
export interface DefiningHost {
  busy: (conversationId: string) => boolean
  /** Its agent can be told something: it is neither archived nor of another computer. */
  takesMessages: (conversationId: string) => boolean
  /** Has its agent told something, as soon as it is free. False: it could not be, or was told already. */
  tell: (conversationId: string, text: string, key: string) => Promise<boolean>
  /** It was told, and has not begun with it. */
  isWaiting: (conversationId: string, key: string) => boolean
  /** The person wrote in it since then. */
  wroteSince: (conversationId: string, ms: number) => boolean
}
let defining: DefiningHost | null = null
export function setDefiningHost(value: DefiningHost | null): void { defining = value }
export function getDefiningHost(): DefiningHost | null { return defining }
