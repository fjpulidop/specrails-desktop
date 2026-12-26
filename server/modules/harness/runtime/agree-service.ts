/**
 * The person agrees to an Intent, or to the whole plan a mission split its work into, in one gesture: it is accepted and
 * saved and, when they say so, its building starts.
 *
 * Everything is checked before anything is written, and what nobody has read is read first. A yes given while it is
 * being read is kept here and goes on by itself when the reading ends, unless it says something else by then than what
 * they had in front, or something of it is theirs to answer. While what reads it is not there (no connection, its usage
 * limit used up) the yes stays given, and it is tried again. If Specrails closes before that, it goes on on opening.
 * One that does not go on is never dropped without a word: whoever shows it says why (`kept-agreements.ts`).
 */
import { isAppClosing } from '../../../process-admission'
import { agree, asAgreed, closeReading, goesWithYes, intentView, lacking, noteNotStarted, toSee, unanswered, type IntentView, type NotStartedWhy } from '../../specs/domain/intent-card'
import { atWork, type SpecChain } from '../../specs/domain/spec-chain'
import { SPECRAILS, type ChangeAuthor } from '../../specs/domain/spec-history'
import { refuseElsewhere, type Buildable } from '../../specs/domain/spec-ownership'
import { SpecRecordError, openMarks, refuse, repositoriesToName, type AgreedNext, type AgreedVia, type KeptYes, type LapsedYes, type Said, type SpecMode, type SpecRecord } from '../../specs/domain/spec-record'
import { buildOfConversation, changeSpec, loadSpec, onBoard, refuseRenumbered, specHash, watchSpec, type SpecChange } from '../../specs/runtime/spec-records'
import { CLOSED, aboutToStart } from './about-to-start'
import { refuseDuringAutoCheck } from './auto-check-service'
import type { BuildEnv } from './build-service'
import { chainRecords, chainStartRefusal, loadChain, planIntent } from './chain-service'
import { intentUnread, missionOf, whyUnread } from './intent-service'
import { shownIntent } from './intent-shown'
import { agreementKey, dropKept, endKept, forgetLapsed, isKept, keepAgreement, keptAgreement, noteAgreement, noteLapsed, notedAgreements, type KeptAgreement, type LapsedNote } from './kept-agreements'
import type { CommandToAccept } from './launch-commands'
import { planAutoCheckOf } from './plan-auto-check-runs'
import { notePress, wasPressed } from './presses'

/** What the person has to decide before what they agreed to can start. */
export interface AgreeNeeds {
  /** Written somewhere else, and not accepted on this computer. */
  commands?: CommandToAccept[]
  /** No rail is free. */
  place?: Place
  /** A spending limit is used up, as it is told. */
  limit?: object
  /** The project's, for them to say which ones it changes. */
  repositories?: Array<{ id: string; name: string }>
}
export interface Place { running: number; most: number }
/** Nothing was done. They say the same again with `decided`, once they have decided. */
export class ToDecideError extends SpecRecordError {
  constructor(readonly needs: AgreeNeeds) { super('to-decide', 'Something has to be decided first, and nothing was done.', Object.keys(needs)) }
}

export interface AgreeAsk {
  then: AgreedNext
  via: AgreedVia
  /** The version of what they had in front. In words there is none: `said` came after it was last worded. */
  seen?: string
  said?: Said
  /** The name of the press, the same each time it is sent: one whose answer never arrived is not another yes. */
  press?: string
  /** They were shown what had to be decided. */
  decided?: boolean
  /** Who builds it alone, when they chose. */
  engine?: unknown
  /** It answers at once and goes on by itself once it is read: `always`, or only when somebody was reading it already. Otherwise the call waits for the reading. */
  later?: 'always' | 'being-read'
  /** Given with a whole plan, before they answered what this step of it asks: it waits for that too. */
  untilAnswered?: true
}
/** What only the app can do for it. It outlives the call that brought it. */
export interface AgreeHost {
  /** Reads what nobody has read of an Intent, and closes its reading. */
  read: (id: number) => Promise<unknown>
  /** Starts what was just saved: a Spec, or a whole chain. */
  start: (item: Buildable, mode: SpecMode, engine: unknown) => Promise<{ record?: SpecRecord; chain?: SpecChain }>
  /** What starting it would run that was written somewhere else and is not accepted here. */
  commands: (item: Buildable) => CommandToAccept[]
  /** The Specs being built alone, and how many may be. */
  place: () => Place
  limit: () => object | null
  changed: (change: SpecChange) => void
  /** What waits here for it is another thing now: whoever shows it looks again. */
  moved: (item: Buildable) => void
  /** Has the agent of its mission told. */
  tell: (conversationId: string, text: string, key: string) => void
}
export interface AgreeOutcome {
  /** The Specs it covers, as they stand now. */
  records: SpecRecord[]
  chain?: SpecChain
  started?: { mode: SpecMode; conversationId?: string }
  /** Nobody builds it yet: every place is taken, or a spending limit is used up. */
  queued?: true
  /** It is saved all the same. */
  notStarted?: { mode: SpecMode } & NotStartedWhy
  /** Not agreed yet: it is as soon as it is read. */
  kept?: KeptYes
  /** Of a plan that they build here: what its later steps ask them before their turn. Those are still an Intent. */
  asks?: Array<{ spec: number; question: string }>
  /** What went with their yes. */
  took: Array<{ spec: number; question: string; answer: string }>
  careful: string[]
  setAside: string[]
}

