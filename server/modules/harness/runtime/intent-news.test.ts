import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { agree, changeIntentPart } from '../../specs/domain/intent-card'
import { applyReaderPass, type SpecRecord } from '../../specs/domain/spec-record'
import { PERSON } from '../../specs/domain/spec-history'
import { changeSpec } from '../../specs/runtime/spec-records'
import { softDeleteTicket } from '../../specs/runtime/ticket-trash'
import type { BuildEnv } from './build-service'
import { leavesUnsaid, newsForTurn, newsWereRead, noteTold } from './intent-news'
import { presentIntent } from './intent-service'
import { presentPlanStep, takePlanUp } from './plan-service'

let root: string, env: BuildEnv
const change = (id: number, apply: (record: SpecRecord, at: string) => SpecRecord): void => { changeSpec(PERSON, env, id, apply) }
const reword = (id: number, text: string): void => change(id, (record, at) => changeIntentPart(record, { criterion: 'C1', text }, at))
/** Its agent presents a step, and is answered. */
function present(step: number, title: string): number {
  const { record } = presentPlanStep(PERSON, env, 'conv', step, { title, problem: 'P', outcome: 'O', criteria: [{ text: `${title} is there.` }] }, 'agent')
  noteTold(env, record)
  return record.id
}
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'intent-news-'))
  fs.mkdirSync(path.join(root, 'project', '.specrails'), { recursive: true })
  env = { projectHome: path.join(root, 'home'), ticketStorePath: path.join(root, 'project', '.specrails', 'local-tickets.json') } as BuildEnv
})
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }) })

describe('the news a turn begins with', () => {
  it('are what they did on the card since its last one, once', () => {
    const id = present(1, 'Export')
    expect(newsForTurn(env, 'conv')).toBe('')
    reword(id, 'It is in the menu.')
    expect(newsForTurn(env, 'another')).toBe('')
    expect(newsForTurn(env, 'conv')).toBe('On the card since your last turn: They rewrote C1: "It is in the menu.". Send only what this changes.')
    newsWereRead(env, 'conv', true)
    expect(newsForTurn(env, 'conv')).toBe('')
  })
  it('are told again when that turn did not get to its end', () => {
    const id = present(1, 'Export')
    reword(id, 'It is in the menu.')
    const said = newsForTurn(env, 'conv')
    newsWereRead(env, 'conv', false)
    expect(newsForTurn(env, 'conv')).toBe(said)
  })
  it('name the step when it is one of a plan', () => {
    const first = present(1, 'Export'), second = present(2, 'Import')
    reword(first, 'It is in the menu.'); reword(second, 'It asks for the file.')
    expect(newsForTurn(env, 'conv')).toMatch(/Step 1, Spec 1: They rewrote C1[\s\S]*\nStep 2, Spec 2: They rewrote C1/)
  })
  it('say nothing of a step whose card they deleted, and count the others without it', () => {
    const [first, second, third] = [present(1, 'Export'), present(2, 'Import'), present(3, 'Reports')]
    for (const id of [first, second, third]) reword(id, 'It is in the menu.')
    softDeleteTicket(PERSON, env.ticketStorePath, first)
    expect(newsForTurn(env, 'conv').match(/Step \d, Spec \d/g)).toEqual([`Step 1, Spec ${second}`, `Step 2, Spec ${third}`])
  })
  it('say once to the agent of a mission that its Intent goes on in another one, and nothing more of it', () => {
    const first = present(1, 'Export'), second = present(2, 'Import')
    const { record: taken } = presentIntent(PERSON, env, { conversationId: 'another', id: first }, { outcome: 'O, in one go' }, 'agent')
    for (const record of [taken, ...takePlanUp(PERSON, env, first, 'another', 'conv').changes.map(({ record }) => record)]) noteTold(env, record)
    const said = `Specs ${second} "Import" and ${first} "Export" go on in another mission, with their cards: to go on with them here, name one in spec.`
    expect(newsForTurn(env, 'conv').split(' ').sort()).toEqual(said.split(' ').sort())
    // A turn that did not get to its end may have told it nothing.
    newsWereRead(env, 'conv', false)
    expect(newsForTurn(env, 'conv')).toContain('go on in another mission')
    newsWereRead(env, 'conv', true)
    reword(first, 'It is in the menu.')
    expect(newsForTurn(env, 'conv')).toBe('')
    expect(newsForTurn(env, 'another')).toContain('They rewrote C1')
    // And there again if it comes back and goes away once more.
    presentIntent(PERSON, env, { conversationId: 'conv', id: first }, { outcome: 'O' }, 'agent')
    expect(newsForTurn(env, 'another')).toContain(`Spec ${first} "Export" goes on in another mission, with its card: to go on with it here, name it in spec.`)
  })
  it('say that they agreed, here or to be built in a conversation of its own', () => {
    const yes = (record: SpecRecord, at: string): SpecRecord => agree(applyReaderPass(record, [], text => text, at), { then: 'save', via: 'screen' }, at)
    const here = present(1, 'Export')
    change(here, yes)
    expect(newsForTurn(env, 'conv')).toContain('They agreed to it as it was and saved it')
    // Building it alone gives it a conversation of its own.
    const { record: { id: alone } } = presentPlanStep(PERSON, env, 'other', 1, { title: 'Import', problem: 'P', outcome: 'O', criteria: [{ text: 'It asks for the file.' }] }, 'agent')
    changeSpec(PERSON, env, alone, record => { noteTold(env, record); return record })
    change(alone, yes)
    change(alone, record => ({ ...record, state: 'building', conversationId: 'its-own' }))
    expect(newsForTurn(env, 'other')).toBe(`On the card since your last turn: They agreed to Spec ${alone}, and it is built on its own, in another conversation. What they ask about it from now on is an amendment of that Spec, not a new Intent.`)
    newsWereRead(env, 'other', true)
    expect(newsForTurn(env, 'other')).toBe('')
  })
})

describe('what comes after an Intent', () => {
  const define = (later: string[], id?: number): SpecRecord => {
    const { record } = presentIntent(PERSON, env, { conversationId: 'conv', ...(id === undefined ? {} : { id }) }, { title: 'Export', problem: 'P', outcome: 'O', criteria: [{ text: 'It is there.' }], later, keep: true }, 'agent')
    noteTold(env, record)
    return record
  }
  it('is still to be said after each call of the turn that wrote it, and not once that turn has ended', () => {
    const { id, ...record } = define(['Export to PDF.'])
    expect(leavesUnsaid(env, { ...record, id })).toBe(true)
    expect(leavesUnsaid(env, define(['Export to PDF.'], id))).toBe(true)
    newsWereRead(env, 'conv', true)
    expect(leavesUnsaid(env, define(['Export to PDF.'], id))).toBe(false)
    expect(leavesUnsaid(env, define(['Export to PDF.', 'Send it by mail.'], id))).toBe(true)
  })
  it('is still to be said when that turn was cut, and has nobody to be said to once they agreed to it', () => {
    const record = define(['Export to PDF.'])
    newsWereRead(env, 'conv', false)
    expect(leavesUnsaid(env, record)).toBe(true)
    expect(leavesUnsaid(env, { ...record, state: 'saved' })).toBe(false)
  })
})
