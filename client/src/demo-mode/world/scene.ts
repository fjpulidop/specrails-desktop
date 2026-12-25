/**
 * A scene: a real screen of the app with the project, missions and Specs it needs, and what the
 * agent, the fresh reader and the repository do in it. The app itself is never staged: the scene
 * only gives the answers the server would.
 */
import type { LocalTicket } from '../../types'
import type { ReaderFinding, SpecRecord } from '../../../../server/modules/specs/domain/spec-record'
import type { SpecChain } from '../../../../server/modules/specs/domain/spec-chain'
import type { UiMode } from '../../lib/ui-mode-storage'
import type { RailLogLine } from '../../features/specs/lib/spec-record'
import type { AgentConversation, AgentMessage } from '../../features/missions/lib/agent-api'
import type { DesktopProject } from '../../hooks/useDesktop'
import type { ToolStep, TurnStage } from './mission-world'
import type { SpendingSeed } from './spending-world'
import type { SessionScript } from './agent-session'
import type { JiraSeed } from './jira-world'
import type { CloudSeed } from './cloud-world'

/** One step of a build: what the agent does, and what it leaves proven. */
interface BuildStep {
  content: string
  /** What the agent says before the step. */
  says?: string
  /**
   * What it has asked the person, and needs to know by now. `decided`: how it writes it down ({answer}: their words), and why; `heard`:
   * what it says then. `unsaid`: what it takes when it gets here without an answer, why, and how it tells it.
   */
  asked?: { decided: string; reason: string; heard: string; unsaid: { answer: string; reason: string; says: string } }
  tools: ToolStep[]
  /** Criteria whose proof is registered when the step ends. */
  proofs?: Array<{ criterionId: string; kind: 'test' | 'evidence' | 'note'; command?: { command: string; args: string[] }; note?: string; /** Of which repository, by name: the main one when not said. */ repository?: string }>
}

export interface BuildScript {
  steps: BuildStep[]
  checks: Array<{ command: string; repository: string }>
  review: { summary: string; reviewer: string }
  /** What the agent says when it is ready: to the person (live), or to nobody (on a rail). */
  ready: { live: string; alone: string }
  branch: string
  prUrl: string
  /** The number of its pull request in each other repository, by name. */
  pulls?: Record<string, number>
  /** What the agent does when the person asks for a change once it is delivered: it waits to go out again. */
  correction?: AfterDelivery & { /** What the Spec says of it from then on, and the test that proves it. */ asks: { text: string; shown: string; test: { command: string; args: string[] } } }
  /** `main` moves and its pull request stops merging, once it has gone out this many times; and how its agent puts it right. */
  conflict?: AfterDelivery & { deliveries: number }
}
/** Work on a Spec that was already delivered. */
export interface AfterDelivery { says: string; tools: ToolStep[]; ready: string }

/** A build that happened before the scene opens: what it used, and how its pull request's checks stand. */
export interface PastBuild {
  minutes: number
  spentUsd: number
  log: RailLogLine[]
  checks?: 'passing'
  /** Its content is verified, though it has not gone out. */
  verified?: true
  /** The steps its agent had done. */
  done?: number
  /** Its agent goes on with it: it has been at it all that time. */
  atIt?: true
}

/** What the visitor wrote, and where: a scene may answer it with more than words. */
export interface SceneTurn {
  conversation: AgentConversation
  text: string
  stage: TurnStage
  /** The agent writes an Intent down in this mission: its panel opens beside the conversation. It goes on once the Intent is read. */
  define: (record: SpecRecord) => Promise<void>
}

export interface Scene {
  id: string
  mode: UiMode
  /** The page of the app the scene opens on, when it is not the first one. */
  route?: string
  /** The mission shown when the scene opens. */
  opens?: string
  missions: Array<{ conversation: AgentConversation; messages: AgentMessage[] }>
  records: SpecRecord[]
  tickets: LocalTicket[]
  /** What the fresh reader finds in this content, and how the agent settles it before the person has to look. */
  reader: (record: SpecRecord) => ReaderFinding[]
  settles?: (record: SpecRecord, now: string) => SpecRecord
  builds: Record<number, BuildScript>
  past?: Record<number, PastBuild>
  chains?: SpecChain[]
  /** The projects of the app, when there is more than the demo's one, and the project of each card outside it. */
  projects?: DesktopProject[]
  homes?: Record<number, string>
  /** Repositories (owner/name) already on this computer, and where. */
  onDisk?: Record<string, string>
  spending?: SpendingSeed
  /** The Jira site its projects can be connected to. */
  jira?: JiraSeed
  /** A coding agent outside the app that works through its MCP server. */
  session?: SessionScript
  /** The page shows a phone beside the app, paired with it. */
  phone?: boolean
  /** The person has other computers, in step with this one. Without it, the cloud is switched off. */
  cloud?: CloudSeed
  /** Given when the scene opens: how an Intent is written down outside the visitor's own turns. */
  defines?: (define: SceneTurn['define']) => void
  language?: string
  /** What the scripted agent answers to whatever the visitor writes. */
  reply: string | ((turn: SceneTurn) => Promise<void>)
}

/** The scene, opened on one of its missions instead of its own first screen. */
export const openedOn = (scene: Scene, mission: string | null): Scene =>
  scene.missions.some(({ conversation }) => conversation.id === mission) ? { ...scene, mode: 'agent', opens: mission! } : scene
