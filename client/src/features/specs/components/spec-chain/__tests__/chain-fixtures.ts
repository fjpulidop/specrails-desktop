// What the chain tests share: a chain as the server shows it, and a fake server that
// answers the chains of a project and records every call that changes something.

import { vi } from 'vitest'
import type { ChainMember, PlanView, SpecChain, SpecRules, SpecStanding } from '../../../lib/spec-record'

export const RULES: SpecRules = { machine: { strict: true, allow: [] }, keepTheBar: true, budget: { minutes: 240, spendUsd: null }, personOnly: { provided: [] }, noProgress: { warnAt: 3, stopAt: 6 }, specrailsFailure: { retries: 1 } }

export const member = (id: number, state: ChainMember['state'], over: Partial<ChainMember> = {}): ChainMember => ({ id, title: `Spec ${id}`, state, criteria: { total: 2, proven: 0 }, finished: state === 'closed', ...over })
export const chainOf = (over: Partial<SpecChain> = {}): SpecChain => ({
  id: 'K1', name: 'Milestone 1', state: 'draft', standing: 'ready', total: 3, done: 0, current: 11, createdAt: '2026-12-19T10:00:00.000Z', updatedAt: '2026-12-19T10:00:00.000Z',
  members: [member(11, 'saved', { title: 'Export customers' }), member(12, 'saved', { title: 'Import customers' }), member(13, 'saved', { title: 'Merge duplicates' })], ...over,
})

export interface Call { method: string; path: string; body?: unknown }
/** `chains()` is what the project holds now; `answer` decides every call that changes something (default: the first chain). */
export function fakeChainServer(chains: () => SpecChain[], answer: (call: Call) => { status?: number; body?: unknown } | undefined = () => undefined): { calls: Call[] } {
  const calls: Call[] = []
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const path = String(input).replace(/^.*\/api\/projects\/[^/]+/, '')
    const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
    if (method === 'GET' && path === '/spec-chains') return json(200, { chains: chains() })
    if (method === 'GET' && path === '/spec-rules') return json(200, { rules: RULES, changed: [], defaults: RULES })
    if (method === 'GET' && path === '/spec-rails') return json(200, { rails: [], capacity: 2 })
    if (method === 'GET' && path === '/spec-records') return json(200, { records: [] })
    const call: Call = { method, path, body: init?.body ? JSON.parse(String(init.body)) : undefined }
    if (method !== 'GET') calls.push(call)
    const given = answer(call)
    return json(given?.status ?? 200, given?.body ?? { chain: chains()[0] ?? null })
  }))
  return { calls }
}

/** Where the plan of a test lives: its Specs, in order, how all of them stand together, and everything that was asked of it. */
export interface PlanHost { specs: SpecStanding[]; view: PlanView; over: Partial<SpecChain>; calls: Call[]; chain: () => SpecChain }
/** `answer` changes what the host holds, or answers something else; by itself, what is done to a step answers how it stands now, and what is done to the plan, the plan. */
export function planHost(specs: SpecStanding[], view: Partial<PlanView> = {}, answer: (call: Call, host: PlanHost) => { status?: number; body?: unknown } | void = () => undefined, over: Partial<SpecChain> = {}): PlanHost {
  const host: PlanHost = {
    specs, view: { stage: 'ready', asks: 0, small: false, looked: true, version: 'p1', ...view }, over, calls: [],
    chain: () => {
      const members = host.specs.map(({ record, summary }) => member(record.id, record.state, { title: record.title, criteria: { total: summary.criteria.total, proven: summary.criteria.proven } }))
      const isPlan = members.some(({ state }) => state === 'intent'), starts = host.specs[0]?.summary
      const first = starts && { first: { id: starts.id, stage: starts.intent?.stage ?? 'ready' as const, asks: starts.intent?.asks ?? 0 } }
      return chainOf({ name: 'Customers', conversationId: 'conv-1', standing: isPlan ? 'plan' : 'ready', total: members.length, current: members[0]?.id, members, ...(isPlan ? { intent: { ...first, ...host.view } } : {}), ...host.over })
    },
  }
  const { calls } = fakeChainServer(() => [host.chain()], (call) => answer(call, host) ?? stepAnswer(call, host))
  host.calls = calls
  return host
}
function stepAnswer(call: Call, host: PlanHost): { body: unknown } | undefined {
  const step = host.specs.find(({ record }) => call.path.startsWith(`/tickets/${record.id}/`))
  if (!step) return undefined
  return { body: call.path.endsWith('/build/state') ? step : { record: step.record, summary: step.summary } }
}
