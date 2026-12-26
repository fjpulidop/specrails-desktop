import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { initDb, type DbInstance } from '../../../db'
import { initDesktopDb } from '../../../desktop-db'
import { enqueueMany, getLinkByIssueId, getLinkByLocalId, insertLinkWithId, listLinks, listOutbox } from '../../../jira/jira-db'
import { upsertIssuesIntoStore } from '../../../jira/jira-materializer'
import type { JiraConnection, JiraIssue } from '../../../jira/types'
import type { ProjectRepository } from '../../../project-repositories'
import { loadProjectChecks, saveProjectChecks } from '../../agent-runtime/runtime/agent-runtime-settings'
import { writeProjectCap } from '../../execution/adapters/budget-storage'
import { writeRailState } from '../../harness/runtime/rail-supervisor'
import type { BuildEnv } from '../../harness/runtime/build-service'
import { readSpecWorkspace, writeSpecWorkspace, type SpecWorkspace } from '../../harness/runtime/spec-workspace'
import { SAMPLE_SETTING_KEY } from '../../onboarding/domain'
import { createProjectSettingsService } from '../../project-settings'
import { createSqliteProjectSettingsRepository } from '../../project-settings/adapters/sqlite'
import { newIntent, type SpecRecord } from '../../specs/domain/spec-record'
import type { SpecChain } from '../../specs/domain/spec-chain'
import { arrivalOf, listSpecRecords, nextSpecChainId, readProjectSpecRuleOverrides, readSpecChain, readSpecRecord, specRecordDir, writeProjectSpecRule, writeSpecChain, writeSpecRecord } from '../../specs/runtime/spec-record-store'
import { mutateStore, readStore, resolveTicketStoragePath, type Ticket } from '../../specs/runtime/ticket-store'
import { listTrashedTickets, readTrash, softDeleteTicket, trashPathFor } from '../../specs/runtime/ticket-trash'
import { patchProjectOverride } from '../../terminals/runtime/terminal-settings'
import type { Json, JsonObject, LocalName, ProjectMeta, SpecDocument } from '../domain/contract'
import type { ProjectFiles } from '../ports'
import { letIn, testComputer } from '../__fixtures__/computers'
import { AT, chain, disk, putIn, record, workspaceOf, type Disk as Computer } from '../__fixtures__/disk'
import { startFakeCloud } from '../__fixtures__/fake-cloud'
import { PERSON } from '../../specs/domain/spec-history'

const LATER = '2026-12-22T12:00:00.000Z'
const PAGE = `<!doctype html>\n<html lang="en"><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:"><style>p{margin:0/*…*/}</style></head><body><p>Delete account</p></body></html>`
const none = (): undefined => undefined
const ticks = (): Promise<void> => new Promise(done => setImmediate(() => setImmediate(done)))
const realHome = process.env.SPECRAILS_REGISTRY_HOME
let scratch: string

beforeEach(() => { scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'project-files-')) })
afterEach(() => { vi.restoreAllMocks(); if (realHome === undefined) delete process.env.SPECRAILS_REGISTRY_HOME; else process.env.SPECRAILS_REGISTRY_HOME = realHome; fs.rmSync(scratch, { recursive: true, force: true }) })

const computer = (name: string, repositories?: Parameters<typeof disk>[2]): Computer => disk(scratch, name, repositories)
const settingsOf = (on: Computer) => createProjectSettingsService(createSqliteProjectSettingsRepository(on.db))
const writeText = (file: string, text: string): void => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text) }

/** A project somebody has worked in for a while: everything a document may be made of, and everything that must not be in one. */
function workedIn(on: Computer): void {
  const [shop, api] = on.repositories as [ProjectRepository, ProjectRepository]
  on.ticket(1, {
    attachments: [{ id: 'att-1', filename: 'shot.png', storedName: 'x.png', mimeType: 'image/png', size: 3, addedAt: AT }], origin_conversation_id: 'mission-1', repositoryIds: [shop.id, api.id],
    description: `See ${shop.path}/src/cart.ts and ${on.home}/notes.txt`, metadata: { effort_level: 'high', flow: { conversationId: 'mission-1', flowId: 'f', worktreeId: 'w', startedAt: AT, state: 'delivered' } } as unknown as Ticket['metadata'],
    addenda: [{ id: 'ad-1', version: 1, kind: 'change-request', title: 'Mobile', body: 'Also mobile', status: 'open', hash: 'h', created_at: AT, updated_at: AT, created_by: 'user', origin_conversation_id: 'mission-1', run_id: 'run-1', applied_at: null }],
  })
  const checkout = workspaceOf(on, 1)
  writeSpecRecord(on.projectHome, record(1, {
    state: 'delivered', mode: 'alone', repositoryIds: [shop.id, api.id],
    proofs: [{ criterionId: 'C1', kind: 'test', command: { repositoryId: shop.id, command: 'npm', args: ['test', '--', `${checkout}/src/cart.test.ts`], cwd: `${shop.path}/web` }, artifact: path.join(specRecordDir(on.projectHome, 1), 'evidence', 'shot.png'), registeredAt: AT }],
    delivery: { deliveredAt: AT, commits: ['c0de1'], prUrl: 'https://github.com/acme/shop/pull/7', pullRequests: [{ repositoryId: shop.id, branch: 'spec/1', prUrl: 'https://github.com/acme/shop/pull/7' }, { repositoryId: api.id, branch: 'spec/1', local: true }] },
  }))
  writeRailState({ projectHome: on.projectHome } as BuildEnv, 1, { started: true, turnsSeen: 12, idleTurns: 1, told: { minutes: 30 }, harnessFailures: 0, finished: true, lastContent: 'tree-1', log: [{ at: AT, code: 'stopped', detail: `Checks failed in ${checkout}` }] } as unknown as Parameters<typeof writeRailState>[2])
  writeText(path.join(specRecordDir(on.projectHome, 1), 'delivery.md'), `Done in ${checkout}\n`)
  on.ticket(2, { prerequisites: [1], parent_epic_id: 1 }); writeSpecRecord(on.projectHome, record(2, { sketch: { hash: 'h-1', at: AT, note: 'Rough' }, found: { at: AT, places: [{ repositoryId: shop.id, path: 'src/cart.ts', why: 'adds it up' }], today: `See ${shop.path}/src/cart.ts` } }))
  writeText(path.join(specRecordDir(on.projectHome, 2), 'sketch.html'), PAGE)
  writeText(path.join(specRecordDir(on.projectHome, 2), 'legacy-description.md'), 'As it was\n')
  on.ticket(3); on.ticket(4, { source: 'mcp' })
  softDeleteTicket(PERSON, on.tickets, 4, new Date(AT))
  writeSpecChain(on.projectHome, chain('K1', [1, 2], { conversationId: 'mission-9', heldReason: `No room in ${on.home}/x`, state: 'held' }))
  settingsOf(on).updateSettings({ integrationBranch: 'develop', worktreeEnvPassthrough: ['STRIPE_KEY'], agentEnvMode: 'minimal', executionSlots: [{ name: 'build', capacity: 2, scope: 'machine' }] })
  writeProjectCap(on.db, 'day', 12.5)
  patchProjectOverride(on.db, { fontSize: 15, fontFamily: 'Mine', copyOnSelect: true })
  on.repositories = on.repositories.map(repository => repository.id === shop.id ? { ...repository, integrationBranch: 'develop', workspacePaths: [path.join(repository.path, 'packages', 'web')] } : repository)
  process.env.SPECRAILS_REGISTRY_HOME = on.home
  saveProjectChecks(on.project, {
    verification: [{ key: 'unit', repositoryId: shop.id, command: 'npm', args: ['test'], cwd: 'web', env: { TEST_DATABASE: 'very-secret-value' } }, { key: 'api', repositoryId: api.id, command: 'make', args: ['check'] }],
    setup: [{ repositoryId: shop.id, command: 'npm', args: ['ci'] }],
  })
  writeProjectSpecRule(on.projectHome, 'budget', { minutes: 60, spendUsd: 5 })
  writeText(path.join(on.projectHome, 'agent-instructions.md'), 'Speak plainly.\n')
}
const plain = (documents: Map<LocalName, Json>): Record<string, Json> => Object.fromEntries([...documents].sort(([a], [b]) => a.localeCompare(b)))
/** As when the person opens the project there: what it runs is accepted, and what the project is comes first, then the rest. */
function carry(from: Map<LocalName, Json>, to: Computer): void { to.files.acceptCommands(from); for (const [local, content] of from) to.files.write(local, structuredClone(content)) }
const spec = (on: Computer, id: number): SpecDocument => on.files.readOne(`spec/${id}`, none) as unknown as SpecDocument
/** The person writes a card, which takes the next number. */
function newCard(on: Computer, title = 'By the person'): number {
  const id = readStore(on.tickets).next_id
  on.ticket(id, { title })
  return id
}
type Method = 'readFileSync' | 'readdirSync' | 'writeFileSync' | 'renameSync' | 'cpSync'
/** While `work` runs, what `method` does with the files `which` says fails, before or after `first` has been done. */
function failing(method: Method, which: (...given: string[]) => boolean, code: string, work: () => void, first?: () => void): void {
  const real = fs[method] as (...given: unknown[]) => unknown
  const failing = vi.spyOn(fs, method as 'cpSync').mockImplementation(((...given: unknown[]) => {
    if (!which(...given.map(String))) return real(...given)
    first?.()
    throw Object.assign(new Error(code), { code })
  }) as unknown as typeof fs.cpSync)
  try { work() } finally { failing.mockRestore() }
}

