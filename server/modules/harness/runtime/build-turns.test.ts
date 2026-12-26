import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { acceptCriteria, amend, applyReaderPass, closeSpec, decideAmendment, markDelivered, saveSpec, setRule, startBuilding, stopBuilding, type SpecMode } from '../../specs/domain/spec-record'
import { changeSpec } from '../../specs/runtime/spec-records'
import { BUILD_INSTRUCTIONS, modeInstructions } from '../domain/instructions'
import { DEFINE_INSTRUCTIONS } from '../../missions/runtime/agent-operator-prompt'
import { FakeOwnership } from '../__fixtures__/fake-ownership'
import type { BuildEnv } from './build-service'
import { briefAgain, createBuildTurnContext, undoBuildSession } from './build-turns'
import { presentIntent } from './intent-service'
import { storeVerification, writeSpecWorkspace } from './spec-workspace'
import { startBuild, type BuildStartDeps } from './start-build'
import { allAccepted } from '../../accepted-commands/__fixtures__/all-accepted'
import { resetBrowseToolForTests } from '../../browser/runtime/run-browse-tool'
import { runPortLeases } from '../../terminals/runtime/run-port-leases'
import { PERSON } from '../../specs/domain/spec-history'

let root: string, env: BuildEnv
const context = (prepareTurn?: () => void) => createBuildTurnContext({ conversationProject: id => id.startsWith('conv') ? 'p1' : null, envFor: id => id === 'p1' ? env : null, ...(prepareTurn ? { prepareTurn } : {}) })

function spec(conversationId: string, mode?: SpecMode, repositories = 1): number {
  const id = presentIntent(PERSON, env, { conversationId }, { title: 'Export customers', problem: 'People copy the list by hand.', outcome: 'The list can be exported.', criteria: [{ text: 'There is an Export button.' }, { text: 'It looks tidy.', kind: 'judgement' }],
    constraints: ['No new dependency.'], openQuestions: [{ question: 'Comma or semicolon?', delegated: true }] }, 'person').record.id
  changeSpec(PERSON, env, id, (record, at) => { const saved = saveSpec(applyReaderPass(acceptCriteria(record, undefined, at), [], text => text, at), at); return mode ? startBuilding(saved, mode, at, conversationId) : saved })
  if (mode) writeSpecWorkspace(env.projectHome, id, { createdAt: '', repositories: Array.from({ length: repositories }, (_, index) => ({ id: `r${index}`, name: `Repo ${index}`, path: path.join(root, `wt${index}`), baseSha: 'a'.repeat(40), branch: 'spec/7-export' })) })
  return id
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'build-turns-'))
  fs.mkdirSync(path.join(root, 'project', '.specrails'), { recursive: true })
  env = { projectHome: path.join(root, 'home'), ticketStorePath: path.join(root, 'project', '.specrails', 'local-tickets.json'), projectChecks: () => ({ checks: [], setup: [] }), commands: allAccepted, verification: { verify: vi.fn(), baseline: vi.fn(), identify: vi.fn() } }
})
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }) })

