import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import express from 'express'
import { initDb, type DbInstance } from '../../../db'
import { enqueueOutbox, markOutboxDead } from '../../../jira/jira-db'
import { acceptCriteria, amend, applyReaderPass, applyReview, closeSpec, markDelivered, registerProof, saveSpec, startBuilding, stopBuilding, undoDelivery, type SpecMode } from '../../specs/domain/spec-record'
import { beginReading, changeIntentPart, closeReading, noteNotStarted, noteReading } from '../../specs/domain/intent-card'
import { changeSpec, specHash } from '../../specs/runtime/spec-records'
import { readSpecRecord, writeSpecChain } from '../../specs/runtime/spec-record-store'
import { purgeTrashedTicket, restoreTicket, softDeleteTicket } from '../../specs/runtime/ticket-trash'
import { storeVerification } from '../../harness/runtime/spec-workspace'
import { specJobs, startOrJoin } from '../../harness/runtime/running-jobs'
import { presentIntent } from '../../harness/runtime/intent-service'
import { setDefiningHost } from '../../harness/runtime/harness-hosts'
import { noteUnderWay } from '../../harness/runtime/intent-shown'
import { dropKept, forgetLapsed, keepAgreement, noteLapsed } from '../../harness/runtime/kept-agreements'
import { askForRest, restNotWritten } from '../../harness/runtime/rest-service'
import type { BuildEnv } from '../../harness/runtime/build-service'
import type { ConversationFactsReader } from '../../harness/runtime/rail-view'
import { collectInbox } from '../application'
import { compareInboxItems, inboxItemId, oneLine, toIso, type InboxItem } from '../domain'
import { createProjectInboxSource } from '../adapters/project-source'
import { registerInboxRoutes } from '../adapters/http'
import { listenOnLoopback } from '../../../__fixtures__/loopback-test-server'
import { allAccepted, onlyAccepted } from '../../accepted-commands/__fixtures__/all-accepted'
import { PERSON } from '../../specs/domain/spec-history'

const NOW = Date.parse('2026-12-18T12:00:00.000Z')
const iso = (offsetMs: number): string => new Date(NOW + offsetMs).toISOString()

let db: DbInstance
let root: string
let env: BuildEnv
let conversations: Record<string, { turnLive?: boolean }>
let facts: ConversationFactsReader

beforeEach(() => {
  db = initDb(':memory:')
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'inbox-'))
  fs.mkdirSync(path.join(root, 'project', '.specrails'), { recursive: true })
  conversations = {}
  facts = (id => conversations[id] ? { turnLive: false, held: 'no', workedMs: 0, spentUsd: 0, turnsEnded: 0, ...conversations[id] } : undefined) as ConversationFactsReader
  env = { projectHome: path.join(root, 'home'), ticketStorePath: path.join(root, 'project', '.specrails', 'local-tickets.json'), projectChecks: () => ({ checks: [], setup: [] }), commands: allAccepted,
    verification: { verify: vi.fn(), baseline: vi.fn(), identify: vi.fn(async () => 'content') } } as unknown as BuildEnv
})
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }) })

const source = (handle: { id: string; name: string; db: DbInstance }, specs = false) =>
  createProjectInboxSource({ project: { id: handle.id, name: handle.name }, db: handle.db, ...(specs ? { specs: { env, facts: (id, since) => facts(id, since) } } : {}) }, () => NOW)
const specItems = () => source({ id: 'p1', name: 'Alpha', db }, true).collect()

/** A saved Spec with two criteria, built in `mode` by `conversationId` (or only saved). */
function spec(conversationId: string, mode: SpecMode | null = 'alone'): number {
  const id = presentIntent(PERSON, env, { conversationId }, { title: `Spec of ${conversationId}`, problem: 'P', outcome: 'O', criteria: [{ text: 'It lists the orders.' }, { text: 'It looks tidy.', kind: 'judgement' }] }, 'person').record.id
  changeSpec(PERSON, env, id, (record, at) => { const saved = saveSpec(applyReaderPass(acceptCriteria(record, undefined, at), [], text => text, at), at); return mode ? startBuilding(saved, mode, at, conversationId) : saved })
  conversations[conversationId] = {}
  return id
}
/** Every criterion proven, the content verified as deliverable and reviewed `rounds` times (the first round finds `findings`). */
function readyToDeliver(id: number, findings: Array<{ blocking: boolean; text: string }> = [], rounds = 1): void {
  changeSpec(PERSON, env, id, (record, at) => {
    let next = registerProof(registerProof(record, { criterionId: 'C1', kind: 'test', command: { repositoryId: 'main', command: 'npm', args: ['test'] } }, at), { criterionId: 'C2', kind: 'note', note: 'Look at it.' }, at)
    for (let round = 0; round < rounds; round++) {
      next = applyReview(next, { kind: round === 0 ? 'full' : 'check', candidateHash: 'hash-1', summary: 'Reviewed.', findings: round === 0 ? findings.map(finding => ({ ...finding, about: 'criterion' as const })) : [] }, at).record
    }
    return next
  })
  storeVerification(env.projectHome, id, { standing: { candidateHash: 'hash-1', deliverable: true, status: 'passed' } as never })
}

/** Its delivery is going out, until what this answers is called. */
function goesOut(id: number): () => Promise<void> {
  let end!: () => void
  const out = new Promise<void>(resolve => { end = resolve }), delivery = startOrJoin(`${specJobs('p1', id)}deliver`, () => out)
  return async () => { end(); await delivery }
}

