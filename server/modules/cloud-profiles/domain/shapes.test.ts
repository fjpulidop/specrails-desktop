import { describe, expect, it } from 'vitest'
import { agree, cardVersion, carefulOf, changeIntentPart, closeReading, defineIntent, intentView } from '../../specs/domain/intent-card'
import { renderDeliverySummary } from '../../specs/domain/spec-delivery'
import { definitionOf } from '../../specs/domain/spec-history'
import { renderSpecMarkdown } from '../../specs/domain/spec-markdown'
import { DEFAULT_SPEC_RULES, acceptCriteria, amend, applyReaderPass, applyReview, deliveryGaps, dismissMark, effectiveRules, fillIn, leaveFindings, markDelivered, mechanicalProblems, newIntent, proposeIntent, recordDecision, registerProof, saveSpec, setRule, startBuilding, stopBuilding, type SpecRecord } from '../../specs/domain/spec-record'
import { LIMITS, PREFERENCES_NAME, documentName, type Json, type JsonObject, type LocalName } from './contract'
import { noticesSaid, wrongIn } from './shapes'

const PROJECT = '11111111-1111-4111-8111-111111111111', COMPUTER = '22222222-2222-4222-8222-222222222222', AT = '2026-12-22T10:00:00.000Z', PR = 'https://github.com/acme/shop/pull/7'
const wrong = (local: LocalName, content: Json): string | null => wrongIn(documentName(PROJECT, local), content)

