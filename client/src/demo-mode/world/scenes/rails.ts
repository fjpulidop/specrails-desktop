/**
 * Scene "Rails and chains": the board of a project with a chain ready to launch, a Spec that can go
 * by itself, one that stopped because it needs the person, and one delivered whose pull request can
 * be merged. Launched, the chain builds its Specs one after another on one branch, to one pull request.
 */
import { newChain } from '../../../../../server/modules/specs/domain/spec-chain'
import type { SpecRecord } from '../../../../../server/modules/specs/domain/spec-record'
import type { AgentMessage } from '../../../features/missions/lib/agent-api'
import { newMission } from '../mission-world'
import { DEMO_REPOSITORY } from '../project'
import type { BuildScript, PastBuild, Scene } from '../scene'
import { plainReview } from '../any-build'
import { cardOf, closedSpec, deliveredSpec, savedSpec, stoppedSpec, type SeedIntent } from '../spec-seeds'
import { cardIntent } from './cards-text'
import { railsSceneText, type RailsSceneText } from './rails-text'

const PULLS = 'https://github.com/example/my-saas-app/pull'
/** What each of the closed Specs is about, in the order of its titles. */
const DONE = ['byCustomer', 'session', 'currency'] as const
/** The files each step of a Spec touches: the last of them is its test. */
const WORK: Record<number, { branch: string; pull: number; files: string[][] }> = {
  48: { branch: 'spec/48-test-card-payments', pull: 132, files: [['src/payments/test-mode.ts', 'src/payments/test-mode.test.ts'], ['src/payments/config.ts', 'src/payments/config.test.ts']] },
  51: { branch: 'spec/51-notice-preferences', pull: 134, files: [['src/notices/preferences.ts', 'src/notices/preferences.test.ts'], ['src/pages/Account.tsx', 'src/pages/Account.test.tsx']] },
  52: { branch: 'spec/52-order-status-email', pull: 134, files: [['src/notices/order-email.tsx', 'src/notices/order-email.test.tsx'], ['src/notices/order-email-text.ts', 'src/notices/order-email-text.test.ts']] },
  53: { branch: 'spec/53-send-on-change', pull: 134, files: [['src/orders/on-status-change.ts', 'src/orders/on-status-change.test.ts'], ['src/notices/queue.ts', 'src/notices/queue.test.ts']] },
  55: { branch: 'spec/55-order-again', pull: 136, files: [['src/orders/order-again.ts', 'src/orders/order-again.test.ts'], ['src/pages/OrderList.tsx', 'src/pages/OrderList.test.tsx']] },
  61: { branch: 'spec/61-postal-code-space', pull: 137, files: [['src/checkout/postal-code.ts', 'src/checkout/postal-code.test.ts']] },
  54: { branch: 'spec/54-filter-orders-by-date', pull: 135, files: [['src/orders/query.ts', 'src/orders/query.test.ts'], ['src/pages/Orders.tsx', 'src/pages/Orders.test.tsx']] },
}

export function script(id: number, spec: RailsSceneText['dates'], text: RailsSceneText): BuildScript {
  const { branch, pull, files } = WORK[id]!, steps = spec.steps.length
  const proof = (criterion: number) => ({ criterionId: `C${criterion + 1}`, kind: 'test' as const, command: { command: 'npx', args: ['vitest', 'run', files[Math.min(criterion, steps - 1)]!.slice(-1)[0]!] } })
  return {
    steps: [
      ...spec.steps.map(({ name, says }, index) => ({
        content: name, says,
        tools: [{ tool: 'Read', input: files[index]![0]!, ms: 600 }, ...files[index]!.map(file => ({ tool: file.includes('.test.') ? 'Write' : 'Edit', input: file, ms: 1_000 }))],
        proofs: [proof(index)],
      })),
      { content: text.check, tools: [{ tool: 'Bash', input: 'npx vitest run', output: 'Test Files  41 passed (41)\n     Tests  236 passed (236)', ms: 1_400 }], proofs: spec.criteria.slice(steps).map((_, index) => proof(steps + index)) },
    ],
    checks: [{ command: 'npm run typecheck', repository: DEMO_REPOSITORY.name }, { command: 'npm test', repository: DEMO_REPOSITORY.name }],
    review: { summary: spec.review, reviewer: 'claude' },
    ready: { live: text.readyLive, alone: text.readyAlone },
    branch, prUrl: `${PULLS}/${pull}`,
  }
}