describe('inbox projection: Specs', () => {
  it('lists a Spec a rule stopped on a rail, with the rule and its reason, and opens the Spec', () => {
    const id = spec('conv-1')
    spec('conv-2')
    changeSpec(PERSON, env, id, (record, at) => stopBuilding(record, { rule: 'budget', reason: 'The 240 minutes of work set for this Spec are used up.' }, at))
    const items = specItems()
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      id: inboxItemId('p1', 'stopped', String(id)), kind: 'stopped', action: 'open-spec', subjectId: String(id), specId: id, conversationId: 'conv-1', title: 'Spec of conv-1',
      detail: 'The 240 minutes of work set for this Spec are used up.', stop: { rule: 'budget', reason: 'The 240 minutes of work set for this Spec are used up.' },
    })
  })

  it('asks nothing of a Spec whose card is in the trash until it comes back, nor of its chain, which goes on without it', () => {
    const a = spec('conv-a'), b = spec('conv-b', null)
    changeSpec(PERSON, env, a, (record, at) => stopBuilding(record, { rule: 'noProgress', reason: 'The same failure three times.' }, at))
    writeSpecChain(env.projectHome, { id: 'K1', name: 'Checkout', specs: [a, b], state: 'running', createdAt: iso(-60_000), updatedAt: iso(-30_000) } as never)
    const kinds = (): string[] => specItems().map(item => item.kind).sort()
    softDeleteTicket(PERSON, env.ticketStorePath, a)
    expect(kinds()).toEqual([])
    restoreTicket(PERSON, env.ticketStorePath, a)
    expect(kinds()).toEqual(['chain', 'stopped'])
  })

  it('lists a Spec whose delivery the person took back, and its version moves with each stop', () => {
    const id = spec('conv-1')
    changeSpec(PERSON, env, id, (record, at) => markDelivered(record, { prUrl: 'https://example.test/pr/1', commit: 'c'.repeat(40) }, at))
    expect(specItems()).toEqual([])
    changeSpec(PERSON, env, id, (record, at) => undoDelivery(record, 'The pull request was closed.', at))
    const [first] = specItems()
    expect(first).toMatchObject({ kind: 'stopped', stop: { rule: 'person', reason: 'The pull request was closed.' } })
    expect(first!.version).toBe(`stopped:person:${first!.at}`)
  })

  it('lists an amendment the agent asked for with the person present until it is answered', () => {
    const id = spec('conv-1', 'live')
    const asked = changeSpec(PERSON, env, id, (record, at) => { const out = amend(record, { change: 'changed', criterionId: 'C1', text: 'It lists the paid orders.', reason: 'Unpaid orders are drafts.', by: 'agent' }, 'live', at); return { record: out.record, value: out.amendment } })
    const amendmentId = asked.value!.id
    expect(specItems().filter(item => item.kind === 'amendment')).toEqual([expect.objectContaining({
      id: inboxItemId('p1', 'amendment', `${id}:${amendmentId}`), action: 'open-spec', specId: id, detail: 'Unpaid orders are drafts.', version: `amendment:${amendmentId}`,
      amendment: { id: amendmentId, change: 'changed', criterionId: 'C1', text: 'It lists the paid orders.', reason: 'Unpaid orders are drafts.' },
    })])
  })

  it('lists what they agreed to have built and could not start, until it starts; of a plan, the plan', () => {
    const id = spec('conv-1', null), why = { reason: 'This repository has no commits yet.', code: 'repository_has_no_commits' }
    expect(specItems()).toEqual([])
    changeSpec(PERSON, env, id, record => noteNotStarted(record, 'live', why, iso(-60_000)))
    expect(specItems()).toEqual([expect.objectContaining({ id: inboxItemId('p1', 'start', String(id)), kind: 'start', action: 'open-spec', specId: id, title: 'Spec of conv-1', detail: why.reason, at: iso(-60_000), version: `start:${iso(-60_000)}`, start: { mode: 'live', ...why } })])
    writeSpecChain(env.projectHome, { id: 'K1', name: 'Checkout', specs: [id, spec('conv-2', null)], state: 'draft', conversationId: 'conv-plan', createdAt: iso(-60_000), updatedAt: iso(-30_000) } as never)
    expect(specItems()).toEqual([expect.objectContaining({ id: inboxItemId('p1', 'start', 'K1'), action: 'open-chain', subjectId: 'K1', specId: id, title: 'Checkout', conversationId: 'conv-plan' })])
    changeSpec(PERSON, env, id, (record, at) => startBuilding(record, 'alone', at, 'conv-1'))
    expect(specItems()).toEqual([])
  })

  it('an amendment made alone applies at once and asks nobody', () => {
    const id = spec('conv-1', 'alone')
    changeSpec(PERSON, env, id, (record, at) => amend(record, { change: 'added', text: 'It shows totals.', reason: 'Needed.', by: 'agent' }, 'alone', at).record)
    expect(specItems()).toEqual([])
  })

  it('does not ask for a delivery that rests on a proof this computer does not run', () => {
    const id = spec('conv-1', 'live')
    readyToDeliver(id)
    env = { ...env, commands: onlyAccepted() }
    expect(specItems()).toEqual([])
  })

  it('lists a live Spec whose delivery waits only for the person\'s word, never while its agent is in a turn', () => {
    const id = spec('conv-1', 'live')
    expect(specItems()).toEqual([])
    readyToDeliver(id)
    expect(specItems()).toEqual([expect.objectContaining({ id: inboxItemId('p1', 'delivery', String(id)), kind: 'delivery', action: 'open-spec', specId: id, delivery: { waits: 'word' }, version: 'delivery:word:hash-1' })])
    conversations['conv-1'] = { turnLive: true }
    expect(specItems()).toEqual([])
  })

  it('asks for no word while the delivery is going out, and asks again when it ended without doing so', async () => {
    const id = spec('conv-1', 'live')
    readyToDeliver(id)
    const ends = goesOut(id)
    expect(specItems()).toEqual([])
    await ends()
    expect(specItems()).toEqual([expect.objectContaining({ kind: 'delivery', specId: id })])
  })

  it('a Spec built alone delivers on its own: its delivery asks nobody', () => {
    readyToDeliver(spec('conv-1', 'alone'))
    expect(specItems()).toEqual([])
  })

  it('lists blocking findings only once the reviews ran out: then only the person can let it out', () => {
    readyToDeliver(spec('conv-1', 'live'), [{ blocking: true, text: 'The totals are wrong.' }])
    expect(specItems()).toEqual([])
    const other = spec('conv-2', 'live')
    readyToDeliver(other, [{ blocking: true, text: 'The totals are wrong.' }], 3)
    expect(specItems()).toEqual([expect.objectContaining({ kind: 'delivery', specId: other, delivery: { waits: 'findings', findings: ['R1'] } })])
  })

  it('lists a chain Specrails held, with its reason, and opens the chain; one the person held needs nobody', () => {
    const a = spec('conv-a', null), b = spec('conv-b', null), c = spec('conv-c', null)
    writeSpecChain(env.projectHome, { id: 'K1', name: 'Checkout', specs: [a, b], state: 'held', heldReason: 'The machine has no room for another build.', conversationId: 'conv-plan', createdAt: iso(-60_000), updatedAt: iso(-30_000) } as never)
    writeSpecChain(env.projectHome, { id: 'K2', name: 'Held by the person', specs: [c], state: 'held', createdAt: iso(-60_000), updatedAt: iso(-30_000) } as never)
    expect(specItems()).toEqual([expect.objectContaining({
      id: inboxItemId('p1', 'chain', 'K1'), kind: 'chain', action: 'open-chain', subjectId: 'K1', title: 'Checkout', detail: 'The machine has no room for another build.', conversationId: 'conv-plan', specId: a,
      chain: { id: 'K1', name: 'Checkout', standing: 'held', heldReason: 'The machine has no room for another build.', current: a, done: 0, total: 2 },
    })])
    // One of its Specs that could not start: which one and what refused it, for whoever words it.
    const heldStart = { spec: a, reason: 'This repository has no commits yet.', code: 'repository_has_no_commits' }
    writeSpecChain(env.projectHome, { id: 'K1', name: 'Checkout', specs: [a, b], state: 'held', heldReason: `Spec #${a} could not be started: ${heldStart.reason}`, heldStart, createdAt: iso(-60_000), updatedAt: iso(-30_000) } as never)
    expect(specItems()[0].chain).toMatchObject({ standing: 'held', heldStart })
  })

  it('lists a chain stopped on one of its Specs only when others wait behind it', () => {
    const a = spec('conv-a'), b = spec('conv-b', null), c = spec('conv-c')
    changeSpec(PERSON, env, a, (record, at) => stopBuilding(record, { rule: 'noProgress', reason: 'The same failure three times.' }, at))
    changeSpec(PERSON, env, c, (record, at) => stopBuilding(record, { rule: 'noProgress', reason: 'The same failure three times.' }, at))
    writeSpecChain(env.projectHome, { id: 'K1', name: 'Checkout', specs: [a, b], state: 'running', createdAt: iso(-60_000), updatedAt: iso(-30_000) } as never)
    writeSpecChain(env.projectHome, { id: 'K2', name: 'Last one stopped', specs: [c], state: 'running', createdAt: iso(-60_000), updatedAt: iso(-30_000) } as never)
    const items = specItems()
    expect(items.map(item => item.kind).sort()).toEqual(['chain', 'stopped', 'stopped'])
    expect(items.find(item => item.kind === 'chain')).toMatchObject({ subjectId: 'K1', detail: 'Spec of conv-a', chain: { standing: 'stopped', current: a, done: 0, total: 2 } })
  })

  it('says once that a plan ended, for as long as something of it is not merged, and nothing of a Spec by itself', () => {
    const a = spec('conv-a', 'live'), b = spec('conv-b', 'live'), other = spec('conv-c', 'live')
    const plan = (state: string, over = {}): void => writeSpecChain(env.projectHome, { id: 'K1', name: 'Checkout', specs: [a, b], state, conversationId: 'conv-plan', createdAt: iso(-60_000), updatedAt: iso(-10_000), ...over } as never)
    for (const id of [a, b, other]) changeSpec(PERSON, env, id, (record, at) => markDelivered(record, { branch: 'feat/checkout', commit: 'c'.repeat(40) } as never, at))
    expect(specItems()).toEqual([])
    plan('done', { doneAt: iso(-20_000) })
    expect(specItems()).toEqual([expect.objectContaining({
      id: inboxItemId('p1', 'finished', 'K1'), kind: 'finished', action: 'open-chain', subjectId: 'K1', title: 'Checkout', conversationId: 'conv-plan', specId: b, at: iso(-20_000), version: `finished:${iso(-20_000)}`,
      chain: { id: 'K1', name: 'Checkout', standing: 'done', done: 2, total: 2 },
    })])
    // One of them merged, and then the other: nothing is left to look at.
    changeSpec(PERSON, env, a, (record, at) => closeSpec(record, at))
    expect(specItems()).toHaveLength(1)
    changeSpec(PERSON, env, b, (record, at) => closeSpec(record, at))
    expect(specItems()).toEqual([])
  })

  it('asks nothing for a Spec that was deleted, until it is taken out of the trash, nor for one that is gone for good', () => {
    const stopped = spec('conv-stopped'), amended = spec('conv-amended', 'live'), verified = spec('conv-verified', 'live'), specs = [stopped, amended, verified]
    changeSpec(PERSON, env, stopped, (record, at) => stopBuilding(record, { rule: 'noProgress', reason: 'The same failure three times.' }, at))
    changeSpec(PERSON, env, amended, (record, at) => amend(record, { change: 'changed', criterionId: 'C1', text: 'It lists the paid orders.', reason: 'Unpaid orders are drafts.', by: 'agent' }, 'live', at).record)
    readyToDeliver(verified)
    const asked = () => specItems().map(item => `${item.kind} ${item.subjectId}`).sort(), all = [`amendment ${amended}`, `delivery ${verified}`, `stopped ${stopped}`].sort()
    expect(asked()).toEqual(all)
    for (const id of specs) softDeleteTicket(PERSON, env.ticketStorePath, id)
    expect(asked()).toEqual([])
    for (const id of specs) restoreTicket(PERSON, env.ticketStorePath, id)
    expect(asked()).toEqual(all)
    // What it asked is still on disk, also when nothing can bring it back.
    for (const id of specs) { softDeleteTicket(PERSON, env.ticketStorePath, id); purgeTrashedTicket(env.ticketStorePath, id) }
    expect(asked()).toEqual([])
  })
})

