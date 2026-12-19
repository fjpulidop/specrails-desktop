// ─── In-app agent: live or alone ──────────────────────────────────────────────
//
// The embedded MCP server (server/mcp/mcp-tiers.ts) governs EXTERNAL clients with
// independent opt-in switches (write / ai-spawn / destructive). The in-app agent
// instead runs every turn in one of two modes, decided by the server:
//
//   live   the person is present (no Spec, defining an Intent, building live,
//          a stopped build): read, write and ai-spawn run; a destructive action
//          on Specrails runs only after the person's yes in the conversation
//          (server/mcp/v2/core/registry.ts, a confirmation bound to the conversation).
//   alone  a build turn of a Spec built alone on a rail (the rail supervisor
//          pushes turns): read, write and ai-spawn run; destructive actions on
//          Specrails are not available.
//
// The server mints an ephemeral capability for each in-app turn, binding the
// mode + conversation + pinned project. The bridge presents only that
// unguessable capability; the MCP registry derives all authority from the
// server-side binding. The legacy context headers below remain exported only so
// regression tests can prove that spoofing them grants no authority.

export type AgentTurnMode = 'live' | 'alone'

export function isAgentTurnMode(value: unknown): value is AgentTurnMode {
  return value === 'live' || value === 'alone'
}

/** @deprecated Untrusted legacy header retained for negative tests: it grants nothing. */
export const AGENT_TIER_HEADER = 'x-specrails-agent-tier'

/** @deprecated Untrusted legacy env var; the bridge deliberately ignores it. */
export const AGENT_TIER_ENV = 'SPECRAILS_AGENT_TIER'

/** @deprecated Untrusted legacy header retained for compatibility/negative tests. */
export const AGENT_PROJECT_HEADER = 'x-specrails-active-project'

/** @deprecated Untrusted legacy header retained for compatibility/negative tests. */
export const AGENT_CONVERSATION_HEADER = 'x-specrails-agent-conversation'

/** Bearer-like proof that an MCP request belongs to a live in-app agent turn. */
export const AGENT_CAPABILITY_HEADER = 'x-specrails-agent-capability'

/** 0600 file path read by the bridge; the secret itself never appears in argv. */
export const AGENT_CAPABILITY_FILE_ENV = 'SPECRAILS_AGENT_CAPABILITY_FILE'
