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
let conversationFacts: ConversationFactsReader | null = null
export function setHarnessConversationFacts(value: ConversationFactsReader | null): void { conversationFacts = value }
export function getHarnessConversationFacts(): ConversationFactsReader | null { return conversationFacts }

/**
 * The missions where Intents are defined, as reading one needs them: whether their agent is at work, and telling it
 * something in a turn of its own. Null in tests and until the server has started: nobody is told anything then.
 */
/** Where a press of the person came from, when it was not this window, and the language they see. */
export interface AskedFrom { surface?: 'mcp'; byOrder?: string; language?: string }
export interface DefiningHost {
  busy: (conversationId: string) => boolean
  /** Its agent can be told something: it is neither archived nor of another computer. */
  takesMessages: (conversationId: string) => boolean
  /** Has its agent told something, as soon as it is free. False: it could not be, or was told already. */
  tell: (conversationId: string, text: string, key: string) => Promise<boolean>
  /** The person asks its agent for something with a press: it is a message of theirs, which waits behind whatever is there. False: they had just said it. */
  ask: (conversationId: string, text: string, key: string, from: AskedFrom) => boolean
  /** It was told, and has not begun with it. */
  isWaiting: (conversationId: string, key: string) => boolean
  /** It was taken out of its queue before its agent had it. */
  isTakenBack: (conversationId: string, key: string) => boolean
  /** What waits in it for the network is tried now. False: nothing does. */
  goOn: (conversationId: string) => boolean
  /** The person wrote in it since then. */
  wroteSince: (conversationId: string, ms: number) => boolean
}
let defining: DefiningHost | null = null
export function setDefiningHost(value: DefiningHost | null): void { defining = value }
export function getDefiningHost(): DefiningHost | null { return defining }
