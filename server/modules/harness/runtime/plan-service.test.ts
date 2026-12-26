import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SpecChainError } from '../../specs/domain/spec-chain'
import { acceptCriteria, applyReaderPass, saveSpec } from '../../specs/domain/spec-record'
import { changeSpec, intentOfConversation, loadSpec } from '../../specs/runtime/spec-records'
import { readStore } from '../../specs/runtime/ticket-store'
import { restoreTicket, softDeleteTicket } from '../../specs/runtime/ticket-trash'
import { writeSpecChain } from '../../specs/runtime/spec-record-store'
import { FakeOwnership } from '../__fixtures__/fake-ownership'
import type { BuildEnv } from './build-service'
import { chainOfConversation, chainView, chainViews, launchChainByPerson, loadChain } from './chain-service'
import { draftPlanOf, presentPlanStep, presentSteps } from './plan-service'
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

  it('says of each step, once it is launched, what it asks them that no step before it does', () => {
    const asking = (title: string, ...questions: string[]) => ({ ...intent(title), openQuestions: questions.map(question => ({ question })) })
    for (const [at, step] of [intent('Export'), asking('Import', 'Who may import?'), asking('Merge', 'who may import', 'Which one stays?')].entries()) presentPlanStep(PERSON, env, 'conv-1', at + 1, step, 'agent', 'Customers')
    const asked = (): Array<number | undefined> => chainView(env, loadChain(env, 'K1')).members.map(({ asks }) => asks)
    // While it is a plan its card has the questions.
    expect(asked()).toEqual([undefined, undefined, undefined])
    writeSpecChain(env.projectHome, { ...loadChain(env, 'K1'), state: 'running' })
    expect(asked()).toEqual([undefined, 1, 1])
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

  const several = (steps: unknown[], name?: string) => presentSteps(PERSON, env, 'conv-1', { entries: steps, name }, 'agent', () => ({}))
  it('takes all its steps at once, in the order they come, or by the place each one says', () => {
    const { steps, refused, chain, chainChanged } = several([intent('Export'), intent('Import'), intent('Merge duplicates')], 'Customers')
    expect([steps.map(({ step, record }) => [step, record.title]), refused, chainChanged]).toEqual([[[1, 'Export'], [2, 'Import'], [3, 'Merge duplicates']], [], true])
    expect(chain).toMatchObject({ name: 'Customers', specs: steps.map(({ record }) => record.id) })
    // More of them in another call, and a correction of one that says its place, or only its title.
    expect(several([{ ...intent('Reports'), step: 4 }, { ...intent('Alerts'), step: '5' }]).chain?.specs).toHaveLength(5)
    const again = several([{ step: 2, keep: true, outcome: 'It takes a CSV.' }, { ...intent('Export'), outcome: 'It gives a CSV.' }])
    expect(again).toMatchObject({ chainChanged: false, steps: [{ step: 2, created: false, record: { title: 'Import', outcome: 'It takes a CSV.' } }, { step: 1, created: false, record: { outcome: 'It gives a CSV.' } }] })
    expect(loadChain(env, 'K1').specs).toHaveLength(5)
  })
  it('never writes over the first step what does not say which step it is', () => {
    several([intent('Export'), intent('Import'), intent('Reports')])
    const alone = (entry: object) => presentSteps(PERSON, env, 'conv-1', { entries: [entry], isList: false }, 'agent', () => ({}))
    const before = [1, 2, 3].map(id => loadSpec(env, id).record)
    const lost = { steps: [], refused: [{ reason: 'This plan has 3 steps: say in step which one (1 "Export", 2 "Import", 3 "Reports").' }] }
    expect(alone({ keep: true, title: 'Export the list', criteria: [{ id: 'C1', text: 'It has a header.' }] })).toMatchObject(lost)
    expect(alone(intent('Another thing'))).toMatchObject(lost)
    expect(several([{ keep: true, outcome: 'It gives a CSV.' }])).toMatchObject(lost)
    expect([1, 2, 3].map(id => loadSpec(env, id).record)).toEqual(before)
    // Its title says which one it is, and a new one of a list is a new step.
    expect(alone({ keep: true, title: 'Import', outcome: 'It takes a CSV.' })).toMatchObject({ steps: [{ step: 2, record: { outcome: 'It takes a CSV.' } }], refused: [] })
    expect(several([intent('Alerts')])).toMatchObject({ steps: [{ step: 4, created: true }], refused: [] })
  })
  it('has no step whose card was deleted: the ones after it move up, and it is in its place again when it comes back', () => {
    const [first, second, third] = several([intent('Export'), intent('Import'), intent('Reports')]).steps.map(({ record }) => record.id)
    softDeleteTicket(PERSON, env.ticketStorePath, second)
    expect(several([{ step: 2, keep: true, outcome: 'One each week.' }])).toMatchObject({ refused: [], steps: [{ step: 2, created: false, record: { id: third, outcome: 'One each week.' } }] })
    expect(several([{ step: 4, title: 'Far away' }]).refused).toEqual([{ step: 4, reason: 'This plan has 2 steps so far: present step 3 before any later one.' }])
    const added = several([intent('Alerts')]).steps
    expect(added).toMatchObject([{ step: 3, created: true }])
    restoreTicket(PERSON, env.ticketStorePath, second)
    expect(loadChain(env, 'K1').specs).toEqual([first, second, third, added[0]!.record.id])
  })
  it('begins again once they have deleted what the mission had defined', () => {
    const alone = presentPlanStep(PERSON, env, 'conv-1', 1, intent('Export'), 'agent')
    softDeleteTicket(PERSON, env.ticketStorePath, alone.record.id)
    expect(intentOfConversation(env, 'conv-1')).toBeUndefined()
    const [first, second] = several([intent('Import'), intent('Reports')]).steps
    expect([first, second]).toMatchObject([{ step: 1, created: true }, { step: 2, created: true }])
    for (const step of [first, second]) softDeleteTicket(PERSON, env.ticketStorePath, step!.record.id)
    expect(draftPlanOf(env, 'conv-1')).toBeUndefined()
    expect(presentPlanStep(PERSON, env, 'conv-1', 1, intent('Alerts'), 'agent')).toMatchObject({ created: true, chainChanged: false, record: { title: 'Alerts' } })
  })
  it('stores the others when one is wrong, and keeps the place of a new one with its title', () => {
    const { steps, refused } = several([intent('Export'), { ...intent('Import'), constraints: 7, criteria: { text: 5 } }, { ...intent('Reports'), openQuestions: 'x' }])
    expect(steps.map(({ step, record }) => [step, record.title])).toEqual([[1, 'Export'], [2, 'Import'], [3, 'Reports']])
    expect(refused).toEqual([])
    const lost = several([{ step: 9, title: 'Far away' }, { step: 1, keep: true, outcome: 'It gives a CSV.' }])
    expect(lost).toMatchObject({ steps: [{ step: 1 }], refused: [{ step: 9, reason: 'This plan has 3 steps so far: present step 4 before any later one.' }] })
  })
})
