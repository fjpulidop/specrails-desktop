/**
 * The checkout a mission works in: the one of the Spec its conversation is building. A mission that builds
 * nothing (it is defining an Intent, or only talking) has none, and what it runs runs in the project's own
 * repositories.
 */
import fs from 'node:fs'
import { projectHomeDir } from '../../../install-config-path'
import { resolveProjectTicketsPath } from '../../../workspace-resolution'
import { buildOfConversation } from '../../specs/runtime/spec-records'
import { buildFlowId } from '../../harness/runtime/build-turns'
import { readSpecWorkspace } from '../../harness/runtime/spec-workspace'

export interface MissionCheckout {
  /** The Spec whose build this is. */
  specId: number
  /** The id the build's turns carry, and with them the processes started in its checkout. */
  flowId: string
  /** Where the agent works: the checkout of the Spec's first repository. */
  path: string
  /** That repository's membership id in the project. */
  repositoryId: string
  /** False while the Spec is stopped: its builder still answers there, and changes nothing until the build starts again. */
  working: boolean
}

/** Null without a conversation, without a Spec being built in it, or once its checkout is gone from disk. */
export function missionCheckout(project: { slug: string; path: string }, conversationId: string | null | undefined): MissionCheckout | null {
  if (!conversationId) return null
  try {
    const projectHome = projectHomeDir(project.slug)
    const record = buildOfConversation({ projectHome, ticketStorePath: resolveProjectTicketsPath(project) }, conversationId)
    const first = record ? readSpecWorkspace(projectHome, record.id)?.repositories[0] : undefined
    if (!record || !first || !fs.existsSync(first.path)) return null
    return { specId: record.id, flowId: buildFlowId(record), path: first.path, repositoryId: first.id, working: record.state !== 'stopped' }
  } catch {
    return null
  }
}
