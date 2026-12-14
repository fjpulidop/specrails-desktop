import { execFileSync } from 'node:child_process'
import { readFileSync, mkdirSync, mkdtempSync, writeFileSync, readFileSync as read, lstatSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { compileLoopToDefinition } from './loop-definition'
import { canonicalFactoryLoopId, factoryLoopMode, factoryLoopsForCapabilities, FLOW_SPEC_LOOP_ID, getFactoryLoop, supportsFlowSpec } from './loop-factory'
import { FLOW_CHANGES_REQUESTED_END, FLOW_CHANGE_ID_MAX, FLOW_CORRECTION_ROUNDS, FLOW_SCOPE_DECISION_END, FLOW_SCOPE_DECISION_REASON, FLOW_SUMMARY_FILE, FLOW_UNREQUESTED_PREFIX, FLOW_SUMMARY_LIMIT_BYTES, FLOW_UNVERIFIED_END, flowChangeId, flowChangeIdStem, flowSpecGraph, supportsTestEvidenceArtifacts } from './loop-flow-spec-recipe'
import { CORE_NODE_KINDS, validateLoopGraph } from './loop-graph'
import { builtinLoopDefaults, EDITABLE_BUILTIN_LOOP_IDS } from './builtin-loops'
import { flowChangeHolder, flowDerivationChangeId, writeFlowSummary } from './loop-executors'
import { UNREQUESTED_CHANGE_PREFIX } from '../../intent/domain'

const V2 = { engineV2: 1, workflowDefinitions: 1 }
const fixture = JSON.parse(readFileSync(join(__dirname, '__fixtures__', 'core-flow-spec.json'), 'utf8')) as {
  entry: string; journal: string; change: string; roles: string[]
  nodes: Record<string, { kind: string; params: Record<string, unknown>; ends: Record<string, string> }>
}

describe('factory:flow-spec gating', () => {
  it('is listed only when Core advertises deriveChange with the workflow engine', () => {
    expect(factoryLoopsForCapabilities(undefined).map(loop => loop.id)).not.toContain(FLOW_SPEC_LOOP_ID)
    expect(factoryLoopsForCapabilities(V2).map(loop => loop.id)).not.toContain(FLOW_SPEC_LOOP_ID)
    expect(factoryLoopsForCapabilities({ deriveChange: 1 }).map(loop => loop.id)).not.toContain(FLOW_SPEC_LOOP_ID)
    const listed = factoryLoopsForCapabilities({ ...V2, deriveChange: 1 }).find(loop => loop.id === FLOW_SPEC_LOOP_ID)
    expect(listed).toMatchObject({ mode: 'loop', launchable: false, requiredCoreCapability: 'deriveChange' })
    expect(getFactoryLoop(FLOW_SPEC_LOOP_ID, V2)).toBeUndefined()
    expect(getFactoryLoop(FLOW_SPEC_LOOP_ID, { ...V2, deriveChange: 1 })?.id).toBe(FLOW_SPEC_LOOP_ID)
    expect(supportsFlowSpec({ ...V2, deriveChange: 2 })).toBe(false)
  })

  it('maps to loop mode and canonicalizes without capabilities (the router validates first)', () => {
    expect(factoryLoopMode(FLOW_SPEC_LOOP_ID)).toBe('loop')
    expect(canonicalFactoryLoopId(FLOW_SPEC_LOOP_ID)).toBe(FLOW_SPEC_LOOP_ID)
    expect(canonicalFactoryLoopId('factory:batch')).toBe('factory:implement')
  })

  it('is not an editable built-in (never seeded into the loop library)', () => {
    expect(EDITABLE_BUILTIN_LOOP_IDS).not.toContain(FLOW_SPEC_LOOP_ID)
    expect(builtinLoopDefaults({ ...V2, deriveChange: 1 }, true).map(loop => loop.id)).not.toContain(FLOW_SPEC_LOOP_ID)
  })

  it('knows derive-change as a Core node kind', () => {
    expect(CORE_NODE_KINDS).toContain('derive-change')
    expect(validateLoopGraph(flowSpecGraph()).valid).toBe(true)
  })
})

describe('flow-spec host blockers', () => {
  const compile = (constants: Record<string, string> = {}) => compileLoopToDefinition(flowSpecGraph({ hostBlockers: 1 }), { id: FLOW_SPEC_LOOP_ID, title: 'Intent → Spec', constants, provider: 'claude', roles: { reviewer: { access: 'read' } } })

  it('ends a check that cannot run with the action to take when Core reports host blockers', () => {
    const graph = flowSpecGraph({ hostBlockers: 1 })
    expect(validateLoopGraph(graph).valid).toBe(true)
    const definition = compile()
    expect(definition.nodes.check!.params).toMatchObject({ hostBlockers: true })
    expect(definition.nodes.check!.ends).toMatchObject({ blocked: 'check-blocked' })
    expect(definition.nodes['check-blocked']!).toMatchObject({ kind: 'condition', ends: { true: 'review', false: 'host-blocked' } })
    expect(definition.nodes.verify!.ends).toMatchObject({ blocked: 'host-blocked-archive' })
    for (const end of ['host-blocked', 'host-blocked-archive']) expect(JSON.stringify(definition.nodes[end])).toContain('. Required action')
    // Without the capability the definition stays exactly as an older Core expects it.
    expect(JSON.stringify(flowSpecGraph())).not.toContain('hostBlockers')
    expect(JSON.stringify(flowSpecGraph())).not.toContain(FLOW_UNVERIFIED_END)
  })

  it('delivers without local verification only when the person left it to CI and the check could not run', () => {
    const ci = compile({ VERIFY_IN_CI: '1' })
    expect(ci.nodes.init!.params).toMatchObject({ set: { verifyInCi: '1' } })
    expect(compile().nodes.init!.params).toMatchObject({ set: { verifyInCi: '' } })
    expect(ci.nodes['review-policy']!.ends).toMatchObject({ true: 'archive-gate' })
    expect(ci.nodes['archive-gate']!).toMatchObject({ kind: 'condition', params: { expr: '$vars.verifyInCi == "1" && exists($outputs.check.blocker)' }, ends: { true: 'archive-unverified', false: 'archive' } })
    expect(ci.nodes['archive-unverified']!.params).not.toHaveProperty('requiresVerified')
    expect(ci.nodes['archive-unverified']!.ends).toMatchObject({ next: FLOW_UNVERIFIED_END })
    expect(ci.nodes[FLOW_UNVERIFIED_END]!.params).toMatchObject({ outcome: 'success', requiresVerified: false })
    // The verified path keeps requiring verification; only the explicit end opts out.
    expect(ci.nodes.done!.params).toMatchObject({ outcome: 'success', requiresVerified: true })
    expect(ci.delivery).toEqual({ requiresVerified: false })
  })
})

describe('flow-spec definition', () => {
  const definition = compileLoopToDefinition(flowSpecGraph(), { id: FLOW_SPEC_LOOP_ID, title: 'Intent → Spec', constants: {}, provider: 'claude', roles: { reviewer: { access: 'read' } } })

  it('tags the tests with the derived requirement ids, demonstrates untested requirements and records them as evidence, between derive and check', () => {
    expect(definition.nodes.derive!.ends).toMatchObject({ pass: 'tag' })
    expect(definition.nodes.tag!).toMatchObject({ kind: 'role-turn', ends: { next: 'tag-report', invalid: 'check', failed: 'failed' } })
    // The evidence edits need a Core whose role-turn accepts `artifacts` (advertised together with `hostTaskInline`).
    const evidence = compileLoopToDefinition(flowSpecGraph({ hostTaskInline: 1 }), { id: FLOW_SPEC_LOOP_ID, title: 'Intent → Spec', constants: {}, provider: 'claude', roles: { reviewer: { access: 'read' } } })
    const tag = evidence.nodes.tag!.params as { roleId: string; stance: string; artifacts: string; prompt: string; sessionContinuity: string }
    expect(tag).toMatchObject({ roleId: 'developer', stance: 'fixer', artifacts: 'test-evidence', sessionContinuity: 'none' })
    expect(tag.prompt).toContain('[spec:<capability>/<requirement-slug>]')
    expect(tag.prompt).toContain('add one focused test that asserts its observable behaviour')
    expect(tag.prompt).toContain('tasks.md and design.md up to date with the tests')
    expect(tag.prompt).toContain('Never change production code, existing assertions, the delta specs or the proposal')
    // Only that one param and its instruction depend on the capability: routing and every other node are the same.
    expect(Object.keys(evidence.nodes)).toEqual(Object.keys(definition.nodes))
    for (const [id, node] of Object.entries(definition.nodes)) if (id !== 'tag') expect(evidence.nodes[id], id).toEqual(node)
    expect(evidence.nodes.tag!.ends).toEqual(definition.nodes.tag!.ends)
  })

  it('keeps the tag step valid for a Core whose role-turn has no artifacts param (it rejects the whole definition otherwise)', () => {
    expect(supportsTestEvidenceArtifacts({ deriveChange: 1, hostBlockers: 1 })).toBe(false)
    expect(supportsTestEvidenceArtifacts({ hostTaskInline: 1 })).toBe(true)
    expect(supportsTestEvidenceArtifacts(undefined)).toBe(false)
    const tag = definition.nodes.tag!.params as Record<string, unknown> & { prompt: string }
    // Core's role-turn params are closed: the key must be absent, not undefined or empty.
    expect(Object.keys(tag).sort()).toEqual(['prompt', 'roleId', 'sessionContinuity', 'stance', 'structuredOutput', 'timeoutMs'])
    expect(tag).toMatchObject({ roleId: 'developer', stance: 'fixer', sessionContinuity: 'none' })
    // Still tags and demonstrates; it is not asked for edits its checkbox-only OpenSpec access would refuse.
    expect(tag.prompt).toContain('[spec:<capability>/<requirement-slug>]')
    expect(tag.prompt).toContain('add one focused test that asserts its observable behaviour')
    expect(tag.prompt).not.toContain('tasks.md and design.md up to date')
    expect(tag.prompt).toContain('Do not edit anything under openspec/changes/{{run.changeId}}/')
    expect(tag.prompt).toContain('Never change production code, existing assertions, the delta specs or the proposal')
    expect(tag.prompt).toContain('every test that fails, with the command you ran and its error')
  })

  // What this pins is the definition Core receives. Whether a retried archive succeeds is Core's
  // behaviour: today only without `requiresVerified` (Core checks the verified candidate first).
  it('sends allowArchived on both archive nodes, and keeps the verification requirement on the verified one', () => {
    expect(definition.nodes.archive!.params).toEqual({ change: '{{run.changeId}}', allowArchived: true, requiresVerified: true })
    const blocking = compileLoopToDefinition(flowSpecGraph({ hostBlockers: 1 }), { id: FLOW_SPEC_LOOP_ID, title: 'Intent → Spec', constants: {}, provider: 'claude', roles: { reviewer: { access: 'read' } } })
    expect(blocking.nodes.archive!.params).toEqual({ change: '{{run.changeId}}', allowArchived: true, requiresVerified: true })
    // Left to CI: no verification requirement, so an archive that already happened is its own success there.
    expect(blocking.nodes['archive-unverified']!.params).toEqual({ change: '{{run.changeId}}', allowArchived: true })
  })

  it('hands the failing tests the tag step saw to the reviewer as a failing check', () => {
    expect(definition.nodes.tag!.ends).toMatchObject({ next: 'tag-report', invalid: 'check' })
    expect(definition.nodes['tag-report']!).toMatchObject({ kind: 'assign', ends: { next: 'check' } })
    expect((definition.nodes['tag-report']!.params as { set: Record<string, string> }).set).toEqual({ tagReport: '{{outputs.tag.structured}}' })
    const tag = definition.nodes.tag!.params as { prompt: string }
    expect(tag.prompt).toContain('every test that fails, with the command you ran and its error')
    const review = definition.nodes.review!.params as { prompt: string }
    expect(review.prompt).toContain('{{run.tagReport}}. A failing test it lists is a failing check')
    // Reset at the start and every round: a stale report never reaches a later review.
    expect((definition.nodes.init!.params as { set: Record<string, unknown> }).set).toMatchObject({ tagReport: '' })
    expect((definition.nodes['begin-correction']!.params as { set: Record<string, unknown> }).set).toMatchObject({ tagReport: '' })
  })

  it('re-derives after a correction round even when the fixer changed no code (an artifact finding)', () => {
    expect(definition.nodes['fix-progress']!.ends).toEqual({ true: 'derive', false: 'derive' })
    expect(definition.nodes['correction-budget']!.ends).toMatchObject({ false: FLOW_CHANGES_REQUESTED_END })
  })

  it('prepares the configured setup before both verifications (a fresh worktree lacks git-ignored environments)', () => {
    expect(definition.nodes.check!.params).toMatchObject({ commands: 'configured', setup: 'configured' })
    expect(definition.nodes.verify!.params).toMatchObject({ commands: 'configured', setup: 'configured' })
  })

  it('matches the Core reference fixture shape (entry, roles, kinds, routing)', () => {
    expect(definition).toMatchObject({ id: 'factory-flow-spec', entry: fixture.entry, journal: fixture.journal, change: fixture.change, delivery: { requiresVerified: true } })
    expect(definition.roles).toEqual([...fixture.roles].sort())
    expect(Object.keys(definition.nodes).sort()).toEqual(Object.keys(fixture.nodes).sort())
    for (const [id, node] of Object.entries(fixture.nodes)) {
      expect(definition.nodes[id]!.kind, id).toBe(node.kind)
      expect(definition.nodes[id]!.ends, id).toEqual(node.ends)
    }
  })

  it('keeps the closed params of the Core pieces', () => {
    for (const id of ['derive', 'check', 'archive', 'verify', 'repair-guard', 'repair-count', 'init', 'review-policy',
      'check-findings', 'review-findings', 'scope-gate', 'correction-budget', 'begin-correction', 'fix-progress', 'changes-requested', 'scope-decision', 'done', 'failed']) {
      // Desktop adds the AI-step time budget (0 = no total limit) on top of the reference params.
      const { timeoutMs: _budget, ...params } = definition.nodes[id]!.params as Record<string, unknown>
      // Desktop's archive also tolerates a change this run already archived (a retried or resumed step).
      expect(params, id).toEqual(id === 'archive' ? { ...fixture.nodes[id]!.params, allowArchived: true } : fixture.nodes[id]!.params)
    }
    expect(definition.nodes.derive!.params).toEqual({ change: '{{run.changeId}}', summaryPath: FLOW_SUMMARY_FILE, feedback: '{{run.latestFindings}}', timeoutMs: 0 })
    expect(definition.nodes.review!.params).toMatchObject({ timeoutMs: 0 })
    expect(definition.nodes.review!.params).toMatchObject({ roleId: 'reviewer' })
    expect(String(definition.nodes.review!.params.prompt)).toContain('unexplainedFiles')
  })

  it('reviews convergently: blocking issues only, followUps never block, and a re-review verifies its previous verdict', () => {
    const review = definition.nodes.review!.params as { prompt: string; structuredOutput: { required: string[]; properties: Record<string, unknown> } }
    expect(review.structuredOutput.required).toContain('followUps')
    expect(review.structuredOutput.properties.followUps).toMatchObject({ type: 'array' })
    expect(review.prompt).toContain('issues are BLOCKING only')
    // Test scaffolding is never a scope question for the person (benchmark case deckdex-3 stopped on mocked setUp).
    expect(review.prompt).toContain('unrequested is for product behaviour only')
    expect(review.prompt).toContain('they never block approval')
    expect(review.prompt).toContain('Correction round: {{run.correctionRounds}}')
    expect(review.prompt).toContain('Your previous verdict (or the failing check) was: {{run.latestFindings}}')
    // Approval is unchanged: approved and nothing unrequested; followUps are not part of the policy.
    expect(String(definition.nodes['review-policy']!.params.expr)).not.toContain('followUps')
    expect(String(definition.nodes.fix!.params.prompt)).toContain('followUps are optional and non-blocking')
    // Reviewer and fixer start fresh each round: a resumed Codex reviewer broke the structured schema.
    expect(definition.nodes.review!.params).toMatchObject({ sessionContinuity: 'none' })
    expect(definition.nodes.fix!.params).toMatchObject({ sessionContinuity: 'none' })
  })

  it('repairs instead of dead-ending: review rejection and failing checks route to a bounded WRITE fixer round, then re-derive', () => {
    expect(definition.nodes.fix!.params).toMatchObject({ roleId: 'developer', stance: 'fixer', sessionContinuity: 'none' })
    expect(definition.nodes.fix!.params).toMatchObject({ roleId: fixture.nodes.fix!.params.roleId, stance: fixture.nodes.fix!.params.stance })
    const prompt = String(definition.nodes.fix!.params.prompt)
    expect(prompt).toContain('{{run.latestFindings}}')
    expect(prompt).toContain('[spec:<capability>/<requirement-slug>]')
    expect(prompt).toContain('Never expand scope')
    expect(prompt).toContain('Do not edit anything under openspec/')
    expect(definition.nodes['review-policy']!.ends.false).toBe('review-findings')
    expect(definition.nodes.check!.ends.fail).toBe('check-findings')
    expect(definition.nodes['fix-progress']!.ends).toEqual({ true: 'derive', false: 'derive' })
    expect(definition.nodes['correction-budget']!.ends.false).toBe(FLOW_CHANGES_REQUESTED_END)
    expect(definition.nodes.init!.params).toMatchObject({ set: { correctionLimit: FLOW_CORRECTION_ROUNDS } })
    // The fixer writes: the run must deliver only a verified candidate.
    expect(definition.delivery).toEqual({ requiresVerified: true })
  })
})

describe('flow-spec scope contract (Intent decisions are requested scope)', () => {
  const definition = compileLoopToDefinition(flowSpecGraph(), { id: FLOW_SPEC_LOOP_ID, title: 'Intent → Spec', constants: {}, provider: 'claude', roles: { reviewer: { access: 'read' } } })
  const review = String(definition.nodes.review!.params.prompt)
  const fix = String(definition.nodes.fix!.params.prompt)

  it('tells the reviewer that what the person asked for supersedes the intent constraints and is never reverted', () => {
    expect(review).toContain('IS requested, even where it departs from the intent\'s original constraints: a later request supersedes an earlier constraint it contradicts')
    expect(review).toContain('Never ask to revert, remove or restore that behaviour; judge its correctness, tests, accessibility')
    expect(review).toContain(`list it in unrequested AND as an issue starting with "${FLOW_UNREQUESTED_PREFIX}"`)
    expect(review).toContain('The person decides whether to keep it as a requirement or revert it.')
    const schema = definition.nodes.review!.params.structuredOutput as { required: string[]; properties: Record<string, unknown> }
    expect(schema.required).toContain('unrequested')
    expect(schema.properties.unrequested).toMatchObject({ type: 'array' })
  })

  it('never lets the fixer revert behaviour', () => {
    expect(fix).toContain('Never revert, remove or restore behaviour')
    expect(fix).not.toContain('Revert code only when')
  })

  it('routes an unrequested change to the person (no correction round) and never archives while one is listed', () => {
    expect(definition.nodes['review-policy']!.params.expr).toBe('$outputs.review.structured.approved == true && !exists($outputs.review.structured.unrequested.0)')
    expect(definition.nodes['review-findings']!.ends.next).toBe('scope-gate')
    expect(definition.nodes['scope-gate']!.ends).toEqual({ true: FLOW_SCOPE_DECISION_END, false: 'correction-budget' })
    expect(definition.nodes[FLOW_SCOPE_DECISION_END]!.params).toEqual({ outcome: 'failure', reason: FLOW_SCOPE_DECISION_REASON })
    // A failing host check still goes to the fixer.
    expect(definition.nodes['check-findings']!.ends.next).toBe('correction-budget')
  })

  it('shares the unrequested-change prefix with the Back to Intent briefing', () => {
    expect(FLOW_UNREQUESTED_PREFIX).toBe(UNREQUESTED_CHANGE_PREFIX)
  })
})

describe('writeFlowSummary', () => {
  it('writes once, 0600, bounded to the Core limit', () => {
    const dir = mkdtempSync(join(tmpdir(), 'flow-summary-'))
    writeFlowSummary(dir, 'é'.repeat(FLOW_SUMMARY_LIMIT_BYTES))
    const file = join(dir, FLOW_SUMMARY_FILE)
    expect(Buffer.byteLength(read(file, 'utf8'))).toBeLessThanOrEqual(FLOW_SUMMARY_LIMIT_BYTES)
    expect(read(file, 'utf8')).not.toContain('�')
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600)
    writeFlowSummary(dir, 'second')
    expect(read(file, 'utf8').startsWith('é')).toBe(true)
    expect(lstatSync(file).isFile()).toBe(true)
  })

  it('never writes through an existing path', () => {
    const dir = mkdtempSync(join(tmpdir(), 'flow-summary-'))
    writeFileSync(join(dir, FLOW_SUMMARY_FILE), 'kept')
    writeFlowSummary(dir, 'new')
    expect(read(join(dir, FLOW_SUMMARY_FILE), 'utf8')).toBe('kept')
  })
})

