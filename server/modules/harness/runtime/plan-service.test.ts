import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SpecChainError } from '../../specs/domain/spec-chain'
import { acceptCriteria, applyReaderPass, saveSpec } from '../../specs/domain/spec-record'
import { changeSpec, intentOfConversation, loadSpec } from '../../specs/runtime/spec-records'
import { readStore } from '../../specs/runtime/ticket-store'
import { FakeOwnership } from '../__fixtures__/fake-ownership'
import type { BuildEnv } from './build-service'
import { chainOfConversation, chainViews, launchChainByPerson, loadChain } from './chain-service'
import { draftPlanOf, presentPlanStep } from './plan-service'
import { allAccepted } from '../../accepted-commands/__fixtures__/all-accepted'
import { PERSON } from '../../specs/domain/spec-history'

let root: string, env: BuildEnv
const intent = (title: string) => ({ title, problem: 'P', outcome: 'O', criteria: [{ text: `${title} is there.` }] })
const save = (id: number): void => { changeSpec(PERSON, env, id, (record, at) => saveSpec(applyReaderPass(acceptCriteria(record, undefined, at), [], text => text, at), at)) }
const code = (act: () => unknown): string | undefined => { try { act(); return undefined } catch (error) { return error instanceof SpecChainError ? error.code : `unexpected: ${String(error)}` } }

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'plan-service-'))
  fs.mkdirSync(path.join(root, 'project', '.specrails'), { recursive: true })
  env = { projectHome: path.join(root, 'home'), ticketStorePath: path.join(root, 'project', '.specrails', 'local-tickets.json'), projectChecks: () => ({ checks: [], setup: [] }), commands: allAccepted, verification: { verify: vi.fn(), baseline: vi.fn(), identify: vi.fn() } }
})
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }) })