/** Why a yes does not cover how it stands: `why`, for whoever tells them. */
class NotCovered extends SpecRecordError {
  constructor(readonly why: LapsedYes['why'], code: SpecRecordError['code'], message: string, details?: string[]) { super(code, message, details) }
}
const changedSince = (): SpecRecordError => new NotCovered('changed', 'changed-since', 'It changed after they saw it. They have to look at it again.')

// ── One act at a time ───────────────────────────────────────────────────────────────────────

const acts = new Map<string, Promise<unknown>>()
/** The person's acts on a Spec, or on a chain, go one after another: the second one finds what the first left. */
export async function oneAct<T>(env: BuildEnv, item: Buildable, act: () => Promise<T>): Promise<T> {
  const key = agreementKey(env, item), before = acts.get(key) ?? Promise.resolve(), mine = before.then(act, act)
  acts.set(key, mine)
  try { return await mine } finally { if (acts.get(key) === mine) acts.delete(key) }
}

// ── What it is given to ─────────────────────────────────────────────────────────────────────

interface Covered { chain?: SpecChain; records: SpecRecord[]; /** Still to be agreed to. */ intents: SpecRecord[]; /** All that is an Intent of it, as one card. */ view?: IntentView; /** The Spec that its building starts with. */ first?: SpecRecord; /** Steps that wait for their turn as Intents. */ later: SpecRecord[] }
/** `then`: built here with them, a plan starts with its first step, and a later one that still needs them for something stays as it is until its turn. */
function coveredBy(env: BuildEnv, item: Buildable, then?: AgreedNext): Covered {
  const chain = 'chain' in item ? loadChain(env, item.chain) : undefined, entries = chain ? chainRecords(env, chain) : []
  const records = chain ? entries.map(({ record }) => record) : [loadSpec(env, (item as { spec: number }).spec).record], next = chain && atWork(entries.map(({ member }) => member))
  const first = chain ? records.find(({ id }) => id === next?.id) : records[0], all = records.filter(record => record.state === 'intent').map(record => shownIntent(env, record))
  const isLater = (record: SpecRecord): boolean => !!chain && then === 'live' && record.id !== first?.id && (unanswered(record).length > 0 || lacking(record, env.repositories?.()).length > 0)
  const view = chain ? planIntent(env, entries) : all[0] && viewOf(env, all[0])
  return { ...(chain ? { chain } : {}), records, intents: all.filter(record => !isLater(record)), later: all.filter(isLater), ...(view ? { view } : {}), ...(first ? { first } : {}) }
}
const viewOf = (env: BuildEnv, record: SpecRecord): IntentView => intentView(record, specHash, env.repositories?.())
/** Between an Intent and a yes: the reader, or its agent, is still at it (`reading`), or nobody has read all of it (`unread`). */
function waitsFor(record: SpecRecord, ask: AgreeAsk): 'reading' | 'unread' | null {
  const { state, theirs } = record.reading ?? {}
  // Said in words, by the agent that has the marks: what they ask for goes before its polishing, and after what they decided on the card.
  if (state === 'reading' || (state === 'settling' && (theirs || !ask.said || intentUnread(record)))) return 'reading'
  return intentUnread(record) || state === 'failed' ? 'unread' : null
}
/** The Intents as they had them in front when they said it, in their order. No card shows what is marked while it is being read. */
interface Front { had: SpecRecord[]; isBeingRead: boolean }
const intentsOf = ({ records, intents, later }: Covered): SpecRecord[] => records.flatMap(({ id }) => [...intents, ...later].find(record => record.id === id) ?? [])
const frontOf = (covered: Covered, isBeingRead: boolean): Front => ({ had: intentsOf(covered), isBeingRead })

