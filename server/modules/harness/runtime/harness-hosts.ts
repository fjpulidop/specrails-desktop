/**
 * What the harness reads of the app it runs in, which sets it as it starts: the harness never imports the server's entry
 * point. In tests, and until then, there is none of it.
 */
import type { Gap } from '../../power/awake'
import type { AgentSessionHost } from './agent-run'
import type { ConversationFactsReader } from './rail-view'

/** The agent session host the harness runs its own agents through (the reviewer). */
let host: AgentSessionHost | null = null
export function setHarnessSessionHost(value: AgentSessionHost | null): void { host = value }
export function getHarnessSessionHost(): AgentSessionHost | null { return host }

/** What a conversation has worked and spent, as the rail supervisor reads it. Without it, whoever shows a Spec does not say what it used. */
let conversationFacts: ConversationFactsReader | null = null
export function setHarnessConversationFacts(value: ConversationFactsReader | null): void { conversationFacts = value }
export function getHarnessConversationFacts(): ConversationFactsReader | null { return conversationFacts }

/** When nothing ran on this computer: it slept, or the app was closed. */
let gaps: () => readonly Gap[] = () => []
export function setHarnessGaps(value: () => readonly Gap[]): void { gaps = value }
export const getHarnessGaps = (): readonly Gap[] => gaps()

/**
 * The missions where Intents are defined, as reading one needs them: whether their agent is at work, and telling it
 * something in a turn of its own. Without it nobody is told anything.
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
