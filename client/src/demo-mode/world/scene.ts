/**
 * A scene: a real screen of the app with the project, missions and Specs it needs, and what the
 * agent, the fresh reader and the repository do in it. The app itself is never staged: the scene
 * only gives the answers the server would.
 */
import type { LocalTicket } from '../../types'
import type { ReaderFinding, SpecRecord } from '../../../../server/modules/specs/domain/spec-record'
import type { UiMode } from '../../lib/ui-mode-storage'
import type { AgentConversation, AgentMessage } from '../../features/missions/lib/agent-api'
import type { ToolStep } from './mission-world'

/** One step of a build: what the agent does, and what it leaves proven. */
interface BuildStep {
  content: string
  /** What the agent says before the step. */
  says?: string
  tools: ToolStep[]
  /** Criteria whose proof is registered when the step ends. */
  proofs?: Array<{ criterionId: string; kind: 'test' | 'evidence' | 'note'; command?: { command: string; args: string[] }; note?: string }>
}

export interface BuildScript {
  steps: BuildStep[]
  checks: Array<{ command: string; repository: string }>
  review: { summary: string; reviewer: string }
  /** What the agent says when it is ready: to the person (live), or to nobody (on a rail). */
  ready: { live: string; alone: string }
  branch: string
  prUrl: string
}

export interface Scene {
  id: string
  mode: UiMode
  /** The mission shown when the scene opens. */
  opens?: string
  missions: Array<{ conversation: AgentConversation; messages: AgentMessage[] }>
  records: SpecRecord[]
  tickets: LocalTicket[]
  /** What the fresh reader finds in this content. */
  reader: (record: SpecRecord) => ReaderFinding[]
  builds: Record<number, BuildScript>
  /** What the scripted agent answers to whatever the visitor writes. */
  reply: string
}