/**
 * Why a yes given before does not cover how it stands now. Null: it does. What is marked counts once it is read: until
 * then its agent may still settle it. What they had just decided on the card, or answer after saying it, changes its words:
 * their yes covers that, while it leaves nothing new for them to look at.
 */
function strayed(env: BuildEnv, covered: Covered, { had, isBeingRead }: Front, ask: AgreeAsk, isRead: boolean): SpecRecordError | null {
  const before = new Map(had.map(record => [record.id, record]))
  const isSame = (record: SpecRecord): boolean => {
    const was = before.get(record.id)
    if (!was) return false
    if (was.reading?.theirs || unanswered(was).length) return toSee(record).every(item => toSee(was).includes(item))
    return ask.said ? record.wordedAt === was.wordedAt : viewOf(env, record).words === viewOf(env, was).words
  }
  if (!covered.intents.every(isSame) || (!ask.said && intentsOf(covered).map(({ id }) => id).join() !== had.map(({ id }) => id).join())) return changedSince()
  if (ask.said || !isRead) return null
  const seen = (record: SpecRecord): string[] => isBeingRead ? [] : openMarks(before.get(record.id)!).map(({ id }) => id)
  const left = covered.intents.flatMap(record => openMarks(record).filter(mark => !seen(record).includes(mark.id)).map(mark => `${mark.id}: ${mark.text}`))
  return left.length ? new NotCovered('marks', 'not-sufficient', 'The reader marked something they have not seen. Agreeing again agrees to it as it is.', left) : null
}
/** What a yes cannot give: what is missing of it, and what is theirs to answer. */
function refuseUnready({ intents, chain }: Covered, repositories: ReturnType<NonNullable<BuildEnv['repositories']>> | undefined, inWords: boolean): void {
  const lines = (of: (record: SpecRecord) => string[]): string[] => intents.flatMap(record => of(record).map(line => chain ? `#${record.id}: ${line}` : line))
  const lacks = lines(record => lacking(record, inWords ? repositories : undefined))
  if (lacks.length) refuse('not-sufficient', 'The Intent is not complete.', lacks)
  if (repositoriesToName(repositories) && intents.some(record => !record.repositoryIds?.length)) throw new ToDecideError({ repositories: repositories!.map(({ id, name }) => ({ id, name })) })
  const questions = lines(record => unanswered(record).map(item => item.question))
  if (questions.length) throw new NotCovered('asks', 'not-sufficient', 'Something is theirs to answer first.', questions)
}
/** What starting it would run into, whatever they decide. */
function refuseStart(env: BuildEnv, { chain, first }: Covered, then: SpecMode): void {
  if (env.repositories && !env.repositories().length) refuse('no-repository', 'This project has no Git repository, so nothing can be built in it. It can only be saved.')
  if (chain && then === 'alone') return
  if (!first) refuse('invalid-state', 'Nothing of this plan is left to build.')
  const { id } = first, inChain = chainStartRefusal(env, id)
  if (inChain) refuse('in-chain', inChain)
  const mission = missionOf(env, first), other = then === 'live' && mission ? buildOfConversation(env, mission) : undefined
  if (other?.state === 'building' && other.id !== id) refuse('being-built', `This mission is building #${other.id}: deliver it first, or let this one build alone.`, [String(other.id)])
}
type Deciding = Pick<AgreeHost, 'commands' | 'limit' | 'place'>
function undecided(item: Buildable, { then, said }: Pick<AgreeAsk, 'then' | 'said'>, host: Deciding): AgreeNeeds | null {
  if (then === 'save') return null
  const alone = then === 'alone', commands = host.commands(item), limit = alone ? host.limit() : null, place = alone && !said ? host.place() : undefined
  const needs: AgreeNeeds = { ...(commands.length ? { commands } : {}), ...(limit ? { limit } : {}), ...(place && place.running >= place.most ? { place } : {}) }
  return Object.keys(needs).length ? needs : null
}
function refuseUndecided(item: Buildable, ask: AgreeAsk, host: Deciding): void {
  const needs = ask.decided ? null : undecided(item, ask, host)
  if (needs) throw new ToDecideError(needs)
}
/** What keeps a yes from being given now, whatever has to be decided for its building. */
function refuseNow(env: BuildEnv, item: Buildable, ask: Pick<AgreeAsk, 'then' | 'said' | 'seen'>, covered: Covered): void {
  refuseElsewhere(env.ownership, item)
  for (const { id } of covered.intents) { refuseElsewhere(env.ownership, { spec: id }); refuseDuringAutoCheck(env, id) }
  if (covered.chain && planAutoCheckOf(env, covered.chain.id)?.state === 'running') refuse('auto-checking', 'Auto Check is reading this plan. Wait for it to end, or stop it first.')
  if (!ask.said && ask.seen && ask.seen !== covered.view!.version) throw changedSince()
  refuseUnready(covered, env.repositories?.(), !!ask.said)
  if (ask.then !== 'save') refuseStart(env, covered, ask.then)
}

