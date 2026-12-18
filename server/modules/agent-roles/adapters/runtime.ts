/**
 * The composition's view of a conversation's helpers: reads the mission
 * selection, the stored override, the project setting and the app routing
 * through injected readers and resolves them (no registry or database import).
 */
import type { AgentRolesSetting, MissionRoleRouting, RoleRouting } from '../../../shared/agent-role-settings'
import { resolveAgentRoles, type ResolvedAgentRoles, type SessionRoleSupport } from '../domain'

export interface RoleConversation {
  provider: string
  model: string | null
  reasoning_effort: string | null
  pinned_project_id: string | null
  roleRouting?: MissionRoleRouting
}

export interface RoleProvider {
  sessionRoles?: SessionRoleSupport
  modelCatalog(): readonly { value: string }[]
}

export interface SessionRoleResolverDeps {
  conversation(conversationId: string): RoleConversation | null | undefined
  /** The provider adapter; throws or returns null for an unknown provider. */
  provider(providerId: string): RoleProvider | null
  routing(): RoleRouting
  projectRoles(projectId: string): AgentRolesSetting | null
}

export interface ConversationRoles {
  resolved: ResolvedAgentRoles
  override: MissionRoleRouting | null
  support: SessionRoleSupport | null
}

export function createSessionRoleResolver(deps: SessionRoleResolverDeps): (conversationId: string) => ConversationRoles | null {
  return (conversationId) => {
    const conversation = deps.conversation(conversationId)
    if (!conversation) return null
    let provider: RoleProvider | null = null
    try { provider = deps.provider(conversation.provider) } catch { provider = null }
    const support = provider?.sessionRoles ?? null
    let project: AgentRolesSetting | null = null
    try { project = conversation.pinned_project_id ? deps.projectRoles(conversation.pinned_project_id) : null } catch { project = null }
    const override = conversation.roleRouting ?? null
    const resolved = resolveAgentRoles({
      mission: { provider: conversation.provider, model: conversation.model, effort: conversation.reasoning_effort },
      support,
      catalog: provider ? provider.modelCatalog().map((entry) => entry.value) : [],
      routing: deps.routing(),
      project,
      override,
    })
    return { resolved, override, support }
  }
}
