/**
 * The Specs of the demo project as the Spec routes answer them: their records
 * (`/spec-records`), the rails (`/spec-rails`), a chain (`/spec-chains`) and the
 * project's rules (`/spec-rules`). Same shapes as `features/specs/lib/spec-record`.
 */
import type { RailRow, SpecChain, SpecRules, SpecState, SpecSummary } from '../../features/specs/lib/spec-record'
import { demoTickets } from './tickets'

const minutesAgo = (minutes: number): string => new Date(Date.now() - minutes * 60_000).toISOString()

export const demoSpecRules: SpecRules = {
  machine: { strict: true, allow: [] },
  keepTheBar: true,
  budget: { minutes: 240, spendUsd: 5 },
  personOnly: { provided: [] },
  noProgress: { warnAt: 3, stopAt: 6 },
  specrailsFailure: { retries: 1 },
}

const STATE_OF: Record<string, SpecState> = { done: 'closed', in_progress: 'building', todo: 'saved' }

/** One record per board card (the tour's own card stays an Intent until it is saved). */
export const demoSpecSummaries: SpecSummary[] = demoTickets.map((ticket): SpecSummary => {
  const state: SpecState = ticket.id === 9999 ? 'intent' : STATE_OF[ticket.status] ?? 'saved'
  const total = 3 + (ticket.id % 3)
  return {
    id: ticket.id,
    state,
    ...(state === 'building' ? { mode: 'alone' as const } : {}),
    title: ticket.title,
    criteria: { total, accepted: state === 'intent' ? 0 : total, proven: state === 'closed' ? total : state === 'building' ? 1 : 0, judgement: 1 },
    decisions: state === 'building' ? 2 : 0,
    amendments: { applied: 0, pending: 0 },
    marks: 0,
    findings: { open: 0, blocking: 0 },
  }
})

/** The Specs built alone right now: one working, one watching its checks, one delivered. */
export const demoRails: RailRow[] = [
  { id: 9, title: 'Stream tool-use events to activity feed', standing: 'working', workedMs: 18 * 60_000, spentUsd: 1.12, limit: { minutes: 240, spendUsd: 5 }, criteria: { total: 3, proven: 1 }, last: { at: minutesAgo(2), code: 'continued' }, updatedAt: minutesAgo(2) },
  { id: 18, title: 'Surface slow test offenders in the pipeline summary', standing: 'watching-ci', workedMs: 41 * 60_000, spentUsd: 2.04, limit: { minutes: 240, spendUsd: 5 }, criteria: { total: 3, proven: 3 }, last: { at: minutesAgo(6), code: 'woken-ci' }, prUrl: 'https://github.com/acme/my-saas-app/pull/212', updatedAt: minutesAgo(6) },
  { id: 3, title: 'Build real-time job streaming via WebSocket', standing: 'delivered', workedMs: 63 * 60_000, spentUsd: 3.31, limit: { minutes: 240, spendUsd: 5 }, criteria: { total: 3, proven: 3 }, last: { at: minutesAgo(25), code: 'finished' }, prUrl: 'https://github.com/acme/my-saas-app/pull/209', updatedAt: minutesAgo(25) },
]

/** A milestone: three saved Specs built one after another; the first is on a rail. */
export const demoChains: SpecChain[] = [
  {
    id: 'demo-chain-1', name: 'Live activity feed', state: 'running', standing: 'working', total: 3, done: 0, current: 9,
    createdAt: minutesAgo(30), updatedAt: minutesAgo(2),
    members: [
      { id: 9, title: 'Stream tool-use events to activity feed', state: 'building', mode: 'alone', criteria: { total: 3, proven: 1 }, finished: false },
      { id: 10, title: 'Wire up pipeline confidence score threshold', state: 'saved', criteria: { total: 4, proven: 0 }, finished: false, waitsFor: 9 },
      { id: 12, title: 'Keyboard shortcut to focus a rail', state: 'saved', criteria: { total: 3, proven: 0 }, finished: false, waitsFor: 10 },
    ],
  },
]