/** As it is read back from its file. */
const asWritten = (record: SpecRecord): JsonObject => JSON.parse(JSON.stringify(record)) as JsonObject
/** A Spec that the reader has read, the person accepted and nobody has started yet. */
function saved(): SpecRecord {
  const intent = proposeIntent(newIntent(7, AT, { title: 'Export', conversationId: 'm-1' }), { problem: 'Slow', outcome: 'Fast', constraints: ['No new service'], outOfScope: ['Print'], openQuestions: [{ question: 'Which format?', answer: 'CSV' }], criteria: [{ text: 'It exports' }, { text: 'It reads well', kind: 'judgement' }] }, 'agent', AT)
  const read = applyReaderPass(intent, [{ about: 'criterion', criterionId: 'C1', text: 'Exports what?', suggestion: 'It exports the list' }], text => `h-${text.length}`, AT)
  return saveSpec(acceptCriteria(dismissMark(read, 'M1', AT), undefined, AT), AT)
}
/** The same with everything around its criteria: what was found, asked, decided and turned over, how it was read and the person's one gesture. */
function agreed(): SpecRecord {
  const hash = (text: string): string => `h-${text.length}`, said = { text: 'Yes, but keep the header', at: AT, messageId: 'message-1' }
  const presented = defineIntent(newIntent(7, AT, { title: 'Export', conversationId: 'm-1' }), {
    problem: 'Slow', outcome: 'Fast', constraints: ['No new service'], outOfScope: ['Print'], criteria: [{ text: 'It exports', shown: 'A test counts the rows' }, { text: 'It reads well', kind: 'judgement' }],
    openQuestions: [
      { question: 'Which separator?', changes: 'A name with a comma splits in two', options: [{ text: 'Semicolon', recommended: true, criteria: [{ text: 'Columns are split by a semicolon', shown: 'The same test' }] }, { text: 'Comma', careful: 'Names have commas', criteria: [{ id: 'C1', text: 'It exports with commas' }], drop: ['D2'], outcome: 'Fast, with commas', seeing: 'Export the list and open it' }] },
      { question: 'Which name?', options: [{ text: 'By date', recommended: true, criteria: [{ text: 'The file is named by its date' }] }, { text: 'Fixed' }] },
    ],
    decisions: [{ text: 'The header stays', reason: 'Whoever opens it expects it', otherwise: { text: 'No header', careful: 'Some programs need it', criteria: [{ id: 'C2', text: 'It reads well without a header' }] } }, { text: 'It is a file', reason: 'It travels' }],
    found: { places: [{ repositoryId: 'main', path: 'src/export.ts', symbol: 'toCsv', why: 'builds the rows' }, { path: '..keep/a..b.ts', why: 'odd, and inside' }], today: 'It writes everybody', reuse: ['The table of prices'], commands: ['npm test'], discarded: ['A new page'] },
    seeing: 'Export the list', completes: 'The name, when the first step is done', later: ['Sending it by mail'], careful: ['It has names of customers'], small: true,
  }, 'agent', AT, { commits: [{ repositoryId: 'main', sha: 'abc1234def', uncommitted: ['src/export.ts', '~$prices.xlsx'] }], base: [{ repositoryId: 'main', ref: 'origin/main', behind: 14, ahead: 1 }], pictures: [{ id: 'p-1', name: 'list.png' }], sketch: { hash: 'h-9', at: AT, note: 'Rough' } })
  let record = applyReaderPass(presented, [{ about: 'criterion', criterionId: 'C1', text: 'Exports what?', suggestion: 'It exports the list' }, { about: 'question', text: 'Who may?', who: 'project' }, { about: 'question', text: 'Since when?', who: 'person', options: ['This year', 'Always'] }], hash, AT, presented, ['D1'])
  record = defineIntent(record, { marks: [{ id: 'M2', answer: 'Whoever sees the list', where: 'src/export.ts' }] }, 'agent', AT)
  record = closeReading(defineIntent(record, { keep: true, criteria: [{ id: 'C1', text: 'It exports the list', shown: 'A test' }] }, 'agent', AT), hash, AT)
  for (const part of [{ question: 0, option: 1 }, { decision: 'D1', turn: true }, { criterion: 'C1', shown: 'By hand' }, { question: 2, asked: 'Since when?', option: 1 }]) record = changeIntentPart(record, part, AT, said)
  return { ...agree(record, { then: 'live', via: 'words', said }, AT), cameFrom: ['m-0'], notStarted: { mode: 'live', reason: 'No room', at: AT } }
}
/** All that a Spec may have by the time it is delivered, written by the app's own functions. */
function delivered(): JsonObject {
  let record = setRule(startBuilding(agreed(), 'alone', AT), 'budget', { minutes: 30, spendUsd: null }, AT)
  record = registerProof(record, { criterionId: 'C1', kind: 'test', command: { repositoryId: 'main', command: 'npm', args: ['test', '--', 'export'], cwd: 'packages/app' } }, AT)
  record = registerProof(record, { criterionId: 'C2', kind: 'note', note: 'Open the page' }, AT)
  record = recordDecision(record, { text: 'CSV', reason: 'Everybody opens it', by: 'agent', criteria: ['C1'] }, AT).record
  record = fillIn(recordDecision(record, { text: 'The phone at the foot is empty', reason: 'Only they know it', by: 'person', said: { text: 'I will write it', at: AT }, replaces: ['D3'], beforePublishing: true }, AT).record, 'D4', true, AT)
  record = amend(record, { change: 'added', text: 'It says when it ends', reason: 'Asked for', by: 'agent' }, 'live', AT).record
  record = amend(record, { change: 'changed', criterionId: 'C2', text: 'It reads at a glance', shown: 'Look at it', reason: 'Asked for', by: 'person', said: { text: 'At a glance', at: AT }, replaces: ['D1'] }, 'live', AT).record
  record = applyReview(record, { kind: 'full', candidateHash: 'tree-1', summary: 'Fine', findings: [{ about: 'criterion', ref: 'C1', text: 'No header', blocking: true, harm: 'lost', file: 'src/export.ts', line: 3 }, { about: 'defect', text: 'It says nothing', blocking: false, quick: true }] }, AT).record
  record = leaveFindings(record, [{ id: 'R2', reason: 'The outcome says so' }], AT)
  record = markDelivered(record, { branch: 'spec/7-export', prUrl: PR, prNumber: 7, commit: 'abc1234', pullRequests: [{ repositoryId: 'main', branch: 'spec/7-export', prUrl: PR }] }, AT)
  return {
    uid: 'u-1', mission: 'm-1', texts: { 'delivery.md': '# Export' }, sketch: { html: '<p>Export</p>' }, progress: { [COMPUTER]: { workedMs: 5, spentUsd: null, turns: 2, step: { number: 1, of: 3, text: 'Read' }, asks: { build: 's1', changes: [{ id: 'A1', seen: 's2' }], delivery: { waits: 'findings', findings: ['F1'], seen: 's3' } } } },
    card: { id: 7, title: 'Export', description: null, status: 'on_review', priority: null, labels: ['ui'], assignee: null, prerequisites: [3], metadata: {}, comments: [{ id: 1, body: 'Go', created_at: AT, created_by: 'user' }], jira_url: null, is_epic: false, created_at: AT, updated_at: AT, created_by: 'user', source: 'manual' },
    record: asWritten(record),
    rail: { started: true, finished: true, turnsSeen: 4, idleTurns: 0, told: {}, harnessFailures: 0, log: [{ at: AT, code: 'started' }], resolving: { reason: 'conflict', head: 'abc1234', at: AT } },
  }
}
const MISSION: JsonObject = {
  title: null, provider: 'claude', model: null, createdAt: '2026-12-22 10:00:00', home: COMPUTER, usage: { [COMPUTER]: { workedMs: 1, spentUsd: null, turns: 1 } }, asks: [{ card: 'b:options:0', options: ['Yes', 'No'], seen: 's' }, { card: 'b:workspace-plan:0', options: [], dismiss: true, seen: 's' }],
  messages: [
    { id: 'a', role: 'user', content: 'Hello', at: '2026-12-22 10:00:00', byOrder: 'Office', delivery: 'interrupted', files: ['notes.txt'], refs: [{ kind: 'spec', id: '7', label: 'Export', token: '@spec' }] },
    { id: 'b', role: 'assistant', content: '', at: '2026-12-22 10:00:01', intent: [{ kind: 'workspace-plan', proposalIndex: 0, status: 'accepted', at: AT }] },
  ],
}
const CHAIN: JsonObject = { id: 'K1', name: 'First steps', specs: [7, 8], state: 'running', engine: { provider: 'claude', model: 'opus' }, createdAt: AT, updatedAt: AT }
const META: JsonObject = { name: 'Shop', repositories: [{ id: 'main', name: 'shop', remote: 'github.com/acme/shop', primary: true }, { id: 'docs', name: 'docs', remote: null, primary: false }] }
const SPEND: JsonObject = { computer: COMPUTER, ledgers: { l: { last: 'x', rows: [{ day: '2026-12-22', category: 'build', provider: 'claude', model: null, usd: 1.5, estimatedUsd: 0, unpriced: 0, runs: 1, workedMs: 5, tokensIn: 1, tokensOut: 1, cacheRead: 0, cacheCreate: 0 }] } } }
/** Every place there is in it, from the whole of a part to the last word: `record`, `record.proofs`, `record.proofs.0`… */
const placesIn = (value: Json, at = ''): string[] => value && typeof value === 'object' ? Object.entries(value).flatMap(([field, inner]) => [`${at}${field}`, ...placesIn(inner as Json, `${at}${field}.`)]) : []
/** The same with another value there; `undefined`: without it. */
function having(document: JsonObject, path: string, value: Json | undefined): JsonObject {
  const next = structuredClone(document), steps = path.split('.'), last = steps.pop()!
  const place = steps.reduce<JsonObject>((at, step) => at[step] as JsonObject, next)
  if (value === undefined) delete place[last]; else place[last] = value
  return next
}