// ── Before they say it ──────────────────────────────────────────────────────────────────────

/** What a yes would be to, and what would go with it. */
export interface AgreeForeseen {
  /** The one a yes has to name, in `seen`. */
  version: string
  /** The Intents as the yes leaves them. `recommended`: the criterion comes with a recommended answer. */
  specs: Array<{
    id: number; title: string; outcome: string; criteria: Array<{ id?: string; text: string; shown?: string; recommended?: true }>
    /** What the agent decided where their request said nothing. `turned`: they chose the other way. */
    decisions: Array<{ id: string; text: string; turned?: true }>
  }>
  took: AgreeOutcome['took']
  careful: string[]
  setAside: string[]
  /** Of a plan built with them: what its later steps ask them before their turn. */
  asks?: AgreeOutcome['asks']
  /** What has to be decided first. */
  needs?: AgreeNeeds
  /** Not all of it has been read: that comes first, and it goes on by itself if nothing is left for them. */
  unread?: true
}
/** For whoever asks the person: nothing is written, and what could not be agreed to is refused as it would be then. */
export function foreseeAgreement(env: BuildEnv, item: Buildable, ask: Pick<AgreeAsk, 'then' | 'seen'>, host: Deciding): AgreeForeseen {
  const covered = coveredBy(env, item, ask.then), { intents, view } = covered
  if (!view) refuse('not-an-intent', 'It was already agreed to and saved.')
  refuseNow(env, item, ask, covered)
  const needs = undecided(item, ask, host), asks = askedLater(covered)
  return {
    version: view.version, ...goesWith(intents), ...(asks.length ? { asks } : {}),
    specs: intents.map(record => ({ id: record.id, title: record.title, outcome: record.outcome, criteria: asAgreed(record).criteria.map(({ id, text, shown }) => ({
      ...(id ? { id } : {}), text, ...(shown ? { shown } : {}), ...(record.criteria.some(own => own.text === text) ? {} : { recommended: true as const }),
    })), decisions: record.decisions.filter(({ defining }) => defining).map(({ id, text, turned }) => ({ id, text, ...(turned ? { turned: true as const } : {}) })) })),
    ...(needs ? { needs } : {}), ...(intents.some(record => waitsFor(record, { ...ask, via: 'app' })) ? { unread: true as const } : {}),
  }
}
const askedLater = ({ later }: Covered): NonNullable<AgreeOutcome['asks']> => later.flatMap(record => unanswered(record).map(({ question }) => ({ spec: record.id, question })))
function goesWith(intents: readonly SpecRecord[]): Pick<AgreeOutcome, 'took' | 'careful' | 'setAside'> {
  const goes = intents.map(record => ({ id: record.id, ...goesWithYes(record) }))
  return { took: goes.flatMap(({ id, took }) => took.map(answer => ({ spec: id, ...answer }))), careful: [...new Set(goes.flatMap(({ careful }) => careful))], setAside: goes.flatMap(({ setAside }) => setAside) }
}

// ── Agreeing ────────────────────────────────────────────────────────────────────────────────

/** The version that was agreed to last: the same call twice is answered with how it stands, not refused. */
const agreedTo = new Map<string, { seen?: string; at: string }>()

/** `ask` as a function is told once it is the turn of this act, of how what it is about stands by then: another one of theirs may have come first, and words from before that one do not cover it. */
export function agreeByPerson(author: ChangeAuthor, env: BuildEnv, item: Buildable, ask: AgreeAsk | ((records: readonly SpecRecord[]) => AgreeAsk), host: AgreeHost): Promise<AgreeOutcome> {
  return oneAct(env, item, () => settle(author, env, item, ask, host))
}

