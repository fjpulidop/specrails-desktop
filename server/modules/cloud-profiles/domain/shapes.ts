/**
 * Whether a document that arrives has the shape this version knows, before it touches a file or the database.
 *
 * That it opens says that a computer of the account sealed it, not that it is well made: a computer with a fault, or in other
 * hands, seals anything. What the app reads as a list has to be a list, what ends in a command line of Git cannot be taken for an
 * option of it, and what a click opens is a page.
 *
 * A field that is not known here is left alone: it is of a newer Specrails, and goes on travelling. So is a word that only
 * labels something (what a finding is about). Only what the app decides on has to be one of the words it knows.
 */
import { validateRule } from '../../specs/domain/spec-record'
import { LIMITS, NOTICE_ENDS, PREFERENCES_NAME, parseDocumentName, type DocumentKind, type Json, type JsonObject, type PhoneNotices } from './contract'

/** Where it is wrong, from the value it is asked about (`''`: the value itself). Null: nowhere. */
type Shape = (value: Json) => string | null
type Fields = { [field: string]: Shape }

const isObject = (value: Json): value is JsonObject => value !== null && typeof value === 'object' && !Array.isArray(value)
const under = (field: string | number, wrong: string): string => wrong ? `${field}.${wrong}` : String(field)
const that = (holds: (value: Json) => boolean): Shape => value => holds(value) ? null : ''
const matching = (form: RegExp): Shape => that(value => typeof value === 'string' && form.test(value))
const oneOf = (...words: string[]): Shape => that(value => typeof value === 'string' && words.includes(value))
const orNull = (shape: Shape): Shape => value => value === null ? null : shape(value)
const each = (shape: Shape, entries: Iterable<[string | number, Json]>): string | null => { for (const [at, value] of entries) { const wrong = shape(value); if (wrong !== null) return under(at, wrong) } return null }
const listOf = (shape: Shape): Shape => value => Array.isArray(value) ? each(shape, value.entries()) : ''
const mapOf = (shape: Shape): Shape => value => isObject(value) ? each(shape, Object.entries(value)) : ''
const object = (must: Fields, may: Fields = {}): Shape => value => {
  if (!isObject(value)) return ''
  for (const [field, shape] of Object.entries({ ...must, ...may })) {
    if (!Object.hasOwn(value, field)) { if (Object.hasOwn(must, field)) return field; continue }
    const wrong = shape(value[field]!)
    if (wrong !== null) return under(field, wrong)
  }
  return null
}

