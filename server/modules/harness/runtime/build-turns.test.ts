import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { acceptCriteria, applyReaderPass, markDelivered, saveSpec, setRule, startBuilding, stopBuilding, type SpecMode } from '../../specs/domain/spec-record'
import { changeSpec } from '../../specs/runtime/spec-records'
import { BUILD_INSTRUCTIONS, modeInstructions } from '../domain/instructions'
import { DEFINE_INSTRUCTIONS } from '../../missions/runtime/agent-operator-prompt'
import { FakeOwnership } from '../__fixtures__/fake-ownership'
import type { BuildEnv } from './build-service'
import { createBuildTurnContext } from './build-turns'
import { presentIntent } from './intent-service'
import { writeSpecWorkspace } from './spec-workspace'

let root: string, env: BuildEnv
const context = (prepareTurn?: () => void) => createBuildTurnContext({ conversationProject: id => id.startsWith('conv') ? 'p1' : null, envFor: id => id === 'p1' ? env : null, ...(prepareTurn ? { prepareTurn } : {}) })

function spec(conversationId: string, mode?: SpecMode, repositories = 1): number {
  const id = presentIntent(env, { conversationId }, { title: 'Export customers', problem: 'People copy the list by hand.', outcome: 'The list can be exported.', criteria: [{ text: 'There is an Export button.' }, { text: 'It looks tidy.', kind: 'judgement' }],
    constraints: ['No new dependency.'], openQuestions: [{ question: 'Comma or semicolon?', delegated: true }] }, 'person').record.id
  changeSpec(env, id, (record, at) => { const saved = saveSpec(applyReaderPass(acceptCriteria(record, undefined, at), [], text => text, at), at); return mode ? startBuilding(saved, mode, at, conversationId) : saved })
  if (mode) writeSpecWorkspace(env.projectHome, id, { createdAt: '', repositories: Array.from({ length: repositories }, (_, index) => ({ id: `r${index}`, name: `Repo ${index}`, path: path.join(root, `wt${index}`), baseSha: 'a'.repeat(40), branch: 'spec/7-export' })) })
  return id
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'build-turns-'))
  fs.mkdirSync(path.join(root, 'project', '.specrails'), { recursive: true })
  env = { projectHome: path.join(root, 'home'), ticketStorePath: path.join(root, 'project', '.specrails', 'local-tickets.json'), projectChecks: () => ({ checks: [], setup: [] }), verification: { verify: vi.fn(), baseline: vi.fn(), identify: vi.fn() } }
})
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }) })