describe('what leaves', () => {
  it('names every document, the same way twice', () => {
    const a = computer('ana'); workedIn(a)
    const first = plain(a.files.read(none))
    expect(Object.keys(first)).toEqual(['chain/K1', 'instructions', 'meta', 'rules', 'settings', 'spec/1', 'spec/2', 'spec/3', 'spec/4'])
    expect(plain(a.files.read(none))).toEqual(first)
    const before = a.files.fingerprint()
    a.restart()
    expect(plain(a.files.read(none))).toEqual(first)
    expect(a.files.fingerprint()).toBe(before)
    for (const [local, content] of Object.entries(first)) expect(a.files.readOne(local, none)).toEqual(content)
  })

  it('has nothing that is private or of this computer', () => {
    const a = computer('ana'); workedIn(a)
    // Which mission a Spec has is said on purpose, and only there.
    expect([spec(a, 1).mission, spec(a, 2).mission, spec(a, 4).mission]).toEqual(['mission-1', 'mission-2', undefined])
    const all = JSON.stringify(plain(a.files.read(none))).replace(/"mission":"mission-\d",?/g, '')
    for (const secret of [scratch, fs.realpathSync(scratch), 'mission-', 'very-secret-value', 'run-1', 'att-1', 'repo-ana', 'turnsSeen', 'tree-1', 'Mine', 'executionSlots']) expect(all, secret).not.toContain(secret)
    expect(all).not.toMatch(/"\/|[\s(]\/\w/)
    expect(JSON.parse(all)['spec/1'].record.proofs[0]).toMatchObject({ artifact: 'evidence/shot.png', command: { args: ['test', '--', '../src/cart.test.ts'], cwd: 'web' } })
    expect(JSON.parse(all).settings.checks.verification[0].env).toEqual(['TEST_DATABASE'])
  })

  it('says nothing of what nobody configured, and that it was emptied when the cloud had it', () => {
    const a = computer('ana', [{ name: 'shop', remote: null }])
    expect([...a.files.read(none).keys()]).toEqual(['meta'])
    const emptied = a.files.read(local => local === 'instructions' ? { text: 'x' } : local === 'settings' || local === 'rules' ? { a: 1 } : undefined)
    expect([emptied.get('settings'), emptied.get('rules'), emptied.get('instructions')]).toEqual([{}, {}, { text: '' }])
  })

  it('keeps the uid the cloud gave it and what a newer Specrails added', () => {
    const a = computer('ana'); workedIn(a)
    const known = (local: LocalName): Json | undefined => local === 'spec/2' ? { uid: 'u-2', card: {}, later: { x: 1 } } : undefined
    expect(a.files.readOne('spec/2', known)).toMatchObject({ uid: 'u-2', later: { x: 1 } })
    expect(a.files.readOne('spec/3', known)).toMatchObject({ uid: '' })
    expect(a.files.readOne('spec/99', known)).toBeUndefined()
  })

  it('a chain that cannot be read is not one that was deleted', () => {
    const a = computer('ana'); workedIn(a)
    const known = a.files.read(none)
    fs.writeFileSync(path.join(a.projectHome, 'chains', 'K1.json'), '{')
    expect(a.files.read(local => known.get(local)).get('chain/K1')).toEqual(known.get('chain/K1'))
  })

  it('what cannot be read now is not something that was deleted, and it is read the next time', () => {
    const a = computer('ana'); workedIn(a)
    const documents = plain(a.files.read(none))
    const cases: Array<[Method, string]> = [['readdirSync', 'chains'], ['readFileSync', path.join('chains', 'K1.json')], ['readFileSync', path.join('specs', '1', 'spec.json')], ['readFileSync', path.join('specs', '1', 'delivery.md')], ['readFileSync', 'spec-rules.json']]
    for (const [method, name] of cases) {
      a.restart()
      failing(method, file => file.endsWith(name), 'EMFILE', () => expect(() => a.files.read(none), name).toThrow('EMFILE'))
      expect(plain(a.files.read(none)), name).toEqual(documents)
    }
    writeText(path.join(a.projectHome, 'spec-rules.json'), '{ "budget": ')
    expect(a.files.readOne('rules', () => documents.rules)).toEqual(documents.rules)
  })

  it('tells the paths of a check from the folder it runs in, and its folder outside the project from the home of whoever runs it', () => {
    const a = computer('ana'), b = computer('bea'), shop = a.repositories[0]!
    process.env.SPECRAILS_REGISTRY_HOME = a.home
    saveProjectChecks(a.project, { verification: [
      { key: 'one', repositoryId: shop.id, command: `${shop.path}/run`, args: [`--config=${shop.path}/a.json`, '/opt/x'], cwd: `${shop.path}/packages/web` }, { key: 'two', repositoryId: shop.id, command: `${shop.path}/run`, args: [`${shop.path}/a.json`, '../b'] },
      { key: 'three', repositoryId: shop.id, command: `${a.home}/bin/run`, args: ['x'], cwd: '../elsewhere' },
    ] })
    const documents = a.files.read(none), said = (documents.get('settings') as unknown as { checks: { verification: JsonObject[] } }).checks.verification
    expect(said.map(({ command, args, cwd }) => [command, args, cwd])).toEqual([['../../run', ['--config=../../a.json', '/opt/x'], 'packages/web'], ['./run', ['a.json', '../b'], undefined], ['~/bin/run', ['x'], '../elsewhere']])
    carry(documents, b)
    expect(b.files.readOne('settings', none)).toEqual(documents.get('settings'))
    expect(loadProjectChecks(b.project).verification[2]!.command).toBe(path.join(b.home, 'bin', 'run'))
  })
})

describe('what arrives', () => {
  it('is the same on another computer, whatever its folders and ids', () => {
    const a = computer('ana'), b = computer('bea')
    workedIn(a)
    const documents = a.files.read(none)
    carry(documents, b)
    expect(plain(b.files.read(local => documents.get(local)))).toEqual(plain(documents))
    // In the terms of this one.
    const [shop, api] = b.repositories
    expect(readStore(b.tickets).tickets[1]).toMatchObject({ repositoryIds: [shop!.id, api!.id], origin_conversation_id: null })
    expect(readSpecRecord(b.projectHome, 1)).toMatchObject({ repositoryIds: [shop!.id, api!.id], proofs: [{ command: { repositoryId: shop!.id } }], delivery: { pullRequests: [{ repositoryId: shop!.id }, { repositoryId: api!.id }] } })
    expect(readSpecWorkspace(b.projectHome, 1)).toBeUndefined()
    expect(listTrashedTickets(b.tickets)).toMatchObject([{ ticket: { id: 4 }, deleted_at: AT }])
    expect(readStore(b.tickets).next_id).toBe(5)
    expect(shop).toMatchObject({ integrationBranch: 'develop', workspacePaths: [path.join(shop!.path, 'packages', 'web')] })
    expect(loadProjectChecks(b.project)).toEqual({ verification: [{ key: 'unit', repositoryId: shop!.id, command: 'npm', args: ['test'], cwd: 'web' }, { key: 'api', repositoryId: api!.id, command: 'make', args: ['check'] }], setup: [{ repositoryId: shop!.id, command: 'npm', args: ['ci'] }] })
    expect(settingsOf(b).getSettings()).toMatchObject({ integrationBranch: 'develop', worktreeEnvPassthrough: ['STRIPE_KEY'], agentEnvMode: 'minimal' })
    expect(readProjectSpecRuleOverrides(b.projectHome)).toEqual({ budget: { minutes: 60, spendUsd: 5 } })
    // Written again, nothing is touched.
    const revision = b.files.revision(), print = b.files.fingerprint()
    carry(documents, b)
    expect([b.files.revision(), b.files.fingerprint()]).toEqual([revision, print])
  })

  it('brings the page that shows how it would look, and takes it away with what says that there is one', () => {
    const a = computer('ana'), b = computer('bea'); workedIn(a)
    const document = spec(a, 2), file = path.join(specRecordDir(b.projectHome, 2), 'sketch.html'), { sketch: _said, ...record } = document.record!
    expect(document.sketch).toEqual({ html: PAGE })
    b.files.write('spec/2', document as unknown as Json)
    expect(fs.readFileSync(file, 'utf8')).toBe(PAGE)
    // One that an older Specrails left out is the one that is here, while it is about the same.
    const { sketch: _page, ...older } = document
    b.files.write('spec/2', { ...older, card: { ...older.card, title: 'x' } } as unknown as Json)
    expect(spec(b, 2)).toMatchObject({ card: { title: 'x' }, sketch: { html: PAGE } })
    b.files.write('spec/2', { ...older, record: { ...document.record, sketch: { hash: 'h-2', at: LATER } } } as unknown as Json)
    expect([fs.existsSync(file), spec(b, 2).sketch]).toEqual([false, undefined])
    b.files.write('spec/2', document as unknown as Json)
    b.files.write('spec/2', { ...document, record } as unknown as Json)
    expect([fs.existsSync(file), spec(b, 2).sketch]).toEqual([false, undefined])
  })

  it.each([
    ['with nothing that closes it', '<html><head></head><body><p>Delete</p></body></html>'], ['closed too late', PAGE.replace('<meta', '<script>1</script><meta')], ['that runs something before', PAGE.replace('<html lang="en">', '<html onclick="1">')],
    ['closed with other words', PAGE.replace("default-src 'none'", "default-src 'none'; script-src 'unsafe-inline'")],
  ])('a page %s is not kept here, and is still the one of the others', (_which, html) => {
    const a = computer('ana'), b = computer('bea'); workedIn(a)
    const document = { ...spec(a, 2), sketch: { html } }
    b.files.write('spec/2', spec(a, 2) as unknown as Json)
    b.files.write('spec/2', document as unknown as Json)
    expect(fs.existsSync(path.join(specRecordDir(b.projectHome, 2), 'sketch.html'))).toBe(false)
    expect(b.files.readOne('spec/2', () => document as unknown as Json)).toEqual(document)
  })

  it('an Intent that another computer writes says when it got here, and what is written here does not', () => {
    const a = computer('ana'), b = computer('bea'); workedIn(a)
    const document = spec(a, 2), began = new Date().toISOString(), write = (state: string): void => b.files.write('spec/2', { ...document, record: { ...document.record, state } } as unknown as Json)
    write('intent')
    const arrived = arrivalOf(b.projectHome, 2)!
    expect(arrived >= began && arrived <= new Date().toISOString()).toBe(true)
    writeSpecRecord(b.projectHome, { ...readSpecRecord(b.projectHome, 2)!, outcome: 'Written here' })
    b.files.read(none)
    expect([arrivalOf(b.projectHome, 2), arrivalOf(a.projectHome, 2)]).toEqual([arrived, undefined])
    fs.rmSync(path.join(specRecordDir(b.projectHome, 2), 'arrived.json'))
    write('saved')
    expect(arrivalOf(b.projectHome, 2)).toBeUndefined()
  })

  it('an Intent that an earlier version answered is read whole, and is still what that computer wrote until somebody changes it here', () => {
    const a = computer('ana'), b = computer('bea'), options = [{ text: 'The shop', recommended: true as const, criteria: [{ text: 'The shop pays the fee' }] }, { text: 'The customer' }]
    a.ticket(1); writeSpecRecord(a.projectHome, record(1, { state: 'intent', openQuestions: [{ question: 'Who pays?', options }, { question: 'Until when?', changes: 'How long the button is there' }] }))
    b.files.write('spec/1', spec(a, 1) as unknown as Json)
    expect([spec(b, 1), readSpecRecord(b.projectHome, 1)!.openQuestions]).toEqual([spec(a, 1), readSpecRecord(a.projectHome, 1)!.openQuestions])
    const theirs = spec(a, 1), there = { ...theirs, record: { ...theirs.record, openQuestions: [{ question: 'Who pays?', answer: 'The shop' }, { question: 'Until when?' }] } } as unknown as SpecDocument
    b.files.write('spec/1', there as unknown as Json)
    expect(spec(b, 1)).toEqual(there)
    const read = readSpecRecord(b.projectHome, 1)!
    expect(read.openQuestions).toMatchObject([{ options, answer: 'The shop', settledBy: 'person' }, { question: 'Until when?', changes: 'How long the button is there' }])
    expect(read.criteria.at(-1)).toMatchObject({ text: 'The shop pays the fee' })
    writeSpecRecord(b.projectHome, { ...read, outcome: 'Written here' })
    expect(spec(b, 1).record).toMatchObject({ outcome: 'Written here', openQuestions: read.openQuestions, criteria: read.criteria })
  })

  it('leaves what never travels as it was here', () => {
    const a = computer('ana'); workedIn(a)
    const known = a.files.read(none), document = structuredClone(known.get('spec/1')) as unknown as SpecDocument
    document.card.title = 'Renamed elsewhere'
    ;(document.record!.criteria as JsonObject[])[0]!.text = 'It answers quickly'
    document.rail!.waiting = 'checks'
    a.files.write('spec/1', document as unknown as Json)
    const ticket = readStore(a.tickets).tickets[1]!, saved = readSpecRecord(a.projectHome, 1)!
    expect(ticket).toMatchObject({ title: 'Renamed elsewhere', origin_conversation_id: 'mission-1', attachments: [{ id: 'att-1' }], metadata: { flow: { conversationId: 'mission-1' } }, addenda: [{ run_id: 'run-1' }] })
    expect(ticket.description).toContain(a.repositories[0]!.path)
    expect(saved).toMatchObject({ conversationId: 'mission-1', criteria: [{ text: 'It answers quickly' }] })
    expect(saved.proofs[0]!.command!.args[2]).toContain(path.join(a.home, '.specrails', 'worktrees', 'spec-1'))
    expect(JSON.parse(fs.readFileSync(path.join(specRecordDir(a.projectHome, 1), 'supervisor.json'), 'utf8'))).toMatchObject({ turnsSeen: 12, lastContent: 'tree-1', waiting: 'checks' })
    expect(a.files.readOne('spec/1', none)).toEqual(document)

    const settings = structuredClone(known.get('settings')) as { checks: { verification: JsonObject[] }; terminal: JsonObject }
    settings.checks.verification[0]!.args = ['run', 'test:all']; settings.terminal.fontSize = 18
    a.files.acceptCommands(new Map([['settings', settings as unknown as Json]]))
    a.files.write('settings', settings as unknown as Json)
    expect(loadProjectChecks(a.project).verification[0]).toMatchObject({ args: ['run', 'test:all'], env: { TEST_DATABASE: 'very-secret-value' } })
    expect(a.files.readOne('settings', none)).toEqual(settings)
    expect(a.changed.at(-1)).toEqual(['terminal', 'checks'])
  })

  it('links a Spec with its mission when that one is here, and says which it is meanwhile', () => {
    const a = computer('ana'); workedIn(a)
    const isHere = (id: string): void => { a.desktopDb.prepare("INSERT INTO agent_conversations (id, provider) VALUES (?, 'claude')").run(id) }
    const linked = (id: number): string | undefined => readSpecRecord(a.projectHome, id)!.conversationId
    const arrives = (id: number, mission?: string): JsonObject => { const { mission: _before, ...rest } = spec(a, id); const next = { ...rest, ...(mission ? { mission } : {}) } as unknown as JsonObject; a.files.write(`spec/${id}`, structuredClone(next)); return next }
    // It is not here yet: the one this computer had is still its own, and the document says what came.
    const first = arrives(1, 'mission-far'), print = a.files.fingerprint()
    expect([linked(1), spec(a, 1).mission]).toEqual(['mission-1', 'mission-far'])
    a.restart()
    expect([a.files.readOne('spec/1', none), a.files.fingerprint()]).toEqual([first, print])
    a.said.length = 0
    isHere('mission-far')
    expect(plain(a.files.read(none))['spec/1']).toEqual(first)
    expect([linked(1), spec(a, 1).mission, linked(2)]).toEqual(['mission-far', 'mission-far', 'mission-2'])
    // One that is already here is linked at once; one that nobody has any more leaves what was here.
    isHere('mission-near')
    arrives(2, 'mission-near')
    expect(linked(2)).toBe('mission-near')
    expect([arrives(2), spec(a, 2).mission, linked(2)]).toEqual([expect.anything(), undefined, 'mission-near'])
    // Built here in another one: that is what the others are told, whatever was expected.
    arrives(1, 'mission-later')
    writeSpecRecord(a.projectHome, { ...readSpecRecord(a.projectHome, 1)!, conversationId: 'mission-new' })
    isHere('mission-later')
    a.files.read(none)
    expect([linked(1), spec(a, 1).mission]).toEqual(['mission-new', 'mission-new'])
  })

  it('goes on saying the mission of a Spec that this computer knows nothing of', () => {
    const a = computer('ana'), b = computer('bea'); workedIn(a)
    const document = spec(a, 2), known = (): Json => document as unknown as Json
    b.files.write('spec/2', document as unknown as Json)
    expect([readSpecRecord(b.projectHome, 2)!.conversationId, spec(b, 2).mission]).toEqual([undefined, 'mission-2'])
    fs.rmSync(path.join(specRecordDir(b.projectHome, 2), 'mission.json'))
    expect((b.files.readOne('spec/2', known) as unknown as SpecDocument).mission).toBe('mission-2')
  })

  it('is read as it came, whatever the others changed', () => {
    const a = computer('ana'); workedIn(a)
    let seed = 7
    const random = (below: number): number => { seed = (seed * 48271) % 2147483647; return seed % below }
    /** Something else in one place of it: a text, a list with one more, one less or in another order, a field that is gone or new. */
    const change = (value: Json, depth = 0): Json => {
      if (typeof value === 'string') return `${value} and ${random(100)}`
      if (typeof value === 'number') return value + 1
      if (typeof value === 'boolean' || value === null) return value
      if (Array.isArray(value)) return [[...value].reverse(), value.slice(1), [...value, ...value.slice(0, 1).map(item => change(item))], value.map((item, at) => at === value.length - 1 ? change(item) : item)][random(4)]!
      const keys = Object.keys(value).filter(key => depth || !['uid', 'trashedAt'].includes(key)), key = keys[random(keys.length)]
      if (key === undefined || (depth > 1 && random(8) === 0)) return { ...value, later: random(9) }
      return { ...value, [key]: change(value[key]!, depth + 1) }
    }
    // What the store itself puts right on reading is not what this is about.
    const FIXED = ['id', 'status', 'priority', 'addenda', 'schemaVersion', 'repositoryId', 'repositoryIds', 'prerequisites', 'labels', 'metadata', 'attachments']
    for (let turn = 0; turn < 300; turn++) {
      const id = 1 + random(4), before = spec(a, id) as unknown as JsonObject, next = change(before) as JsonObject
      for (const part of ['card', 'record'] as const) for (const key of FIXED) if (before[part] && key in (before[part] as JsonObject)) (next[part] as JsonObject)[key] = (before[part] as JsonObject)[key]!
      a.files.write(`spec/${id}`, structuredClone(next))
      expect(a.files.readOne(`spec/${id}`, none), `turn ${turn}`).toEqual({ ...next, uid: '' })
    }
    expect(JSON.stringify(spec(a, 1))).toMatch(/ and \d/)
    expect(readStore(a.tickets).tickets[1]).toMatchObject({ origin_conversation_id: 'mission-1', attachments: [{ id: 'att-1' }] })
    expect(readSpecRecord(a.projectHome, 1)!.conversationId).toBe('mission-1')
  })

  it('goes to the trash and comes back', async () => {
    const a = computer('ana'); workedIn(a)
    const document = spec(a, 2)
    a.files.write('spec/2', { ...document, trashedAt: LATER } as unknown as Json)
    await ticks()
    expect(readStore(a.tickets).tickets[2]).toBeUndefined()
    expect(listTrashedTickets(a.tickets).find(entry => entry.ticket.id === 2)?.deleted_at).toBe(LATER)
    expect(spec(a, 2)).toEqual({ ...document, trashedAt: LATER })
    a.files.write('spec/2', document as unknown as Json)
    // Its chain is told each time: it counts only those on the board.
    await ticks()
    expect(a.said.filter(({ type }) => type === 'spec_chain_updated').map(({ chain }) => (chain as { members: Array<{ id: number }> }).members.map(({ id }) => id))).toEqual([[1], [1, 2]])
    // In the file too: what is old there is deleted for good, whether or not the board has it.
    expect(Object.keys(readTrash(trashPathFor(a.tickets)).items)).toEqual(['4'])
    expect(spec(a, 2)).toEqual(document)
  })

  it('a record that is no longer in it leaves the Spec, not what was done for it', () => {
    const a = computer('ana'); workedIn(a)
    const { record: _record, rail: _rail, texts: _texts, ...rest } = spec(a, 1)
    a.files.write('spec/1', rest as unknown as Json)
    expect(spec(a, 1)).toEqual(rest)
    expect(readSpecWorkspace(a.projectHome, 1)).toBeDefined()
  })

  it('does not lose what another process wrote on the card meanwhile', () => {
    const a = computer('ana'); workedIn(a)
    const lock = `${a.tickets}.lock`, document = { ...spec(a, 3), card: { ...spec(a, 3).card, title: 'From elsewhere' } } as unknown as Json
    /** It has the lock when this one asks for it, and writes before letting it go. */
    const meanwhile = (change: () => void, work: () => void): void => {
      const real = fs.openSync
      let once = false
      const opening = vi.spyOn(fs, 'openSync').mockImplementation((file, ...rest) => { if (String(file) === lock && !once) { once = true; change() } return real(file, ...rest) })
      try { work() } finally { opening.mockRestore() }
      expect(once).toBe(true)
    }
    meanwhile(() => a.ticket(3, { title: 'By another' }), () => expect(() => a.files.write('spec/3', document)).toThrow('#3 was changed'))
    expect(spec(a, 3).card.title).toBe('By another')
    meanwhile(() => a.ticket(3, { title: 'Again' }), () => expect(() => a.files.write('spec/3', null)).toThrow('#3 was changed'))
    expect(spec(a, 3).card.title).toBe('Again')
    meanwhile(() => mutateStore(null, a.tickets, store => { delete store.tickets[3] }), () => expect(() => a.files.write('spec/3', document)).toThrow('#3 was changed'))
    expect(a.files.readOne('spec/3', none)).toBeUndefined()
  })

  it('left half-way, its number and its record are of nobody else', () => {
    const a = computer('ana'), b = computer('bea'); workedIn(a)
    const document = spec(a, 1) as unknown as Json
    failing('renameSync', (_from, to) => to.endsWith('spec.md'), 'closed', () => expect(() => b.files.write('spec/1', document)).toThrow('closed'))
    expect(readSpecRecord(b.projectHome, 1)).toBeDefined()
    b.restart()
    expect(newCard(b)).toBe(2)
    expect(spec(b, 2).record).toBeUndefined()
    b.files.write('spec/1', document)
    expect(spec(b, 1)).toEqual(document)
  })
})

describe('deleting', () => {
  it('left half-way, there is no record of a card that is gone', () => {
    const a = computer('ana'); workedIn(a)
    failing('renameSync', (_from, to) => to === a.tickets, 'closed', () => expect(() => a.files.write('spec/1', null)).toThrow('closed'))
    a.restart()
    expect([a.files.read(none).has('spec/1'), readSpecRecord(a.projectHome, 1)]).toEqual([true, undefined])
    a.files.write('spec/1', null)
    expect(a.files.read(none).has('spec/1')).toBe(false)
  })

  it('takes the Spec away for good, keeps the work done for it and never gives its number again', async () => {
    const a = computer('ana'); workedIn(a)
    writeText(path.join(a.projectHome, 'attachments', '1', 'x.png'), 'png'); writeText(path.join(specRecordDir(a.projectHome, 1), 'evidence', 'shot.png'), 'png')
    for (const local of ['spec/1', 'spec/4', 'spec/40', 'chain/K1', 'chain/K7']) a.files.write(local, null)
    expect([...a.files.read(none).keys()]).toEqual(['meta', 'spec/2', 'spec/3', 'settings', 'rules', 'instructions'])
    expect(listSpecRecords(a.projectHome).map(item => item.id)).toEqual([2])
    expect(fs.existsSync(path.join(a.projectHome, 'attachments', '1'))).toBe(false)
    expect(fs.existsSync(path.join(specRecordDir(a.projectHome, 1), 'evidence', 'shot.png'))).toBe(true)
    expect(readSpecWorkspace(a.projectHome, 1)).toBeDefined()
    expect(readStore(a.tickets).next_id).toBe(41)
    expect(nextSpecChainId(a.projectHome)).toBe('K8')
    expect(a.files.names()).toEqual(expect.arrayContaining(['spec/1', 'spec/40', 'chain/K7']))
    expect(a.stopped).toEqual([{ spec: 1 }, { spec: 4 }, { chain: 'K1' }])
    await ticks()
    expect(a.said.filter(message => message.type === 'ticket_deleted').map(message => message.ticketId)).toEqual([1, 4])
    expect(a.said.filter(message => message.type === 'spec_chain_updated')).toEqual([{ type: 'spec_chain_updated', chainId: 'K1', chain: null }])
  })

  it('a deletion that another change undoes brings back the same Spec', () => {
    const a = computer('ana'); workedIn(a)
    const document = spec(a, 1), evidence = path.join(specRecordDir(a.projectHome, 1), 'evidence', 'shot.png')
    writeText(evidence, 'png')
    a.files.write('spec/1', null)
    a.files.write('spec/1', document as unknown as Json)
    expect(spec(a, 1)).toEqual(document)
    expect(fs.existsSync(evidence)).toBe(true)
  })

  it('what was left of another Spec with that number is not taken for this one', () => {
    const a = computer('ana'); workedIn(a)
    const other = { ...spec(a, 2), record: { ...spec(a, 2).record!, createdAt: LATER } }
    a.files.write('spec/1', null)
    a.files.write('spec/1', other as unknown as Json)
    expect(readSpecWorkspace(a.projectHome, 1)).toBeUndefined()
    expect(fs.readdirSync(path.join(a.projectHome, 'specs')).some(entry => /^1-\d+$/.test(entry) && fs.existsSync(path.join(a.projectHome, 'specs', entry, 'workspace.json')))).toBe(true)
    expect(listSpecRecords(a.projectHome).map(item => item.id)).toEqual([1, 2])
  })
})

describe('repositories', () => {
  it('a computer without one of them loses nothing, and understands it once it has it', () => {
    const a = computer('ana'), b = computer('bea', [{ name: 'tienda', remote: 'github.com/Acme/Shop' }])
    workedIn(a)
    const documents = a.files.read(none), known = (local: LocalName): Json | undefined => documents.get(local)
    carry(documents, b)
    expect(plain(b.files.read(known))).toEqual(plain(documents))
    expect(loadProjectChecks(b.project).verification.map(check => check.key)).toEqual(['unit'])
    const api = path.join(b.home, 'code', 'api'); fs.mkdirSync(api)
    b.repositories.push({ ...b.repositories[0]!, id: 'repo-bea-2', name: 'api', path: api, isPrimary: false, integrationBranch: null, workspacePaths: undefined }); b.remotes[api] = null
    expect(plain(b.files.read(known))).toEqual(plain(documents))
    expect(readStore(b.tickets).tickets[1]!.repositoryIds).toEqual(['repo-bea-1', 'repo-bea-2'])
    expect(readSpecRecord(b.projectHome, 1)!.delivery!.pullRequests!.map(item => item.repositoryId)).toEqual(['repo-bea-1', 'repo-bea-2'])
    expect(loadProjectChecks(b.project).verification.map(check => check.key)).toEqual(['unit', 'api'])
    // And taking it out of the project here does not take it out of the Specs.
    b.repositories.pop()
    expect(b.files.readOne('spec/1', known)).toEqual(documents.get('spec/1'))
  })

  it('one that is taken out of the project here is as it was for the others, and it is the same when it is added again', () => {
    const a = computer('ana'); workedIn(a)
    a.repositories = a.repositories.map(repository => repository.isPrimary ? repository : { ...repository, integrationBranch: 'next' })
    const documents = a.files.read(none), known = (local: LocalName): Json | undefined => documents.get(local), api = a.repositories.pop()!
    expect(plain(a.files.read(known))).toEqual(plain(documents))
    a.restart()
    expect(plain(a.files.read(known))).toEqual(plain(documents))
    a.repositories.push({ ...api, id: 'repo-ana-9', integrationBranch: null })
    expect(plain(a.files.read(known))).toEqual(plain(documents))
    a.restart()
    expect(plain(a.files.read(known))).toEqual(plain(documents))
    expect(readStore(a.tickets).tickets[1]!.repositoryIds).toEqual(['repo-ana-1', 'repo-ana-9'])
    expect(readSpecRecord(a.projectHome, 1)!.repositoryIds).toEqual(['repo-ana-1', 'repo-ana-9'])
    expect(loadProjectChecks(a.project).verification[1]!.repositoryId).toBe('repo-ana-9')
    expect(a.repositories[1]).toMatchObject({ integrationBranch: 'next' })
  })

  it('adds the ones only this computer has, once, and gives one id to the one both added', () => {
    const a = computer('ana'), b = computer('bea', [{ name: 'shop', remote: 'github.com/acme/shop' }, { name: 'docs', remote: 'github.com/acme/docs' }])
    const first = a.files.read(none).get('meta') as unknown as ProjectMeta
    b.files.write('meta', first as unknown as Json)
    const second = b.files.readOne('meta', () => first as unknown as Json) as unknown as ProjectMeta
    expect(second.repositories.map(repository => [repository.name, repository.primary])).toEqual([['shop', true], ['api', false], ['docs', false]])
    // Ana added the same one meanwhile, and both ids are in what was merged.
    const docs = path.join(a.home, 'code', 'docs'); fs.mkdirSync(docs)
    a.repositories.push({ ...a.repositories[1]!, id: 'repo-ana-3', name: 'docs', path: docs }); a.remotes[docs] = 'github.com/acme/docs'
    a.ticket(1, { repositoryIds: ['repo-ana-3'] })
    a.files.read(() => first as unknown as Json)
    const twice = { ...second, repositories: [...second.repositories, { id: a.pairs.find(pair => pair.localId === 'repo-ana-3')!.sharedId, name: 'docs', remote: 'github.com/acme/docs', primary: false }] } as unknown as Json
    a.files.write('meta', twice)
    expect((spec(a, 1).card.repositoryIds as string[])[0]).toBe(second.repositories[2]!.id)
    expect(a.files.readOne('meta', () => twice)).toEqual(twice)
  })
})

describe('what this computer cannot accept', () => {
  it('is kept and said again, and the rest is applied', () => {
    const a = computer('ana'), b = computer('bea'); workedIn(a)
    b.files.write('meta', a.files.read(none).get('meta')!)
    const shop = b.pairs[0]!.sharedId
    const settings = {
      settings: { subagentRuntime: { provider: 'from-the-future', model: 'x' }, agentEnvMode: 'minimal', agentAuditRetentionDays: -4, newer: { a: [1] } }, budgets: { day: 3, year: 9 }, terminal: { fontSize: 14, glow: true }, later: 'x',
      repositories: { [shop]: { integrationBranch: 'not a branch', mirror: 'y' }, unknown: { integrationBranch: 'main' } },
      checks: { verification: [{ key: 'one', repositoryId: shop, command: 'npm', args: ['test'], env: ['TEST_DATABASE'] }, { key: 'odd', repositoryId: shop, command: 'npm', args: 'no' }, { key: 'two', repositoryId: shop, command: 'npm', args: ['run', 'lint'] }] },
    }
    const rules = { budget: { minutes: 30, spendUsd: null }, keepTheBar: 'sometimes', quiet: true }
    b.files.acceptCommands(new Map([['settings', settings]]))
    b.files.write('settings', settings); b.files.write('rules', rules)
    expect(b.files.readOne('settings', none)).toEqual(settings)
    expect(b.files.readOne('rules', none)).toEqual(rules)
    expect(settingsOf(b).getSettings()).toMatchObject({ agentEnvMode: 'minimal', subagentRuntime: null, agentAuditRetentionDays: 30 })
    expect(loadProjectChecks(b.project).verification.map(check => check.key)).toEqual(['one', 'two'])
    b.restart()
    expect(b.files.readOne('settings', none)).toEqual(settings)
    // The value of a variable is only on the other computer, until the person gives it one here or takes the command away.
    expect(b.files.unset()).toEqual(['TEST_DATABASE'])
    const checks = loadProjectChecks(b.project), [one, ...others] = checks.verification
    saveProjectChecks(b.project, { ...checks, verification: [{ ...one!, env: { TEST_DATABASE: 'postgres://here' } }, ...others] })
    expect(b.files.unset()).toEqual([])
    saveProjectChecks(b.project, { ...checks, verification: [] })
    expect(b.files.unset()).toEqual([])
    saveProjectChecks(b.project, checks)
    // Once the person decides here, theirs is what counts, and the rest is still kept.
    settingsOf(b).updateSettings({ agentAuditRetentionDays: 60 })
    expect(b.files.readOne('settings', none)).toEqual({ ...settings, settings: { ...settings.settings, agentAuditRetentionDays: 60 } })
  })
})

describe('renaming', () => {
  const REFS = JSON.stringify([{ kind: 'spec', id: '2', label: 'Spec 2', token: '@Spec 2', scope: { projectId: 'project-ana' }, metadata: { ticketId: 2 } }, { kind: 'trace', id: '2', token: '#2', scope: { projectId: 'project-ana' } }, { kind: 'spec', id: '2', token: '@Other', scope: { projectId: 'another' } }])
  function named(a: Computer): void {
    workedIn(a)
    a.ticket(3, { prerequisites: [2], parent_epic_id: 2, description: 'After #2' }); a.ticket(5, { prerequisites: [2] }); softDeleteTicket(PERSON, a.tickets, 5, new Date(AT))
    writeText(path.join(a.projectHome, 'attachments', '2', 'x.png'), 'png')
    insertLinkWithId(a.db, { localId: 2, jiraIssueId: '900', jiraKey: 'SHOP-9', jiraProjectId: '1', deployment: 'cloud' })
    enqueueMany(a.db, [
      { jiraIssueId: 'local:2', opType: 'create', idempotencyKey: 'spec:2:promote', payload: { localTicketId: 2 } },
      { jiraIssueId: '900', opType: 'transition', idempotencyKey: `spec:2:${AT}:2:transition:todo`, payload: { localId: 2, jiraIssueId: '900', logicalState: 'todo' } },
      { jiraIssueId: '900', opType: 'update', idempotencyKey: 'update:2:abc:2', payload: { jiraIssueId: '900', fields: { summary: 'x' } } },
      { jiraIssueId: '901', opType: 'transition', idempotencyKey: `spec:12:${AT}:12:transition:todo`, payload: { localId: 12, jiraIssueId: '901' } },
    ])
    a.db.prepare("INSERT INTO ai_invocations (id, project_id, surface, ticket_id, status, started_at) VALUES ('i1', 'project-ana', 'mission', 2, 'success', ?)").run(AT)
    a.desktopDb.exec('CREATE TABLE IF NOT EXISTS events_journal (seq INTEGER PRIMARY KEY, project_id TEXT, ref_kind TEXT, ref_id TEXT)')
    a.desktopDb.prepare("INSERT INTO events_journal (project_id, ref_kind, ref_id) VALUES ('project-ana', 'spec', '2'), ('another', 'spec', '2'), ('project-ana', 'chain', 'K1')").run()
    a.desktopDb.prepare('INSERT INTO desktop_settings (key, value) VALUES (?, ?)').run(SAMPLE_SETTING_KEY, JSON.stringify({ projectId: 'project-ana', specIds: [2, 3] }))
    a.desktopDb.prepare("INSERT INTO agent_conversations (id) VALUES ('m')").run()
    a.desktopDb.prepare("INSERT INTO agent_messages (id, conversation_id, role, content, context_refs) VALUES ('m1', 'm', 'user', 'Look at #2', ?)").run(REFS)
    // Said on another computer: there it is the number of the cloud, which is another Spec.
    a.desktopDb.prepare("INSERT INTO agent_messages (id, conversation_id, role, content, context_refs, remote_files) VALUES ('m2', 'm', 'user', 'And at #2', ?, '[]')").run(REFS)
    a.desktopDb.prepare("INSERT INTO agent_inputs (id, conversation_id, queue_id, text, options_json, enqueue_payload) VALUES ('q1', 'm', 'q', 'x', ?, 'as sent')").run(JSON.stringify({ contextRefs: JSON.parse(REFS), tier: 1 }))
  }
  function everythingMoved(a: Computer): void {
    const store = readStore(a.tickets)
    expect(store.tickets[2]).toBeUndefined()
    expect(store.tickets[30]).toMatchObject({ id: 30, title: 'Spec 2', prerequisites: [1] })
    expect(store.tickets[3]).toMatchObject({ prerequisites: [30], parent_epic_id: 30, description: 'After #2' })
    expect(store.next_id).toBe(31)
    expect(listTrashedTickets(a.tickets).find(entry => entry.ticket.id === 5)!.ticket.prerequisites).toEqual([30])
    expect(readSpecRecord(a.projectHome, 30)).toMatchObject({ id: 30, title: 'Spec 2', conversationId: 'mission-2' })
    expect(fs.existsSync(specRecordDir(a.projectHome, 2))).toBe(false)
    expect(fs.readFileSync(path.join(specRecordDir(a.projectHome, 30), 'legacy-description.md'), 'utf8')).toBe('As it was\n')
    expect(readSpecChain(a.projectHome, 'K1')!.specs).toEqual([1, 30])
    expect(fs.existsSync(path.join(a.projectHome, 'attachments', '30', 'x.png'))).toBe(true)
    expect(getLinkByIssueId(a.db, '900')!.localId).toBe(30)
    expect(listOutbox(a.db).reverse().map(row => [row.jiraIssueId, row.idempotencyKey, JSON.parse(row.payload)])).toEqual([
      ['local:30', 'spec:30:promote', { localTicketId: 30 }], ['900', `spec:30:${AT}:30:transition:todo`, { localId: 30, jiraIssueId: '900', logicalState: 'todo' }],
      ['900', 'update:30:abc:2', { jiraIssueId: '900', fields: { summary: 'x' } }], ['901', `spec:12:${AT}:12:transition:todo`, { localId: 12, jiraIssueId: '901' }],
    ])
    expect(a.db.prepare('SELECT ticket_id FROM ai_invocations').pluck().all()).toEqual([30])
    expect(a.desktopDb.prepare('SELECT ref_id FROM events_journal ORDER BY seq').pluck().all()).toEqual(['30', '2', 'K1'])
    expect(JSON.parse(a.desktopDb.prepare('SELECT value FROM desktop_settings WHERE key = ?').pluck().get(SAMPLE_SETTING_KEY) as string).specIds).toEqual([30, 3])
    const refs = [{ kind: 'spec', id: '30', token: '@Spec 2', metadata: { ticketId: 30 } }, { kind: 'trace', id: '30', token: '#30' }, { id: '2', token: '@Other' }]
    const named = a.desktopDb.prepare('SELECT context_refs FROM agent_messages ORDER BY id').pluck().all() as string[]
    expect([JSON.parse(named[0]!), named[1]]).toMatchObject([refs, REFS])
    const waiting = a.desktopDb.prepare('SELECT options_json AS options, enqueue_payload AS sent FROM agent_inputs').get() as { options: string; sent: string }
    expect(JSON.parse(waiting.options)).toMatchObject({ contextRefs: refs, tier: 1 })
    expect(waiting.sent).toBe('as sent')
    expect(fs.existsSync(path.join(a.projectHome, 'renaming.json'))).toBe(false)
  }

  it('moves the number everywhere it is named, and tells the windows', async () => {
    const a = computer('ana'); named(a)
    const before = spec(a, 2)
    await ticks(); a.said.length = 0
    expect(a.files.canRename('spec/2')).toBe(true)
    expect(a.files.rename('spec/2', 'spec/30')).toBe(true)
    everythingMoved(a)
    expect(spec(a, 30)).toEqual({ ...before, card: { ...before.card, id: 30 }, record: { ...before.record, id: 30 } })
    expect(a.stopped).toEqual([{ spec: 2 }])
    // The number is of another Spec in the same breath: what the windows knew of it is replaced too.
    a.files.write('spec/2', { uid: 'u', card: { ...before.card, title: 'From elsewhere' } })
    await ticks()
    expect(a.said.map(message => [message.type, message.ticketId ?? message.chainId ?? null])).toEqual([['ticket_updated', null], ['spec_record_updated', 30], ['spec_record_updated', 2], ['spec_chain_updated', 'K1']])
  })

  it('ends what was left half-way, wherever it was', () => {
    const steps: Array<[string, (a: Computer) => { mockRestore(): void }]> = [
      ['the folder', () => vi.spyOn(fs, 'cpSync').mockImplementationOnce(() => { throw new Error('closed') })],
      ['the attachments', () => { const real = fs.renameSync; return vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => { if (String(from).endsWith(path.join('attachments', '2'))) throw new Error('closed'); real(from, to) }) }],
      ['the database', a => vi.spyOn(a.desktopDb, 'transaction').mockImplementationOnce(() => { throw new Error('closed') })],
      ['the old folder', () => { const real = fs.rmSync; return vi.spyOn(fs, 'rmSync').mockImplementation((target, options) => { if (String(target).endsWith(path.join('specs', '2'))) throw new Error('closed'); real(target, options) }) }],
    ]
    for (const [step, stop] of steps) {
      const a = computer(`ana${step.replace(/\W/g, '')}`); a.project.id = 'project-ana'; named(a)
      const closed = stop(a)
      expect(() => a.files.rename('spec/2', 'spec/30'), step).toThrow('closed')
      closed.mockRestore()
      a.restart()
      expect([...a.files.read(none).keys()], step).toContain('spec/30')
      everythingMoved(a)
    }
  })

  it('left half-way, what the person does before it is ended is not lost', () => {
    const halfway = (name: string): Computer => {
      const a = computer(name); a.project.id = 'project-ana'; named(a)
      failing('cpSync', () => true, 'closed', () => expect(() => a.files.rename('spec/2', 'spec/6')).toThrow('closed'))
      a.restart()
      return a
    }
    const a = halfway('ana')
    expect(newCard(a)).toBe(7)
    expect([spec(a, 6).card.title, spec(a, 7).card.title, a.files.readOne('spec/2', none)]).toEqual(['Spec 2', 'By the person', undefined])
    // One that has been started in between keeps its number.
    const b = halfway('bea')
    writeSpecRecord(b.projectHome, record(2, { state: 'building', mode: 'live' })); workspaceOf(b, 2)
    expect(spec(b, 2).record).toMatchObject({ id: 2, state: 'building' })
    expect([fs.existsSync(specRecordDir(b.projectHome, 6)), fs.existsSync(path.join(b.projectHome, 'renaming.json')), readSpecChain(b.projectHome, 'K1')!.specs]).toEqual([false, false, [1, 2]])
    // And of a chain that was written under its new id and has been launched there, that one stays.
    const c = computer('cai'); workedIn(c); writeSpecChain(c.projectHome, chain('K2', [3]))
    writeText(path.join(c.projectHome, 'renaming.json'), JSON.stringify({ from: 'chain/K2', to: 'chain/K9' })); writeSpecChain(c.projectHome, chain('K9', [3], { state: 'running' }))
    c.files.read(none)
    expect([readSpecChain(c.projectHome, 'K2'), readSpecChain(c.projectHome, 'K9')]).toMatchObject([undefined, { state: 'running' }])
    // Once its card has moved, what counts is what is done under the new number.
    const d = computer('dan'); d.project.id = 'project-ana'; named(d)
    const closed = vi.spyOn(d.desktopDb, 'transaction').mockImplementationOnce(() => { throw new Error('closed') })
    expect(() => d.files.rename('spec/2', 'spec/6')).toThrow('closed'); closed.mockRestore()
    writeSpecRecord(d.projectHome, record(6, { title: 'Changed since' })); d.restart()
    expect([spec(d, 6).record?.title, fs.existsSync(specRecordDir(d.projectHome, 2))]).toEqual(['Changed since', false])
  })

  it('does nothing when somebody has begun, or the new number is used', () => {
    const a = computer('ana'); named(a)
    enqueueMany(a.db, [{ jiraIssueId: 'local:3', opType: 'create', idempotencyKey: 'spec:3:promote', payload: { localTicketId: 3 } }])
    a.db.prepare("UPDATE jira_outbox SET attempts = 1 WHERE jira_issue_id = 'local:3'").run()
    const before = plain(a.files.read(none))
    expect([a.files.rename('spec/1', 'spec/30'), a.files.rename('spec/3', 'spec/30'), a.files.rename('spec/2', 'spec/3'), a.files.rename('spec/77', 'spec/30'), a.files.rename('chain/K1', 'chain/K2')]).toEqual([false, false, false, false, false])
    expect(plain(a.files.read(none))).toEqual(before)
    expect(a.stopped).toEqual([])
    expect(a.files.canRename('spec/4')).toBe(true)
    workspaceOf(a, 4)
    expect(a.files.canRename('spec/4')).toBe(false)
  })

  it('gives a chain nobody launched another id', async () => {
    const a = computer('ana'); workedIn(a)
    writeSpecChain(a.projectHome, chain('K2', [2]))
    expect(a.files.rename('chain/K2', 'chain/K9')).toBe(true)
    expect([readSpecChain(a.projectHome, 'K2'), readSpecChain(a.projectHome, 'K9')]).toMatchObject([undefined, { id: 'K9', specs: [2] }])
    expect(nextSpecChainId(a.projectHome)).toBe('K10')
    await ticks()
    expect(a.said).toMatchObject([{ type: 'spec_chain_updated', chainId: 'K2', chain: null }, { type: 'spec_chain_updated', chainId: 'K9', chain: { id: 'K9' } }])
  })
})

