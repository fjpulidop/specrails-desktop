/**
 * Scene "From an idea to an Intent": a mission where the agent has written down what the person
 * wants. Its criteria wait for the person's word, and the fresh reader left a question only they
 * can answer. From there the visitor can go all the way: save it, have it built, deliver it.
 */
import { applyReaderPass, newIntent, proposeIntent, setRepositories, type SpecRecord } from '../../../../../server/modules/specs/domain/spec-record'
import type { AgentConversation, AgentMessage } from '../../../features/missions/lib/agent-api'
import { DEMO_PROJECT, DEMO_REPOSITORY } from '../project'
import type { BuildScript, Scene } from '../scene'
import { demoHash } from '../spec-world'
import { intentSceneText, type IntentSceneText } from './intent-text'

const MISSION = 'demo-mission-export'
const SPEC = 41

function mission(id: string, title: string, at: string): AgentConversation {
  return { id, title, provider: 'claude', model: null, session_id: null, pinned_project_id: DEMO_PROJECT.id, archivedAt: null, reasoning_effort: null, created_at: at, updated_at: at }
}

/** The Intent as the agent presented it and the fresh reader read it: criteria waiting for the person, one question open. */
function intentRecord(text: IntentSceneText, now: string): SpecRecord {
  let record = setRepositories(newIntent(SPEC, now, { conversationId: MISSION }), [DEMO_REPOSITORY.id], now)
  record = proposeIntent(record, text.intent, 'agent', now)
  return applyReaderPass(record, [{ about: 'question', text: text.readerQuestion }], demoHash, now)
}

function buildScript({ build }: IntentSceneText): BuildScript {
  const test = (file: string) => ({ command: 'npx', args: ['vitest', 'run', file] })
  return {
    steps: [
      { content: build.look, says: build.lookSays, tools: [
        { tool: 'Read', input: 'src/pages/Customers.tsx' },
        { tool: 'Grep', input: 'useCustomerFilters', output: 'src/pages/Customers.tsx\nsrc/hooks/useCustomerFilters.ts' },
        { tool: 'Read', input: 'src/hooks/useCustomerFilters.ts' },
      ] },
      { content: build.button, says: build.buttonSays, tools: [
        { tool: 'Edit', input: 'src/pages/Customers.tsx', ms: 1_300 },
        { tool: 'Write', input: 'src/pages/Customers.export.test.tsx', ms: 1_100 },
      ], proofs: [{ criterionId: 'C1', kind: 'test', command: test('src/pages/Customers.export.test.tsx') }] },
      { content: build.file, says: build.fileSays, tools: [
        { tool: 'Write', input: 'src/lib/customers-csv.ts', ms: 1_300 },
        { tool: 'Write', input: 'src/lib/customers-csv.test.ts', ms: 1_100 },
      ], proofs: [{ criterionId: 'C2', kind: 'test', command: test('src/lib/customers-csv.test.ts') }] },
      { content: build.check, tools: [
        { tool: 'Bash', input: 'npx vitest run', output: 'Test Files  38 passed (38)\n     Tests  214 passed (214)', ms: 1_900 },
      ], proofs: [{ criterionId: 'C3', kind: 'note', note: build.judgementNote }] },
    ],
    checks: [{ command: 'npm run typecheck', repository: DEMO_REPOSITORY.name }, { command: 'npm test', repository: DEMO_REPOSITORY.name }],
    review: { summary: build.reviewSummary, reviewer: 'claude' },
    ready: { live: build.readyLive, alone: build.readyAlone },
    branch: `spec/${SPEC}-export-customers-csv`,
    prUrl: 'https://github.com/example/my-saas-app/pull/128',
  }
}

export function intentScene(language: string, now = Date.now()): Scene {
  const text = intentSceneText(language)
  const ago = (minutes: number): string => new Date(now - minutes * 60_000).toISOString()
  const messages: AgentMessage[] = [
    { id: 'demo-ask', conversation_id: MISSION, role: 'user', content: text.ask, delivery_status: 'delivered', created_at: ago(4) },
    { id: 'demo-reply', conversation_id: MISSION, role: 'assistant', content: text.reply, created_at: ago(2) },
  ]
  return {
    id: 'intent',
    mode: 'agent',
    opens: MISSION,
    missions: [
      { conversation: mission(MISSION, text.title, ago(2)), messages },
      ...text.others.map((title, index) => ({ conversation: mission(`demo-mission-other-${index + 1}`, title, ago(60 * 26 * (index + 1))), messages: [] })),
    ],
    records: [intentRecord(text, ago(2))],
    tickets: [{
      id: SPEC, title: text.intent.title, description: text.intent.problem, status: 'draft', priority: null, labels: [], assignee: null, prerequisites: [], metadata: {},
      repositoryIds: [DEMO_REPOSITORY.id], origin_conversation_id: MISSION, created_at: ago(3), updated_at: ago(2), created_by: 'hub', source: 'hub',
    }],
    // Its question is the only thing it had to ask: once settled, a second look finds nothing more.
    reader: () => [],
    builds: { [SPEC]: buildScript(text) },
    reply: text.anything,
  }
}
