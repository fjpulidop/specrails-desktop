import fs from 'fs'
import os from 'os'
import path from 'path'
import { createHash } from 'crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SpecRecordError } from '../../specs/domain/spec-record'
import { type SpecModelCall, changeSpec, loadSpec, type SpecRecordsEnv } from '../../specs/runtime/spec-records'
import { acceptCriteria, applyReaderPass, dismissMark, proposeIntent } from '../../specs/domain/spec-record'
import { writeSpecRecord } from '../../specs/runtime/spec-record-store'
import { mutateStore, readStore } from '../../specs/runtime/ticket-store'
import { HarnessFailure, checkIntent, intentUnread, presentIntent, saveIntent, type ReaderDeps } from './intent-service'
import type { PureModelRequest, PureModelResult } from './pure-model'
import { PERSON } from '../../specs/domain/spec-history'

let root: string
let env: SpecRecordsEnv
let asked: PureModelRequest[]
let answers: Array<string | Error>
const usage = { model: 'm', provider: 'claude', costUsd: 0.01, costEstimated: false, tokensIn: 100, tokensOut: 20, durationMs: 5 }
const deps = (): ReaderDeps => ({ projectId: 'p1', project: { slug: 'proj', path: root }, provider: 'claude', model: 'sonnet',
  runModel: vi.fn(async (request: PureModelRequest): Promise<PureModelResult> => { asked.push(request); const next = answers.shift() ?? '{"marks":[]}'; if (next instanceof Error) throw next; return { ...usage, text: next } }) })
const INTENT = { title: 'Export customers', problem: 'People copy the list by hand.', outcome: 'The list can be exported as CSV.', criteria: [{ text: 'There is an Export button.' }, { text: 'It works well with many customers.' }] }

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'intent-service-'))
  fs.mkdirSync(path.join(root, 'project', '.specrails'), { recursive: true })
  env = { projectHome: path.join(root, 'home'), ticketStorePath: path.join(root, 'project', '.specrails', 'local-tickets.json') }
  asked = []; answers = []
})
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }) })