describe('inbox projection: Intents', () => {
  type Question = { question: string; answer?: string; options?: Array<{ text: string; recommended?: boolean }> }
  /** An Intent as its mission leaves it: read, unless `read` says otherwise. */
  function intent(conversationId: string, openQuestions: Question[] = [], read = true): number {
    const { record: { id } } = presentIntent(PERSON, env, { conversationId }, { title: `Intent of ${conversationId}`, problem: 'P', outcome: 'O', criteria: [{ text: 'It lists the orders.' }], openQuestions }, 'person')
    if (read) wasRead(id)
    conversations[conversationId] = {}
    return id
  }
  const wasRead = (id: number) => changeSpec(PERSON, env, id, (record, at) => closeReading(applyReaderPass(record, [], specHash, at), specHash, at))
  const plan = (specs: number[]) => writeSpecChain(env.projectHome, { id: 'K1', name: 'Customers', specs, state: 'draft', conversationId: 'conv-plan', createdAt: iso(-60_000), updatedAt: iso(-30_000) } as never)

  it('lists one that waits only for the person, once its agent has ended', () => {
    const id = intent('conv-1')
    expect(specItems()).toEqual([expect.objectContaining({ id: inboxItemId('p1', 'intent', String(id)), kind: 'intent', action: 'open-spec', subjectId: String(id), specId: id, conversationId: 'conv-1', title: 'Intent of conv-1', detail: null, intent: { stage: 'ready', asks: 0 } })])
    conversations['conv-1'] = { turnLive: true }
    expect(specItems()).toEqual([])
    conversations['conv-1'] = {}
    changeSpec(PERSON, env, id, (record, at) => saveSpec(acceptCriteria(record, undefined, at), at))
    expect(specItems()).toEqual([])
  })

  it('says what only the person can answer, and where the answer goes; one with a recommended answer holds nothing back', () => {
    intent('conv-1', [{ question: 'Which date format?', options: [{ text: 'The one of the browser', recommended: true }, { text: 'ISO' }] }, { question: 'Who may export?', options: [{ text: 'Everybody' }, { text: 'The owner' }] }, { question: 'What is it called?' }])
    expect(specItems()).toEqual([expect.objectContaining({ kind: 'intent', detail: 'Who may export?', intent: { stage: 'asks', asks: 2, first: { question: 1, asked: 'Who may export?', options: ['Everybody', 'The owner'] } } })])
  })

  it('says that what comes after one can be defined too, of a plan the first that has something, and not while it is being written', () => {
    const takes = { value: true }
    setDefiningHost({ busy: () => false, takesMessages: () => takes.value, tell: async () => true, ask: () => true, isWaiting: () => false, isTakenBack: () => false, goOn: () => false, wroteSince: () => false })
    try {
      const [a, b] = [intent('conv-a'), intent('conv-b')]
      for (const id of [a, b]) changeSpec(PERSON, env, id, record => ({ ...record, ...(id === b ? { later: ['Import them.'] } : {}) }))
      const rest = () => specItems().map(item => item.intent!.rest)
      expect(rest()).toEqual([undefined, { spec: b, state: 'offered' }])
      plan([a, b])
      expect(rest()).toEqual([{ spec: b, state: 'offered' }])
      askForRest(env, b, 'Define this too: import them.', {})
      expect(rest()).toEqual([undefined])
      restNotWritten(env, 'conv-b', () => 'quota')
      expect(rest()).toEqual([{ spec: b, state: 'failed' }])
      takes.value = false
      expect(rest()).toEqual([undefined])
    } finally { setDefiningHost(null) }
  })

  it('comes back as new when what it says changes, and only then', () => {
    const id = intent('conv-1', [{ question: 'Who may export?' }]), [first] = specItems(), [again] = specItems()
    expect(again!.version).toBe(first!.version)
    changeSpec(PERSON, env, id, (record, at) => changeIntentPart(record, { question: 0, answer: 'The owner' }, at))
    // What they answered is read with their yes, that is all it waits for.
    expect(specItems()[0]).toMatchObject({ intent: { stage: 'unread', asks: 0 }, detail: null })
    expect(specItems()[0]!.version).not.toBe(first!.version)
  })

  it('says nothing of one that was there before Intents were read by themselves, nor while one is read', () => {
    const id = intent('conv-1', [], false)
    expect(specItems()).toEqual([])
    noteUnderWay('reading', env, id, true)
    changeSpec(PERSON, env, id, (record, at) => beginReading(record, 1, at))
    expect(specItems()).toEqual([])
    changeSpec(PERSON, env, id, (record, at) => noteReading(record, 'failed', at, 'The provider did not answer.'))
    noteUnderWay('reading', env, id, false)
    expect(specItems()).toEqual([expect.objectContaining({ subjectId: String(id), intent: { stage: 'failed', asks: 0 } })])
  })

  it('asks nothing of one, or of a plan, they said yes to and that is read again by itself, unless what reads it asks for a session', () => {
    const id = intent('conv-1', [], false), again = iso(60_000)
    changeSpec(PERSON, env, id, (record, at) => noteReading(beginReading(record, 1, at), 'failed', at, 'There is no connection.', 'network'))
    const asked = (item: { spec: number } | { chain: string }, why: 'network' | 'signin') => {
      keepAgreement(env, item, { then: 'alone', at: iso(0), why, again, stop: () => undefined, moved: () => undefined })
      const items = specItems().map(({ subjectId }) => subjectId)
      dropKept(env, item)
      return items
    }
    expect([asked({ spec: id }, 'network'), asked({ spec: id }, 'signin'), specItems().length]).toEqual([[], [String(id)], 1])
    plan([id])
    expect([asked({ chain: 'K1' }, 'network'), asked({ chain: 'K1' }, 'signin'), specItems().length]).toEqual([[], ['K1'], 1])
  })

  it('comes back, saying why, when a yes that waited to be read did not go ahead', () => {
    const id = intent('conv-1'), [before] = specItems(), lapsed = { then: 'live' as const, why: 'changed' as const, at: iso(0) }
    noteLapsed(env, { item: { spec: id }, lapsed, had: [readSpecRecord(env.projectHome, id)!] })
    const [item] = specItems()
    expect(item).toMatchObject({ id: before!.id, intent: { stage: 'ready', lapsed } })
    expect(item!.version).not.toBe(before!.version)
    forgetLapsed(env, [id])
    expect(specItems()).toEqual([before])
  })

  it('raises the step of a plan they agreed to that asks them something, and not once they have answered', () => {
    const id = intent('conv-1', [{ question: 'Who may import?' }])
    keepAgreement(env, { spec: id }, { then: 'save', at: iso(0), asks: true, stop: () => undefined, moved: () => undefined })
    expect(specItems()).toMatchObject([{ subjectId: String(id), detail: 'Who may import?' }])
    changeSpec(PERSON, env, id, (record, at) => changeIntentPart(record, { question: 0, answer: 'The owner' }, at))
    expect(specItems()).toEqual([])
    dropKept(env, { spec: id })
  })

  it('says nothing of one whose mission was put away or goes on in another computer, as the mission itself', () => {
    intent('conv-1'); intent('conv-2')
    const items = createProjectInboxSource({ project: { id: 'p1', name: 'Alpha' }, db, specs: { env, facts, isAway: id => id === 'conv-1' } }, () => NOW).collect()
    expect(items.map(item => item.conversationId)).toEqual(['conv-2'])
  })

  it('says nothing of one that another computer has, unless that one is not in the account any more', () => {
    const id = intent('conv-1'), onTower = (left: boolean) => {
      env = { ...env, ownership: { elsewhere: () => 'Tower', abandoned: () => left } as never }
      return specItems().map(item => item.subjectId)
    }
    expect(onTower(false)).toEqual([])
    expect(onTower(true)).toEqual([String(id)])
  })

  it('a plan asks once what several of its steps do, says how the first one stands, and under way each asks in its turn', () => {
    const [a, b, c] = [intent('conv-a'), intent('conv-b', [{ question: 'Who may import?' }]), intent('conv-c', [{ question: 'who may import? ' }])]
    plan([a, b, c])
    expect(specItems()).toMatchObject([{ action: 'open-chain', intent: { stage: 'asks', asks: 1, starts: 'ready' } }])
    writeSpecChain(env.projectHome, { id: 'K1', name: 'Customers', specs: [a, b, c], state: 'running', conversationId: 'conv-plan', createdAt: iso(-60_000), updatedAt: iso(-30_000) } as never)
    const first = (state: object) => changeSpec(PERSON, env, a, record => ({ ...record, ...state }))
    first({ state: 'building', mode: 'live' })
    expect(specItems()).toEqual([])
    first({ state: 'delivered', delivery: { commits: [], deliveredAt: iso(0) } })
    expect(specItems()).toMatchObject([{ kind: 'intent', specId: b, action: 'open-spec', detail: 'Who may import?', intent: { asks: 1 } }])
  })

  it('a plan that is still to be agreed to is one, and asks what any of its steps asks', () => {
    const [a, b, alone] = [intent('conv-a'), intent('conv-b', [{ question: 'Who may export?' }]), intent('conv-c')]
    plan([a, b])
    const [ofPlan, ...rest] = specItems().sort((one, two) => one.action.localeCompare(two.action))
    expect(ofPlan).toMatchObject({ id: inboxItemId('p1', 'intent', 'K1'), kind: 'intent', action: 'open-chain', subjectId: 'K1', title: 'Customers', conversationId: 'conv-plan', specId: b, detail: 'Who may export?', intent: { stage: 'asks', asks: 1, first: { question: 0, asked: 'Who may export?' } } })
    expect(rest.map(item => item.subjectId)).toEqual([String(alone)])
    changeSpec(PERSON, env, b, (record, at) => changeIntentPart(record, { question: 0, answer: 'The owner' }, at))
    expect(specItems().find(item => item.action === 'open-chain')).toMatchObject({ specId: a, detail: null, intent: { asks: 0 } })
    // One step that nobody has read holds the whole plan, and none of its steps is told by itself.
    plan([a, b, intent('conv-d', [], false)])
    expect(specItems().map(item => item.subjectId)).toEqual([String(alone)])
  })
})

