/**
 * Scene "Cloud": the board of the Rails scene on one of the two computers of a person, who has their phone let in too. On the other
 * computer an agent builds a Spec by itself, and another one, building with the person, has stopped to ask them something. From here
 * both are followed, answered and taken up, and what is launched is built on the computer that the person says. Nothing else asks
 * for them: the Spec that is stopped on that board is not in this one.
 */
import { startBuilding } from '../../../../../server/modules/specs/domain/spec-record'
import { LIVE_START_TEXT } from '../../../../../server/modules/harness/domain/instructions'
import { RAIL_TEXTS } from '../../../../../server/modules/harness/domain/supervisor'
import type { AgentMessage } from '../../../features/missions/lib/agent-api'
import { buildWorld, planOf } from '../build-world'
import { specItem } from '../computers'
import { asking, automaticRow, newMission, planNote } from '../mission-world'
import { DEMO_PROJECT, DEMO_REPOSITORY } from '../project'
import type { BuildScript, Scene, SceneTurn } from '../scene'
import { cardOf, savedSpec } from '../spec-seeds'
import { specWorld } from '../spec-world'
import { spentOn } from '../spending-world'
import { cardIntent } from './cards-text'
import { cloudSceneText } from './cloud-text'
import { companionSceneText } from './companion-text'
import { mcpSceneText } from './mcp-text'
import { DOCS } from './projects'
import { projectsSceneText } from './projects-text'
import { railsScene, script } from './rails'
import { railsSceneText } from './rails-text'

const INVOICE = 47, STOPPED = 48, AGAIN = 55, RETURNS = 56
/** How many minutes ago this computer was left with the board like that: what the other one builds is newer, so it comes first. */
const LEFT = 15
/** The computers and the phone, this one first. */
const OFFICE = 'office', LAPTOP = 'laptop', PHONE = 'phone'
const PROFILE = 'shop'
/** What the cards of the documentation are about, in the order of their titles. */
const DOCUMENTS = ['firstSteps', 'search'] as const
const missionOf = (id: number): string => `demo-mission-${id}`
/** Where the Spec that is built alone was defined: left alone, a Spec gets a mission of its own. */
const DEFINED = `${missionOf(AGAIN)}-defined`

type Step = BuildScript['steps'][number]
/** A step as its agent takes it: it reads, writes, and runs the test that it wrote last. `proves`: the criterion that is shown by it. */
function step({ name, says }: { name: string; says: string }, files: { reads: string[]; writes: string[] }, proves?: string): Step {
  const test = files.writes[files.writes.length - 1]!
  return {
    content: name, says,
    tools: [
      ...files.reads.map(input => ({ tool: 'Read', input, ms: 600 })), ...files.writes.map(input => ({ tool: input.includes('.test.') ? 'Write' : 'Edit', input, ms: 1_000 })),
      { tool: 'Bash', input: `npx vitest run ${test}`, output: 'Test Files  1 passed (1)\n     Tests  6 passed (6)', ms: 1_200 },
    ],
    ...(proves ? { proofs: [{ criterionId: proves, kind: 'test', command: { command: 'npx', args: ['vitest', 'run', test] } }] } : {}),
  }
}

