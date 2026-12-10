/**
 * The wiring between a run and its evidence, through the real LoopRunManager:
 * - a launch gives the recipe's archive step the mode the project's receipt-carry policy holds;
 * - a settlement records what the result rests on BEFORE the run is a settled success, and feeds
 *   that policy.
 * Core is the scripted `runDefinition`; everything between the launch call and it is real.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getJobEvents, initDb, type DbInstance } from '../../../db'
import type { WsMessage } from '../../../types'
import type { DefinitionRuntimeResult } from './loop-definition-run'
import { FLOW_DROPPED_CHECK_NODE, flowSpecGraph } from './loop-flow-spec-recipe'
import type { LoopGraph } from './loop-graph'
import { IMPLEMENT_FLAKY_PASS_NODES, configurableImplementGraph } from './loop-implement-recipe'
import { RUN_EVIDENCE_EVENT, readEvidenceStrength, readRunEvidence } from './loop-run-evidence'
import { LoopRunManager, type LoopExecutors, type LoopRunRequest } from './loop-run-manager'
import { readDefinitionRun } from './loop-runs-store'
import { readReceiptCarryState, updateReceiptCarrySettings } from './receipt-carry-policy'

const capabilities = (JSON.parse(readFileSync(path.join(__dirname, '__fixtures__', 'core-generations', 'core-6.13.1.json'), 'utf8')) as { capabilities: Record<string, number> }).capabilities
const pinned = (JSON.parse(readFileSync(path.join(__dirname, '__fixtures__', 'core-generations', 'core-6.13.0.json'), 'utf8')) as { capabilities: Record<string, number> }).capabilities

let db: DbInstance
let broadcasts: WsMessage[]
beforeEach(() => { db = initDb(':memory:'); broadcasts = [] })
afterEach(() => db.close())

type Completion = Record<string, unknown>
const verified: Completion = { ok: true, verified: true, reasons: [] }
/** What Core reports after a compare run whose full verification agreed with the carry decision. */
const agreed: Completion = { ...verified, evidenceFlags: ['carry_compare_agreed'], receiptCarry: { comparison: { result: 'agreed', planHash: 'plan-1' } } }
/** What Core reports after a trusted run that skipped the verification after the archive. */
const carried = (planHash = 'plan-1'): Completion => ({ ...verified, evidenceFlags: ['carried_receipt'], receiptCarry: { carried: { carriedFrom: 'receipt-1', candidateHash: 'a1', planHash, changeCount: 4 } } })

/** Core, scripted: emits the given steps as its own workflow events and returns the completion. */
function core(script: (runId: string) => { completion: Completion; status?: DefinitionRuntimeResult['runtimeStatus']; steps?: string[] }) {
  return vi.fn(async (input: Parameters<NonNullable<LoopExecutors['runDefinition']>>[0]): Promise<DefinitionRuntimeResult> => {
    const { completion, status = 'succeeded', steps = [] } = script(input.runId)
    let sequence = 0
    for (const nodePath of steps) {
      for (const type of ['step_started', 'step_succeeded']) {
        sequence += 1
        input.onRuntimeEvent({ type: 'workflow-event', sequence, event: { type, eventId: `${input.runId}-${sequence}`, sequence, at: '2026-12-09T10:00:00.000Z', nodePath, scopeId: 'root', visit: 1, attempt: 1, attemptId: `${input.runId}-${nodePath}`, outcome: 'next' } } as never)
      }
    }
    return { text: 'done', runtimeStatus: status, completion: completion as unknown as DefinitionRuntimeResult['completion'], durationMs: 10 }
  })
}
const manager = (runDefinition: LoopExecutors['runDefinition'], options: ConstructorParameters<typeof LoopRunManager>[4] = {}) =>
  new LoopRunManager(db, message => broadcasts.push(message), { runAiStep: vi.fn(), runShell: vi.fn(), runDecider: vi.fn(), runDefinition } as unknown as LoopExecutors, () => Date.parse('2026-12-09T10:00:00.000Z'), options)
const request = (runId: string, graph: LoopGraph, loopId = 'factory:implement'): LoopRunRequest =>
  ({ runId, loopId, loopName: 'Implement', graph, projectId: 'p1', cwd: '/repo', railIndex: 0, ticketId: 7, spec: { title: 'Feature', description: 'd' }, provider: 'claude', model: 'sonnet' })
const carryModeOf = (runId: string): unknown => readDefinitionRun(db, runId)!.request.graph.nodes.find(node => node.id === 'archive')!.data!.params!.carryReceipt
const flagsColumn = (runId: string): string[] => JSON.parse((db.prepare('SELECT evidence_flags FROM loop_runs WHERE id = ?').get(runId) as { evidence_flags: string | null }).evidence_flags ?? '[]') as string[]
const evidenceEvents = (runId: string) => getJobEvents(db, runId).filter(event => event.event_type === RUN_EVIDENCE_EVENT)