describe('inbox projection: what another computer builds', () => {
  it('asks nothing here, and asks again once it is of this one', () => {
    const a = spec('a'), b = spec('b', null), c = spec('c'), d = spec('d'), live = spec('live', 'live')
    for (const id of [a, d]) changeSpec(PERSON, env, id, (record, at) => stopBuilding(record, { rule: 'noProgress', reason: 'The same failure three times.' }, at))
    changeSpec(PERSON, env, live, (record, at) => amend(record, { change: 'changed', criterionId: 'C1', text: 'It lists the paid orders.', reason: 'Unpaid orders are drafts.', by: 'agent' }, 'live', at).record)
    writeSpecChain(env.projectHome, { id: 'K1', name: 'Checkout', specs: [a, b], state: 'running', createdAt: iso(-60_000), updatedAt: iso(-30_000) } as never)
    writeSpecChain(env.projectHome, { id: 'K2', name: 'Payments', specs: [c], state: 'held', heldReason: 'The machine has no room for another build.', createdAt: iso(-60_000), updatedAt: iso(-30_000) } as never)
    let left = false
    const asked = (...away: Array<number | string>) => {
      env = { ...env, ownership: { elsewhere: (item: { spec: number } | { chain: string }) => away.includes('spec' in item ? item.spec : item.chain) ? 'Tower' : null, abandoned: () => left } as never }
      return specItems().map(item => `${item.kind} ${item.subjectId}`).sort()
    }
    const all = [`amendment ${live}`, 'chain K1', 'chain K2', `stopped ${a}`, `stopped ${d}`].sort()
    expect(asked()).toEqual(all)
    // The chain is of here, and what it waits for is stopped there.
    expect(asked(a, live)).toEqual(['chain K2', `stopped ${d}`])
    expect(asked(a, 'K1', 'K2')).toEqual([`amendment ${live}`, `stopped ${d}`])
    expect(asked()).toEqual(all)
    // That computer is not in the account any more: nobody answers there.
    left = true
    expect(asked(a, live, 'K1', 'K2')).toEqual(all)
  })

  describe('and is not in the account any more', () => {
    /** What Tower has, and whether it is still one of the person's computers. */
    const onTower = (left: boolean, ...items: Array<number | string>) => {
      const has = (item: { spec: number } | { chain: string }): boolean => items.includes('spec' in item ? item.spec : item.chain)
      env = { ...env, ownership: { elsewhere: (item: { spec: number } | { chain: string }) => has(item) ? 'Tower' : null, abandoned: (item: { spec: number } | { chain: string }) => left && has(item) } as never }
      return specItems()
    }
    const running = (specs: number[]) => writeSpecChain(env.projectHome, { id: 'K1', name: 'Checkout', specs, state: 'running', conversationId: 'conv-plan', createdAt: iso(-60_000), updatedAt: iso(-30_000) } as never)

    it('tells once each Spec that nobody builds any more, on a rail or with the person present, and nothing of what is not being built', () => {
      const [rail, live] = [spec('rail', 'alone'), spec('live', 'live')], saved = spec('saved', null)
      expect(onTower(false, rail, live, saved)).toEqual([])
      const items = onTower(true, rail, live, saved)
      expect(items.map(item => item.subjectId).sort()).toEqual([String(rail), String(live)].sort())
      expect(items.find(item => item.specId === rail)).toMatchObject({
        id: inboxItemId('p1', 'abandoned', String(rail)), kind: 'abandoned', action: 'open-spec', title: 'Spec of rail', conversationId: 'rail', computer: 'Tower', version: 'abandoned:Tower',
      })
      // Of this computer again, it is built as any other.
      expect(onTower(true)).toEqual([])
    })

    it('does not say that one is ready to go out: what was verified there is not here', () => {
      const id = spec('live', 'live'); readyToDeliver(id)
      expect(onTower(false).map(item => item.kind)).toEqual(['delivery'])
      expect(onTower(true, id).map(item => item.kind)).toEqual(['abandoned'])
      // Nor of one that was delivered, and changed since.
      onTower(true); changeSpec(PERSON, env, id, (record, at) => markDelivered(record, { prUrl: 'https://example.test/pr/1', commit: 'c'.repeat(40), candidateHash: 'hash-0' }, at))
      expect(onTower(true, id)).toEqual([])
    })

    it('says only what a Spec asks when it asks something', () => {
      const id = spec('live', 'live')
      changeSpec(PERSON, env, id, (record, at) => amend(record, { change: 'changed', criterionId: 'C1', text: 'It lists the paid orders.', reason: 'Unpaid orders are drafts.', by: 'agent' }, 'live', at).record)
      expect(onTower(true, id).map(item => item.kind)).toEqual(['amendment'])
      onTower(true); changeSpec(PERSON, env, id, (record, at) => stopBuilding(record, { rule: 'noProgress', reason: 'The same failure three times.' }, at))
      expect(onTower(true, id).map(item => item.kind)).not.toContain('abandoned')
    })

    it('tells a chain that nobody goes on with, once: through the Spec it was on, or itself between two of them', () => {
      const a = spec('a'), b = spec('b', null)
      running([a, b])
      expect(onTower(false, a, 'K1')).toEqual([])
      expect(onTower(true, a, 'K1').map(item => `${item.kind} ${item.subjectId}`)).toEqual([`abandoned ${a}`])
      // Its Spec is of this computer: that one is built here, and nobody goes on with what is behind it.
      expect(onTower(true, 'K1').map(item => `${item.kind} ${item.subjectId}`)).toEqual(['abandoned K1'])
      // It waits for the checks of a delivery.
      onTower(true); changeSpec(PERSON, env, a, (record, at) => markDelivered(record, { prUrl: 'https://example.test/pr/1', commit: 'c'.repeat(40) }, at))
      const [item, ...others] = onTower(true, a, 'K1')
      expect(others).toEqual([])
      expect(item).toMatchObject({ id: inboxItemId('p1', 'abandoned', 'K1'), kind: 'abandoned', action: 'open-chain', subjectId: 'K1', title: 'Checkout', conversationId: 'conv-plan', specId: a, computer: 'Tower', version: 'abandoned:Tower' })
      expect(onTower(false, a, 'K1')).toEqual([])
    })

    it('tells the chain when the Spec it was on was deleted, as that one is told no more', () => {
      const a = spec('a'), b = spec('b', null)
      running([a, b]); softDeleteTicket(PERSON, env.ticketStorePath, a)
      expect(onTower(true, a, 'K1').map(item => `${item.kind} ${item.subjectId}`)).toEqual(['abandoned K1'])
    })

    it('says nothing of a chain that is not launched, that the person holds or that is over', () => {
      const a = spec('a', null), chain = { id: 'K1', name: 'Checkout', specs: [a], createdAt: iso(-60_000), updatedAt: iso(-30_000) }
      for (const state of ['draft', 'held']) { writeSpecChain(env.projectHome, { ...chain, state } as never); expect(onTower(true, 'K1')).toEqual([]) }
    })
  })

  it('tells once a chain that waits on a stopped Spec, also when it is held or renamed, and again when another thing stops it', () => {
    const a = spec('a'), b = spec('b', null), chain = { id: 'K1', name: 'Checkout', specs: [a, b], state: 'running', createdAt: iso(-60_000), updatedAt: iso(-30_000) }
    const version = () => specItems().find(item => item.kind === 'chain')!.version
    const stop = (at: string) => changeSpec(PERSON, { ...env, now: () => at }, a, record => stopBuilding(record, { rule: 'noProgress', reason: 'The same failure three times.' }, at))
    stop(iso(-20_000)); writeSpecChain(env.projectHome, chain as never)
    const first = version()
    writeSpecChain(env.projectHome, { ...chain, name: 'Payments', state: 'held', heldReason: 'Taken over from Tower.', updatedAt: iso(0) } as never)
    expect(version()).toBe(first)
    changeSpec(PERSON, env, a, (record, at) => startBuilding(record, 'alone', at, 'a')); stop(iso(-10_000))
    expect(version()).not.toBe(first)
  })
})