/** As long as it needs to be: what a document takes is measured as a whole. */
const text = that(value => typeof value === 'string')
/** A name, an id, a word, a moment. */
const short = that(value => typeof value === 'string' && value.length <= 1000)
const flag = that(value => typeof value === 'boolean')
const number = that(value => typeof value === 'number' && Number.isFinite(value))
const amount = that(value => typeof value === 'number' && Number.isFinite(value) && value >= 0)
const count = that(value => Number.isSafeInteger(value) && (value as number) >= 0)
const specNumber = that(value => Number.isSafeInteger(value) && (value as number) > 0)
const anObject = that(isObject)
const texts = listOf(text)
/** It is opened with a click: nothing but a page. */
const address = matching(/^(?:https?:\/\/[^\s\0-\x1f]{1,4000})?$/i)
/** What Git takes for a name of its own, and never for an option. */
const branch = matching(/^(?!-)(?!.*\.\.)[^\0-\x20\x7f~^:?*[\\]{1,255}$/)
const commit = matching(/^[0-9a-f]{4,64}$/i)
/** What is given to a program: nothing cuts it short. */
const given = matching(/^[^\0]*$/)
/** `host/path`: it is cloned, and the last part of it names a folder. */
const remote = matching(/^(?!-)(?!.*(?:^|\/)\.{1,2}(?:\/|$))[^\0-\x1f\x7f\\/]+\/[^\0-\x1f\x7f\\]{1,2000}$/)
const day = matching(/^\d{4}-\d{2}-\d{2}$/)
/** As the app keeps it: messages are put in order by it. */
const moment = matching(/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z?$/)

// ── A Spec ───────────────────────────────────────────────────────────────────────────────

/** The board is a file of the project that anybody may have written in: what is not there, or is there and empty, is as it was. */
const optional = (fields: Fields): Fields => Object.fromEntries(Object.entries(fields).map(([field, shape]) => [field, orNull(shape)]))
const card = (id: number): Shape => object({ title: text }, {
  id: that(value => value === id),
  ...optional({
    description: text, status: short, priority: short, source: short, labels: texts, repositoryIds: listOf(short), nonGoals: texts, prerequisites: listOf(number), orphaned_child_ids: listOf(number),
    parent_epic_id: number, execution_order: number, is_epic: flag, needs_review: flag, assignee: text, short_summary: text, created_at: short, updated_at: short, created_by: short, metadata: anObject,
    comments: listOf(object({}, optional({ body: text, created_at: short, created_by: short }))), addenda: listOf(object({}, optional({ id: short, kind: short, title: text, body: text, status: short, hash: short }))),
    intent: object({}, { problem: text, outcome: text, hypothesis: text, successSignals: texts, affects: texts, constraints: texts, openQuestions: listOf(object({ question: text }, { answer: text })) }),
    // Said by a card that came from Jira, when Specrails was connected to it: it still travels.
    jira_key: short, jira_url: address, jira_link: object({}, { issueId: short, projectId: short, deployment: short }),
  }),
})
const command = object({ repositoryId: short, command: given, args: listOf(given) }, { cwd: given })
const rules: Shape = value => {
  if (!isObject(value)) return ''
  for (const [rule, says] of Object.entries(value)) try { validateRule(rule, says) } catch (error) { if ((error as { code?: string }).code !== 'unknown-rule') return rule }
  return null
}
const kind = oneOf('checkable', 'judgement')
/** A place of the project that was looked at: whoever builds it is sent there, so never out of its repository. */
const inside = matching(/^(?![~/\\]|[A-Za-z]:)(?!(?:[^]*[\\/])?\.\.(?:[\\/]|$))[^\0]+$/)
/** A file that had changes no commit had, only compared with those places: `~$prices.xlsx`, left beside an open document, is a name like any other. */
const file = matching(/^(?![/\\]|[A-Za-z]:)(?!(?:[^]*[\\/])?\.\.(?:[\\/]|$))[^\0]+$/)
/** The person's own words, and the message they were in. */
const said = object({ text, at: short }, { messageId: short })
const criterion = object({ id: short, text, kind, accepted: flag, proposedBy: short }, { retiredBy: short, shown: text, before: text })
/** What a choice would change: criteria it writes, what goes with it, and what the outcome and how it will be seen say then. */
const choice: Fields = { criteria: listOf(object({ text }, { id: short, kind, shown: text })), drop: listOf(short), outcome: text, seeing: text, careful: text }
/** What a choice changed, as it was: whoever takes it back puts it there again. */
const wasOtherwise = object({ was: text, is: text })
const did: Fields = {
  wrote: listOf(object({ id: short, text }, { before: object({ text, kind, accepted: flag, proposedBy: short }, { shown: text, before: text }) })),
  took: object({}, {
    criteria: listOf(object({ place: count, was: criterion })), decisions: listOf(object({ place: count, was: value => decision(value) })), marks: listOf(short), outcome: wasOtherwise, seeing: wasOtherwise,
  }),
}
const questions = listOf(object({ question: text }, { answer: text, delegated: flag, changes: text, settledBy: short, ...did, said, options: listOf(object({ text }, { recommended: flag, ...choice })) }))
const decision = object({ id: short, text, reason: text, at: short, by: short }, {
  criteria: listOf(short), outsideSpec: flag, defining: flag, said, otherwise: object({ text }, choice), turned: object({ text, reason: text, at: short }, { ...did, said }),
  replaces: listOf(short), replacedBy: short, beforePublishing: flag, filledIn: object({ at: short }),
})
/** What every version has always written has to be there: whoever reads a record counts on it. What came later may not be. */
const record = (id: number): Shape => object({
  schemaVersion: that(value => value === 1), id: that(value => value === id), state: oneOf('intent', 'saved', 'building', 'stopped', 'delivered', 'closed', 'discarded'), title: text,
  problem: text, outcome: text, constraints: texts, outOfScope: texts, openQuestions: questions,
  criteria: listOf(criterion),
  decisions: listOf(decision),
  amendments: listOf(object({ id: short, change: oneOf('added', 'changed', 'retired'), criterionId: short, reason: text, at: short, by: short, state: oneOf('pending', 'applied', 'rejected') }, { before: text, after: text, kind, decidedAt: short, shown: text, said, replaces: listOf(short) })),
  proofs: listOf(object({ criterionId: short, kind: oneOf('test', 'evidence', 'note'), registeredAt: short }, { command, artifact: text, note: text, passedOn: short, passedAt: short })),
  findings: listOf(object({ id: short, text, blocking: flag, about: short, state: oneOf('open', 'closed'), openedIn: count }, { ref: short, file: text, line: count, closedIn: count, harm: short, quick: flag, left: text })),
  reviews: listOf(object({ round: count, kind: short, at: short, candidateHash: short, approved: flag, summary: text }, { reviewer: short })),
  marks: listOf(object({ id: short, text, state: oneOf('open', 'dismissed', 'resolved'), at: short, about: short }, {
    criterionId: short, suggestion: text, asWritten: flag, dismissedAt: short, answeredBy: short, who: short, options: texts, settled: object({ by: short, text, at: short }, { where: text }),
  })),
  rules, ruleChanges: listOf(object({ rule: short, at: short })), counters: mapOf(count), createdAt: short, updatedAt: short,
}, {
  repositoryIds: listOf(short), keptQuestions: questions, readerSeen: object({ body: text, criteria: mapOf(text), fullAt: short }, { whole: texts }), cameFrom: listOf(short), mode: oneOf('live', 'alone'), savedAt: short,
  autoCheck: object({ state: short, pass: count, maxPasses: count, startedAt: short, changes: listOf(object({ kind: short, text, pass: count }, { criterionId: short, before: text })) }, { endedAt: short, reason: short, detail: text }),
  delivery: object({ commits: listOf(commit), deliveredAt: short }, {
    branch, prUrl: address, prNumber: count, candidateHash: short, withOpenFindings: flag, unreviewedChanges: flag, pullRequests: listOf(object({ repositoryId: short, branch }, { prUrl: address, local: flag })),
  }),
  stop: object({ rule: short, reason: text, at: short }, { code: short }),
  found: object({ at: short, places: listOf(object({ path: inside, why: text }, { repositoryId: short, symbol: text })) }, { today: text, reuse: texts, commands: texts, discarded: texts, commits: listOf(object({ repositoryId: short, sha: commit }, { uncommitted: listOf(file) })), base: listOf(object({ repositoryId: short, ref: short, behind: count }, { ahead: count })) }),
  reading: object({ state: short, round: count, startedAt: short }, { endedAt: short, detail: text, unlooked: flag, theirs: flag, after: object({ criteria: listOf(short) }) }),
  seeing: text, completes: text, later: texts, careful: texts, small: object({ on: flag, by: short }), pictures: listOf(object({ id: short, name: text })), sketch: object({ hash: short, at: short }, { note: text }),
  wordedAt: short, passed: count, agreed: object({ at: short, via: short, then: short }, { said }), notStarted: object({ mode: short, reason: text, at: short }, { code: short, details: texts }),
})
const rail = object({ started: flag, told: anObject, harnessFailures: count, log: listOf(object({ at: short, code: short }, { detail: text })) }, {
  finished: flag, waiting: text, wokenFor: short, conflictFor: short, resolving: object({ reason: short, head: short }, { at: short }),
})
const spec = (key: string): Shape => object({ card: card(Number(key)) }, {
  uid: short, record: record(Number(key)), rail, texts: mapOf(text), sketch: object({ html: text }), mission: short, trashedAt: short,
  progress: mapOf(object({}, { workedMs: amount, spentUsd: orNull(amount), turns: count, workingSince: short, held: short, delivering: flag, limitSpent: flag, step: object({ number: count, of: count, text }), asks: object({}, { build: short, changes: listOf(object({ id: short, seen: short })), delivery: object({ waits: short, seen: short }, { findings: listOf(short) }) }) })),
})
const chain = (key: string): Shape => object({ id: that(value => value === key), specs: listOf(specNumber), state: oneOf('draft', 'running', 'held', 'done'), name: short, createdAt: short, updatedAt: short }, {
  engine: object({ provider: short }, { model: short, effort: short }), heldReason: text, heldStart: object({ spec: specNumber, reason: text }, { code: short, details: texts }), launchedAt: short, doneAt: short, asking: object({ spec: specNumber, at: short }),
  cancelled: object({ at: short, specs: listOf(specNumber) }),
})

// ── A mission ────────────────────────────────────────────────────────────────────────────

/** What was decided about a card of the agent. */
const decided = object({ kind: short, proposalIndex: count, status: short }, { at: short, config: anObject })
/** Something a message names. */
const reference = object({ kind: short }, { id: text, label: text, token: text, scope: anObject, metadata: anObject })
const message = object({ id: matching(/^[^\0-\x1f]{1,200}$/), role: oneOf('user', 'assistant', 'system'), content: text, at: moment }, {
  delivery: oneOf('interrupted', 'cancelled'), turnOrigin: short, turn: short, surface: short, intent: listOf(decided), refs: listOf(reference), files: texts, byOrder: short,
})
const used = object({ workedMs: amount, turns: count }, { spentUsd: orNull(amount), agents: anObject })
const mission = object({ provider: short, createdAt: moment, home: short, messages: listOf(message) }, {
  title: orNull(text), model: orNull(short), effort: short, origin: short, originClient: short, archivedAt: short, favoritedAt: short, workingSince: short, usage: mapOf(used), asks: listOf(object({ card: short, seen: short, options: texts }, { dismiss: flag })),
})

// ── The rest ─────────────────────────────────────────────────────────────────────────────

const meta = object({ name: short, repositories: listOf(object({ id: short, name: short, remote: orNull(remote) }, { primary: flag })) })
/** Each value is seen to by whoever applies it, which keeps the ones that it does not accept: here, only that they are where they are looked for. */
const settings = object({}, { settings: anObject, budgets: anObject, terminal: anObject, repositories: mapOf(anObject), checks: object({}, { verification: listOf(anObject), setup: listOf(anObject) }) })
const spend = object({ computer: short, ledgers: mapOf(object({ rows: listOf(object({ day, category: short, provider: short, model: orNull(short) }, {
  usd: number, estimatedUsd: number, unpriced: number, runs: number, workedMs: number, tokensIn: number, tokensOut: number, cacheRead: number, cacheCreate: number,
})) }, { last: text })) })
/** A history is gone through line by line by who keeps it (`specs/runtime/spec-history.ts`): one that is not right is left out there, and its Spec does not wait for it. */
const SHAPES: Record<DocumentKind, (key: string) => Shape> = { spec, chain, mission: () => mission, meta: () => meta, settings: () => settings, rules: () => anObject, instructions: () => object({}, { text }), spend: () => spend, history: () => anObject, preferences: () => anObject }

/** What a computer says of itself (`runtime/computer-documents.ts`). Its `notices` are looked at apart. */
const computer = object({ app: short, accepts: listOf(short), projects: listOf(short) })
const phone = object({ n: count, sends: flag }), lastNotice = object({ n: count, day, how: oneOf(...NOTICE_ENDS) }, { at: moment, test: short })
/**
 * What it says of the notices to each phone, by its id. They are only to be shown, so what is wrong in them is left out by itself, down to how the
 * last one went, and the rest of what that computer says is still good. Undefined: it says nothing, as one with an earlier Specrails.
 */
export function noticesSaid(content: unknown): Record<string, PhoneNotices> | undefined {
  if (!isObject(content as Json)) return undefined
  return Object.fromEntries(Object.entries(content as JsonObject).flatMap(([id, says]) => {
    if (phone(says) !== null) return []
    const { n, sends, last } = says as JsonObject
    return [[id, { n, sends, ...(last !== undefined && lastNotice(last) === null && { last }) } as unknown as PhoneNotices]]
  }))
}

/** Deeper than anything the app writes, and far from where going through it would run out of stack. */
const DEEPEST = 64
/** Goes through it without calling itself, whatever it is like. `__proto__` is a name nobody gives to a field. */
function isPlain(content: Json): boolean {
  const left: Array<{ value: Json; depth: number }> = [{ value: content, depth: 0 }]
  for (let next = left.pop(); next; next = left.pop()) {
    const { value, depth } = next
    if (value === null || typeof value !== 'object') continue
    if (depth >= DEEPEST || Object.hasOwn(value, '__proto__')) return false
    for (const inner of Object.values(value)) if (inner !== null && typeof inner === 'object') left.push({ value: inner, depth: depth + 1 })
  }
  return true
}
/**
 * Where a document has not the shape it should (`record.proofs.0.kind`; `whole`: all of it), or null when it is fine. A deletion has
 * no shape, and one of a kind that is not known only has to be something that can be gone through. No computer sends one that does
 * not fit in a record; a mission travels compressed, and how long it may be is seen to when it is opened (`sealed.ts`).
 */
export function wrongIn(name: string, content: Json): string | null {
  if (content === null) return null
  const place = parseDocumentName(name), kind = place?.kind ?? (name === PREFERENCES_NAME ? 'preferences' : null)
  if (!isPlain(content) || (kind && kind !== 'mission' && Buffer.byteLength(JSON.stringify(content)) > LIMITS.recordBytes)) return 'whole'
  const wrong = kind ? SHAPES[kind](place?.key ?? '')(content) : name.startsWith('computer/') ? computer(content) : null
  return wrong === '' ? 'whole' : wrong
}