export function railsScene(language: string, now = Date.now()): Scene {
  const text = railsSceneText(language)
  const ago = (minutes: number): string => new Date(now - minutes * 60_000).toISOString()
  const intent = (spec: { title: string; problem: string; outcome: string; criteria: string[] }) => ({ ...spec, criteria: spec.criteria.map(criterion => ({ text: criterion })) })
  const saved = (id: number, spec: RailsSceneText['dates'], minutes: number): SpecRecord => savedSpec(id, intent(spec), ago(minutes))
  const delivered = (id: number, about: SeedIntent, review: string, branch: string, pull: number, minutes: number): SpecRecord =>
    deliveredSpec(savedSpec(id, about, ago(minutes + 90)), { branch, prUrl: `${PULLS}/${pull}`, review }, `demo-mission-${id}`, ago(minutes))

  const members = [saved(51, text.preferences, 32), saved(52, text.message, 28), saved(53, text.sending, 24)]
  const loose = saved(54, text.dates, 18)
  const payments = stoppedSpec(saved(48, text.payments, 200), { rule: 'personOnly', reason: text.payments.stop }, 'demo-mission-48', ago(41))
  const invoice = delivered(47, intent(text.invoice), text.invoice.review, 'spec/47-invoice-pdf', 131, 12)
  const done = text.done.map((title, index) => closedSpec(delivered(46 - index, cardIntent(language, DONE[index]!, title), plainReview(language), `spec/${46 - index}`, 130 - index, 60 * 24 * (index + 1)), ago(60 * 23 * (index + 1))))
  const records = [...members, loose, payments, invoice, ...done]

  const say = (id: string, content: string, at: string): AgentMessage => ({ id: `${id}-end`, conversation_id: id, role: 'assistant', content, created_at: at })
  const chain = newChain('K1', { name: text.chain, specs: members.map(record => record.id) }, id => records.find(record => record.id === id), () => undefined, ago(20))
  const past: Record<number, PastBuild> = {
    47: { minutes: 38, spentUsd: 1.94, checks: 'passing', log: [{ at: ago(50), code: 'started' }, { at: ago(12), code: 'waiting-ci' }, { at: ago(8), code: 'finished' }] },
    48: { minutes: 17, spentUsd: 0.86, log: [{ at: ago(58), code: 'started' }, { at: ago(41), code: 'stopped' }] },
  }
  return {
    id: 'rails',
    mode: 'kanban',
    missions: [
      { conversation: newMission('demo-mission-47', text.invoice.title, ago(12)), messages: [say('demo-mission-47', text.readyAlone, ago(12))] },
      { conversation: newMission('demo-mission-48', text.payments.title, ago(41)), messages: [say('demo-mission-48', text.payments.stopped, ago(41))] },
      ...done.map(record => ({ conversation: newMission(record.conversationId!, record.title, record.updatedAt), messages: [say(record.conversationId!, text.readyAlone, record.updatedAt)] })),
    ],
    records,
    tickets: records.map(record => cardOf(record, record.id === 48 ? { priority: 'high' } : {})),
    reader: () => [],
    builds: { 48: script(48, text.payments, text), 51: script(51, text.preferences, text), 52: script(52, text.message, text), 53: script(53, text.sending, text), 54: script(54, text.dates, text) },
    past,
    chains: [chain],
    reply: text.anything,
  }
}

/** The same board before anything was launched or chained: four saved Specs, each by itself. */
export function launchScene(language: string, now = Date.now()): Scene {
  const scene = railsScene(language, now), waiting = new Set([51, 52, 53, 54]), records = scene.records.filter(({ id, state }) => waiting.has(id) || state === 'closed')
  // By itself each Spec has a pull request of its own.
  const alone = (id: number): BuildScript => ({ ...scene.builds[id]!, prUrl: `${PULLS}/${id + 83}` })
  return { ...scene, id: 'launch', records, tickets: scene.tickets.filter(({ id }) => records.some(record => record.id === id)), chains: [], past: {}, builds: Object.fromEntries([...waiting].map(id => [id, alone(id)])) }
}
