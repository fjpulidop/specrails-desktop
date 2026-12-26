/**
 * Scene "Projects": a mission without a project, where the agent has found the repositories an idea
 * needs and proposes the workspace. Approved, the project appears with one repository that was
 * already on the computer, one cloned and one new, and the mission goes on to its Intent.
 */
import { defineIntent } from '../../../../../server/modules/specs/domain/intent-card'
import { newIntent, setRepositories, type SpecRecord } from '../../../../../server/modules/specs/domain/spec-record'
import type { DesktopProject } from '../../../hooks/useDesktop'
import type { AgentMessage } from '../../../features/missions/lib/agent-api'
import { newMission } from '../mission-world'
import { DEMO_PROJECT } from '../project'
import { projectWorld } from '../project-world'
import type { BuildScript, Scene, SceneTurn } from '../scene'
import { cardOf, savedSpec } from '../spec-seeds'
import { specWorld } from '../spec-world'
import { cardIntent, type Card } from './cards-text'
import { projectsSceneText, type ProjectsSceneText } from './projects-text'

export const WORKSPACE_MISSION = 'demo-mission-workspace'
const SPEC = 1
export const DOCS: DesktopProject = { ...DEMO_PROJECT, id: 'demo-project-002', slug: 'help-center', name: 'help-center', path: '/Users/demo/code/help-center', db_path: '/Users/demo/.specrails/projects/help-center/jobs.sqlite' }

/** The card the agent writes: which repositories, and why each. */
const plan = (text: ProjectsSceneText): string => '```workspace-plan\n' + JSON.stringify({
  project: { mode: 'create', name: text.project },
  repositories: [
    { url: 'https://github.com/example/orders-api', why: text.why.orders },
    { url: 'https://github.com/example/shop-web', why: text.why.web },
    { new: true, name: 'delivery-map', why: text.why.map },
  ],
  reason: text.reason,
}) + '\n```'

function buildScript({ steps, says, review, readyLive, readyAlone }: ProjectsSceneText): BuildScript {
  const test = (file: string) => ({ command: 'npx', args: ['vitest', 'run', file] })
  return {
    steps: [
      { content: steps.data, says: says.data, tools: [{ tool: 'Read', input: 'orders-api/src/orders/position.ts' }, { tool: 'Edit', input: 'orders-api/src/routes/orders.ts', ms: 1_200 }, { tool: 'Write', input: 'orders-api/src/routes/orders.position.test.ts', ms: 1_000 }],
        proofs: [{ criterionId: 'C3', kind: 'test', command: test('src/routes/orders.position.test.ts'), repository: 'orders-api' }] },
      { content: steps.page, says: says.page, tools: [{ tool: 'Write', input: 'delivery-map/src/map.ts', ms: 1_300 }, { tool: 'Write', input: 'delivery-map/src/map.test.ts', ms: 1_000 }],
        proofs: [{ criterionId: 'C2', kind: 'test', command: test('src/map.test.ts'), repository: 'delivery-map' }] },
      { content: steps.link, says: says.link, tools: [{ tool: 'Edit', input: 'shop-web/src/pages/Order.tsx', ms: 1_100 }, { tool: 'Write', input: 'shop-web/src/pages/Order.follow.test.tsx', ms: 1_000 }],
        proofs: [{ criterionId: 'C1', kind: 'test', command: test('src/pages/Order.follow.test.tsx'), repository: 'shop-web' }] },
      { content: steps.check, tools: [{ tool: 'Bash', input: 'npm test', output: 'Tests  187 passed (187)', ms: 1_600 }] },
    ],
    checks: ['orders-api', 'shop-web', 'delivery-map'].map(repository => ({ command: 'npm test', repository })),
    review: { summary: review, reviewer: 'claude' },
    ready: { live: readyLive, alone: readyAlone },
    branch: `spec/${SPEC}-follow-deliveries`,
    prUrl: 'https://github.com/example/orders-api/pull/212',
    pulls: { 'shop-web': 88, 'delivery-map': 1 },
  }
}

export function projectsScene(language: string, now = Date.now()): Scene {
  const text = projectsSceneText(language)
  const ago = (minutes: number): string => new Date(now - minutes * 60_000).toISOString()
  const row = (id: string, role: AgentMessage['role'], content: string, minutes: number): AgentMessage => ({ id, conversation_id: WORKSPACE_MISSION, role, content, ...(role === 'user' ? { delivery_status: 'delivered' as const } : {}), created_at: ago(minutes) })
  const saved = (first: number, about: Card[], titles: string[], minutes: number): SpecRecord[] => titles.map((title, index) => savedSpec(first + index, cardIntent(language, about[index]!, title), ago(minutes + 60 * index)))
  const app = saved(41, ['export', 'dates', 'invoice'], text.cards.app, 120), docs = saved(11, ['firstSteps', 'search'], text.cards.docs, 180)
  const cards = [...app, ...docs]

  /** The missions where the agent has proposed a workspace. */
  const proposed = new Set([WORKSPACE_MISSION])
  /** The project exists and the mission is in it: the agent looks at it and writes the Intent. */
  async function intentFor({ conversation, stage, define }: SceneTurn): Promise<void> {
    await stage.tool({ tool: 'Read', input: 'orders-api/src/orders/position.ts' })
    await stage.tool({ tool: 'Grep', input: 'orderStatus', output: 'shop-web/src/pages/Order.tsx\nshop-web/src/lib/orders.ts' })
    const at = new Date().toISOString(), { repositories } = projectWorld.repositories(conversation.pinned_project_id!), { criteria, shown, ...intent } = text.intent
    const place = (name: string, path: string) => ({ repositoryId: repositories.find(item => item.name === name)?.id, path, why: '' })
    await define(defineIntent(setRepositories(newIntent(SPEC, at, { conversationId: conversation.id }), repositories.map(item => item.id), at), {
      ...intent, criteria: criteria.map((criterion, index) => ({ text: criterion, shown: shown[index]! })),
      found: { places: [place('orders-api', 'src/orders/position.ts'), place('shop-web', 'src/pages/Order.tsx')] },
    }, 'agent', at))
    await stage.say(text.ready)
  }
  return {
    id: 'projects',
    mode: 'agent',
    opens: WORKSPACE_MISSION,
    projects: [DEMO_PROJECT, DOCS],
    homes: Object.fromEntries(docs.map(record => [record.id, DOCS.id])),
    onDisk: { 'example/orders-api': '/Users/demo/code/orders-api' },
    missions: [
      { conversation: newMission(WORKSPACE_MISSION, text.title, ago(1), null), messages: [row('demo-opening', 'assistant', text.opening, 5), row('demo-idea', 'user', text.ask, 3), row('demo-plan', 'assistant', `${text.reply}\n\n${plan(text)}`, 1)] },
      { conversation: newMission('demo-mission-app', text.others.app, ago(60 * 5)), messages: [] },
      { conversation: newMission('demo-mission-docs', text.others.docs, ago(60 * 26), DOCS.id), messages: [] },
    ],
    records: cards,
    tickets: cards.map(record => cardOf(record)),
    reader: () => [],
    builds: { [SPEC]: buildScript(text) },
    async reply(turn) {
      const { id, pinned_project_id: project } = turn.conversation
      if (!specWorld.get(SPEC) && proposed.has(id) && project) return intentFor(turn)
      // A mission that the person opens with "Add project" gets a workspace to approve too.
      if (project || proposed.has(id)) return turn.stage.say(text.anything)
      proposed.add(id)
      await turn.stage.say(`${text.example}\n\n${text.reply}\n\n${plan(text)}`)
    },
  }
}