export function cloudScene(language: string, now = Date.now()): Scene {
  const text = cloudSceneText(language), rails = railsSceneText(language), companion = companionSceneText(language), { again } = mcpSceneText(language), { returns } = text
  const ago = (minutes: number): string => new Date(now - minutes * 60_000).toISOString()
  const accepted = (criteria: string[]) => criteria.map(criterion => ({ text: criterion }))

  const usual = script(AGAIN, again, rails), check = usual.steps[usual.steps.length - 1]!, [fill, button] = again.steps
  const alone: BuildScript = {
    ...usual,
    steps: [
      step(fill!, { reads: ['src/cart/cart.ts'], writes: ['src/orders/order-again.ts', 'src/orders/order-again.test.ts'] }),
      step(text.unsold, { reads: ['src/catalogue/product.ts', 'src/orders/order-line.ts'], writes: ['src/orders/order-again.ts', 'src/orders/order-again.unsold.test.ts'] }),
      step(button!, { reads: ['src/pages/OrderList.tsx', 'src/pages/Order.tsx'], writes: ['src/orders/OrderAgainButton.tsx', 'src/orders/OrderAgainButton.test.tsx', 'src/pages/OrderList.tsx', 'src/pages/Order.tsx', 'src/pages/OrderList.test.tsx'] }, 'C1'),
      step(text.told, { reads: ['src/pages/Cart.tsx'], writes: ['src/cart/left-out.ts', 'src/cart/left-out.test.ts', 'src/pages/Cart.tsx', 'src/pages/Cart.test.tsx'] }, 'C2'),
      { ...check, tools: [{ tool: 'Bash', input: 'npm run typecheck', ms: 1_200 }, ...check.tools] },
    ],
  }
  const { question, options, decided, reason, heard, unsaid } = returns, [store, form, follow] = returns.steps
  const withPerson: BuildScript = {
    ...usual,
    steps: [
      step(store!, { reads: ['src/orders/order.ts'], writes: ['src/returns/return.ts', 'src/returns/return.test.ts'] }),
      { ...step(form!, { reads: ['src/pages/Order.tsx'], writes: ['src/returns/ReturnForm.tsx', 'src/returns/ReturnForm.test.tsx'] }, 'C1'), asked: { decided, reason, heard, unsaid: { answer: options[0], ...unsaid } } },
      step(follow!, { reads: ['src/orders/OrderStatus.tsx'], writes: ['src/orders/OrderStatus.tsx', 'src/orders/OrderStatus.test.tsx'] }, 'C2'),
      check,
    ],
    review: { summary: returns.review, reviewer: 'claude' },
    branch: 'spec/56-return-products', prUrl: usual.prUrl.replace(/\d+$/, '138'),
  }

  const there = [
    startBuilding(savedSpec(AGAIN, { title: again.title, problem: again.problem, outcome: again.outcome, criteria: accepted(again.criteria), openQuestions: [{ question: companion.price, answer: text.price }] }, ago(16), DEFINED), 'alone', ago(14), missionOf(AGAIN)),
    startBuilding(savedSpec(RETURNS, { title: returns.title, problem: returns.problem, outcome: returns.outcome, criteria: accepted(returns.criteria) }, ago(25), missionOf(RETURNS)), 'live', ago(23), missionOf(RETURNS)),
  ]
  const board = railsScene(language, now - LEFT * 60_000), here = board.records.filter(({ id }) => id !== STOPPED)
  const records = [...there, ...here], docs = projectsSceneText(language).cards.docs.map((title, index) => savedSpec(11 + index, cardIntent(language, DOCUMENTS[index]!, title), ago(60 * (index + 3))))

  /** A mission begun on the other computer: its messages, the first one first, and how long ago each was written. */
  function begunThere(conversation: string, title: string, lines: Array<[minutes: number, line: Pick<AgentMessage, 'role' | 'content'> & Partial<AgentMessage>]>): Scene['missions'][number] {
    const last = lines[lines.length - 1]![0]
    return {
      conversation: { ...newMission(conversation, title, ago(last)), elsewhere: { computerId: LAPTOP, name: '' } },
      messages: lines.map(([minutes, line], index) => ({ id: `${conversation}-${index + 1}`, conversation_id: conversation, created_at: ago(minutes), ...(line.role === 'user' ? { delivery_status: 'delivered' as const } : {}), ...line })),
    }
  }
  const missions = [
    begunThere(missionOf(RETURNS), returns.title, [
      [52, { role: 'user', content: returns.asked }],
      [50, { role: 'assistant', content: returns.written }],
      [23, automaticRow(`spec-live-start:${RETURNS}`, LIVE_START_TEXT)],
      [10, { role: 'system', content: JSON.stringify(planNote(planOf(withPerson, 1), ago(10))) }],
      [9, { role: 'assistant', content: `${store!.says}\n\n${asking(question, options)}` }],
    ]),
    begunThere(DEFINED, companion.asked, [
      [31, { role: 'user', content: companion.asked }],
      [30, { role: 'assistant', content: companion.question }],
      // On the way here, from the phone.
      [18, { role: 'user', content: text.price, by_order: PHONE }],
      [17, { role: 'assistant', content: companion.understood }],
    ]),
    begunThere(missionOf(AGAIN), again.title, [
      [14, automaticRow(`rail:atlas:${AGAIN}:start`, RAIL_TEXTS.start)],
      [14, { role: 'system', content: JSON.stringify(planNote(planOf(alone, 0), ago(14))) }],
      [12, { role: 'assistant', content: fill!.says }],
    ]),
  ]

  async function reply({ conversation, text: said, stage }: SceneTurn): Promise<void> {
    const built = specWorld.ofConversation(conversation.id)
    if (built?.state !== 'stopped') return stage.say(text.anything)
    // What its agent had asked is still theirs to answer: it is written down, for when the Spec is started again.
    await buildWorld.hear(built.id, said, stage)
    await stage.say(text.stopped)
  }

  const past: NonNullable<Scene['past']> = {
    [INVOICE]: board.past![INVOICE]!,
    [AGAIN]: { minutes: 14, spentUsd: 0.98, log: [{ at: ago(14), code: 'started' }], done: 1, atIt: true },
    [RETURNS]: { minutes: 14, spentUsd: 0.98, log: [], done: 1 },
  }

  return {
    ...board,
    id: 'cloud',
    phone: true,
    projects: [DEMO_PROJECT, DOCS],
    homes: Object.fromEntries(docs.map(({ id }) => [id, DOCS.id])),
    missions: [...missions, ...board.missions.filter(({ conversation }) => conversation.id !== missionOf(STOPPED))],
    records: [...records, ...docs],
    tickets: [...records, ...docs].map(record => cardOf(record)),
    builds: { ...board.builds, [AGAIN]: alone, [RETURNS]: withPerson },
    past,
    spending: { projects: [
      { id: DEMO_PROJECT.id, name: DEMO_PROJECT.name, weight: 0.62, specs: spentOn(here, past), missions: companion.talks, elsewhere: { [LAPTOP]: { weight: 0.36, specs: spentOn(there, past), missions: companion.talks } } },
      { id: DOCS.id, name: DOCS.name, weight: 0.12, specs: spentOn(docs), missions: [] },
    ] },
    cloud: {
      account: 'ana-vega',
      computers: [
        { id: OFFICE, name: text.office, platform: 'darwin' },
        { id: LAPTOP, name: text.laptop, platform: 'darwin', letters: 'KQXM-ABCD' },
        { id: PHONE, name: text.phone, platform: 'ios', phone: true, letters: 'RVTD-HNWE', minutesAgo: 12 },
      ],
      profiles: [{ id: PROFILE, name: text.profile }], active: PROFILE,
      projects: [{ id: 'app', profileId: PROFILE, projectId: DEMO_PROJECT.id, name: DEMO_PROJECT.name, remote: `github.com/example/${DEMO_REPOSITORY.name}`, with: [LAPTOP] }],
      has: Object.fromEntries(there.map(({ id }) => [specItem(id), LAPTOP])),
      accepts: [PHONE],
      asked: [{ id: 'asked-from-the-phone', direction: 'in', kind: 'spec.start', projectId: DEMO_PROJECT.id, item: specItem(INVOICE), title: rails.invoice.title, state: 'done', computer: PHONE, minutesAgo: LEFT + 50 }],
      own: text.own,
    },
    reply,
  }
}