describe('a plan: one conversation, several Intents in order', () => {
  it('is nothing more than the conversation\'s own Intent while there is only step 1', () => {
    const first = presentPlanStep(PERSON, env, 'conv-1', 1, intent('Export'), 'agent')
    expect(first).toMatchObject({ created: true, chainChanged: false, record: { state: 'intent', title: 'Export', conversationId: 'conv-1' } })
    expect(first.chain).toBeUndefined()
    expect(chainViews(env)).toEqual([])
    // Step 1 again corrects the same Intent.
    const again = presentPlanStep(PERSON, env, 'conv-1', 1, { title: 'Export customers' }, 'agent')
    expect(again).toMatchObject({ created: false, record: { id: first.record.id, title: 'Export customers' } })
    expect(intentOfConversation(env, 'conv-1')?.id).toBe(first.record.id)
  })

  it('becomes a plan with the second step: a card of its own, in a chain the conversation owns', () => {
    const first = presentPlanStep(PERSON, env, 'conv-1', 1, intent('Export'), 'agent')
    const second = presentPlanStep(PERSON, env, 'conv-1', 2, intent('Import'), 'agent', 'Customers in and out')
    expect(second).toMatchObject({ created: true, chainChanged: true, chain: { id: 'K1', name: 'Customers in and out', state: 'draft', specs: [first.record.id, second.record.id], conversationId: 'conv-1' } })
    // The later steps are not "the Intent of the conversation": that stays step 1, as before any plan.
    expect(second.record.conversationId).toBeUndefined()
    expect(intentOfConversation(env, 'conv-1')?.id).toBe(first.record.id)
    expect(draftPlanOf(env, 'conv-1')?.id).toBe('K1')
    const third = presentPlanStep(PERSON, env, 'conv-1', 3, intent('Merge duplicates'), 'agent')
    expect(third.chain?.specs).toEqual([first.record.id, second.record.id, third.record.id])
    // A step that exists is corrected, by its place; nothing is added.
    const corrected = presentPlanStep(PERSON, env, 'conv-1', 2, { outcome: 'The list can be imported from CSV.' }, 'agent')
    expect(corrected).toMatchObject({ created: false, chainChanged: false, record: { id: second.record.id, outcome: 'The list can be imported from CSV.', title: 'Import' } })
    expect(loadChain(env, 'K1').specs).toHaveLength(3)
    // Its name can change with any step.
    expect(presentPlanStep(PERSON, env, 'conv-1', 1, {}, 'agent', 'Customers').chain).toMatchObject({ name: 'Customers', specs: [first.record.id, second.record.id, third.record.id] })
  })

  it('takes its name from the first step when none is given, and can be named with step 1 alone', () => {
    presentPlanStep(PERSON, env, 'conv-1', 1, intent('Export customers'), 'agent')
    expect(presentPlanStep(PERSON, env, 'conv-1', 2, intent('Import'), 'agent').chain?.name).toBe('Export customers')
    const named = presentPlanStep(PERSON, env, 'conv-2', 1, intent('Only step'), 'agent', 'Milestone 1')
    expect(named).toMatchObject({ created: true, chainChanged: true, chain: { name: 'Milestone 1', specs: [named.record.id] } })
  })

  it('takes a Spec the conversation already saved as its first step', () => {
    const first = presentPlanStep(PERSON, env, 'conv-1', 1, intent('Export'), 'person')
    save(first.record.id)
    const second = presentPlanStep(PERSON, env, 'conv-1', 2, intent('Import'), 'agent')
    expect(second.chain?.specs).toEqual([first.record.id, second.record.id])
  })

  it('refuses a step that is not the next one, and a step that is not a place', () => {
    expect(code(() => presentPlanStep(PERSON, env, 'conv-1', 2, intent('Import'), 'agent'))).toBe('missing-field')
    presentPlanStep(PERSON, env, 'conv-1', 1, intent('Export'), 'agent')
    expect(code(() => presentPlanStep(PERSON, env, 'conv-1', 3, intent('Third'), 'agent'))).toBe('missing-field')
    presentPlanStep(PERSON, env, 'conv-1', 2, intent('Import'), 'agent')
    expect(code(() => presentPlanStep(PERSON, env, 'conv-1', 4, intent('Fourth'), 'agent'))).toBe('missing-field')
    for (const step of [0, -1, 1.5, '2', undefined]) expect(code(() => presentPlanStep(PERSON, env, 'conv-1', step, intent('x'), 'agent'))).toBe('missing-field')
    expect(loadChain(env, 'K1').specs).toHaveLength(2)
  })

  it('starts a new plan once the one before it was launched: the next milestone, in the same conversation', () => {
    const first = presentPlanStep(PERSON, env, 'conv-1', 1, intent('Export'), 'person'), second = presentPlanStep(PERSON, env, 'conv-1', 2, intent('Import'), 'person', 'Milestone 1')
    save(first.record.id); save(second.record.id)
    launchChainByPerson(PERSON, env, 'K1')
    expect(draftPlanOf(env, 'conv-1')).toBeUndefined()
    // The conversation has no Intent of its own now (the first step was saved): step 1 opens a new one.
    const next = presentPlanStep(PERSON, env, 'conv-1', 1, intent('Reports'), 'agent', 'Milestone 2')
    expect(next).toMatchObject({ created: true, chain: { id: 'K2', name: 'Milestone 2', specs: [next.record.id] } })
    expect(next.record.id).not.toBe(first.record.id)
    // Whoever shows the conversation's plan is shown the one being put together or built, not the oldest.
    expect(chainOfConversation(env, 'conv-1')?.id).toBe('K2')
    expect(loadSpec(env, first.record.id).record.state).toBe('saved')
  })
  it('leaves no card behind when another computer has the plan, or the Intent it would start from', () => {
    const ownership = new FakeOwnership()
    const first = presentPlanStep(PERSON, env, 'conv-1', 1, intent('Export'), 'agent')
    env.ownership = ownership
    const cards = (): number => Object.keys(readStore(env.ticketStorePath).tickets).length
    ownership.away.set(`#${first.record.id}`, 'MacBook')
    expect(() => presentPlanStep(PERSON, env, 'conv-1', 2, intent('Import'), 'agent')).toThrow('is being built on MacBook')
    expect(cards()).toBe(1)
    ownership.away.clear()
    presentPlanStep(PERSON, env, 'conv-1', 2, intent('Import'), 'agent')
    ownership.away.set('K1', 'MacBook')
    expect(() => presentPlanStep(PERSON, env, 'conv-1', 3, intent('Reports'), 'agent')).toThrow('Chain K1 is being built on MacBook')
    expect(cards()).toBe(2)
  })
})
