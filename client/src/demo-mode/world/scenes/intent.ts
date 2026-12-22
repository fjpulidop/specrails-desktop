/**
 * Scene "From an idea to an Intent": a mission where the agent has written down what the person
 * wants. Its criteria wait for the person's word, and the fresh reader left a question only they
 * can answer. From there the visitor can go all the way: save it, have it built, deliver it.
 */
import { applyReaderPass, newIntent, proposeIntent, setRepositories, type SpecRecord } from '../../../../../server/modules/specs/domain/spec-record'
import type { AgentMessage } from '../../../features/missions/lib/agent-api'
import type { ProjectRepository } from '../../../features/projects/lib/project-repositories'
import { buildWorld } from '../build-world'
import { missionWorld, newMission as mission, type TurnStage } from '../mission-world'
import { DEMO_PROJECT, DEMO_REPOSITORY } from '../project'
import type { BuildScript, Scene, SceneTurn } from '../scene'
import { builtSpec, cardOf, savedSpec } from '../spec-seeds'
import { demoHash, specWorld } from '../spec-world'
import { intentSceneText, type IntentSceneText } from './intent-text'

const MISSION = 'demo-mission-export'
const SPEC = 41

/** The Intent as the agent presented it and the fresh reader read it: criteria waiting for the person, one question open. */
function intentRecord(text: IntentSceneText, now: string): SpecRecord {
  let record = setRepositories(newIntent(SPEC, now, { conversationId: MISSION }), [DEMO_REPOSITORY.id], now)
  record = proposeIntent(record, text.intent, 'agent', now)
  return applyReaderPass(record, [{ about: 'question', text: text.readerQuestion }], demoHash, now)
}

function buildScript({ build, later }: IntentSceneText): BuildScript {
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
    correction: { says: later.correctionSays, ready: later.correctionReady, tools: [
      { tool: 'Edit', input: 'src/lib/customers-csv.ts', ms: 1_200 }, { tool: 'Edit', input: 'src/lib/customers-csv.test.ts' }, { tool: 'Bash', input: 'npx vitest run', output: 'Test Files  38 passed (38)\n     Tests  215 passed (215)', ms: 1_600 },
    ] },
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
    reply: ({ stage }) => answer(stage, text),
  }
}

/** Once it is delivered, what the person asks for is one more change; before that, the agent has nothing else to say. */
async function answer(stage: TurnStage, text: IntentSceneText): Promise<void> {
  if (!await buildWorld.correct(SPEC, stage)) await stage.say(text.anything)
}

/**
 * The same Spec built and ready to go out, with the person there. It is delivered twice (a change is
 * asked for in between) and then meets a conflict with `main`, which its agent resolves.
 */
export function deliverScene(language: string, now = Date.now()): Scene {
  const text = intentSceneText(language), scene = intentScene(language, now), at = new Date(now - 60_000).toISOString(), build = buildScript(text)
  const saved = savedSpec(SPEC, { ...text.intent, constraints: [...text.intent.constraints] }, new Date(now - 40 * 60_000).toISOString(), MISSION)
  const record = builtSpec(saved, { mode: 'live', review: build.review.summary, proofs: build.steps.flatMap(step => step.proofs ?? []) }, MISSION, at)
  const conflict = { deliveries: 2, says: text.later.conflictSays, ready: text.later.conflictReady, tools: [
    { tool: 'Bash', input: 'git merge origin/main', output: 'CONFLICT (content): Merge conflict in src/pages/Customers.tsx', ms: 1_200 }, { tool: 'Edit', input: 'src/pages/Customers.tsx', ms: 1_300 },
    { tool: 'Bash', input: 'npx vitest run', output: 'Test Files  39 passed (39)\n     Tests  221 passed (221)', ms: 1_600 },
  ] }
  const [{ conversation, messages }, ...others] = scene.missions
  return {
    ...scene, id: 'deliver', records: [record], tickets: [cardOf(record)], builds: { [SPEC]: { ...build, conflict } }, past: { [SPEC]: { minutes: 23, spentUsd: 1.31, log: [], verified: true } },
    missions: [{ conversation, messages: [messages[0]!, { ...messages[1]!, id: 'demo-ready', content: build.ready.live, created_at: at }] }, ...others],
  }
}

/** The same mission before anything was said in it: whatever the person writes first, the agent looks at the code and writes the Intent down. */
export function ideaScene(language: string, now = Date.now()): Scene {
  const text = intentSceneText(language), scene = intentScene(language, now)
  const [{ conversation }, ...others] = scene.missions
  async function reply({ stage, define }: SceneTurn): Promise<void> {
    if (specWorld.get(SPEC)) return answer(stage, text)
    await stage.tool({ tool: 'Read', input: 'src/pages/Customers.tsx' })
    await stage.tool({ tool: 'Grep', input: 'useCustomerFilters', output: 'src/pages/Customers.tsx\nsrc/hooks/useCustomerFilters.ts' })
    define(intentRecord(text, new Date().toISOString()))
    missionWorld.name(MISSION, text.title)
    await stage.say(text.reply)
  }
  // Its project has a second repository the work does not touch: the Intent says which of them changes.
  const repository = (id: string, name: string, isPrimary: boolean): ProjectRepository => ({ id, projectId: DEMO_PROJECT.id, name, path: `/Users/demo/code/${name}`, isPrimary, kind: 'git', integrationBranch: null, pushAfterLocalMerge: false, addedAt: DEMO_PROJECT.added_at, available: true })
  const project = { ...DEMO_PROJECT, repositories: [repository(DEMO_REPOSITORY.id, DEMO_REPOSITORY.name, true), repository('repo-reports', 'reports-api', false)], primaryRepositoryId: DEMO_REPOSITORY.id }
  return { ...scene, id: 'idea', projects: [project], missions: [{ conversation: { ...conversation, title: null }, messages: [] }, ...others], records: [], tickets: [], reply }
}

/** A whole morning: the idea, and the phone the person takes with them while it is built. */
export const dayScene = (language: string, now = Date.now()): Scene => {
  const scene = ideaScene(language, now)
  return { ...scene, id: 'day', phone: true, spending: { projects: [{ id: DEMO_PROJECT.id, name: DEMO_PROJECT.name, weight: 0.4, specs: [{ id: SPEC, title: intentSceneText(language).title }], missions: intentSceneText(language).others }] } }
}