describe('Jira', () => {
  const connection = { projectId: 'project-bea', baseUrl: 'https://acme.atlassian.net', deployment: 'cloud', apiVersion: '3', authScheme: 'basic', accountEmail: null, jiraProjectKey: 'SHOP', jiraProjectId: '1', enabled: true, statusMap: null, highWaterMs: null, sprintFieldId: null, createdAt: AT, updatedAt: AT } as JiraConnection
  const issue = (summary = 'From Jira'): JiraIssue => ({ id: '900', key: 'SHOP-9', fields: { summary, updated: LATER, status: { name: 'To Do', statusCategory: { key: 'new' } } } }) as unknown as JiraIssue
  const keys = (on: Computer): Array<[number, string]> => Object.values(readStore(on.tickets).tickets).filter(ticket => ticket.jira_key).map(ticket => [ticket.id, ticket.jira_key!])
  const linked = (a: Computer, id: number): void => { a.ticket(id, { jira_key: 'SHOP-9', source: 'jira', created_by: 'jira' }); insertLinkWithId(a.db, { localId: id, jiraIssueId: '900', jiraKey: 'SHOP-9', jiraProjectId: '1', deployment: 'cloud' }) }

  it('an issue that another computer brings is not made a second time', () => {
    const a = computer('ana'), b = computer('bea')
    linked(a, 7)
    b.files.write('spec/7', spec(a, 7) as unknown as Json)
    expect(getLinkByLocalId(b.db, 7)).toMatchObject({ jiraIssueId: '900', jiraKey: 'SHOP-9', tombstoned: false })
    expect(spec(b, 7)).toEqual(spec(a, 7))
    upsertIssuesIntoStore(b.db, b.projectHome, connection, [issue('Renamed in Jira')])
    expect(keys(b)).toEqual([[7, 'SHOP-9']])
    expect(readStore(b.tickets).tickets[7]!.title).toBe('Renamed in Jira')
  })

  it('when both had made it the lower number stays, and one with a Spec is never lost', () => {
    const a = computer('ana'), b = computer('bea'), c = computer('cai')
    linked(a, 7); linked(b, 9); linked(c, 9); writeSpecRecord(c.projectHome, record(9))
    const arriving = spec(a, 7) as unknown as Json
    b.files.write('spec/7', arriving)
    expect(keys(b)).toEqual([[7, 'SHOP-9']])
    expect(listLinks(b.db)).toMatchObject([{ localId: 7 }])
    expect(b.files.names()).toContain('spec/9')
    c.files.write('spec/7', arriving)
    expect(keys(c)).toEqual([[7, 'SHOP-9'], [9, 'SHOP-9']])
    expect(getLinkByIssueId(c.db, '900')!.localId).toBe(9)
    expect(c.files.readOne('spec/7', none)).toEqual(arriving)
  })

  it('a card somebody has written on, or that something names, is not taken for a copy of its issue', () => {
    const arriving = (() => { const a = computer('ana'); linked(a, 7); return spec(a, 7) as unknown as Json })()
    const more: Array<(on: Computer) => void> = [
      on => on.ticket(9, { ...readStore(on.tickets).tickets[9], comments: [{ id: 'c1', author: 'user', body: 'Mine', created_at: AT }] } as unknown as Partial<Ticket>),
      on => on.ticket(9, { ...readStore(on.tickets).tickets[9], attachments: [{ id: 'att-1', filename: 'a.png', storedName: 'a.png', mimeType: 'image/png', size: 3, addedAt: AT }] }),
      on => on.ticket(12, { prerequisites: [9] }), on => on.ticket(12, { parent_epic_id: 9 }), on => writeSpecChain(on.projectHome, chain('K1', [9])),
    ]
    for (const [at, change] of more.entries()) {
      const b = computer(`bea${at}`); linked(b, 9); change(b)
      b.files.write('spec/7', arriving)
      expect(keys(b), String(at)).toEqual([[7, 'SHOP-9'], [9, 'SHOP-9']])
      expect(b.files.readOne('spec/7', none), String(at)).toEqual(arriving)
    }
  })

  it('an issue the card is no longer of is let go', () => {
    const a = computer('ana'); linked(a, 7)
    const { jira_link: _link, ...card } = spec(a, 7).card
    a.files.write('spec/7', { uid: '', card: { ...card, jira_key: null } })
    expect(getLinkByLocalId(a.db, 7)!.tombstoned).toBe(true)
    expect(spec(a, 7).card.jira_link).toBeUndefined()
  })
})