async function settle(author: ChangeAuthor, env: BuildEnv, item: Buildable, asked: Parameters<typeof agreeByPerson>[3], host: AgreeHost): Promise<AgreeOutcome> {
  const stillIt = refuseRenumbered(env, item)
  const ask = typeof asked === 'function' ? asked(coveredBy(env, item).records) : asked
  let covered = coveredBy(env, item, ask.then)
  if (ask.press && wasPressed(env.projectHome, ask.press)) return asItStands(env, item, covered)
  if (!covered.view) return nothingLeft(env, item, ask, host, covered)
  if (!ask.said && !ask.seen) refuse('missing-field', 'seen is the version of the Intent they have in front.')
  refuseNow(env, item, ask, covered)
  refuseUndecided(item, ask, host)
  const waits = covered.intents.flatMap(record => { const why = waitsFor(record, ask); return why ? [{ id: record.id, why }] : [] }), isBeingRead = waits.some(({ why }) => why === 'reading'), front = frontOf(covered, isBeingRead)
  if (waits.length && (ask.later === 'always' || (ask.later && isBeingRead))) return keep(author, env, item, ask, host, covered, front)
  if (waits.length) {
    await readAll(waits.map(({ id }) => id), host)
    stillIt()
    covered = coveredBy(env, item, ask.then)
    if (!covered.view) return nothingLeft(env, item, ask, host, covered)
    refuseUnready(covered, env.repositories?.(), !!ask.said)
    const stray = strayed(env, covered, front, ask, true) ?? (covered.intents.some(intentUnread) ? changedSince() : null)
    if (stray) throw stray
  }
  return save(author, env, item, ask, host, covered)
}

/** A few at a time: the steps of a plan. */
async function readAll(ids: readonly number[], host: Pick<AgreeHost, 'read'>): Promise<void> {
  const left = [...ids]
  await Promise.all(Array.from({ length: Math.min(3, left.length) }, async () => { for (let id = left.shift(); id !== undefined; id = left.shift()) await host.read(id) }))
}

/** Writes it, all of it or nothing, and starts it when they said so. */
async function save(author: ChangeAuthor, env: BuildEnv, item: Buildable, ask: AgreeAsk, host: AgreeHost, covered: Covered): Promise<AgreeOutcome> {
  const at = env.now?.() ?? new Date().toISOString(), seen = new Map(covered.intents.map(record => [record.id, viewOf(env, record).version]))
  const yes = (record: SpecRecord): SpecRecord => {
    const read = ask.said && record.reading?.state === 'settling' ? closeReading(record, specHash, at) : record, left = unanswered(read)
    if (left.length) refuse('not-sufficient', 'Something is theirs to answer first.', left.map(({ question }) => question))
    return agree(read, { then: ask.then, via: ask.via, ...(ask.said ? { said: ask.said } : {}) }, at, env.repositories?.())
  }
  covered.intents.forEach(yes)
  // Another computer may have taken one of the steps while the others were read.
  for (const { id } of covered.intents) refuseElsewhere(env.ownership, { spec: id })
  const goes = goesWith(covered.intents), asks = askedLater(covered)
  const written = (): AgreeOutcome => {
    const changes = covered.intents.map(({ id }) => changeSpec(author, { ...env, now: () => at }, id, record => {
      const shown = shownIntent(env, record)
      if (shown.state !== 'intent' || viewOf(env, shown).version !== seen.get(id)) throw changedSince()
      return yes(shown)
    }, card => { const { conversationId } = covered.intents.find(record => record.id === id)!; if (conversationId) card.origin_conversation_id = conversationId }))
    agreedTo.set(agreementKey(env, item), { at, ...(ask.seen ? { seen: ask.seen } : {}) })
    notePress(env.projectHome, ask.press)
    forgetLapsed(env, changes.map(({ record }) => record.id))
    for (const change of changes) host.changed(change)
    keepLater(author, env, ask, host, covered)
    return { records: changes.map(({ record }) => record), ...(covered.chain ? { chain: covered.chain } : {}), ...goes, ...(asks.length ? { asks } : {}) }
  }
  if (ask.then === 'save') return written()
  return starts(env, item, covered, ask.then, host, async () => { const outcome = written(); return { ...outcome, ...await begin(env, item, covered, ask, host, outcome.records) } })
}

/** Whoever shows it says that it is starting for as long as `work` takes, and what came of it afterwards. */
async function starts<T>(env: BuildEnv, item: Buildable, { first }: Pick<Covered, 'first'>, mode: SpecMode, { moved }: Pick<AgreeHost, 'moved'>, work: () => Promise<T>): Promise<T> {
  try { return await aboutToStart(env, item, mode, work, first?.id) } finally {
    try { moved(item) } catch (error) { console.warn('[harness] what was being started has nothing to be shown on:', error instanceof Error ? error.message : error) }
  }
}