describe('a document as the app writes it', () => {
  it.each<[string, LocalName, Json]>([
    ['a Spec with everything', 'spec/7', delivered()],
    ['an Intent as it was agreed', 'spec/7', having(delivered(), 'record', asWritten(agreed()))], ['one with nothing of that', 'spec/7', having(delivered(), 'record', asWritten(saved()))],
    ['a card without a record', 'spec/7', { uid: '', card: { id: 7, title: 'Old one' } }],
    ['a Spec that was stopped', 'spec/7', having(delivered(), 'record', stopBuilding(startBuilding(saved(), 'live', AT), { rule: 'budget', reason: 'Time is up' }, AT) as unknown as JsonObject)],
    ['a chain', 'chain/K1', CHAIN], ['a mission', `mission/${COMPUTER}`, MISSION], ['what a project is', 'meta', META], ['a spend', `spend/${COMPUTER}/2026-12`, SPEND],
    ['settings', 'settings', { settings: { theme: 'x' }, budgets: { day: 5 }, repositories: { main: { integrationBranch: 'main' } }, checks: { verification: [{ command: 'npm' }], setup: [] } }], ['no settings', 'settings', {}],
    ['rules', 'rules', { keepTheBar: true }], ['instructions', 'instructions', { text: 'Be brief' }],
  ])('is fine: %s', (_, local, content) => { expect(wrong(local, content)).toBeNull() })

  it('is fine deleted, and so is one of a kind that only a newer Specrails knows', () => {
    expect([wrong('spec/7', null), wrong('calendar' as LocalName, { any: ['thing'] }), wrongIn(`trust/${COMPUTER}/x`, 'seen elsewhere'), wrongIn(PREFERENCES_NAME, { theme: 'dark' })]).toEqual([null, null, null, null])
  })
  it('may have fields that are not known here, anywhere, and words that only label something', () => {
    let content = having(delivered(), 'record.risk', { level: 'high' })
    for (const path of ['later', 'card.later', 'record.criteria.0.later', 'record.proofs.0.command.later', 'record.delivery.later', 'rail.log.0.later']) content = having(content, path, { new: [1] })
    expect(wrong('spec/7', having(content, 'record.findings.0.about', 'performance'))).toBeNull()
    expect(wrong('spec/7', having(content, 'record.rules.later', { any: 1 }))).toBeNull()
    expect(wrong(`mission/${COMPUTER}`, having(MISSION, 'messages.1.surface', 'watch'))).toBeNull()
  })
})

