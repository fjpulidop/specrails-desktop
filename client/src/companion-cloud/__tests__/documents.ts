/** Two projects as the computers of the person leave them in a profile: made with Desktop's own rules, so that they are what it writes. */
import { documentName, type Json, type JsonObject } from '../../../../server/modules/cloud-profiles/domain/contract'
import { wrongIn } from '../../../../server/modules/cloud-profiles/domain/shapes'
import { launchChain, newChain, type ChainMember } from '../../../../server/modules/specs/domain/spec-chain'
import { amend, applyReaderPass, applyReview, markDelivered, newIntent, proposeIntent, recordDecision, saveSpec, startBuilding, stopBuilding, type SpecRecord } from '../../../../server/modules/specs/domain/spec-record'

export const NOW = Date.parse('2026-03-02T10:00:00.000Z')
export const at = (minutes: number): string => new Date(NOW + minutes * 60_000).toISOString()
export const ATLAS = '11111111-1111-4111-8111-111111111111', BRISA = '22222222-2222-4222-8222-222222222222'
export const STUDIO = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', LAPTOP = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const mission = (digit: string): string => `${digit.repeat(8)}-${digit.repeat(4)}-4${digit.repeat(3)}-8${digit.repeat(3)}-${digit.repeat(12)}`
export const LOGIN_MISSION = mission('5'), PLAN_MISSION = mission('6'), OLD_MISSION = mission('7'), RESET_MISSION = mission('8')
/** It worked and left the account. */
export const LOST = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'

const intent = (id: number, title: string, conversationId?: string): SpecRecord => proposeIntent(newIntent(id, at(-3000), { title, ...(conversationId ? { conversationId } : {}) }), {
  title, problem: `${title} is missing`, outcome: `${title} works`, criteria: [{ text: `${title} can be used` }, { text: `${title} is tested` }],
}, 'person', at(-2990))
const saved = (id: number, title: string, conversationId?: string): SpecRecord => saveSpec(applyReaderPass(intent(id, title, conversationId), [], text => String(text.length), at(-2950)), at(-2900))
const card = (id: number, title: string, status: string, more: JsonObject = {}): JsonObject => ({ id, title, description: `What ${title} is for`, status, priority: 'medium', labels: ['core'], source: 'desktop', created_at: at(-3000), updated_at: at(-10 * id), ...more })
/** What travels of a record: which mission it is of goes beside it. */
const travelling = ({ conversationId: _own, ...record }: SpecRecord): JsonObject => JSON.parse(JSON.stringify(record)) as JsonObject
const RAIL = { started: true, told: {}, harnessFailures: 0, log: [{ at: at(-60), code: 'started' }] }
const message = (id: string, role: string, content: string, minutes: number, more: JsonObject = {}): JsonObject => ({ id, role, content, at: at(minutes).replace('T', ' ').replace('Z', ''), ...more })

const building = recordDecision(startBuilding(saved(2, 'Password reset'), 'alone', at(-120), RESET_MISSION), { text: 'Links last one hour', reason: 'Short enough to be safe', by: 'agent' }, at(-100)).record
const amended = amend(startBuilding(saved(3, 'Session list'), 'live', at(-600), mission('3')), { change: 'changed', criterionId: 'C1', text: 'Shows the last sessions', reason: 'The list may be long', by: 'agent' }, 'live', at(-500)).record
const stopped = stopBuilding(applyReview(startBuilding(saved(4, 'Export to CSV'), 'alone', at(-900), mission('4')), { kind: 'full', candidateHash: 'c4', findings: [{ text: 'It loses accents', blocking: true, about: 'correctness' }], summary: 'One problem' } as never, at(-800)).record, { rule: 'noProgress', reason: 'Three turns without progress' }, at(-700))
const delivered = markDelivered(startBuilding(saved(5, 'Login page'), 'live', at(-1500), LOGIN_MISSION), { commit: 'abc1234', branch: 'spec/5-login', prUrl: 'https://github.com/example/atlas/pull/9', prNumber: 9 } as never, at(-1400))

const member = (id: number): ChainMember => ({ id, title: `Spec ${id}`, state: id === 2 ? 'building' : 'saved', mode: 'alone' })
const chain = launchChain(newChain('K1', { name: 'Accounts', specs: [6, 7], conversationId: PLAN_MISSION }, member, () => undefined, at(-300)), [member(6), member(7)], at(-290))

export const spendOf = (computer: string, usd: number, day = '2026-03-02', provider = 'claude'): JsonObject => ({ computer, ledgers: { [`${computer}-ledger`]: { last: 'x', rows: [{ day, category: 'implementation', provider, model: 'opus', usd, runs: 3, workedMs: 60_000, tokensIn: 10, tokensOut: 20 }] } } })

