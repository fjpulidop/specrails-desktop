import { vi } from 'vitest'
import { toFillIn, type SpecRecord, type SpecRules, type SpecStanding, type SpecSummary } from '../../../lib/spec-record'

export const RULES: SpecRules = { machine: { strict: true, allow: [] }, keepTheBar: true, budget: { minutes: 240, spendUsd: null }, personOnly: { provided: [] }, noProgress: { warnAt: 3, stopAt: 6 }, specrailsFailure: { retries: 1 } }

export function specRecord(over: Partial<SpecRecord> = {}): SpecRecord {
  return { id: 7, state: 'saved', title: 'Export customers', problem: 'People copy the list by hand.', outcome: 'The list can be exported as CSV.',
    criteria: [{ id: 'C1', text: 'There is an Export button.', kind: 'checkable', accepted: true, proposedBy: 'agent' }, { id: 'C2', text: 'It looks tidy.', kind: 'judgement', accepted: true, proposedBy: 'person' }],
    constraints: ['No new dependency.'], outOfScope: [], openQuestions: [], marks: [], decisions: [], amendments: [], proofs: [], findings: [], reviews: [], rules: {}, conversationId: 'conv-1',
    createdAt: '2026-12-18T10:00:00.000Z', updatedAt: '2026-12-18T10:00:00.000Z', savedAt: '2026-12-18T10:00:00.000Z', ...over }
}
export function summaryOf(record: SpecRecord): SpecSummary {
  const active = record.criteria.filter((criterion) => !criterion.retiredBy), empty = toFillIn(record).length
  const decided = [record.agreed?.at, record.delivery?.deliveredAt, record.state === 'closed' || record.state === 'discarded' ? record.updatedAt : undefined].filter((at) => at !== undefined).sort().pop()
  return { id: record.id, state: record.state, ...(record.mode ? { mode: record.mode } : {}), ...(record.conversationId ? { conversationId: record.conversationId } : {}), title: record.title,
    criteria: { total: active.length, accepted: active.filter((criterion) => criterion.accepted).length, proven: active.filter((criterion) => record.proofs.some((proof) => proof.criterionId === criterion.id)).length, judgement: active.filter((criterion) => criterion.kind === 'judgement').length },
    decisions: record.decisions.filter((decision) => !decision.replacedBy).length, ...(empty ? { toFillIn: empty } : {}), amendments: { applied: record.amendments.filter((item) => item.state === 'applied').length, pending: record.amendments.filter((item) => item.state === 'pending').length },
    marks: record.marks.filter((mark) => mark.state === 'open').length, findings: { open: record.findings.filter((finding) => finding.state === 'open').length, blocking: record.findings.filter((finding) => finding.state === 'open' && finding.blocking).length },
    ...(record.stop ? { stop: record.stop } : {}), ...(decided ? { decidedAt: decided } : {}) }
}
export function standingOf(record: SpecRecord, over: Partial<SpecStanding> = {}): SpecStanding {
  return { record, summary: summaryOf(record), rules: { ...RULES, ...record.rules } as SpecRules, gaps: [], supervisor: { log: [] }, delivering: false, ...over }
}

export interface Call { method: string; path: string; body: unknown }
/**
 * A server for one test: `standing()` is what GET …/build/state answers each time it is asked;
 * `answer` decides every other call (default: 200 {}). Records every call that changes something.
 */
export function fakeServer(standing: () => SpecStanding, answer: (call: Call) => { status?: number; body?: unknown } | undefined = () => undefined): { calls: Call[] } {
  const calls: Call[] = []
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input), method = init?.method ?? 'GET'
    const path = url.replace(/^.*\/api\/projects\/[^/]+/, '')
    const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
    if (method === 'GET' && path.endsWith('/build/state')) return json(200, standing())
    if (method === 'GET' && path === '/spec-records') return json(200, { records: [standing().summary] })
    const call: Call = { method, path, body: init?.body ? JSON.parse(String(init.body)) : undefined }
    if (method !== 'GET') calls.push(call)
    const given = answer(call)
    // A start answers the Spec as it is now: with the conversation that builds it.
    return json(given?.status ?? 200, given?.body ?? (path.endsWith('/build/start') ? { record: standing().record, summary: standing().summary, created: true } : {}))
  }))
  return { calls }
}
