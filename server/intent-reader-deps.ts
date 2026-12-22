// Who reads an Intent: the model of the mission that defines it, else the project's own provider.
// Shared by the routes of a Spec and those of a chain.

import type { SpecRecord } from './modules/specs/domain/spec-record'
import type { ReaderDeps } from './modules/harness/runtime/intent-service'
import { runPureModel } from './modules/harness/runtime/pure-model'
import { getAgentConversation } from './modules/agents/runtime/agent-store'
import { PROVIDER_DEFAULT_MODEL } from './modules/specs/runtime/spec-models'

export function intentReaderDeps(desktopDb: Parameters<typeof getAgentConversation>[0], project: { id: string; slug: string; path: string; provider?: string }, record: SpecRecord): ReaderDeps {
  const conversation = record.conversationId ? getAgentConversation(desktopDb, record.conversationId) : undefined
  const provider = conversation?.provider ?? project.provider ?? 'claude'
  return { runModel: runPureModel, projectId: project.id, project: { slug: project.slug, path: project.path }, provider, model: conversation?.model ?? PROVIDER_DEFAULT_MODEL[provider] ?? 'sonnet' }
}