describe('the receipt-carry mode a launch runs with', () => {
  it('is the project policy\'s: compare by default, the person\'s off, and trusted only for a loop that earned it', async () => {
    const graph = configurableImplementGraph(capabilities)
    // The recipe's own default, and what a project that changed nothing starts with: nothing is skipped.
    await manager(core(() => ({ completion: agreed }))).run(request('first', graph))
    expect(carryModeOf('first')).toBe('compare')

    // Set to compare by the person, it only measures however many deliveries agree.
    updateReceiptCarrySettings(db, { mode: 'compare' })
    for (let index = 0; index < 6; index += 1) await manager(core(() => ({ completion: agreed }))).run(request(`measured-${index}`, graph))
    expect(readReceiptCarryState(db)).toMatchObject({ settings: { mode: 'compare', autoPromote: false }, loops: { 'factory:implement': { agreed: 7, planHash: 'plan-1' } } })
    await manager(core(() => ({ completion: agreed }))).run(request('still-compare', graph))
    expect(carryModeOf('still-compare')).toBe('compare')

    // The person allows it: the loop already earned it on this plan, so its next launch carries.
    updateReceiptCarrySettings(db, { mode: 'trusted' })
    await manager(core(() => ({ completion: carried(), steps: ['archive', 'archive-carried', 'done'] }))).run(request('trusted', graph))
    expect(carryModeOf('trusted')).toBe('trusted')
    // Another recipe of the same project has proven nothing: it still compares.
    await manager(core(() => ({ completion: agreed }))).run(request('flow', flowSpecGraph(capabilities), 'factory:flow-spec'))
    expect(carryModeOf('flow')).toBe('compare')

    // The person's off reaches Core as off: nothing is carried and nothing is measured.
    updateReceiptCarrySettings(db, { mode: 'off' })
    await manager(core(() => ({ completion: verified }))).run(request('off', graph))
    expect(carryModeOf('off')).toBe('off')
  })

  it('skips the second suite by itself once the loop earned it, in a project nobody configured', async () => {
    const graph = configurableImplementGraph(capabilities)
    for (let index = 0; index < 5; index += 1) {
      await manager(core(() => ({ completion: agreed }))).run(request(`earning-${index}`, graph))
      expect(carryModeOf(`earning-${index}`)).toBe('compare')
    }
    await manager(core(() => ({ completion: carried(), steps: ['archive', 'archive-carried', 'done'] }))).run(request('earned', graph))
    expect(carryModeOf('earned')).toBe('trusted')
    expect(flagsColumn('earned')).toEqual(['carried_receipt'])
  })

  it('says in the run\'s own log when a loop is promoted, numbered after the evidence record (never sharing its number)', async () => {
    const graph = configurableImplementGraph(capabilities)
    updateReceiptCarrySettings(db, { autoPromote: true, promoteAfter: 2 })
    await manager(core(() => ({ completion: agreed }))).run(request('one', graph))
    await manager(core(() => ({ completion: agreed }))).run(request('two', graph))
    expect(readReceiptCarryState(db).settings.mode).toBe('trusted')
    const events = getJobEvents(db, 'two')
    const record = events.find(event => event.event_type === RUN_EVIDENCE_EVENT)!
    const line = events.find(event => event.event_type === 'log' && String(event.payload).includes('2 deliveries in a row agreed'))!
    expect(line.seq).toBeGreaterThan(record.seq)
    expect(new Set(events.map(event => event.seq)).size).toBe(events.length)
  })

  it('leaves a graph built for a Core without receipt carry exactly as it is', async () => {
    const graph = configurableImplementGraph(pinned)
    updateReceiptCarrySettings(db, { mode: 'off' })
    await manager(core(() => ({ completion: verified }))).run(request('pinned', graph))
    expect(readDefinitionRun(db, 'pinned')!.request.graph).toEqual(graph)
    expect(JSON.stringify(readDefinitionRun(db, 'pinned')!.request.graph)).not.toContain('carryReceipt')
  })

  it('a trusted run on another verification plan sends the loop back to compare on its very next launch', async () => {
    const graph = configurableImplementGraph(capabilities)
    updateReceiptCarrySettings(db, { mode: 'trusted' })
    for (let index = 0; index < 5; index += 1) await manager(core(() => ({ completion: agreed }))).run(request(`earn-${index}`, graph))
    await manager(core(() => ({ completion: carried() }))).run(request('carried', graph))
    expect(carryModeOf('carried')).toBe('trusted')
    // The project added a check: the carried receipt names another plan than the trust was earned on.
    await manager(core(() => ({ completion: carried('plan-2') }))).run(request('new-plan', graph))
    expect(carryModeOf('new-plan')).toBe('trusted')
    expect(readReceiptCarryState(db).loops['factory:implement']).toMatchObject({ planHash: 'plan-2', agreed: 0 })
    await manager(core(() => ({ completion: agreed }))).run(request('after', graph))
    expect(carryModeOf('after')).toBe('compare')
  })
})