describe('inbox projection: jira', () => {
  it('lists dead outbox ops and carries the retry subject', () => {
    const id = enqueueOutbox(db, { jiraIssueId: '10001', opType: 'transition', idempotencyKey: 'k1', payload: {} })
    enqueueOutbox(db, { jiraIssueId: '10002', opType: 'comment', idempotencyKey: 'k2', payload: {} })
    markOutboxDead(db, id, 'Transition not allowed')
    const items = source({ id: 'p1', name: 'Alpha', db }).collect()
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ kind: 'jira', action: 'retry-jira', subjectId: String(id), detail: 'Transition not allowed', title: '10001 · transition' })
  })
})

describe('collectInbox', () => {
  const item = (projectId: string, id: string, at: string): InboxItem => ({
    id: inboxItemId(projectId, 'stopped', id), projectId, projectName: projectId, kind: 'stopped', title: id, detail: null, at, version: 'v', action: 'open-spec', subjectId: id, conversationId: null,
  })

  it('orders newest first across projects and counts per project', () => {
    const snap = collectInbox([
      { projectId: 'a', projectName: 'A', collect: () => [item('a', 'a1', iso(-1000)), item('a', 'a2', iso(-5000))] },
      { projectId: 'b', projectName: 'B', collect: () => [item('b', 'b1', iso(-3000))] },
    ], () => new Date(NOW))
    expect(snap.items.map((i) => i.subjectId)).toEqual(['a1', 'b1', 'a2'])
    expect(snap.projects).toEqual([{ projectId: 'a', projectName: 'A', count: 2 }, { projectId: 'b', projectName: 'B', count: 1 }])
    expect(snap.generatedAt).toBe(iso(0))
  })

  it('isolates a failing project and refuses items a source does not own', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const snap = collectInbox([
      { projectId: 'a', projectName: 'A', collect: () => { throw new Error('db locked') } },
      { projectId: 'b', projectName: 'B', collect: () => [item('b', 'b1', iso(0)), item('a', 'leak', iso(0))] },
    ])
    expect(snap.items.map((i) => i.subjectId)).toEqual(['b1'])
    expect(snap.projects.find((p) => p.projectId === 'a')?.count).toBe(0)
    warn.mockRestore()
  })

  it('keeps two projects separate: each source reads only its own database', () => {
    const dbB = initDb(':memory:')
    markOutboxDead(db, enqueueOutbox(db, { jiraIssueId: 'A-1', opType: 'comment', idempotencyKey: 'a', payload: {} }), 'gone')
    markOutboxDead(dbB, enqueueOutbox(dbB, { jiraIssueId: 'B-1', opType: 'comment', idempotencyKey: 'b', payload: {} }), 'gone')
    const snap = collectInbox([source({ id: 'a', name: 'A', db }), source({ id: 'b', name: 'B', db: dbB })])
    expect(snap.items.map((i) => `${i.projectId}:${i.title}`).sort()).toEqual(['a:A-1 · comment', 'b:B-1 · comment'])
  })

  it('a failing Spec read costs only the Spec items', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    markOutboxDead(db, enqueueOutbox(db, { jiraIssueId: '1', opType: 'comment', idempotencyKey: 'k', payload: {} }), 'gone')
    readyToDeliver(spec('conv-1', 'live'))
    facts = () => { throw new Error('conversation store locked') }
    expect(specItems().map(i => i.kind)).toEqual(['jira'])
    warn.mockRestore()
  })
})