describe('a conversation that builds a Spec', () => {
  it('only reads while the Spec is defined or waits; it writes, in the Spec’s checkout, once the build has started', () => {
    const turns = context()
    presentIntent(PERSON, env, { conversationId: 'conv-intent' }, { title: 'T' }, 'agent')
    expect(turns.forConversation('conv-intent')).toBeNull()
    spec('conv-saved')
    expect(turns.forConversation('conv-saved')).toBeNull()
    expect(turns.forConversation('other')).toBeNull()
    const id = spec('conv-1', 'live')
    expect(turns.forConversation('conv-1')).toMatchObject({ flowId: `spec-${id}`, cwd: path.join(root, 'wt0'), branch: 'spec/7-export', coreSessionId: `flow:spec-${id}`, systemPrompt: BUILD_INSTRUCTIONS, policy: { permissions: 'bypass', tools: { mode: 'default' } } })
    // A delivered Spec can still be worked on (its checks may fail).
    changeSpec(PERSON, env, id, (record, at) => markDelivered(record, { branch: 'spec/7-export', commit: 'sha' }, at))
    expect(turns.forConversation('conv-1')).not.toBeNull()
  })

  it('keeps a stopped Spec with its builder, told to change nothing until the build starts again', async () => {
    const turns = context()
    const id = spec('conv-1', 'alone')
    const first = turns.forConversation('conv-1')!
    await turns.briefingDelivered!('conv-1')
    // The rail stops: the turn that leaves written where the work is goes to the session that did it.
    changeSpec(PERSON, env, id, (record, at) => stopBuilding(record, { rule: 'budget', reason: 'The limit ran out.' }, at))
    const stopped = turns.forConversation('conv-1')!
    expect(stopped).toMatchObject({ flowId: first.flowId, cwd: first.cwd, coreSessionId: first.coreSessionId })
    expect(stopped.briefing).toBe(modeInstructions('stopped'))
    expect(stopped.briefing).toContain('Change nothing in the checkout')
    await turns.briefingDelivered!('conv-1')
    expect(turns.forConversation('conv-1')!.briefing).toBeUndefined()
    // Relaunched, the same session goes on and is told it is alone again.
    changeSpec(PERSON, env, id, (record, at) => startBuilding(record, 'alone', at))
    expect(turns.forConversation('conv-1')).toMatchObject({ coreSessionId: first.coreSessionId, briefing: modeInstructions('alone') })
  })

  it('is told the Spec once, on its first turn, and how to behave whenever who is present changes', async () => {
    const turns = context()
    const id = spec('conv-1', 'live')
    changeSpec(PERSON, env, id, (record, at) => setRule(record, 'budget', { minutes: 90, spendUsd: null }, at))
    const first = turns.forConversation('conv-1')!.briefing!
    expect(first).toContain(`# The Spec you are building (${id})`)
    expect(first).toContain('- C1: There is an Export button.')
    expect(first).toContain('- C2 (for the person to judge): It looks tidy.')
    expect(first).toContain('Left for you to decide (record each):\n- Comma or semicolon?')
    expect(first).toContain('Budget: 90 minutes of work, no spend limit.')
    expect(first).toContain('The person is here.')
    await turns.briefingDelivered!('conv-1', `spec-${id}`)
    expect(turns.forConversation('conv-1')!.briefing).toBeUndefined()
    changeSpec(PERSON, env, id, (record, at) => startBuilding(record, 'alone', at))
    const alone = turns.forConversation('conv-1')!.briefing!
    expect(alone).toContain('You are alone. Nobody will answer.')
    expect(alone).not.toContain('# The Spec you are building')
    await turns.briefingDelivered!('conv-1', `spec-${id}`)
    expect(turns.forConversation('conv-1')!.briefing).toBeUndefined()
  })

  it('is told what this computer knows of the project: its files, what was seen to work, and what opens its pages in a test', () => {
    const id = spec('conv-1', 'alone'), checkout = path.join(root, 'wt0')
    changeSpec(PERSON, env, id, record => ({ ...record, found: { places: [], commands: ['npm test', 'npm run lint'] } }))
    expect(context().forConversation('conv-1')!.briefing).not.toMatch(/seen to work|page\.mjs/)
    fs.mkdirSync(checkout, { recursive: true })
    fs.writeFileSync(path.join(checkout, 'package.json'), '{}'); fs.writeFileSync(path.join(checkout, 'index.html'), '<!doctype html><p>Shop</p>')
    execFileSync('git', ['init', '-q'], { cwd: checkout }); execFileSync('git', ['add', '.'], { cwd: checkout })
    storeVerification(env.projectHome, id, { baseline: { commands: [{ key: 'k', repositoryId: 'r0', command: 'npm test --silent', cwd: '.', classification: 'green' }] } })
    const told = context().forConversation('conv-1')!.briefing!
    expect(told).toContain('(nobody has tried them):\n- npm run lint\n')
    expect(told).toContain('Commands seen to work here:\n- npm test\n')
    expect(told).toContain('The files of the project, all 2 of them:\n- at the top: index.html, package.json\n')
    const [, driver] = /cp "([^"]+page\.mjs)"/.exec(told)!
    expect(fs.readFileSync(driver!, 'utf8')).toContain('export async function openPage')
    expect(fs.readdirSync(checkout).sort()).toEqual(['.git', 'index.html', 'package.json'])
    // The browser of Specrails is told where its shell has it, and nowhere else.
    expect(told).not.toContain('SPECRAILS_BROWSE')
    resetBrowseToolForTests('/tools/specrails-browse')
    const ports = vi.spyOn(runPortLeases, 'env').mockImplementation(where => where === checkout ? { PORT: '4310' } : {} as Record<string, string>)
    try { expect(context().forConversation('conv-1')!.briefing).toContain('your shell has "$SPECRAILS_BROWSE" (--help)') } finally { resetBrowseToolForTests(); ports.mockRestore() }
  })

  it('gets a new session, told the Spec again, when the old one can no longer serve it', async () => {
    const turns = context()
    const id = spec('conv-1', 'alone')
    await turns.briefingDelivered!('conv-1', `spec-${id}`)
    const renewed = (await turns.renewSession!('conv-1', `spec-${id}`))!
    expect(renewed.coreSessionId).toBe(`flow:spec-${id}:conv-1:p1:1`)
    expect(renewed.briefing).toContain('# The Spec you are building')
    expect((await turns.renewSession!('conv-1', `spec-${id}`))!.coreSessionId).toBe(`flow:spec-${id}:conv-1:p1:2`)
    // Nothing of the old Intent: no handoff note to read, no offer to make.
    expect('handoff' in turns || 'offerable' in turns).toBe(false)
  })

  it('is handed what only this computer knows: what became of what was found, and the files that go with it', () => {
    const id = spec('conv-1', 'live')
    // Its checkout cannot be read here: that is no reason to stay without a turn.
    env.filesOf = vi.fn(() => ['/home/specs/1/sketch.html'])
    changeSpec(PERSON, env, id, record => ({ ...record, found: { at: '', places: [{ path: 'src/list.ts', why: 'the rows' }], commits: [{ repositoryId: 'r0', sha: 'b'.repeat(40) }] } }))
    expect(context().forConversation('conv-1')!.briefing).toContain('- src/list.ts: the rows [changed since: read it]')
    expect(context().forConversation('conv-1')!.briefing).toContain('- /home/specs/1/sketch.html')
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    env.filesOf = () => { throw new Error('no folder') }
    expect(context().forConversation('conv-1')!.briefing).toContain('# The Spec you are building')
    expect(warned).toHaveBeenCalledTimes(1)
    warned.mockRestore()
  })

  it('names every checkout when the Spec spans several repositories, and prepares the turn', () => {
    const prepare = vi.fn(() => { throw new Error('the preparation failed') })
    const turns = context(prepare)
    spec('conv-1', 'alone', 2)
    expect(turns.forConversation('conv-1')).toMatchObject({ cwd: path.join(root, 'wt0'), worktrees: [{ name: 'Repo 0', path: path.join(root, 'wt0') }, { name: 'Repo 1', path: path.join(root, 'wt1') }] })
    expect(prepare).toHaveBeenCalledTimes(1)
  })

  it('carries instructions that are the same on every turn and say what the design promised', () => {
    for (const phrase of ['The Spec is done when Specrails accepts its delivery', 'Look at spec', 'record with its reason: decide, or decisions in deliver', 'Leave a proof for every criterion', 'preexisting or flaky is not yours',
      'Never pass by lowering the bar', 'try once more', 'Never commit in order to deliver', 'You cannot change the rules of the Spec']) expect(BUILD_INSTRUCTIONS, phrase).toContain(phrase)
    expect(BUILD_INSTRUCTIONS).not.toMatch(/orchestrat|delegate the|OpenSpec|scribe/i)
    for (const phrase of ['specrails_mission(intent)', 'never how', 'nothing is built until they agree', 'Agreeing is theirs']) expect(DEFINE_INSTRUCTIONS, phrase).toContain(phrase)
  })
})