describe('what the windows are told', () => {
  it('a first download is one refetch of the board, without a card announced as new', async () => {
    const a = computer('ana'), b = computer('bea'); workedIn(a)
    carry(a.files.read(none), b)
    expect(b.said.map(message => message.type)).toEqual(['project.agent_instructions_changed'])
    await ticks()
    expect(b.said.slice(1).map(message => [message.type, message.ticketId ?? message.chainId ?? message.ticket])).toEqual([['ticket_updated', { id: 0 }], ['spec_record_updated', 1], ['spec_record_updated', 2], ['spec_chain_updated', 'K1']])
    expect(b.said[2]).toMatchObject({ summary: { state: 'delivered' } })
    expect(b.said[4]).toMatchObject({ chain: { id: 'K1' } })
    expect(b.changed.map(keys => [...keys].sort())).toEqual([['agentEnvMode', 'budgets', 'checks', 'integrationBranch', 'repositories', 'terminal', 'worktreeEnvPassthrough'], ['rules']])
  })
})

describe('through the whole engine', () => {
  it('two computers that had worked apart end up with the same, once', async () => {
    const server = startFakeCloud(), a = computer('ana'), b = computer('bea'), ana = testComputer('Ana', server), bea = testComputer('Bea', server)
    const settle = async (): Promise<void> => { for (let time = 0; time < 4; time++) for (const on of [ana, bea]) await on.cloud.sync() }
    const same = (): void => { const known = a.files.read(none).get('meta'), see = (on: Computer) => plain(on.files.read(local => local === 'meta' ? known : local === 'settings' ? {} : undefined)); expect(see(b)).toEqual(see(a)) }
    workedIn(a); putIn(ana, 'shop', a); putIn(bea, 'shop', b)
    b.ticket(3, { title: 'Of Bea', created_at: LATER, prerequisites: [6], attachments: [{ id: 'att-b', filename: 'b.png', storedName: 'b.png', mimeType: 'image/png', size: 3, addedAt: AT }] }); writeSpecRecord(b.projectHome, record(3, { title: 'Of Bea', createdAt: LATER })); b.ticket(6, { title: 'Also of Bea', created_at: LATER })
    writeSpecChain(b.projectHome, chain('K1', [3], { name: 'Of Bea', createdAt: LATER }))
    await ana.signIn()
    const cloudId = await ana.cloud.share('shop', await ana.cloud.createProfile('Work'))
    await bea.signIn(); await letIn(ana, bea)
    await bea.cloud.open(cloudId, { projectId: 'shop' })
    await settle()
    same()
    const ofBea = Object.values(readStore(b.tickets).tickets).find(ticket => ticket.title === 'Of Bea')!
    expect(ofBea.id).toBeGreaterThan(6)
    expect(ofBea).toMatchObject({ prerequisites: [6], attachments: [{ id: 'att-b' }] })
    expect(readSpecChain(a.projectHome, 'K2')).toMatchObject({ name: 'Of Bea', specs: [ofBea.id] })
    expect(bea.cloud.view().profiles[0]!.sync).toMatchObject({ state: 'synced', pending: 0 })

    a.ticket(3, { title: 'Edited by Ana' }); mutateStore(null, b.tickets, store => { store.tickets[3]!.description = 'Edited by Bea'; store.tickets[3]!.repositoryIds = ['repo-bea-2'] })
    softDeleteTicket(PERSON, b.tickets, 6, new Date(LATER)); writeProjectCap(b.db, 'week', 80)
    await settle()
    same()
    expect(readStore(a.tickets).tickets[3]).toMatchObject({ title: 'Edited by Ana', description: 'Edited by Bea', repositoryIds: ['repo-ana-2'] })
    expect(readStore(a.tickets).tickets[6]).toBeUndefined()

    // And then there is silence.
    server.requests.length = 0
    const prints = [a.files.fingerprint(), b.files.fingerprint()]
    await settle()
    expect(server.requests.filter(request => /\/profiles\/./.test(request))).toEqual([])
    expect([a.files.fingerprint(), b.files.fingerprint()]).toEqual(prints)
    for (const on of [ana, bea]) on.cloud.stop()
  })
})