describe('a document that is not what it says it is', () => {
  const NUL = 'npm\0'
  it.each<[string, Json | undefined]>([
    ['card', undefined], ['card', []], ['card.title', undefined], ['card.title', { $: 1 }], ['card.id', 8], ['card.labels', 'ui'], ['card.labels.0', 3], ['card.comments', {}], ['card.comments.0', 'Go'], ['card.jira_url', 'javascript:alert(1)'], ['card.jira_url', 'file:///etc/passwd'],
    ['record', 'x'], ['record.schemaVersion', 2], ['record.id', 8], ['record.id', '7'], ['record.state', 'done'], ['record.state', undefined], ['record.criteria', undefined], ['record.criteria', {}], ['record.problem', undefined], ['record.outcome', undefined], ['record.constraints', undefined], ['record.outOfScope', undefined], ['record.openQuestions', undefined], ['record.rules', undefined], ['record.ruleChanges', undefined], ['record.createdAt', undefined], ['record.updatedAt', undefined], ['record.decisions.0.at', undefined], ['record.criteria.0.id', undefined], ['record.criteria.0.kind', 'any'], ['record.counters', undefined], ['record.counters.C', -1], ['record.counters.C', '2'],
    ['record.mode', 'fast'], ['record.rules', []], ['record.rules.budget', { minutes: -1, spendUsd: null }], ['record.rules.keepTheBar', 'no'],
    ['record.proofs', null], ['record.proofs.0.kind', 'shell'], ['record.proofs.0.command', 'rm -rf /'], ['record.proofs.0.command.command', undefined], ['record.proofs.0.command.command', NUL], ['record.proofs.0.command.args', 'test'], ['record.proofs.0.command.args.0', { toString: 1 }], ['record.proofs.0.command.args.0', NUL], ['record.proofs.0.command.cwd', 5],
    ['record.amendments.0.change', 'emptied'], ['record.amendments.0.state', 'forced'], ['record.findings.0.state', 'gone'], ['record.reviews.0.round', 'one'], ['record.marks', {}], ['record.decisions.0.text', undefined],
    ['record.decisions.1.replacedBy', ['D4']], ['record.decisions.2.replaces', 'D3'], ['record.decisions.2.said', 'yes'], ['record.decisions.2.beforePublishing', 'yes'], ['record.decisions.2.filledIn', true], ['record.amendments.1.replaces', { 0: 'D2' }], ['record.findings.0.harm', {}], ['record.findings.1.quick', 'yes'], ['record.findings.1.left', ['x']],
    ['record.delivery.commits', undefined], ['record.delivery.commits.0', '--output=/tmp/x'], ['record.delivery.commits.0', 'HEAD'], ['record.delivery.branch', '--upload-pack=x'], ['record.delivery.branch', 'a b'], ['record.delivery.branch', 'a..b'], ['record.delivery.branch', 'x:refs/heads/main'], ['record.delivery.prUrl', 'javascript:alert(1)'], ['record.delivery.prNumber', '7; ls'],
    ['record.openQuestions.0.options', 'Comma'], ['record.openQuestions.0.options.0', 'Comma'], ['record.openQuestions.0.options.0.criteria', { 0: 'x' }], ['record.openQuestions.0.options.0.criteria.0.text', undefined], ['record.openQuestions.0.wrote', 'C1'], ['record.openQuestions.0.wrote.0.id', undefined], ['record.openQuestions.0.wrote.0.before', 'x'], ['record.openQuestions.0.said', 'yes'], ['record.openQuestions.0.said.text', undefined], ['record.openQuestions.0.changes', 5],
    ['record.criteria.0.shown', {}], ['record.criteria.0.before', []], ['record.decisions.0.otherwise', 'No header'], ['record.decisions.0.turned', true], ['record.decisions.0.turned.wrote', {}], ['record.decisions.0.defining', 'yes'], ['record.marks.0.settled', 'by hand'], ['record.marks.0.who', {}], ['record.amendments.1.said', 'yes'],
    ['record.found', []], ['record.found.places', undefined], ['record.found.places.0.path', '../../.ssh/id_rsa'], ['record.found.places.0.path', 'src/../../x'], ['record.found.places.0.path', 'src\\..\\x'], ['record.found.places.0.path', '/etc/passwd'], ['record.found.places.0.path', '~/notes'], ['record.found.places.0.path', 'C:\\x'], ['record.found.places.0.path', ''], ['record.found.commits.0.sha', '--output=/tmp/x'], ['record.found.commits.0.sha', 'HEAD'], ['record.found.commits.0.uncommitted', ['../../x']], ['record.passed', 'one'], ['record.found.reuse', 'x'],
    ['record.openQuestions.0.options.1.drop', 'D2'], ['record.openQuestions.0.options.1.outcome', {}], ['record.openQuestions.0.options.1.seeing', []], ['record.openQuestions.0.took', 'D2'], ['record.openQuestions.0.took.decisions.0.place', 'first'], ['record.openQuestions.0.took.decisions.0.was.text', undefined], ['record.openQuestions.0.took.outcome.was', undefined],
    ['record.marks.2.options', 'Always'], ['record.readerSeen.whole', 'D1'], ['record.cameFrom', 'm-0'], ['record.found.base', 'main'], ['record.found.base.0.behind', 'many'], ['record.reading.theirs', 'yes'],
    ['record.reading', 'done'], ['record.reading.round', 'one'], ['record.reading.after', ['C1']], ['record.careful', 'x'], ['record.later', 'x'], ['record.small', true], ['record.pictures', { 0: 'x' }], ['record.sketch', '<p>'], ['record.wordedAt', 5], ['record.agreed', 'yes'], ['record.agreed.said', 'yes'], ['record.notStarted', 'no room'], ['record.seeing', {}], ['record.completes', []], ['sketch', '<p>'], ['sketch.html', undefined], ['sketch.html', ['<p>']],
    ['record.delivery.pullRequests', {}], ['record.delivery.pullRequests.0.branch', '-x'], ['record.delivery.pullRequests.0.prUrl', 'ssh://x/y'],
    ['rail', 'finished'], ['rail.log', {}], ['rail.log', undefined], ['rail.started', undefined], ['rail.told', undefined], ['rail.harnessFailures', undefined], ['rail.log.0.code', undefined], ['rail.harnessFailures', '0'], ['rail.told', 'all'], ['rail.resolving', 'x'], ['texts', ['x']], ['texts.x', 5], ['progress', []], [`progress.${COMPUTER}`, 5], [`progress.${COMPUTER}.workedMs`, -5], ['mission', {}], ['trashedAt', true], ['uid', 5],
  ])('a Spec: %s = %j', (path, value) => {
    const said = wrong('spec/7', having(delivered(), path, value))
    expect(said).not.toBeNull()
    // It says where, for whoever looks for it in the log.
    expect(path.startsWith(said!) || said!.startsWith(path), said!).toBe(true)
  })
  it.each<[string, Json | undefined]>([['asks', []], ['asks.build', 5], ['asks.changes', {}], ['asks.changes.0', 'A1'], ['asks.changes.0.seen', undefined], ['asks.delivery', 'word'], ['asks.delivery.waits', undefined], ['asks.delivery.seen', undefined], ['asks.delivery.findings', 'F1']])('what a build asks: %s = %j', (path, value) => {
    expect(wrong('spec/7', having(delivered(), `progress.${COMPUTER}.${path}`, value))).toBe(`progress.${COMPUTER}.${path}`)
  })
  it.each<[Json, string | null]>([
    [{ app: '4.2.0', accepts: [COMPUTER], projects: [PROJECT] }, null], [{ app: '4.2.0', accepts: [], projects: [], later: 1 }, null], [{ accepts: [], projects: [] }, 'app'], [{ app: '4', accepts: 'x', projects: [] }, 'accepts'],
    [{ app: '4', accepts: [5], projects: [] }, 'accepts.0'], [{ app: '4', accepts: [] }, 'projects'], ['4.2.0', 'whole'], [[], 'whole'],
  ])('what a computer says of itself: %j', (content, path) => { expect(wrongIn(`computer/${COMPUTER}`, content)).toBe(path) })
  it('whatever a record lacks or has instead, it can be read when it passes', () => {
    const facts = { preexisting: [], flaky: [], installed: [], changedRules: [], withOpenFindings: true, unreviewedChanges: true }, broken: string[] = []
    const autoCheck = { state: 'saved', pass: 1, maxPasses: 4, startedAt: AT, changes: [{ kind: 'accepted', pass: 0, text: 'It exports' }] }, stop = { rule: 'budget', reason: 'Time is up', at: AT }
    const whole = having(having(delivered(), 'record.autoCheck', autoCheck), 'record.stop', stop)
    for (const place of placesIn(whole.record!)) for (const value of [undefined, null, 5, '', 'x', true, [], {}, ['x'], [null], [{}]]) {
      const content = having(whole, `record.${place}`, value)
      if (wrong('spec/7', content) !== null) continue
      const record = content.record as unknown as SpecRecord
      const readers = [() => renderSpecMarkdown(record, DEFAULT_SPEC_RULES), () => renderDeliverySummary(record, facts), () => deliveryGaps(record, 'tree-1'), () => mechanicalProblems(record), () => effectiveRules(DEFAULT_SPEC_RULES, record.rules), () => intentView(record, text => text), () => cardVersion(record, text => text), () => carefulOf(record), () => definitionOf({ title: 'Export' }, record)]
      try { for (const read of readers) read() } catch (error) { broken.push(`${place} = ${JSON.stringify(value)}: ${(error as Error).message}`) }
    }
    expect(broken).toEqual([])
  })
  it('a proof keeps what is given to each program as it is: nothing is guessed', () => {
    expect(wrong('spec/7', having(delivered(), 'record.proofs.0.command.args', ['-c', 'echo "a" && b', '']))).toBeNull()
  })
  it.each<[string, Json | undefined]>([['id', 'K2'], ['id', undefined], ['specs', undefined], ['specs', { 0: 7 }], ['specs.0', '7'], ['specs.0', 0], ['specs.0', 1.5], ['state', 'paused'], ['name', 5], ['name', undefined], ['createdAt', undefined], ['updatedAt', undefined], ['name', 'x'.repeat(1001)], ['engine', 'claude'], ['engine.provider', undefined]])('a chain: %s = %j', (path, value) => {
    expect(wrong('chain/K1', having(CHAIN, path, value))).toBe(path)
  })
  it.each<[string, Json | undefined]>([
    ['provider', undefined], ['home', 5], ['createdAt', 'yesterday'], ['title', 5], ['messages', undefined], ['messages', {}], ['messages.0', null], ['messages.0.role', 'tool'], ['messages.0.role', undefined], ['messages.0.content', ['x']], ['messages.0.id', undefined], ['messages.0.id', ''], ['messages.0.at', "'); DROP TABLE x"],
    ['messages.0.delivery', 'sent'], ['messages.0.files', 'x'], ['messages.0.refs', {}], ['messages.0.refs.0', 'x'], ['messages.0.refs.0.kind', undefined], ['messages.0.refs.0.metadata', 'x'], ['messages.1.intent', { kind: 'x' }], ['messages.1.intent.0.kind', undefined], ['messages.1.intent.0.proposalIndex', '0'], ['messages.1.intent.0.config', []], ['usage', []], [`usage.${COMPUTER}.turns`, 1.5],
    ['messages.0.byOrder', 5], ['asks', {}], ['asks.0', 'x'], ['asks.0.card', undefined], ['asks.0.options', undefined], ['asks.0.options.0', 1], ['asks.0.seen', undefined], ['asks.1.dismiss', 'yes'],
  ])('a mission: %s = %j', (path, value) => { expect(wrong(`mission/${COMPUTER}`, having(MISSION, path, value))).toBe(path) })
  it.each<[string, Json | undefined]>([
    ['name', undefined], ['name', { x: 1 }], ['repositories', undefined], ['repositories.0', 'x'], ['repositories.0.id', undefined], ['repositories.0.primary', 'yes'], ['repositories.0.remote', undefined],
    ['repositories.0.remote', '--upload-pack=touch x/y'], ['repositories.0.remote', 'github.com/../../x'], ['repositories.0.remote', '/etc/x'], ['repositories.0.remote', 'github.com'], ['repositories.0.remote', 'github.com/a\nb'],
  ])('what a project is: %s = %j', (path, value) => { expect(wrong('meta', having(META, path, value))).toBe(path) })
  it.each<[LocalName, Json, string]>([
    ['settings', [], 'whole'], ['settings', 'x', 'whole'], ['settings', { budgets: 5 }, 'budgets'], ['settings', { checks: [] }, 'checks'], ['settings', { checks: { verification: 'npm test' } }, 'checks.verification'], ['settings', { checks: { setup: ['npm ci'] } }, 'checks.setup.0'], ['settings', { repositories: { main: 'x' } }, 'repositories.main'],
    ['rules', [], 'whole'], ['instructions', { text: 5 }, 'text'], ['instructions', 'x', 'whole'],
    [`spend/${COMPUTER}/2026-12`, having(SPEND, 'ledgers.l.rows', {}), 'ledgers.l.rows'], [`spend/${COMPUTER}/2026-12`, having(SPEND, 'ledgers.l.rows.0.usd', '1'), 'ledgers.l.rows.0.usd'], [`spend/${COMPUTER}/2026-12`, having(SPEND, 'ledgers.l.rows.0.day', 'x'), 'ledgers.l.rows.0.day'],
  ])('%s: %j', (local, content, path) => { expect(wrong(local, content)).toBe(path) })
  it.each<Json>([5, 'x', true, []])('is not a document at all: %j', content => {
    for (const local of ['meta', 'spec/7', 'chain/K1', 'settings', 'rules', 'instructions', `mission/${COMPUTER}`, `spend/${COMPUTER}/2026-12`] as LocalName[]) expect(wrong(local, content), local).toBe('whole')
    expect(wrongIn(PREFERENCES_NAME, content)).toBe('whole')
  })
})