describe('defining a Spec', () => {
  it('opens a card for the Intent of a conversation, and corrects that same Intent afterwards', () => {
    const first = presentIntent(PERSON, env, { conversationId: 'conv-1' }, INTENT, 'agent')
    expect(first).toMatchObject({ created: true, record: { state: 'intent', conversationId: 'conv-1', title: 'Export customers' }, missing: ['The person has not accepted C1, C2.'] })
    const card = readStore(env.ticketStorePath).tickets[String(first.record.id)]!
    expect(card).toMatchObject({ status: 'draft', title: 'Export customers', origin_conversation_id: 'conv-1' })
    expect(card.description).toContain('- C1: There is an Export button.')
    const second = presentIntent(PERSON, env, { conversationId: 'conv-1' }, { constraints: ['No new dependency.'] }, 'agent')
    expect(second).toMatchObject({ created: false, record: { id: first.record.id, constraints: ['No new dependency.'] } })
    // Another conversation defines its own.
    expect(presentIntent(PERSON, env, { conversationId: 'conv-2' }, INTENT, 'agent').record.id).not.toBe(first.record.id)
  })

  it('names the repositories its work changes in a project with several, by name, and is not saved without them', async () => {
    env = { ...env, repositories: () => [{ id: 'repo-desktop', name: 'specrails-desktop' }, { id: 'repo-web', name: 'specrails-web' }] }
    const first = presentIntent(PERSON, env, { conversationId: 'conv-1' }, INTENT, 'agent')
    expect(first.missing).toContain('It does not say which repositories it changes: name them in repositories (specrails-desktop, specrails-web).')
    // By name, in any case, or by id; each once.
    const named = presentIntent(PERSON, env, { conversationId: 'conv-1' }, { repositories: ['Specrails-Web', 'repo-desktop', 'specrails-web'] }, 'agent')
    expect(named.record.repositoryIds).toEqual(['repo-web', 'repo-desktop'])
    expect(named.missing.join(' ')).not.toContain('repositories')
    // A name the project does not have is refused with the ones it has; nothing changes.
    expect(() => presentIntent(PERSON, env, { conversationId: 'conv-1' }, { repositories: ['specrails-companion'] }, 'agent'))
      .toThrow('This project has no repository "specrails-companion" to build in: specrails-desktop, specrails-web.')
    expect(loadSpec(env, first.record.id).record.repositoryIds).toEqual(['repo-web', 'repo-desktop'])
    // Without them a reader-clean Intent is still not saved.
    const bare = presentIntent(PERSON, env, { conversationId: 'conv-2' }, { ...INTENT }, 'person')
    await expect(saveIntent(PERSON, env, bare.record.id, deps())).rejects.toMatchObject({ code: 'not-sufficient', details: ['It does not say which repositories it changes: name them in repositories (specrails-desktop, specrails-web).'] })
  })

  it('is not read while there is not enough to read, and costs nothing then', async () => {
    const { record } = presentIntent(PERSON, env, { conversationId: 'conv-1' }, { title: 'Export customers', problem: 'P' }, 'agent')
    const standing = await checkIntent(env, record.id, deps())
    expect(standing).toMatchObject({ read: false, marks: [] })
    expect(standing.missing).toContain('It has no acceptance criterion: at least one is needed.')
    expect(asked).toEqual([])
  })

  it('is read once in full, then only where it changed, and never again when nothing did', async () => {
    const { record } = presentIntent(PERSON, env, { conversationId: 'conv-1' }, INTENT, 'agent')
    answers = ['{"marks":[{"about":"criterion","criterion":"C2","text":"\\"works well\\" cannot be observed.","suggestion":"It exports 10,000 customers in under 5 seconds."}]}']
    const first = await checkIntent(env, record.id, deps())
    expect(first).toMatchObject({ read: true, usage, marks: [{ id: 'M1', criterionId: 'C2', state: 'open' }] })
    expect(asked[0]).toMatchObject({ label: 'Intent reader', provider: 'claude', model: 'sonnet' })
    expect(asked[0]!.userPrompt).not.toContain('read before')
    expect((await checkIntent(env, record.id, deps())).read).toBe(false)
    expect(asked).toHaveLength(1)
    // What the screen tells the person: nothing is left unread, until something changes.
    expect(intentUnread(record)).toBe(true)
    expect(intentUnread(first.record)).toBe(false)
    // The person takes the suggestion: only that criterion goes back to the reader.
    const reworded = changeSpec(PERSON, env, record.id, (current, at) => proposeIntent(current, { criteria: [{ id: 'C1', text: current.criteria[0]!.text }, { id: 'C2', text: 'It exports 10,000 customers in under 5 seconds.' }] }, 'person', at))
    expect(intentUnread(reworded.record)).toBe(true)
    const second = await checkIntent(env, record.id, deps())
    expect(second).toMatchObject({ read: true, marks: [] })
    expect(asked[1]!.userPrompt).toMatch(/Judge only the criteria C2\./)
  })

  it('is saved by the person once nothing is missing and no mark is left open', async () => {
    const { record } = presentIntent(PERSON, env, { conversationId: 'conv-1' }, INTENT, 'agent')
    answers = ['{"marks":[{"about":"coverage","text":"Nothing covers an empty list."}]}']
    const refused = await saveIntent(PERSON, env, record.id, deps()).catch(error => error)
    expect(refused).toBeInstanceOf(SpecRecordError)
    expect(refused).toMatchObject({ code: 'not-sufficient', details: ['The person has not accepted C1, C2.'] })
    changeSpec(PERSON, env, record.id, (current, at) => acceptCriteria(current, undefined, at))
    const marked = await saveIntent(PERSON, env, record.id, deps()).catch(error => error)
    expect(marked).toMatchObject({ code: 'not-sufficient', details: ['M1: Nothing covers an empty list.'] })
    expect(asked).toHaveLength(1)
    changeSpec(PERSON, env, record.id, (current, at) => dismissMark(current, 'M1', at))
    const saved = await saveIntent(PERSON, env, record.id, deps())
    expect(saved).toMatchObject({ saved: true, read: false, record: { state: 'saved' } })
    expect(asked).toHaveLength(1)
    expect(readStore(env.ticketStorePath).tickets[String(record.id)]!.status).toBe('todo')
    expect(loadSpec(env, record.id).record.marks[0]).toMatchObject({ state: 'dismissed' })
  })

  it('never saves the Spec that took its number while it was being read', async () => {
    const mine = presentIntent(PERSON, env, { conversationId: 'conv-1' }, INTENT, 'person').record.id
    const d = deps()
    d.runModel = vi.fn(async () => {
      // Another computer had given the number to an Intent of its own, read and ready: this one moves to the next.
      const { record } = loadSpec(env, mine), at = '2026-12-01T00:00:00.000Z'
      mutateStore(null, env.ticketStorePath, store => {
        store.tickets['9'] = { ...store.tickets[String(mine)]!, id: 9 }
        store.tickets[String(mine)] = { ...store.tickets[String(mine)]!, title: 'Theirs', created_at: at }
      })
      writeSpecRecord(env.projectHome, { ...record, id: 9 })
      writeSpecRecord(env.projectHome, applyReaderPass({ ...record, title: 'Theirs', createdAt: at }, [], text => createHash('sha256').update(text).digest('hex'), at))
      return { ...usage, text: '{"marks":[]}' }
    })
    await expect(saveIntent(PERSON, env, mine, d)).rejects.toMatchObject({ code: 'renumbered', details: ['9'] })
    expect(loadSpec(env, mine).record).toMatchObject({ title: 'Theirs', state: 'intent' })
  })

  it('tries the reader once more, and then says it is Specrails that failed', async () => {
    const { record } = presentIntent(PERSON, env, { conversationId: 'conv-1' }, INTENT, 'agent')
    answers = [new Error('provider exploded'), '{"marks":[]}']
    expect((await checkIntent(env, record.id, deps())).read).toBe(true)
    expect(asked).toHaveLength(2)
    changeSpec(PERSON, env, record.id, (current, at) => proposeIntent(current, { outcome: 'The list can be exported as a CSV file.' }, 'person', at))
    answers = ['Looks good to me!', new Error('again')]
    const failure = await checkIntent(env, record.id, deps()).catch(error => error)
    expect(failure).toBeInstanceOf(HarnessFailure)
    expect(String(failure.message)).toMatch(/could not be read/)
    // Nothing was recorded as read: the next check asks again.
    answers = ['{"marks":[]}']
    expect((await checkIntent(env, record.id, deps())).read).toBe(true)
  })

  it('tells the accounts of every call the reader made, the ones that did not answer as asked included', async () => {
    const calls: SpecModelCall[] = []
    env = { ...env, noteModelCall: call => { calls.push(call) } }
    const { record } = presentIntent(PERSON, env, { conversationId: 'conv-1' }, INTENT, 'agent')
    answers = ['Looks good to me!', '{"marks":[]}']
    expect((await checkIntent(env, record.id, deps())).read).toBe(true)
    expect(calls.map(call => [call.kind, call.specId, call.conversationId, call.provider, call.costUsd, call.tokensIn, call.ok])).toEqual([['reader', record.id, 'conv-1', 'claude', 0.01, 100, false], ['reader', record.id, 'conv-1', 'claude', 0.01, 100, true]])
    // Keeping the accounts never stops a reading.
    env = { ...env, noteModelCall: () => { throw new Error('ledger is locked') } }
    changeSpec(PERSON, env, record.id, (current, at) => proposeIntent(current, { outcome: 'The list can be exported as a CSV file.' }, 'person', at))
    answers = ['{"marks":[]}']
    expect((await checkIntent(env, record.id, deps())).read).toBe(true)
  })
})
