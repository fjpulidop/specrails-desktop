// Public API of session helper roles (Desktop-owned helper agents per session).
export {
  AGENT_ROLES,
  AGENT_ROLE_IDS,
  DECISIONS_PATH,
  SCRIBE_AGENT_NAME,
  SPEC_SYNC_PATH,
  decisionsDocument,
  handoffTemplate,
  renderRoleFiles,
  resolveAgentRoles,
  type AgentRoleId,
  type AgentRoleSpec,
  type MissionSelection,
  type ResolvedAgentRole,
  type ResolvedAgentRoles,
  type RoleFile,
  type RoleSource,
  type SessionRoleSupport,
} from './domain'
export { materializeSessionRoles, type MaterializeInput } from './adapters/materialize'
export { createAgentRolesRouter, type AgentRolesRouterDeps } from './adapters/http'
export { createSessionRoleResolver, type ConversationRoles, type RoleConversation, type RoleProvider, type SessionRoleResolverDeps } from './adapters/runtime'