describe('the session a Spec is built in', () => {
  const stateFile = (id: number, on = env) => path.join(on.projectHome, 'specs', String(id), 'build-session.json')
  const REPOSITORY = { id: 'r0', name: 'Shop', isPrimary: true }
  const left: Array<[string, string]> = []
  const deps = (projectId = 'p1'): BuildStartDeps => ({ repositories: () => [REPOSITORY], prepare: async () => ({ worktreePath: path.join(root, 'wt', projectId), branch: 'spec/1-export', baseSha: 'a'.repeat(40), initialSha: 'a'.repeat(40) }),
    leave: async session => { left.push([session.conversationId, session.coreSessionId(projectId)]) } })
  const other = (): BuildEnv => { fs.mkdirSync(path.join(root, 'notes', '.specrails'), { recursive: true }); return { ...env, projectHome: path.join(root, 'notes-home'), ticketStorePath: path.join(root, 'notes', '.specrails', 'local-tickets.json') } }
  /** The turn of a conversation, asked as after a restart: nothing but what is on the disk. */
  const turnOf = (conversationId: string) => context().forConversation(conversationId)!
  /** A Spec whose build an earlier version started in `conv-1`: `state` is what it left of its session. */
  const startedBefore = (state?: object): number => {
    const id = spec('conv-1', 'live')
    if (state) fs.writeFileSync(stateFile(id), JSON.stringify(state))
    return id
  }
  beforeEach(() => { left.length = 0 })

  it('is of its conversation and its project: two projects can both build their Spec #1, also when one mission built both', async () => {
    const notes = other(), projects: Record<string, BuildEnv> = { p1: env, p2: notes }, pinned: Record<string, string> = { 'conv-1': 'p1', 'conv-2': 'p2' }
    const turns = createBuildTurnContext({ conversationProject: id => pinned[id] ?? null, envFor: id => projects[id] ?? null })
    const saved = (on: BuildEnv, conversationId: string): number => { const mine = env; env = on; try { return spec(conversationId) } finally { env = mine } }
    expect([saved(env, 'conv-1'), saved(notes, 'conv-2')]).toEqual([1, 1])
    await startBuild(PERSON, env, 1, 'live', deps('p1'), 'conv-1')
    await startBuild(PERSON, notes, 1, 'live', deps('p2'), 'conv-2')
    const names = [turns.forConversation('conv-1')!.coreSessionId, turns.forConversation('conv-2')!.coreSessionId]
    // The mission of the first one is pinned to the other project, and builds the Spec #1 of that one too.
    pinned['conv-1'] = 'p2'
    await startBuild(PERSON, notes, 1, 'live', deps('p2'), 'conv-1')
    names.push(turns.forConversation('conv-1')!.coreSessionId)
    expect(new Set(names).size).toBe(3)
    // Whoever reads them (usage, renewal, the end of a session) knows a build session by how its name begins.
    for (const name of names) expect(name).toMatch(/^flow:spec-1:/)
  })

  it('goes on while the same conversation builds, live or alone, stopped or not: nothing is closed', async () => {
    const id = spec('conv-1')
    await startBuild(PERSON, env, id, 'live', deps(), 'conv-1')
    const first = turnOf('conv-1')
    expect(first.briefing).toContain('# The Spec you are building')
    await context().briefingDelivered!('conv-1', first.flowId)
    await startBuild(PERSON, env, id, 'alone', deps())
    changeSpec(PERSON, env, id, (record, at) => stopBuilding(record, { rule: 'budget', reason: 'The limit ran out.' }, at))
    await startBuild(PERSON, env, id, 'live', deps(), 'conv-1')
    expect(turnOf('conv-1')).toMatchObject({ coreSessionId: first.coreSessionId })
    expect(turnOf('conv-1').briefing).toBeUndefined()
    expect(left).toEqual([])
  })

  it('lets whoever defined it go on with what it read, live and once: nobody else, not on a rail, and not after its first turn', async () => {
    const here = spec('conv-1'), elsewhere = spec('conv-2'), rail = spec('conv-3')
    await startBuild(PERSON, env, here, 'live', deps(), 'conv-1')
    await startBuild(PERSON, env, elsewhere, 'live', deps(), 'conv-4')
    await startBuild(PERSON, env, rail, 'alone', deps())
    // Its session may keep the instructions it was opened with: the ones for building come in this turn, with the Spec.
    for (const told of [BUILD_INSTRUCTIONS, `# The Spec you are building (${here})`, 'You defined this Spec here', modeInstructions('live')]) expect(turnOf('conv-1').goesOn).toContain(told)
    // Whoever cannot go on is told everything, as anybody else, in a session opened with those instructions.
    for (const only of [BUILD_INSTRUCTIONS, 'You defined this Spec here']) expect(turnOf('conv-1').briefing).not.toContain(only)
    expect(turnOf('conv-1').systemPrompt).toBe(BUILD_INSTRUCTIONS)
    expect([turnOf('conv-4').goesOn, turnOf('conv-3').goesOn]).toEqual([undefined, undefined])
    await context().briefingDelivered!('conv-1', `spec-${here}`)
    expect(turnOf('conv-1').goesOn).toBeUndefined()
    // Told again whole (its record changed where it could not see it), it is in the session it already had.
    briefAgain(env, here)
    expect(turnOf('conv-1')).toMatchObject({ briefing: expect.stringContaining('# The Spec you are building') })
    expect(turnOf('conv-1').goesOn).toBeUndefined()
  })

  it('of a start that was undone is left, and the Spec is again as if nobody had built it', async () => {
    const id = spec('conv-1')
    expect(undoBuildSession(env, id)).toBeUndefined()
    await startBuild(PERSON, env, id, 'live', deps(), 'conv-1')
    const first = turnOf('conv-1')
    await context().briefingDelivered!('conv-1', first.flowId)
    const session = undoBuildSession(env, id)!
    expect([session.conversationId, session.flowId, session.coreSessionId('p1')]).toEqual(['conv-1', first.flowId, first.coreSessionId])
    // Agreed again there: another session, and it goes on with what it read. In another mission, that one is told everything.
    await startBuild(PERSON, env, id, 'live', deps(), 'conv-1')
    expect(turnOf('conv-1').coreSessionId).not.toBe(first.coreSessionId)
    expect(turnOf('conv-1').goesOn).toContain('You defined this Spec here')
    undoBuildSession(env, id)
    await startBuild(PERSON, env, id, 'live', deps(), 'conv-2')
    expect(turnOf('conv-2').goesOn).toBeUndefined()
    expect(turnOf('conv-2').briefing).toContain('# The Spec you are building')
  })

  it('is not shared when another conversation goes on with the Spec: that one starts its own, told the Spec whole, and the one before is closed', async () => {
    const id = spec('conv-1')
    await startBuild(PERSON, env, id, 'live', deps(), 'conv-1')
    const first = turnOf('conv-1')
    await context().briefingDelivered!('conv-1', first.flowId)
    await startBuild(PERSON, env, id, 'live', deps(), 'conv-2')
    const second = turnOf('conv-2')
    expect(second.coreSessionId).not.toBe(first.coreSessionId)
    expect(second.briefing).toContain('# The Spec you are building')
    expect(turnOf('conv-1')).toBeNull()
    expect(left).toEqual([['conv-1', first.coreSessionId]])
    // A turn of the first one that ends late has told the second one nothing.
    await context().briefingDelivered!('conv-1', first.flowId)
    expect(turnOf('conv-2').briefing).toBe(second.briefing)
    // Back in the first one: the session it had was closed, so it is a third one.
    await startBuild(PERSON, env, id, 'live', deps(), 'conv-1')
    expect([first.coreSessionId, second.coreSessionId]).not.toContain(turnOf('conv-1').coreSessionId)
    expect(left.at(-1)).toEqual(['conv-2', second.coreSessionId])
  })

  it('is closed before the start answers, and one that cannot be closed holds no build back', async () => {
    const id = spec('conv-1')
    await startBuild(PERSON, env, id, 'live', deps(), 'conv-1')
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    let closed = false
    await startBuild(PERSON, env, id, 'live', { ...deps(), leave: async () => { await new Promise(resolve => setTimeout(resolve, 20)); closed = true; throw new Error('Core is away') } }, 'conv-2')
    expect([closed, turnOf('conv-2').cwd, warned.mock.calls.length]).toEqual([true, path.join(root, 'wt', 'p1'), 1])
    warned.mockRestore()
  })

  it.each([
    ['at its first session', { generation: 0, briefed: true, modeTold: 'live' }, ''],
    ['after a renewal', { generation: 2, briefed: true, modeTold: 'live' }, ':2'],
  ])('of a build that was under way when the app was updated goes on with its name and what it was told, %s', async (_when, state, generation) => {
    const id = startedBefore(state)
    expect(turnOf('conv-1')).toMatchObject({ coreSessionId: `flow:spec-${id}${generation}` })
    expect(turnOf('conv-1').briefing).toBeUndefined()
    // Launched again in the same mission, and told of a change: still that agent.
    await startBuild(PERSON, env, id, 'alone', deps())
    await context().briefingDelivered!('conv-1', `spec-${id}`)
    await startBuild(PERSON, env, id, 'live', deps(), 'conv-1')
    expect(turnOf('conv-1').coreSessionId).toBe(`flow:spec-${id}${generation}`)
    expect(left).toEqual([])
    // Only another mission starts one of its own, and that name is the one to close.
    await startBuild(PERSON, env, id, 'live', deps(), 'conv-2')
    expect(turnOf('conv-2').coreSessionId).toMatch(new RegExp(`^flow:spec-${id}:conv-2:p1:`))
    expect(turnOf('conv-2').briefing).toContain('# The Spec you are building')
    expect(left).toEqual([['conv-1', `flow:spec-${id}${generation}`]])
  })

  it('of a build updated in the middle of its first turn, which had left nothing written, goes on too', async () => {
    const id = startedBefore()
    expect(turnOf('conv-1').coreSessionId).toBe(`flow:spec-${id}`)
    await context().briefingDelivered!('conv-1', `spec-${id}`)
    await startBuild(PERSON, env, id, 'live', deps(), 'conv-1')
    expect(turnOf('conv-1')).toMatchObject({ coreSessionId: `flow:spec-${id}` })
    expect(turnOf('conv-1').briefing).toBeUndefined()
  })

  it('takes nothing for told that a turn of another Spec of the same conversation was told', async () => {
    const first = spec('conv-1'), second = spec('conv-1')
    await startBuild(PERSON, env, first, 'live', deps(), 'conv-1')
    changeSpec(PERSON, env, first, (record, at) => stopBuilding(record, { rule: 'budget', reason: 'The limit ran out.' }, at))
    await startBuild(PERSON, env, second, 'live', deps(), 'conv-1')
    const building = turnOf('conv-1')
    expect(building.flowId).toBe(`spec-${second}`)
    await context().briefingDelivered!('conv-1', `spec-${first}`)
    expect(turnOf('conv-1').briefing).toBe(building.briefing)
  })
})

