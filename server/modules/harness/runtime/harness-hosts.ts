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
