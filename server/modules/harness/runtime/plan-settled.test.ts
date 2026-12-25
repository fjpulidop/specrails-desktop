import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { newIntent, type SpecRecord } from '../../specs/domain/spec-record'
import { writeSpecChain, writeSpecRecord } from '../../specs/runtime/spec-record-store'
import { mutateStore } from '../../specs/runtime/ticket-store'
import { softDeleteTicket } from '../../specs/runtime/ticket-trash'
import { PERSON } from '../../specs/domain/spec-history'
import { settledInPlan } from './plan-settled'

const AT = '2026-12-20T10:00:00.000Z'
let projectHome: string, env: { projectHome: string; ticketStorePath: string }
const step = (id: number, more: Partial<SpecRecord> = {}): void => {
  mutateStore(PERSON, env.ticketStorePath, store => { store.tickets[String(id)] = { id, title: `Step ${id}`, description: '', status: 'todo', priority: 'medium', labels: [] } as never })
  writeSpecRecord(projectHome, { ...newIntent(id, AT, { title: `Step ${id}` }), state: 'saved', ...more })
}
const plan = (specs: number[]): void => { writeSpecChain(projectHome, { id: 'K1', name: 'Shop', specs, state: 'running', createdAt: AT, updatedAt: AT }) }
const answered = (question: string, answer: string) => ({ question, answer })
const decided = (text: string, more: object = {}) => ({ id: 'D1', text, reason: 'r', criteria: [], outsideSpec: false, at: AT, ...more })

beforeEach(() => { projectHome = fs.mkdtempSync(path.join(os.tmpdir(), 'plan-settled-')); env = { projectHome, ticketStorePath: path.join(projectHome, 'tickets.json') } })
afterEach(() => { fs.rmSync(projectHome, { recursive: true, force: true }) })

describe('what the other steps of a plan settled', () => {
  it('brings the answers of the person to any step, and what was decided while the ones before were built', () => {
    step(1, { openQuestions: [answered('Which version counts?', 'The last one saved'), { question: 'What colour?', delegated: true }] as never, decisions: [decided('Prices are kept in cents')] as never })
    step(2, { openQuestions: [answered('Its own question?', 'Its own answer')] as never, decisions: [decided('Its own decision')] as never })
    step(3, { openQuestions: [answered('Who gets the notice?', 'Everybody')] as never, decisions: [decided('While building the next one'), decided('While defining the next one', { defining: true })] as never })
    plan([1, 2, 3])
    expect(settledInPlan(env, 2)).toEqual(['#1 Which version counts? The last one saved', '#1 Prices are kept in cents', '#3 Who gets the notice? Everybody', '#3 While defining the next one'])
  })

  it('leaves out what was repaired outside a Spec, what was decided otherwise later, a step that was thrown away, and a Spec that is in no plan', () => {
    step(1, { decisions: [decided('Repaired the linter', { outsideSpec: true }), decided('Prices are kept in euros', { replacedBy: 'D3' })] as never })
    step(2)
    step(3, { state: 'discarded', openQuestions: [answered('Old?', 'Yes')] as never })
    step(4, { openQuestions: [answered('Alone?', 'Yes')] as never })
    plan([1, 2, 3])
    expect(settledInPlan(env, 2)).toEqual([])
    expect(settledInPlan(env, 4)).toEqual([])
  })

  it('leaves out a step whose card they deleted', () => {
    step(1, { openQuestions: [answered('Which version counts?', 'The last one saved')] as never })
    step(2)
    plan([1, 2])
    softDeleteTicket(PERSON, env.ticketStorePath, 1)
    expect(settledInPlan(env, 2)).toEqual([])
  })

  it('stays short however much a plan settled', () => {
    step(1, { openQuestions: Array.from({ length: 50 }, (_, index) => answered(`Question ${index}?`, 'x'.repeat(900))) as never })
    step(2)
    plan([1, 2])
    const lines = settledInPlan(env, 2)
    expect(lines).toHaveLength(30)
    expect(Math.max(...lines.map(line => line.length))).toBe(400)
  })
})