describe('a conversation that builds a Spec', () => {
  it('only reads while the Spec is defined or waits; it writes, in the Spec’s checkout, once the build has started', () => {
    const turns = context()
    presentIntent(env, { conversationId: 'conv-intent' }, { title: 'T' }, 'agent')
    expect(turns.forConversation('conv-intent')).toBeNull()
    spec('conv-saved')
    expect(turns.forConversation('conv-saved')).toBeNull()
    expect(turns.forConversation('other')).toBeNull()
    const id = spec('conv-1', 'live')
    expect(turns.forConversation('conv-1')).toMatchObject({ flowId: `spec-${id}`, cwd: path.join(root, 'wt0'), branch: 'spec/7-export', coreSessionId: `flow:spec-${id}`, systemPrompt: BUILD_INSTRUCTIONS, policy: { permissions: 'bypass', tools: { mode: 'default' } } })
    // A delivered Spec can still be worked on (its checks may fail).
    changeSpec(env, id, (record, at) => markDelivered(record, { branch: 'spec/7-export', commit: 'sha' }, at))
    expect(turns.forConversation('conv-1')).not.toBeNull()
  })

  it('keeps a stopped Spec with its builder, told to change nothing until the build starts again', async () => {
    const turns = context()
    const id = spec('conv-1', 'alone')
    const first = turns.forConversation('conv-1')!
    await turns.briefingDelivered!('conv-1')
    // The rail stops: the turn that leaves written where the work is goes to the session that did it.
    changeSpec(env, id, (record, at) => stopBuilding(record, { rule: 'budget', reason: 'The limit ran out.' }, at))
    const stopped = turns.forConversation('conv-1')!
    expect(stopped).toMatchObject({ flowId: first.flowId, cwd: first.cwd, coreSessionId: first.coreSessionId })
    expect(stopped.briefing).toBe(modeInstructions('stopped'))
    expect(stopped.briefing).toContain('Change nothing in the checkout')
    await turns.briefingDelivered!('conv-1')
    expect(turns.forConversation('conv-1')!.briefing).toBeUndefined()
    // Relaunched, the same session goes on and is told it is alone again.
    changeSpec(env, id, (record, at) => startBuilding(record, 'alone', at))
    expect(turns.forConversation('conv-1')).toMatchObject({ coreSessionId: first.coreSessionId, briefing: modeInstructions('alone') })
  })

  it('is told the Spec once, on its first turn, and how to behave whenever who is present changes', async () => {
    const turns = context()
    const id = spec('conv-1', 'live')
    changeSpec(env, id, (record, at) => setRule(record, 'budget', { minutes: 90, spendUsd: null }, at))
    const first = turns.forConversation('conv-1')!.briefing!
    expect(first).toContain(`# The Spec you are building (${id})`)
    expect(first).toContain('- C1: There is an Export button.')
    expect(first).toContain('- C2 (for the person to judge): It looks tidy.')
    expect(first).toContain('Left for you to decide (record each with decide):\n- Comma or semicolon?')
    expect(first).toContain('Budget: 90 minutes of work, no spend limit.')
    expect(first).toContain('The person is here.')
    await turns.briefingDelivered!('conv-1', `spec-${id}`)
    expect(turns.forConversation('conv-1')!.briefing).toBeUndefined()
    changeSpec(env, id, (record, at) => startBuilding(record, 'alone', at))
    const alone = turns.forConversation('conv-1')!.briefing!
    expect(alone).toContain('You are alone. Nobody will answer.')
    expect(alone).not.toContain('# The Spec you are building')
    await turns.briefingDelivered!('conv-1', `spec-${id}`)
    expect(turns.forConversation('conv-1')!.briefing).toBeUndefined()
  })

  it('gets a new session, told the Spec again, when the old one can no longer serve it', async () => {
    const turns = context()
    const id = spec('conv-1', 'alone')
    await turns.briefingDelivered!('conv-1', `spec-${id}`)
    const renewed = (await turns.renewSession!('conv-1', `spec-${id}`))!
    expect(renewed.coreSessionId).toBe(`flow:spec-${id}:1`)
    expect(renewed.briefing).toContain('# The Spec you are building')
    expect((await turns.renewSession!('conv-1', `spec-${id}`))!.coreSessionId).toBe(`flow:spec-${id}:2`)
    // Nothing of the old Intent: no handoff note to read, no offer to make.
    expect('handoff' in turns || 'offerable' in turns).toBe(false)
  })

  it('names every checkout when the Spec spans several repositories, and prepares the turn', () => {
    const prepare = vi.fn(() => { throw new Error('the preparation failed') })
    const turns = context(prepare)
    spec('conv-1', 'alone', 2)
    expect(turns.forConversation('conv-1')).toMatchObject({ cwd: path.join(root, 'wt0'), worktrees: [{ name: 'Repo 0', path: path.join(root, 'wt0') }, { name: 'Repo 1', path: path.join(root, 'wt1') }] })
    expect(prepare).toHaveBeenCalledTimes(1)
  })

  it('carries instructions that are the same on every turn and say what the design promised', () => {
    for (const phrase of ['The Spec is done when Specrails accepts its delivery', 'look at spec', 'record it with decide at that moment', 'Leave a proof for every criterion', 'verify is for before delivering', 'preexisting or flaky is not yours',
      'Never pass by lowering the bar', 'try once more', 'Never commit in order to deliver', 'You cannot change them']) expect(BUILD_INSTRUCTIONS, phrase).toContain(phrase)
    expect(BUILD_INSTRUCTIONS).not.toMatch(/orchestrat|delegate the|OpenSpec|scribe/i)
    for (const phrase of ['specrails_mission(intent)', 'what and why,\n  never how', 'none counts until the user accepts it', 'check true', 'is the user\'s act']) expect(DEFINE_INSTRUCTIONS, phrase).toContain(phrase)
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