describe('a number that the server gave twice, after it was restored', () => {
  // Bea's Specs 3 and 4 were lost there, and Ana made hers with the same numbers.
  const LOST: Array<[string, (a: Computer, b: Computer) => void, Record<string, string[]>]> = [
    ['a Spec both had', a => { a.ticket(1, { prerequisites: [3] }); a.ticket(2, { parent_epic_id: 3 }) }, { 'Spec 1': ['Of Ana 3'], 'Spec 2': ['Of Ana 3'] }],
    ['one that Bea had changed too', (a, b) => { a.ticket(1, { prerequisites: [4] }); b.ticket(1, { description: 'Edited by Bea' }) }, { 'Spec 1': ['Of Ana 4'] }],
    ['another new one', a => { a.ticket(3, { title: 'Of Ana 3', created_at: LATER, prerequisites: [4] }) }, { 'Of Ana 3': ['Of Ana 4'] }],
    ['one of Bea', (_, b) => { b.ticket(3, { title: 'Of Bea 3', prerequisites: [4] }) }, { 'Of Bea 3': ['Of Bea 4'] }],
  ]
  it.each(LOST)('%s goes on needing the Spec it needed', async (_, change, needs) => {
    const server = startFakeCloud(), a = computer('ana'), b = computer('bea'), ana = testComputer('Ana', server), bea = testComputer('Bea', server)
    const settle = async (): Promise<void> => { for (let time = 0; time < 4; time++) for (const on of [ana, bea]) await on.cloud.sync() }
    const needed = (on: Computer): Record<string, string[]> => { const { tickets } = readStore(on.tickets); return Object.fromEntries(Object.values(tickets).map(({ title, prerequisites, parent_epic_id: epic }): [string, string[]] => [title, [...prerequisites, ...(epic ? [epic] : [])].map(id => tickets[id]?.title ?? `#${id}`)]).filter(([, all]) => all.length)) }
    a.ticket(1); a.ticket(2); putIn(ana, 'shop', a); putIn(bea, 'shop', b)
    await ana.signIn()
    const cloudId = await ana.cloud.share('shop', await ana.cloud.createProfile('Work'))
    await bea.signIn(); await letIn(ana, bea); await bea.cloud.open(cloudId, { projectId: 'shop' }); await settle()
    const copy = structuredClone(server.data)
    for (const id of [3, 4]) { a.ticket(id, { title: `Of Ana ${id}`, created_at: LATER }); b.ticket(id, { title: `Of Bea ${id}` }) }
    change(a, b); await bea.cloud.sync()
    Object.assign(server.data, copy); await ana.cloud.sync(); await settle()
    expect([needed(a), needed(b), Object.keys(readStore(a.tickets).tickets)]).toEqual([needs, needs, ['1', '2', '3', '4', '5', '6']])
  })
})

