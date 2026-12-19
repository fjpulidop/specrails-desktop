import type { AgentChatManager } from './agent-chat-manager'

// ─── Agent-chat manager registry ──────────────────────────────────────────────
//
// The AgentChatManager instance is a non-exported local of index.ts's startup;
// code that must reach it without importing index.ts (circular) reads it here.
// It stays null in tests and when agent chat is disabled; callers use
// `getAgentChatManager()?.…` (null-safe).

let _manager: AgentChatManager | null = null

export function setAgentChatManager(m: AgentChatManager | null): void {
  _manager = m
}

export function getAgentChatManager(): AgentChatManager | null {
  return _manager
}