describe('what a computer says of its notices', () => {
  const PHONE = '33333333-3333-4333-8333-333333333333', last = { n: 4, day: '2026-12-24', how: 'taken' }
  it('is given as it said it, and it is not known when it says nothing', () => {
    for (const notices of [{}, { [PHONE]: { n: 0, sends: false } }, { [PHONE]: { n: 4, sends: true, last } }, { [PHONE]: { n: 4, sends: true, last: { ...last, how: 'no_pass', at: '2026-12-24T18:00:00.000Z', test: 'x' } } }]) expect(noticesSaid(notices)).toEqual(notices)
    for (const nothing of [undefined, null, [], 'x', 7]) expect(noticesSaid(nothing)).toBeUndefined()
  })
  it('loses only what is wrong in it', () => {
    const wrong = [null, [], {}, { n: 4 }, { sends: true }, { n: -1, sends: true }, { n: 1.5, sends: true }, { n: '4', sends: true }, { n: 4, sends: 1 }]
    expect(noticesSaid({ ...Object.fromEntries(wrong.map((says, at) => [String(at), says])), [PHONE]: { n: 4, sends: true, last, more: 'x' } })).toEqual({ [PHONE]: { n: 4, sends: true, last } })
    for (const bad of [null, 'x', { ...last, n: undefined }, { ...last, day: '24/12/2026' }, { ...last, how: 'heard' }, { ...last, at: 'today' }, { ...last, test: 7 }]) expect(noticesSaid({ [PHONE]: { n: 4, sends: true, last: bad } }), JSON.stringify(bad)).toEqual({ [PHONE]: { n: 4, sends: true } })
  })
  it('never makes the rest of what it says unusable', () => {
    for (const notices of [{ [PHONE]: { n: 4, sends: true, last } }, { [PHONE]: 'x' }, null, 7]) expect(wrongIn(`computer/${COMPUTER}`, { app: '4.2.0', accepts: [PHONE], projects: [PROJECT], notices })).toBeNull()
  })
})