/** Starts what is saved. It stays saved when it cannot start, and says why. */
async function begin(env: BuildEnv, item: Buildable, { first, chain: plan }: Pick<Covered, 'first' | 'chain'>, ask: AgreeAsk, host: AgreeHost, records: readonly SpecRecord[]): Promise<Partial<AgreeOutcome>> {
  const mode = ask.then as SpecMode, place = mode === 'alone' ? host.place() : undefined, waits = !!place && (place.running >= place.most || !!host.limit())
  try {
    // With them there, a plan starts with its first Spec; the others follow it.
    const { record, chain = plan && loadChain(env, plan.id) } = await host.start(plan && first && mode === 'live' ? { spec: first.id } : item, mode, ask.engine)
    return { started: { mode, ...(record?.conversationId ? { conversationId: record.conversationId } : {}) }, ...(record ? { records: plan ? records.map(each => each.id === record.id ? record : each) : [record] } : {}), ...(chain ? { chain } : {}), ...(waits ? { queued: true as const } : {}) }
  } catch (error) {
    const why = isAppClosing() ? CLOSED : whyOf(error), left = records.find(({ state }) => state === 'saved')
    if (left) {
      try { host.changed(changeSpec(SPECRAILS, env, left.id, (record, at) => noteNotStarted(record, mode, why, at))) } catch (failed) { console.error(`[harness] why spec ${left.id} did not start could not be written:`, failed) }
    }
    return { notStarted: { mode, ...why }, records: records.map(record => record.id === left?.id ? loadSpec(env, record.id).record : record) }
  }
}

/** `code`: for whoever tells it in the person's language. */
function whyOf(error: unknown): NotStartedWhy {
  const { code, details } = (error ?? {}) as { code?: unknown; details?: unknown }
  return { reason: error instanceof Error ? error.message : String(error), ...(typeof code === 'string' && code ? { code } : {}), ...(Array.isArray(details) && details.length ? { details: details.map(String) } : {}) }
}

const NOTHING_MORE = { took: [], careful: [], setAside: [] }
/** Nothing of it is an Intent any more: the same call again, a yes that came after it was saved, or something else. */
async function nothingLeft(env: BuildEnv, item: Buildable, ask: AgreeAsk, host: AgreeHost, covered: Covered): Promise<AgreeOutcome> {
  const { records, chain } = covered
  const agreed = records.find(record => record.agreed)?.agreed, last = agreedTo.get(agreementKey(env, item))
  const waits = chain ? chain.state === 'draft' : records[0].state === 'saved'
  const again = !!agreed && (ask.said ? agreed.said?.messageId === ask.said.messageId : !!ask.seen && last?.seen === ask.seen && last.at === agreed.at)
  // In words, starting what is saved has no other gesture; and of two presses at once, the one that only saves it may come first.
  if (ask.then !== 'save' && waits && (ask.said || (again && agreed.then === 'save'))) {
    refuseStart(env, covered, ask.then)
    refuseUndecided(item, ask, host)
    notePress(env.projectHome, ask.press)
    return { records, ...(chain ? { chain } : {}), ...NOTHING_MORE, ...await starts(env, item, covered, ask.then, host, () => { host.moved(item); return begin(env, item, covered, ask, host, records) }) }
  }
  if (!again) refuse('not-an-intent', 'It was already agreed to and saved.')
  return asItStands(env, item, { records, ...(chain ? { chain } : {}) })
}

/** The same call once more: what became of it. */
function asItStands(env: BuildEnv, item: Buildable, { records, chain }: Pick<Covered, 'records' | 'chain'>): AgreeOutcome {
  const kept = keptAgreement(env, item), own = chain ? records.find(({ state, mode }) => state === 'building' && mode === 'live') : records[0], notStarted = chain ? undefined : own?.notStarted
  const started = own?.state === 'building' ? { mode: own.mode ?? 'live', ...(own.conversationId ? { conversationId: own.conversationId } : {}) } : chain && chain.state !== 'draft' ? { mode: 'alone' as const } : undefined
  return { records, ...(chain ? { chain } : {}), ...NOTHING_MORE, ...(kept ? { kept } : {}), ...(started ? { started } : {}), ...(notStarted ? { notStarted } : {}) }
}

// ── A yes that waits for the reading ────────────────────────────────────────────────────────

interface Kept extends KeptAgreement { author: ChangeAuthor; ask: AgreeAsk; host: AgreeHost; front: Front; /** It is being looked at right now. */ busy: boolean; /** It was put in front of the reader for it. */ asked: boolean; /** The times it could not be read, one after another. */ tries: number }
/** In case whoever read it ended without a word. */
const LOOK_AGAIN_MS = 5_000
/** Each time that it cannot be read for something that passes, how long until it is read again. The last one repeats. */
const READ_AGAIN_MS = [1, 2, 5, 10, 15, 30].map(minutes => minutes * 60_000)

