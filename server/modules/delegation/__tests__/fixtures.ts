import { vi } from 'vitest'
import { initDb } from '../../../db'
import { createDelegationService } from '../application'
import { createSqliteDelegatedStepStore } from '../adapters/sqlite'
import { DELEGATION_DEFAULTS, type DelegatedStep, type DelegationSettings, type IntegrationOutcome } from '../domain'
import type { DelegationPorts, ParentWorkspace, StepRunStatus } from '../ports'

export const NOW = '2026-12-12T10:00:00.000Z'

export function makeStep(overrides: Partial<DelegatedStep> = {}): DelegatedStep {
  return {
    id: 's1', parent: { kind: 'intent', flowId: 'f1' }, conversationId: 'c1', planStep: 'Add export', brief: 'Do it', role: 'builder',
    files: [], verify: { kind: 'verifier' }, budgetUsd: 2, needs: [], integrate: 'auto',
    baseSha: null, branch: null, worktreePath: null, runId: null, state: 'queued', resultSha: null, result: null, integration: null,
    summary: null, costUsd: null, slotWaitS: 0, error: null, attempt: 1, createdAt: NOW, updatedAt: NOW, startedAt: null, finishedAt: null,
    ...overrides,
  }
}


type Db = ReturnType<typeof initDb>
const dbs: Db[] = []
/** Closes the databases the harnesses opened (call from afterEach). */
export function closeHarnesses(): void { for (const db of dbs.splice(0)) db.close() }

export const PARENT = { kind: 'intent' as const, flowId: 'f1' }

/** The delegation use cases on a real step store, with fake Git, worktrees, runs and safe point. */
export function delegationHarness(options: { db?: Db; settings?: Partial<DelegationSettings> } = {}) {
  const db = options.db ?? initDb(':memory:')
  if (!options.db) dbs.push(db)
  let tick = 0
  let id = 0
  let snapshots = 0
  const parent: ParentWorkspace = { parent: PARENT, active: true, worktreePath: '/intent', repositoryId: null, ticketId: 7, conversationId: 'c1', provider: 'codex', model: 'm', effort: null }
  const statuses = new Map<string, StepRunStatus>()
  const launched: string[] = []
  const integrations: Array<Omit<IntegrationOutcome, 'at' | 'strategy' | 'requested'>> = []
  let safe: { safe: true } | { safe: false; waitingFor: 'subagents' | 'orchestrator' } = { safe: true }
  const events: Array<{ id: string; state: string }> = []
  const settled: Array<{ id: string; state: string }> = []
  const ports: DelegationPorts = {
    store: createSqliteDelegatedStepStore(db),
    parents: { resolve: (ref) => ref.kind === 'intent' && ref.flowId === 'f1' ? parent : null },
    git: {
      snapshot: vi.fn(async () => ({ sha: `base-${++snapshots}` })),
      commitResult: vi.fn(async (input) => ({ sha: `result-of-${input.branch}`, files: [{ path: 'src/a.ts', additions: 2, deletions: 1 }], diffstat: { files: 1, additions: 2, deletions: 1 } })),
      integrate: vi.fn(async () => integrations.shift() ?? { outcome: 'clean' as const, files: ['src/a.ts'], method: 'merge-tree' as const }),
    },
    worktrees: {
      create: vi.fn(async ({ step }) => ({ worktreePath: `/wt/${step.id}`, branch: `sr/p/step-${step.id}` })),
      release: vi.fn(async () => undefined),
    },
    runner: {
      available: async () => ({ available: true }),
      launch: vi.fn(async ({ runId }) => { launched.push(runId); statuses.set(runId, { status: 'running', outcome: null, endNode: null, summary: null, costUsd: null, costByRole: {}, budgetHeld: false }) }),
      stop: vi.fn(),
      status: (runId) => statuses.get(runId) ?? null,
      resumeBudget: vi.fn(() => 'resumed' as const),
    },
    safePoint: { check: () => safe },
    events: { changed: (step) => { events.push({ id: step.id, state: step.state }) }, settled: (step) => { settled.push({ id: step.id, state: step.state }) } },
    settings: () => ({ ...DELEGATION_DEFAULTS, ...options.settings }),
    clock: { now: () => `2026-12-12T10:00:${String(++tick % 60).padStart(2, '0')}.000Z`, ms: () => tick * 1000 },
    ids: () => `id${++id}`,
    log: { warn: () => undefined },
  }
  const service = createDelegationService(ports)
  const finish = (runId: string, outcome: string, status: Partial<StepRunStatus> = {}) => {
    statuses.set(runId, { status: 'completed', outcome, endNode: outcome === 'success' ? 'done' : 'verification-failed', summary: 'Built it', costUsd: 0.42, costByRole: { builder: 0.3, verifier: 0.12 }, budgetHeld: false, ...status })
    return service.onRunSettled(runId, outcome)
  }
  return { db, ports, service, parent, statuses, launched, integrations, events, settled, finish, setSafe: (value: typeof safe) => { safe = value } }
}