describe('domain helpers', () => {
  it('compares newest first with a stable tie-break', () => {
    const a = { id: 'a', at: iso(0) } as InboxItem, b = { id: 'b', at: iso(0) } as InboxItem
    expect([b, a].sort(compareInboxItems).map((i) => i.id)).toEqual(['a', 'b'])
  })
  it('normalises sqlite timestamps and bounds text', () => {
    expect(toIso('2026-10-24 12:00:00', 'x')).toBe('2026-10-24T12:00:00.000Z')
    expect(toIso('garbage', 'fallback')).toBe('fallback')
    expect(oneLine('  a\n b ')).toBe('a b')
    expect(oneLine('x'.repeat(300))!.length).toBe(140)
    expect(oneLine('   ')).toBeNull()
  })
})

describe('GET /inbox', () => {
  it('projects every registered project context', async () => {
    const id = enqueueOutbox(db, { jiraIssueId: '10001', opType: 'transition', idempotencyKey: 'k1', payload: {} })
    markOutboxDead(db, id, 'Transition not allowed')
    const router = express.Router()
    registerInboxRoutes(router, { listContexts: () => [{ project: { id: 'p1', name: 'Alpha' }, db }], withSpendSnapshot: <T>(fn: () => T): T => fn() } as never)
    const app = express(); app.use('/api', router)
    const fixture = await listenOnLoopback(app)
    try {
      const body = await (await fetch(`${fixture.baseUrl}/api/inbox`)).json() as { items: InboxItem[]; projects: unknown[] }
      expect(body.items).toHaveLength(1)
      expect(body.items[0]).toMatchObject({ projectId: 'p1', kind: 'jira', subjectId: String(id) })
      expect(body.projects).toEqual([{ projectId: 'p1', projectName: 'Alpha', count: 1 }])
    } finally { await fixture.close() }
  })
})