/** What is left of the plans of a computer, as it says it. */
export const plansOf = (usedPercent: number): JsonObject => ({
  providers: [{ providerId: 'claude', availability: 'available', plan: 'max', spend: null, issue: null, observedAt: at(-200), fresh: true, billing: { billing: 'plan', plan: 'max' }, windows: [{ id: 'five_hour', label: 'session', scope: 'account', model: null, usedPercent, durationMinutes: 300, resetsAt: at(120) }] }],
  limits: [{ providerId: 'claude', level: 'ok', usedPercent, windowId: 'five_hour', rejectedUntil: null, rejectedIndefinitely: false, windows: [], observedAt: at(-200) }],
})
/** What the agents of a mission used, as the computer that has it says it. */
export function agentsOf(processedTokens: number): JsonObject {
  const tokens = { inputTokens: 10, cacheReadTokens: 5, cacheWriteTokens: 0, outputTokens: 20 }
  return {
    totals: { tokens, processedTokens, allTokens: 35, costUsd: 0.5, costEstimated: false, unpricedTurns: 0 }, mainContext: { usedTokens: 10, windowTokens: 100, percent: 10, level: 'normal', model: 'opus' }, mainContextAgent: 'main', counts: { subagents: 0, running: 0, listed: 0 }, coverage: { tokens: 'complete', notes: [] }, billing: ['claude'],
    agents: [{ id: 'main', role: 'main', parentId: null, description: null, agentType: null, planStep: null, provider: 'claude', model: 'opus', state: 'idle', tokens, processedTokens, itemized: 'full', costUsd: 0.5, costEstimated: false, context: null, toolUses: null, durationMs: null, startedAt: null }],
  }
}

/** By its name, what each document says. */
export function atlas(id = ATLAS): Record<string, Json> {
  const name = (local: string): string => documentName(id, local as never)
  return {
    [name('meta')]: { name: 'Atlas', repositories: [{ id: 'repo-app', name: 'app', remote: 'github.com/example/atlas', primary: true }, { id: 'repo-api', name: 'api', remote: 'github.com/example/atlas-api', primary: false }] },
    [name('settings')]: { repositories: { 'repo-app': { integrationBranch: 'develop' } }, settings: {}, budgets: {} },
    [name('rules')]: { budget: { minutes: 90, spendUsd: 12 } },
    [name('spec/1')]: { card: card(1, 'Dark theme', 'draft', { needs_review: false }), record: travelling(intent(1, 'Dark theme')) },
    [name('spec/2')]: { card: card(2, 'Password reset', 'in_progress'), record: travelling(building), rail: RAIL, mission: RESET_MISSION, progress: {
      [STUDIO]: { workedMs: 600_000, spentUsd: 1.5, turns: 4, workingSince: at(-5), step: { number: 2, of: 5, text: 'Write the mail' } }, [LAPTOP]: { workedMs: 60_000, spentUsd: 0.25, turns: 1 },
    } },
    [name('spec/3')]: { card: card(3, 'Session list', 'in_progress'), record: travelling(amended), mission: mission('3'), progress: { [LAPTOP]: { workedMs: 1000, spentUsd: null, turns: 1 } } },
    [name('spec/4')]: { card: card(4, 'Export to CSV', 'in_progress'), record: travelling(stopped), rail: RAIL, mission: mission('4') },
    [name('spec/5')]: { card: card(5, 'Login page', 'done'), record: travelling(delivered), mission: LOGIN_MISSION },
    [name('spec/6')]: { card: card(6, 'Invitations', 'todo'), record: travelling(saved(6, 'Invitations')) },
    [name('spec/7')]: { card: card(7, 'Roles', 'todo'), record: travelling(saved(7, 'Roles')) },
    [name('spec/8')]: { card: card(8, 'Old idea', 'todo'), trashedAt: at(-60) },
    [name('spec/9')]: { card: card(9, 'Older idea', 'todo'), trashedAt: '2025-01-01T00:00:00.000Z' },
    [name('chain/K1')]: JSON.parse(JSON.stringify(chain)) as Json,
    [name(`mission/${LOGIN_MISSION}`)]: { title: 'Login page', provider: 'claude', model: 'opus', createdAt: at(-1600).replace('T', ' ').replace('Z', ''), home: LAPTOP, messages: [
      message('m1', 'user', 'I want a login page', -1600), message('m2', 'assistant', 'Here it is, with a **café** theme', -1590, { refs: [{ kind: 'project', id: '', label: 'Atlas' }] }),
    ] },
    [name(`mission/${RESET_MISSION}`)]: { title: 'Password reset', provider: 'claude', model: 'opus', createdAt: at(-130).replace('T', ' ').replace('Z', ''), home: STUDIO, workingSince: at(-5), messages: [message('m3', 'user', 'Start', -120), message('m4', 'assistant', 'Working on the mail', -4)] },
    [name(`mission/${PLAN_MISSION}`)]: { title: 'Accounts plan', provider: 'codex', model: null, createdAt: at(-310).replace('T', ' ').replace('Z', ''), home: STUDIO, messages: [message('m5', 'user', 'Plan the accounts', -305)] },
    [name(`mission/${OLD_MISSION}`)]: { title: 'Old talk', provider: 'claude', model: 'opus', createdAt: at(-9000).replace('T', ' ').replace('Z', ''), archivedAt: at(-8000), home: LOST, messages: [message('m6', 'user', 'Something old about cafe', -9000)] },
    [name(`spend/${STUDIO}/2026-03`)]: spendOf(STUDIO, 2), [name(`spend/${LAPTOP}/2026-03`)]: spendOf(LAPTOP, 0.5),
  }
}
export function brisa(id = BRISA): Record<string, Json> {
  return { [documentName(id, 'meta')]: { name: 'Brisa', repositories: [{ id: 'repo-brisa', name: 'brisa', remote: null, primary: true }] }, [documentName(id, 'spec/1' as never)]: { card: card(1, 'First page', 'todo') } }
}
/** One that is not what a computer writes would prove nothing. */
for (const [name, content] of Object.entries({ ...atlas(), ...brisa() })) { const wrong = wrongIn(name, content); if (wrong !== null) throw new Error(`${name} is not a document: ${wrong}`) }