describe('what is under way', () => {
  it('is each chain that moves with every Spec it has left, and what is started by itself, and says whether its checkout is here', () => {
    const a = computer('ana'), b = computer('bea'); workedIn(a)
    a.ticket(6); writeSpecRecord(a.projectHome, record(6, { state: 'building', mode: 'live' }))
    a.ticket(8); writeSpecRecord(a.projectHome, record(8, { state: 'stopped' })); workspaceOf(a, 8, { left: true })
    writeSpecChain(a.projectHome, chain('K2', [3]))
    expect(a.files.underWay()).toEqual([{ item: { chain: 'K1' }, here: true }, { item: { spec: 1 }, here: true }, { item: { spec: 2 }, here: false }, { item: { spec: 6 }, here: false }, { item: { spec: 8 }, here: false }])
    expect([a.files.chainOf(2), a.files.chainOf(3), a.files.chainOf(6)]).toEqual(['K1', 'K2', null])
    carry(a.files.read(none), b)
    expect(b.files.underWay()).toEqual([{ item: { chain: 'K1' }, here: false }, ...[1, 2, 6, 8].map(spec => ({ item: { spec }, here: false }))])
    // The first of the chain was delivered elsewhere and is not merged: the second cannot go on from here.
    expect(b.files.earlierWork({ chain: 'K1' })).toEqual({ number: 1, prUrl: 'https://github.com/acme/shop/pull/7' })
    expect(b.files.earlierWork({ spec: 2 })).toEqual({ number: 1, prUrl: 'https://github.com/acme/shop/pull/7' })
    expect([b.files.earlierWork({ spec: 1 }), b.files.earlierWork({ spec: 6 }), b.files.earlierWork({ chain: 'K2' }), a.files.earlierWork({ chain: 'K1' })]).toEqual([null, null, null, null])
    // One that stopped is where the chain goes on: it can be launched, and what comes after it still has to wait.
    writeSpecRecord(b.projectHome, record(1, { state: 'stopped' }))
    expect([b.files.earlierWork({ chain: 'K1' }), b.files.earlierWork({ spec: 2 })]).toEqual([null, { number: 1 }])
  })
})