function keep(author: ChangeAuthor, env: BuildEnv, item: Buildable, ask: AgreeAsk, host: AgreeHost, covered: Covered, front: Front): AgreeOutcome {
  const at = env.now?.() ?? new Date().toISOString()
  forgetLapsed(env, front.had.map(({ id }) => id))
  noteAgreement<KeptNote>(env.projectHome, item, { item, at, author, ask, front })
  notePress(env.projectHome, ask.press)
  hold(env, item, { at, author, ask, host, front }, covered)
  return { records: covered.intents, ...(covered.chain ? { chain: covered.chain } : {}), kept: { then: ask.then }, ...goesWith(covered.intents), setAside: [] }
}
/** A plan is agreed to once. A step that still asks them something keeps that yes: it is saved when they have answered, and built in its turn. */
function keepLater(author: ChangeAuthor, env: BuildEnv, { via, said }: AgreeAsk, host: AgreeHost, { later }: Covered): void {
  for (const record of later) {
    // What is missing of it has not been written yet: they have not had it in front.
    if (lacking(record, env.repositories?.()).length) continue
    const item = { spec: record.id }, ask: AgreeAsk = { then: 'save', via, untilAnswered: true, ...(said ? { said } : {}) }
    keep(author, env, item, ask, host, coveredBy(env, item), { had: [record], isBeingRead: false })
  }
}

function hold(env: BuildEnv, item: Buildable, yes: Pick<Kept, 'at' | 'author' | 'ask' | 'host' | 'front'>, { intents }: Covered): void {
  const look = (): void => { void goOn(env, item, kept) }
  const watched = intents.map(({ id }) => watchSpec(env, id, look)), timer = setInterval(look, LOOK_AGAIN_MS)
  timer.unref()
  // Its card can be deleted meanwhile, or its plan taken apart: then nobody shows it.
  const moved = (): void => { try { yes.host.moved(item) } catch (error) { console.warn('[harness] a yes that was waiting has nothing to be shown on:', error instanceof Error ? error.message : error) } }
  const kept: Kept = { ...yes, then: yes.ask.then, ...(yes.ask.untilAnswered ? { asks: true as const } : {}), stop: () => { clearInterval(timer); for (const stop of watched) stop() }, moved, busy: false, asked: false, tries: 0 }
  keepAgreement(env, item, kept)
  setImmediate(look)
  moved()
}

/** What is written of a yes that waits. */
interface KeptNote extends Pick<Kept, 'at' | 'author' | 'ask'> { item: Buildable; front: Front }
/**
 * Once a project is open, and it is known which computer has each of its Specs: the yeses that were waiting when
 * Specrails closed go on from where they were. What was being read then is read again, and they hold as they would have.
 * What became of one that held no more is told again.
 */
export function goOnWithKept(env: BuildEnv, hostFor: (author: ChangeAuthor) => AgreeHost): void {
  for (const note of notedAgreements<KeptNote | LapsedNote>(env.projectHome)) {
    const { item } = note
    // They have said it again since.
    if (keptAgreement(env, item)) continue
    try {
      const covered = coveredBy(env, item)
      if ('lapsed' in note) {
        if (!covered.view || !covered.intents.every(onBoard(env))) { noteAgreement(env.projectHome, item, null); continue }
        noteLapsed(env, note, true)
        hostFor(SPECRAILS).moved(item)
      } else hold(env, item, { at: note.at, author: note.author, ask: note.ask, host: hostFor(note.author), front: note.front }, coveredBy(env, item, note.ask.then))
    } catch (error) {
      noteAgreement(env.projectHome, item, null)
      console.warn('[harness] a yes that was waiting when Specrails closed is about something that is not there:', error instanceof Error ? error.message : error)
    }
  }
}