describe('Intent change id', () => {
  it('is the kebab-case spec title (diacritics folded, ≤64, cut at a word), never addenda', () => {
    expect(flowChangeIdStem('Add more visual effects to ArkanoidEX (ball trail, brick shockwaves, animated background, level transitions, power-up…')).toBe('add-more-visual-effects-to-arkanoidex-ball-trail-brick')
    expect(flowChangeIdStem('Añadir efectos de vídeo')).toBe('anadir-efectos-de-video')
    expect(flowChangeIdStem(`${'word-'.repeat(12)}four end`)).toBe(`${'word-'.repeat(12)}four`)
    expect(flowChangeIdStem('  ')).toBe('flow-change')
    expect(flowChangeIdStem(null)).toBe('flow-change')
    for (const title of ['x'.repeat(200), 'Ünïcödé — ✨ title!!', '123 numbers first']) {
      const id = flowChangeIdStem(title)
      expect(id).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
      expect(id.length).toBeLessThanOrEqual(FLOW_CHANGE_ID_MAX)
    }
  })

  it('suffixes a name another change holds and reuses this Intent\'s own earlier derivation', () => {
    expect(flowChangeId('Kanban board', () => 'free')).toBe('kanban-board')
    expect(flowChangeId('Kanban board', (id) => id === 'kanban-board' ? 'own' : 'taken')).toBe('kanban-board')
    expect(flowChangeId('Kanban board', (id) => id === 'kanban-board' || id === 'kanban-board-2' ? 'taken' : 'free')).toBe('kanban-board-3')
    const long = flowChangeId('a'.repeat(80), (id) => id.length === 64 && !id.endsWith('-2') ? 'taken' : 'free')
    expect(long).toMatch(/-2$/)
    expect(long.length).toBeLessThanOrEqual(FLOW_CHANGE_ID_MAX)
    expect(() => flowChangeId('x', () => 'taken')).toThrow(/No free OpenSpec change name/)
  })

  it('reads who holds a name in a real worktree: base change, archived change, own active derivation', () => {
    const repo = mkdtempSync(join(tmpdir(), 'flow-change-id-'))
    const git = (...args: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim()
    git('init', '-q')
    mkdirSync(join(repo, 'openspec', 'changes', 'base-change'), { recursive: true })
    writeFileSync(join(repo, 'openspec', 'changes', 'base-change', 'proposal.md'), '# base')
    mkdirSync(join(repo, 'openspec', 'changes', 'archive', '2026-10-01-shipped'), { recursive: true })
    writeFileSync(join(repo, 'openspec', 'changes', 'archive', '2026-10-01-shipped', 'proposal.md'), '# shipped')
    git('add', '-A'); git('commit', '-qm', 'base')
    const base = git('rev-parse', 'HEAD')
    mkdirSync(join(repo, 'openspec', 'changes', 'kanban-board'), { recursive: true })
    writeFileSync(join(repo, 'openspec', 'changes', 'kanban-board', 'proposal.md'), '# derived by this Intent')
    expect(flowChangeHolder(repo, base, 'base-change')).toBe('taken')
    expect(flowChangeHolder(repo, base, 'shipped')).toBe('taken')
    expect(flowChangeHolder(repo, base, 'kanban-board')).toBe('own')
    expect(flowChangeHolder(repo, base, 'new-name')).toBe('free')
    expect(flowChangeHolder(repo, null, 'kanban-board')).toBe('taken')
    expect(flowChangeId('Base change', (id) => flowChangeHolder(repo, base, id))).toBe('base-change-2')
  })

  it('re-derives the Intent\'s own earlier change in place (legacy addenda name too); title-based only for the first derivation', () => {
    const repo = mkdtempSync(join(tmpdir(), 'flow-change-seed-'))
    const git = (...args: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim()
    git('init', '-q')
    mkdirSync(join(repo, 'openspec', 'changes', 'base-change'), { recursive: true })
    writeFileSync(join(repo, 'openspec', 'changes', 'base-change', 'proposal.md'), '# base')
    git('add', '-A'); git('commit', '-qm', 'base')
    const base = git('rev-parse', 'HEAD')
    expect(flowDerivationChangeId(repo, { baseSha: base, changeId: null }, 'Arkanoid power-ups')).toBe('arkanoid-power-ups')
    mkdirSync(join(repo, 'openspec', 'changes', 'ticket-8-addenda-3e1942024602'), { recursive: true })
    writeFileSync(join(repo, 'openspec', 'changes', 'ticket-8-addenda-3e1942024602', 'proposal.md'), '# derived')
    expect(flowDerivationChangeId(repo, { baseSha: base, changeId: 'ticket-8-addenda-3e1942024602' }, 'Arkanoid power-ups')).toBe('ticket-8-addenda-3e1942024602')
    // Someone else's change (present at the base), a vanished one or a malformed id never wins.
    expect(flowDerivationChangeId(repo, { baseSha: base, changeId: 'base-change' }, 'Arkanoid power-ups')).toBe('arkanoid-power-ups')
    expect(flowDerivationChangeId(repo, { baseSha: base, changeId: 'gone' }, 'Arkanoid power-ups')).toBe('arkanoid-power-ups')
    expect(flowDerivationChangeId(repo, { baseSha: base, changeId: '../base-change' }, 'Arkanoid power-ups')).toBe('arkanoid-power-ups')
  })

  it('takes the one change the session kept itself, whatever it named it, and never guesses between two', () => {
    const repo = mkdtempSync(join(tmpdir(), 'flow-change-kept-'))
    const git = (...args: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim()
    const change = (name: string, files = ['.openspec.yaml', 'design.md', 'tasks.md']) => { mkdirSync(join(repo, 'openspec', 'changes', name), { recursive: true }); for (const file of files) writeFileSync(join(repo, 'openspec', 'changes', name, file), 'x') }
    git('init', '-q')
    change('base-change')
    git('add', '-A'); git('commit', '-qm', 'base')
    const base = git('rev-parse', 'HEAD')
    // Someone else's change (at the base) and a half-written directory say nothing.
    change('notes-only', ['proposal.md'])
    expect(flowDerivationChangeId(repo, { baseSha: base, changeId: null }, 'Arkanoid power-ups')).toBe('arkanoid-power-ups')
    change('power-ups-for-the-paddle')
    expect(flowDerivationChangeId(repo, { baseSha: base, changeId: null }, 'Arkanoid power-ups')).toBe('power-ups-for-the-paddle')
    // The change a run recorded for this Intent still wins.
    change('ticket-8-addenda-3e1942024602')
    expect(flowDerivationChangeId(repo, { baseSha: base, changeId: 'ticket-8-addenda-3e1942024602' }, 'Arkanoid power-ups')).toBe('ticket-8-addenda-3e1942024602')
    // Two kept changes and no record: neither is taken.
    expect(flowDerivationChangeId(repo, { baseSha: base, changeId: null }, 'Arkanoid power-ups')).toBe('arkanoid-power-ups')
  })
})
