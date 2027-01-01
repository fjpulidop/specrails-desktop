// The branch reaches GitHub, and the connection drops before the pull request is opened. The Spec reads as delivered, its
// rail ends, and in the morning there is no pull request to look at, nor a word about why.
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../runtime/review-service', () => ({ reviewSpec: vi.fn(async () => ({ round: { approved: true }, change: {} })), reviewBeside: () => undefined, baseMovedSinceReview: () => false, criteriaSinceReview: () => [], leftByReadAhead: () => [], isUntold: () => false }))

import { allAccepted } from '../../../accepted-commands/__fixtures__/all-accepted'
import { publishDraftPr } from '../../../delivery/runtime/pr-publisher'
import { PERSON, SPECRAILS } from '../../../specs/domain/spec-history'
import { acceptCriteria, applyReaderPass, registerProof, saveSpec, startBuilding } from '../../../specs/domain/spec-record'
import { changeSpec, loadSpec } from '../../../specs/runtime/spec-records'
import type { VerificationResult } from '../../domain/verification'
import type { BuildEnv } from '../../runtime/build-service'
import { deliver, type DeliverDeps } from '../../runtime/deliver-service'
import { presentIntent } from '../../runtime/intent-service'
import { readRailState, superviseRails, type RailPorts } from '../../runtime/rail-supervisor'
import { writeSpecWorkspace } from '../../runtime/spec-workspace'

let root: string, env: BuildEnv
const command = { repositoryId: 'app', command: 'npm', args: ['test'] }
const passed: VerificationResult = { apiVersion: 1, status: 'passed', deliverable: true, reused: false, scoped: false, candidateHash: 'c1', planHash: 'p', receiptId: 'r', completedAt: '2026-12-25T01:00:00.000Z', checks: [{ key: 'C1', kind: 'proof', ...command, cwd: '.', class: 'passed', exitCode: 0, durationMs: 1, output: '' }],
  counts: { passed: 1, new: 0, preexisting: 0, flaky: 0, environment: 0, 'not-run': 0 }, summary: 's', fingerprint: 'f', repeats: 0 }
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'no-pull-request-'))
  fs.mkdirSync(path.join(root, 'shop', '.specrails'), { recursive: true })
  for (const method of ['log', 'warn', 'info', 'error'] as const) vi.spyOn(console, method).mockImplementation(() => {})
  env = { projectHome: path.join(root, 'home'), ticketStorePath: path.join(root, 'shop', '.specrails', 'local-tickets.json'), projectChecks: () => ({ checks: [command], setup: [] }), commands: allAccepted, verification: { identify: async () => 'c1', baseline: vi.fn(), verify: async () => ({ result: passed, state: {} }) } as unknown as BuildEnv['verification'] }
})
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true }) })

/** A Spec being built with nobody present, its proof written. */
function rail(): number {
  const id = presentIntent(PERSON, env, { conversationId: 'c' }, { title: 'Export', problem: 'P', outcome: 'O', criteria: [{ text: 'C' }] }, 'person').record.id
  changeSpec(PERSON, env, id, (record, at) => registerProof(startBuilding(saveSpec(applyReaderPass(acceptCriteria(record, undefined, at), [], text => text, at), at), 'alone', at, 'c'), { criterionId: 'C1', kind: 'test', command }, at))
  writeSpecWorkspace(env.projectHome, id, { repositories: [{ id: 'app', name: 'App', path: path.join(root, 'wt'), baseSha: 'a'.repeat(40), branch: 'spec/1', baseBranch: 'main' }], createdAt: new Date().toISOString() })
  return id
}
/** Git reaches GitHub, and `gh` answers with `words`. */
const github = (words: string): DeliverDeps => ({ review: {} as never, commit: async () => ({ committed: true, clean: true, dirty: [] }), head: async () => 'sha-1', push: async () => ({ state: 'pushed' }),
  publish: (checkout, title, body) => publishDraftPr({ run: async program => program === 'git' ? { code: 0, stdout: '', stderr: '' } : { code: 1, stdout: '', stderr: words } }, { repoDir: checkout.path, branch: checkout.branch, baseBranch: 'main', title, body }) })
const ports: () => RailPorts = () => ({ projects: () => [{ projectId: 'shop', env }], conversation: () => ({ turnLive: false, held: 'no', workedMs: 60_000, spentUsd: 0.5, turnsEnded: 1 }), unattended: () => null, capacity: () => 2, now: () => new Date(),
  say: () => {}, note: () => {}, interrupt: async () => {}, ci: async () => ({ state: 'none' }), pullRequest: async () => 'open', changed: () => {}, moved: () => {}, delivering: () => false }) as RailPorts

describe('the branch is pushed and its pull request cannot be opened', () => {
  it('for a cut that passes: the rail does not end without it', async () => {
    const id = rail()
    await superviseRails(ports())
    await deliver(SPECRAILS, env, id, github('error connecting to api.github.com\ncheck your internet connection or https://githubstatus.com')).catch(() => undefined)
    await superviseRails(ports())
    expect([loadSpec(env, id).record.delivery?.prUrl, readRailState(env, id)?.finished]).not.toEqual([undefined, true])
  })

  it('because the remote is not on GitHub: the branch is the delivery', async () => {
    const id = rail()
    await superviseRails(ports())
    await deliver(SPECRAILS, env, id, github('none of the git remotes configured for this repository point to a known GitHub host.'))
    await superviseRails(ports())
    expect([loadSpec(env, id).record.state, readRailState(env, id)?.finished]).toEqual(['delivered', true])
  })
})