describe('inbox projection: spend limits', () => {
  const cap = (over: Partial<import('../../execution').CapStatus> = {}): import('../../execution').CapStatus =>
    ({ scope: 'project', period: 'week', budgetUsd: 20, spentUsd: 21, exhausted: true, resetsAt: '2026-10-26T00:00:00.000Z', ...over })
  const withCaps = (caps: import('../../execution').CapStatus[]) =>
    createProjectInboxSource({ project: { id: 'p1', name: 'Alpha' }, db, caps: () => caps }, () => NOW).collect()

  it('lists a reached limit with a raise-limit action and leaves the unreached ones out', () => {
    const items = withCaps([cap(), cap({ period: 'month', spentUsd: 3, exhausted: false }), cap({ scope: 'desktop', period: 'day' })])
    expect(items.map((i) => i.id).sort()).toEqual(['p1:limit:desktop-day', 'p1:limit:project-week'])
    expect(items.find((i) => i.subjectId === 'project:week')).toMatchObject({
      kind: 'limit', action: 'raise-limit', projectId: 'p1', at: new Date(NOW).toISOString(),
      limit: { scope: 'project', period: 'week', limitUsd: 20, spentUsd: 21, resetsAt: '2026-10-26T00:00:00.000Z' },
    })
  })

  it('re-arms a dismissal when the limit is raised or the period rolls over (version moves)', () => {
    const v = (c: import('../../execution').CapStatus) => withCaps([c])[0].version
    expect(v(cap({ budgetUsd: 25 }))).not.toBe(v(cap()))
    expect(v(cap({ resetsAt: '2026-11-02T00:00:00.000Z' }))).not.toBe(v(cap()))
  })

  it('names what waits behind a spent limit: the Specs on rails that get nothing new, and the chains waiting on them', () => {
    const a = spec('conv-a'); spec('conv-b'); const stoppedRail = spec('conv-c'), next = spec('conv-n', null)
    spec('conv-live', 'live')
    changeSpec(PERSON, env, stoppedRail, (record, at) => stopBuilding(record, { rule: 'budget', reason: 'Used up.' }, at))
    // A rail whose agent is in a turn is still working, not waiting.
    conversations['conv-b'] = { turnLive: true }
    writeSpecChain(env.projectHome, { id: 'K1', name: 'Checkout', specs: [a, next], state: 'running', createdAt: iso(-60_000), updatedAt: iso(-30_000) } as never)
    const items = createProjectInboxSource({ project: { id: 'p1', name: 'Alpha' }, db, specs: { env, facts: (id, since) => facts(id, since) }, caps: () => [cap()] }, () => NOW).collect().filter((i) => i.kind === 'limit')
    expect(items).toEqual([expect.objectContaining({ detail: '1 Spec on a rail and 1 chain wait for it.', limit: expect.objectContaining({ waiting: { rails: 1, chains: 1 } }) })])
    conversations['conv-b'] = {}
    const two = createProjectInboxSource({ project: { id: 'p1', name: 'Alpha' }, db, specs: { env, facts: (id, since) => facts(id, since) }, caps: () => [cap()] }, () => NOW).collect().find((i) => i.kind === 'limit')
    expect(two?.detail).toBe('2 Specs on rails and 1 chain wait for it.')
  })

  it('does not count the one that is going out, though the turn of its agent has ended', async () => {
    const id = spec('conv-1'), said = () => createProjectInboxSource({ project: { id: 'p1', name: 'Alpha' }, db, specs: { env, facts }, caps: () => [cap()] }, () => NOW).collect().map(({ detail }) => detail), ends = goesOut(id)
    expect(said()).toEqual([null])
    await ends()
    expect(said()).toEqual(['1 Spec on a rail waits for it.'])
  })

  it('an app-wide limit counts what waits in every project; nothing waiting says nothing', () => {
    const items = createProjectInboxSource({ project: { id: 'p1', name: 'Alpha' }, db, specs: { env, facts }, caps: () => [cap({ scope: 'desktop' }), cap()], appWaiting: () => ({ rails: 3, chains: 0 }) }, () => NOW).collect()
    expect(items.find((i) => i.subjectId === 'desktop:week')).toMatchObject({ detail: '3 Specs on rails wait for it.', limit: { waiting: { rails: 3, chains: 0 } } })
    expect(items.find((i) => i.subjectId === 'project:week')).toMatchObject({ detail: null, limit: { waiting: { rails: 0, chains: 0 } } })
  })

  it('shows nothing without limits and survives a failing limit reader', () => {
    expect(withCaps([])).toEqual([])
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(createProjectInboxSource({ project: { id: 'p1', name: 'Alpha' }, db, caps: () => { throw new Error('boom') } }, () => NOW).collect()).toEqual([])
    warn.mockRestore()
  })
})