describe('the fingerprint', () => {
  it('changes with anything a document is made of, and with nothing else', () => {
    const a = computer('ana'); workedIn(a)
    const seen = new Set([a.files.fingerprint()])
    const changes: Array<() => void> = [
      () => a.ticket(3, { title: 'Other' }), () => { softDeleteTicket(PERSON, a.tickets, 3) }, () => { writeSpecRecord(a.projectHome, record(2, { outcome: 'Faster' })) }, () => { writeSpecChain(a.projectHome, chain('K1', [1, 2], { state: 'running' })) },
      () => { writeText(path.join(specRecordDir(a.projectHome, 1), 'delivery.md'), 'Again\n') }, () => { writeText(path.join(specRecordDir(a.projectHome, 2), 'sketch.html'), PAGE.replace('Delete', 'Close')) }, () => { settingsOf(a).updateSettings({ allowSubagents: false }) }, () => { writeProjectCap(a.db, 'week', 40) }, () => { patchProjectOverride(a.db, { fontSize: 20 }) },
      () => { writeProjectSpecRule(a.projectHome, 'keepTheBar', false) }, () => { a.repositories = a.repositories.map(repository => ({ ...repository, integrationBranch: 'next' })) }, () => { insertLinkWithId(a.db, { localId: 2, jiraIssueId: '1', jiraKey: 'S-1', jiraProjectId: '1', deployment: 'cloud' }) },
    ]
    for (const [at, change] of changes.entries()) { change(); const print = a.files.fingerprint(); expect(seen.has(print), String(at)).toBe(false); expect(a.files.fingerprint()).toBe(print); seen.add(print) }
  })
})