describe('what would hurt whoever goes through it', () => {
  it('is not used when it has no end, whatever it is of', () => {
    const deep = JSON.parse(`${'{"a":'.repeat(200_000)}1${'}'.repeat(200_000)}`) as Json, lists = JSON.parse(`${'['.repeat(200_000)}${']'.repeat(200_000)}`) as Json
    expect([wrong('spec/7', { ...delivered(), later: deep }), wrong('rules', { x: lists }), wrong(`mission/${COMPUTER}`, { ...MISSION, later: deep }), wrong('calendar' as LocalName, deep), wrongIn(PREFERENCES_NAME, { x: deep })]).toEqual(Array(5).fill('whole'))
  })
  it('is not used when it would change what every object is', () => {
    expect(wrong('rules', JSON.parse('{ "a": { "__proto__": { "strict": false } } }') as Json)).toBe('whole')
  })
  it('is as long as what fits in a record, and a mission may be longer: it travels compressed', () => {
    const long = 'x'.repeat(LIMITS.recordBytes)
    expect([wrong('spec/7', having(delivered(), 'card.description', long)), wrong('rules', { note: long }), wrong(`mission/${COMPUTER}`, having(MISSION, 'messages.0.content', long))]).toEqual(['whole', 'whole', null])
    // As it is written in UTF-8, which is how it is weighed there.
    expect(wrong('rules', { note: 'ñ'.repeat(LIMITS.recordBytes / 2) })).toBe('whole')
    expect(wrong('rules', { note: 'x'.repeat(LIMITS.recordBytes / 2) })).toBeNull()
  })
})