describe('what a settled run rests on', () => {
  it('a clean verified success records its verification fact and no flag', async () => {
    const result = await manager(core(() => ({ completion: verified, steps: ['verify', 'done'] }))).run(request('clean', configurableImplementGraph(pinned)))
    expect(result.outcome).toBe('success')
    expect(flagsColumn('clean')).toEqual([])
    expect(evidenceEvents('clean')).toHaveLength(1)
    expect(readRunEvidence(db, 'clean')).toMatchObject({ success: true, verified: true, flags: [] })
    expect(readEvidenceStrength(db, ['clean'])).toMatchObject({ level: 'full' })
  })

  it('a pass on a re-run is never a clean delivery, also when Core\'s node outputs cannot be read back', async () => {
    // The recipe stepped through its "record the flaky pass" node; the status read fails (no retained context here).
    const result = await manager(core(() => ({ completion: verified, steps: ['verify', IMPLEMENT_FLAKY_PASS_NODES[0], 'reviewer', 'done'] }))).run(request('flaky', configurableImplementGraph(capabilities)))
    expect(result.outcome).toBe('success')
    expect(flagsColumn('flaky')).toEqual(['flaky_pass'])
    expect(readRunEvidence(db, 'flaky')).toMatchObject({ success: true, flags: ['flaky_pass', 'evidence_unread'], outputs: 'unavailable' })
    expect(readEvidenceStrength(db, ['flaky'])).toMatchObject({ level: 'stacked', stacked: true })
    // The record exists before the run is announced as completed.
    const types = getJobEvents(db, 'flaky').map(event => event.event_type)
    expect(types).toContain(RUN_EVIDENCE_EVENT)
    expect(broadcasts.findIndex(message => message.type === 'loop.run_completed')).toBeGreaterThan(-1)
  })

  it('a delivery verified without a check its own plan proposed is marked, and is not full evidence', async () => {
    const result = await manager(core(() => ({ completion: verified, steps: ['check', 'check-configured', FLOW_DROPPED_CHECK_NODE, 'review', 'archive', 'verify-configured', 'done'] }))).run(request('dropped', flowSpecGraph(pinned), 'factory:flow-spec'))
    expect(result.outcome).toBe('success')
    expect(readRunEvidence(db, 'dropped')).toMatchObject({ success: true, flags: ['dropped_check'] })
    const strength = readEvidenceStrength(db, ['dropped'])!
    expect(strength).toMatchObject({ level: 'qualified', code: 'evidence.droppedCheck', relaxations: ['dropped_check'] })
    expect(strength.statement).toContain('only the configured checks passed on the delivered tree')
  })

  it('a success Core did not verify is unverified; a failed run carries no flag', async () => {
    const loose: LoopGraph = { ...configurableImplementGraph(pinned), config: { ...configurableImplementGraph(pinned).config, deliveryRequiresVerified: false } }
    expect((await manager(core(() => ({ completion: { ok: true, verified: false, reasons: [] } }))).run(request('unverified', loose))).outcome).toBe('success')
    expect(flagsColumn('unverified')).toEqual(['unverified'])
    const failed = await manager(core(() => ({ completion: { ok: false, verified: false, reasons: ['Automatic correction limit reached (3/3).'] }, status: 'failed', steps: ['verify', IMPLEMENT_FLAKY_PASS_NODES[0], 'correction-exhausted'] }))).run(request('failed', configurableImplementGraph(capabilities)))
    expect(failed.outcome).not.toBe('success')
    expect(flagsColumn('failed')).toEqual([])
    expect(readRunEvidence(db, 'failed')).toMatchObject({ success: false, flags: [] })
  })

  it('reads the role outputs back when the project\'s runs are sent the re-emit switch', async () => {
    const outputs = vi.fn(() => true)
    await manager(core(() => ({ completion: verified, steps: ['reviewer', 'done'] })), { evidenceOutputs: outputs }).run(request('reemit', configurableImplementGraph(pinned)))
    expect(outputs).toHaveBeenCalledTimes(1)
    // Asked for and not readable here: recorded as such, never assumed clean.
    expect(readRunEvidence(db, 'reemit')).toMatchObject({ flags: ['evidence_unread'], outputs: 'unavailable' })
    // Without the switch nothing in this run needs the outputs.
    await manager(core(() => ({ completion: verified, steps: ['reviewer', 'done'] }))).run(request('plain', configurableImplementGraph(pinned)))
    expect(readRunEvidence(db, 'plain')).toMatchObject({ flags: [], outputs: 'not-read' })
  })
})