describe('how a Spec goes on each computer', () => {
  const now = { workedMs: 60_000, spentUsd: 1, turns: 1, workingSince: LATER }, theirs = { workedMs: 5, spentUsd: null, turns: 2, workingSince: AT }
  const partsOf = (on: Computer, known?: unknown): SpecDocument['progress'] => (on.files.readOne('spec/1', () => known as Json) as unknown as SpecDocument).progress
  function building(name: string): Computer { const on = computer(name); on.ticket(1); writeSpecRecord(on.projectHome, record(1, { state: 'building', mode: 'alone' })); on.progress = () => now; return on }

  it('is told by the one that builds it, without the folders of this computer, and is asked for with the fingerprint', () => {
    const a = building('ana')
    expect(partsOf(a)).toBeUndefined()
    const checkout = workspaceOf(a, 1), before = a.files.fingerprint()
    expect([partsOf(a), a.files.fingerprint()]).toEqual([{ ana: now }, before])
    a.progress = () => ({ ...now, step: { number: 1, of: 2, text: `Read ${checkout}/src/cart.ts` } })
    expect(a.files.fingerprint()).not.toBe(before)
    const said = partsOf(a)!.ana!.step!
    expect([said.number, said.text.includes(a.home), said.text.endsWith('src/cart.ts')]).toEqual([1, false, true])
  })
  it('keeps what the others said, and what this one said when it is no longer its own', () => {
    const a = building('ana'), known = { progress: { bea: theirs, ana: { ...now, turns: 0 } } }
    workspaceOf(a, 1)
    expect(partsOf(a, known)).toEqual({ bea: theirs, ana: now })
    workspaceOf(a, 1, { left: true })
    expect(partsOf(a, known)).toEqual(known.progress)
  })
  it('is told again by the one that has the turn back, before it starts it, and that is seen in the fingerprint', () => {
    const a = building('ana'), known = { progress: { bea: theirs, ana: { ...now, turns: 0 } } }, computers = a.who()
    let turn = false
    a.who = () => ({ ...computers, hasTurn: spec => turn && spec === 1 })
    workspaceOf(a, 1, { left: true })
    const lost = a.files.fingerprint()
    expect(partsOf(a, known)).toEqual(known.progress)
    turn = true
    const back = a.files.fingerprint()
    expect([partsOf(a, known), back === lost, a.files.fingerprint() === back]).toEqual([{ bea: theirs, ana: now }, false, true])
  })
  it('is only what it did once nothing is known of its conversation, or while this computer is leaving', () => {
    const a = building('ana'), did = { workedMs: 60_000, spentUsd: 1, turns: 1 }, known = { progress: { bea: theirs, ana: now } }, computers = a.who()
    workspaceOf(a, 1); const before = a.files.fingerprint()
    a.progress = () => null
    const unknown = a.files.fingerprint()
    expect([partsOf(a, known), partsOf(a), unknown === before, a.files.fingerprint() === unknown]).toEqual([{ bea: theirs, ana: did }, undefined, false, true])
    a.progress = () => now; a.who = () => ({ ...computers, isLeaving: () => true })
    // Its rail is not over: the others see that it waits for this computer.
    expect(partsOf(a, known)).toEqual({ bea: theirs, ana: { ...did, held: 'network' } })
  })
  it('says what can be decided from another computer only when the cloud takes it there', () => {
    const a = building('ana'), asks = { build: 's1' }, computers = a.who()
    workspaceOf(a, 1); a.progress = () => ({ ...now, asks })
    const before = a.files.fingerprint()
    expect(partsOf(a)).toEqual({ ana: now })
    a.who = () => ({ ...computers, carriesOrders: () => true })
    expect([partsOf(a), a.files.fingerprint() === before]).toEqual([{ ana: { ...now, asks } }, false])
    // Whoever leaves answers for nothing any more.
    a.who = () => ({ ...computers, carriesOrders: () => true, isLeaving: () => true })
    expect(partsOf(a)!.ana).not.toHaveProperty('asks')
  })
  it('has one part of this computer, whoever it was before signing in again', () => {
    const a = building('ana'); workspaceOf(a, 1)
    a.who = () => ({ here: () => 'ana-2', isHere: id => id.startsWith('ana'), nameOf: id => id })
    expect(partsOf(a, { progress: { ana: theirs, bea: theirs } })).toEqual({ bea: theirs, 'ana-2': now })
    // Nobody is signed in: there is nobody to tell it as.
    a.who = () => ({ here: () => null, isHere: () => false, nameOf: id => id })
    expect(partsOf(a, { progress: { bea: theirs } })).toEqual({ bea: theirs })
  })
  it('is read again as it was written, and the windows read that Spec again, not the board', async () => {
    const a = computer('ana'); a.ticket(1); writeSpecRecord(a.projectHome, record(1, { state: 'building', mode: 'alone' }))
    const before = a.files.readOne('spec/1', none) as unknown as SpecDocument, content = { ...before, uid: 'u', progress: { bea: theirs } } as unknown as Json
    a.said.length = 0; a.files.write('spec/1', content); await ticks()
    expect([a.files.readOne('spec/1', () => content), a.said.map(({ type, ticketId }) => [type, ticketId])]).toEqual([content, [['spec_record_updated', 1]]])
    a.said.length = 0
    a.files.write('spec/1', { ...(content as JsonObject), card: { ...(before.card as JsonObject), title: 'Other' } }); await ticks()
    expect(a.said.map(({ type }) => type)).toEqual(['ticket_updated', 'spec_record_updated'])
  })
})