describe('what changes in the criteria of a Spec while it is built', () => {
  type Change = Partial<Parameters<typeof amend>[1]> & { change: Parameters<typeof amend>[1]['change'] }
  const said = { text: 'Name the file after the day.', at: '2026-01-01T00:00:00.000Z', messageId: 'm1' }
  const added: Change = { change: 'added', text: 'The file is named after the day.', shown: 'A test that reads its name.' }
  const isNew = '- C3 is new: The file is named after the day. Shown by: A test that reads its name.'
  const change = (id: number, input: Change) => changeSpec(PERSON, env, id, (record, at) => amend(record, { reason: 'It was asked for.', by: 'person', ...input }, record.mode!, at).record)
  function building(mode: SpecMode, reached = true) {
    const tellNow = vi.fn(async (_conversationId: string, _text: string) => reached)
    const turns = createBuildTurnContext({ conversationProject: () => 'p1', envFor: () => env, tellNow }), id = spec('conv-1', mode)
    return { id, tellNow, turns, first: turns.forConversation('conv-1')!, briefing: () => turns.forConversation('conv-1')!.briefing }
  }
  /** What a change sets off has been carried out. */
  const settled = async (): Promise<void> => { for (let round = 0; round < 5; round++) await new Promise(resolve => setImmediate(resolve)) }

  it('reaches its agent at its next step, and is not told again', async () => {
    const { id, tellNow, turns, first, briefing } = building('alone')
    change(id, added)
    await settled()
    expect(tellNow.mock.calls).toEqual([['conv-1', expect.stringContaining(isNew)]])
    await turns.briefingDelivered!('conv-1', first.flowId, first.told)
    expect(briefing()).toBeUndefined()
  })

  it('comes with the next turn, and only that, when it could not be told while the agent worked', async () => {
    const { id, turns, first, briefing } = building('alone', false)
    change(id, added)
    await settled()
    await turns.briefingDelivered!('conv-1', first.flowId, first.told)
    const next = turns.forConversation('conv-1')!
    expect(next.briefing).toContain(isNew)
    expect(next.briefing).not.toContain('There is an Export button.')
    await turns.briefingDelivered!('conv-1', next.flowId, next.told)
    expect(briefing()).toBeUndefined()
    change(id, { change: 'retired', criterionId: 'C1' })
    expect(briefing()).toContain('- C1 is not asked for any more.')
  })

  it('is told of what the person answers, and not of what the agent did itself or passed on', async () => {
    const live = building('live')
    change(live.id, { ...added, by: 'agent' })
    change(live.id, { change: 'changed', criterionId: 'C1', text: 'There is a Save button.', by: 'agent' })
    change(live.id, { change: 'changed', criterionId: 'C2', text: 'It looks like the rest.', said })
    await settled()
    expect(live.tellNow).not.toHaveBeenCalled()
    changeSpec(PERSON, env, live.id, (record, at) => decideAmendment(decideAmendment(record, 'A1', false, at), 'A2', true, at))
    await settled()
    expect(live.tellNow.mock.calls.map(([, text]) => text.split('\n').filter(line => line.startsWith('- ')))).toEqual([['- A1 was not accepted: that criterion is not in the Spec.', '- C1 says now: There is a Save button.']])
    // Alone, who passes on what they wrote is the agent of another mission.
    const alone = building('alone')
    change(alone.id, { change: 'changed', criterionId: 'C1', text: 'There is a Save button.', by: 'agent' })
    change(alone.id, { ...added, said })
    await settled()
    expect(alone.tellNow.mock.calls.map(([, text]) => text)).toEqual([expect.stringContaining(isNew)])
  })

  it('is followed until the Spec is over', async () => {
    const { id, tellNow } = building('alone')
    changeSpec(PERSON, env, id, (record, at) => closeSpec(markDelivered(record, { branch: 'spec/7-export', commit: 'sha' }, at), at))
    await settled()
    changeSpec(PERSON, env, id, record => ({ ...record, title: 'Export' }))
    await settled()
    expect(tellNow).not.toHaveBeenCalled()
  })
})

describe('a conversation whose Spec another computer took', () => {
  it('only reads again, and writes once more when it is back', () => {
    const turns = context(), ownership = env.ownership = new FakeOwnership()
    const id = spec('conv-1', 'alone')
    expect(turns.forConversation('conv-1')).not.toBeNull()
    ownership.away.set(`#${id}`, 'MacBook')
    expect(turns.forConversation('conv-1')).toBeNull()
    ownership.away.clear()
    expect(turns.forConversation('conv-1')).not.toBeNull()
  })
})