/** What it asks them is what it asked when they said it: their yes waits for that answer. */
const waitsForAnswer = ({ ask, front: { had: [was] } }: Kept, record: SpecRecord | undefined): boolean => {
  const left = ask.untilAnswered && record ? unanswered(record).map(({ question }) => question) : []
  return left.length > 0 && left.every(question => unanswered(was!).some(item => item.question === question))
}
/** Looks whether what a yes waited for has ended: it goes on, waits some more, or no longer holds. */
async function goOn(env: BuildEnv, item: Buildable, kept: Kept): Promise<void> {
  const isMine = (): boolean => isKept(env, item, kept)
  if (kept.busy || !isMine()) return
  kept.busy = true
  let goesOn = false
  try {
    for (;;) {
      const covered = coveredBy(env, item, kept.ask.then)
      if (!covered.view || !covered.intents.every(onBoard(env))) { dropKept(env, item); return }
      if (waitsForAnswer(kept, covered.intents[0])) return
      refuseUnready(covered, env.repositories?.(), !!kept.ask.said)
      const waits = covered.intents.map(record => ({ id: record.id, why: waitsFor(record, kept.ask) })), unread = waits.filter(({ why }) => why === 'unread')
      const isRead = waits.every(({ why }) => !why), stray = strayed(env, covered, kept.front, kept.ask, isRead)
      if (stray) throw stray
      if (unread.length) {
        if (kept.again && Date.now() < Date.parse(kept.again)) return
        if (kept.asked) throw new NotCovered('unread', 'not-sufficient', 'It could not be read.')
        kept.asked = true
        await readAll(unread.map(({ id }) => id), kept.host)
        if (!isMine()) return
        continue
      }
      // Whoever is at it writes when it ends.
      if (!isRead) return
      goesOn = true
      endKept(env, item, kept)
      const { seen: _seen, later: _later, press: _press, ...ask } = kept.ask
      const { notStarted } = await agreeByPerson(kept.author, env, item, { ...ask, decided: true, ...(kept.ask.said ? {} : { seen: covered.view.version }) }, kept.host)
      kept.moved()
      if (notStarted) tellAgent(env, item, kept, what => `They said yes to ${what}. It is saved, but its building could not start: ${notStarted.reason} Tell them.`)
      return
    }
  } catch (error) {
    // Taken back while it was being read; or closing cut the reading, and it stays written down for when Specrails opens again.
    if (!goesOn && (!isMine() || isAppClosing())) return
    if (!goesOn && waitsMore(kept, error)) { kept.moved(); return }
    endKept(env, item, kept)
    try {
      // It may be gone, or agreed to already: then there is nothing left to give a yes to.
      const { view, intents } = coveredBy(env, item)
      if (view && intents.every(onBoard(env))) noteLapsed(env, { item, had: kept.front.had, lapsed: { then: kept.then, at: env.now?.() ?? new Date().toISOString(), ...whyLapsed(error) } })
    } catch (failed) { console.warn('[harness] a yes that no longer holds is about something that is not there:', failed instanceof Error ? failed.message : failed) }
    kept.moved()
    try { tellAgent(env, item, kept, (what, records) => `They said yes to ${what}, and it is not agreed: ${whyNotAgreed(records, error)}.`) } catch (failed) { console.error('[harness] the agent could not be told that a yes no longer holds:', failed) }
  } finally { kept.busy = false }
}
/** For whoever shows it. What fails while it is read is no refusal of what they asked for. */
function whyLapsed(error: unknown): Omit<LapsedYes, 'then' | 'at'> {
  return error instanceof NotCovered ? { why: error.why } : error instanceof SpecRecordError ? { why: 'refused', ...whyOf(error) } : { why: 'unread' }
}

/** What reads it is not there now, and it will be: their yes stays given, and it is read again then. */
function waitsMore(kept: Kept, error: unknown): boolean {
  const [, why] = whyUnread(error)
  // A service that fails may have been at work each time, and that is paid.
  if (!why || (why === 'provider' && kept.tries >= READ_AGAIN_MS.length)) return false
  kept.why = why
  kept.again = new Date(Date.now() + READ_AGAIN_MS[Math.min(kept.tries, READ_AGAIN_MS.length - 1)]!).toISOString()
  kept.tries += 1
  kept.asked = false
  return true
}

/** They said it in the conversation, and may not have the card in front: its agent tells them what came of it. */
function tellAgent(env: BuildEnv, item: Buildable, { ask, host }: Kept, text: (what: string, records: readonly SpecRecord[]) => string): void {
  if (!ask.said) return
  const { records, chain } = coveredBy(env, item), mission = chain ? chain.conversationId : records[0]?.conversationId
  if (mission) host.tell(mission, text(chain ? `the plan "${chain.name}"` : `Spec ${records[0].id}`, records), `agree-kept:${chain ? chain.id : records[0].id}:${ask.said.messageId}`)
}
function whyNotAgreed(records: readonly SpecRecord[], error: unknown): string {
  const theirs = records.filter(record => record.state === 'intent').flatMap(record => unanswered(record).map(({ question }) => `"${question}"`))
  if (theirs.length) return `the reading left something only they can answer: ${theirs.join(', ')}. Ask them`
  if (error instanceof SpecRecordError && error.code === 'changed-since') return 'it changed after they said it. Tell them what is different, and ask them again'
  return `it could not be read (${error instanceof Error ? error.message : String(error)}). Their yes is not kept. Tell them: it is read again when they say yes again, here or on its card`
}
