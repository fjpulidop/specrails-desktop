/**
 * The person agrees to an Intent, or to the whole plan a mission split its work into, in one gesture: it is accepted and
 * saved and, when they say so, its building starts.
 *
 * Everything is checked before anything is written, and what nobody has read is read first. A yes given while it is
 * being read is kept here and goes on by itself when the reading ends, unless it says something else by then than what
 * they had in front, or something of it is theirs to answer. What is kept is lost when Specrails closes.
 */
import { agree, asAgreed, closeReading, goesWithYes, intentView, lacking, noteNotStarted, unanswered, type IntentView } from '../../specs/domain/intent-card'
import type { SpecChain } from '../../specs/domain/spec-chain'
import { SPECRAILS, type ChangeAuthor } from '../../specs/domain/spec-history'
import { refuseElsewhere, type Buildable } from '../../specs/domain/spec-ownership'
import { SpecRecordError, openMarks, refuse, repositoriesToName, type AgreedNext, type AgreedVia, type Said, type SpecMode, type SpecRecord } from '../../specs/domain/spec-record'
import { buildOfConversation, changeSpec, loadSpec, refuseRenumbered, specHash, watchSpec, type SpecChange } from '../../specs/runtime/spec-records'
import { refuseDuringAutoCheck } from './auto-check-service'
import type { BuildEnv } from './build-service'
import { chainRecords, chainStartRefusal, loadChain, planIntent } from './chain-service'
import { intentUnread } from './intent-service'
import { shownIntent } from './intent-shown'
import { agreementKey, dropKept, endKept, isKept, keepAgreement, type KeptAgreement } from './kept-agreements'
import type { CommandToAccept } from './launch-commands'
import { planAutoCheckOf } from './plan-auto-check-runs'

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
  /** They were shown what had to be decided. */
  decided?: boolean
  /** Who builds it alone, when they chose. */
  engine?: unknown
  /** While it is being read, it answers at once and goes on later. Otherwise the call waits for the reading. */
  later?: boolean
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
  notStarted?: { mode: SpecMode; reason: string }
  /** Not agreed yet: it is as soon as it is read. */
  kept?: { then: AgreedNext }
  /** What went with their yes. */
  took: Array<{ spec: number; question: string; answer: string }>
  careful: string[]
  setAside: string[]
}

const changedSince = (): SpecRecordError => new SpecRecordError('changed-since', 'It changed after they saw it. They have to look at it again.')

// ── One act at a time ───────────────────────────────────────────────────────────────────────

const acts = new Map<string, Promise<unknown>>()
/** The person's acts on a Spec, or on a chain, go one after another: the second one finds what the first left. */
export async function oneAct<T>(env: BuildEnv, item: Buildable, act: () => Promise<T>): Promise<T> {
  const key = agreementKey(env, item), before = acts.get(key) ?? Promise.resolve(), mine = before.then(act, act)
  acts.set(key, mine)
  try { return await mine } finally { if (acts.get(key) === mine) acts.delete(key) }
}

// ── What it is given to ─────────────────────────────────────────────────────────────────────

interface Covered { chain?: SpecChain; records: SpecRecord[]; /** Still to be agreed to. */ intents: SpecRecord[]; /** Of those, as one card. */ view?: IntentView }
function coveredBy(env: BuildEnv, item: Buildable): Covered {
  const chain = 'chain' in item ? loadChain(env, item.chain) : undefined
  const records = chain ? chainRecords(env, chain).map(({ record }) => record) : [loadSpec(env, (item as { spec: number }).spec).record]
  const intents = records.filter(record => record.state === 'intent').map(record => shownIntent(env, record))
  const view = chain ? planIntent(env, records) : intents[0] && viewOf(env, intents[0])
  return { ...(chain ? { chain } : {}), records, intents, ...(view ? { view } : {}) }
}
const viewOf = (env: BuildEnv, record: SpecRecord): IntentView => intentView(record, specHash, env.repositories?.())
/** Between an Intent and a yes: the reader, or its agent, is still at it (`reading`), or nobody has read all of it (`unread`). */
function waitsFor(record: SpecRecord, ask: AgreeAsk): 'reading' | 'unread' | null {
  const state = record.reading?.state
  // Said in words, by the agent that has the marks: what they ask for goes before its polishing.
  if (state === 'reading' || (state === 'settling' && !(ask.said && !intentUnread(record)))) return 'reading'
  return intentUnread(record) || state === 'failed' ? 'unread' : null
}
/** What they had in front when they said it. No card shows what is marked while it is being read. */
interface Front { words: string; marks: ReadonlySet<string>; worded: ReadonlyMap<number, string | undefined> }
const markKeys = ({ intents }: Covered): string[] => intents.flatMap(record => openMarks(record).map(mark => `${record.id}:${mark.id}`))
const frontOf = (covered: Covered, isBeingRead: boolean): Front => ({ words: covered.view!.words, marks: new Set(isBeingRead ? [] : markKeys(covered)), worded: new Map(covered.intents.map(record => [record.id, record.wordedAt])) })

/** Why a yes given before does not cover how it stands now. Null: it does. What is marked counts once it is read: until then its agent may still settle it. */
function strayed(covered: Covered, front: Front, ask: AgreeAsk, isRead: boolean): SpecRecordError | null {
  if (ask.said) return covered.intents.some(record => record.wordedAt !== front.worded.get(record.id)) ? changedSince() : null
  if (covered.view!.words !== front.words) return changedSince()
  const left = !isRead ? [] : covered.intents.flatMap(record => openMarks(record).filter(mark => !front.marks.has(`${record.id}:${mark.id}`)).map(mark => `${mark.id}: ${mark.text}`))
  return left.length ? new SpecRecordError('not-sufficient', 'The reader marked something they have not seen. Agreeing again agrees to it as it is.', left) : null
}
/** What a yes cannot give: what is missing of it, and what is theirs to answer. */
function refuseUnready({ intents, chain }: Covered, repositories: ReturnType<NonNullable<BuildEnv['repositories']>> | undefined, inWords: boolean): void {
  const lines = (of: (record: SpecRecord) => string[]): string[] => intents.flatMap(record => of(record).map(line => chain ? `#${record.id}: ${line}` : line))
  const lacks = lines(record => lacking(record, inWords ? repositories : undefined))
  if (lacks.length) refuse('not-sufficient', 'The Intent is not complete.', lacks)
  if (repositoriesToName(repositories) && intents.some(record => !record.repositoryIds?.length)) throw new ToDecideError({ repositories: repositories!.map(({ id, name }) => ({ id, name })) })
  const questions = lines(record => unanswered(record).map(item => item.question))
  if (questions.length) refuse('not-sufficient', 'Something is theirs to answer first.', questions)
}
/** What starting it would run into, whatever they decide. */
function refuseStart(env: BuildEnv, item: Buildable, { records, chain }: Covered, then: SpecMode): void {
  if (env.repositories && !env.repositories().length) refuse('no-repository', 'This project has no Git repository, so nothing can be built in it. It can only be saved.')
  if (chain) {
    if (then === 'live') refuse('missing-field', 'A plan is built alone, one Spec after another, or only saved.')
    return
  }
  const id = (item as { spec: number }).spec, inChain = chainStartRefusal(env, id)
  if (inChain) refuse('in-chain', inChain)
  const mission = records[0].conversationId, other = then === 'live' && mission ? buildOfConversation(env, mission) : undefined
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
  if (ask.then !== 'save') refuseStart(env, item, covered, ask.then)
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
  /** What has to be decided first. */
  needs?: AgreeNeeds
  /** Not all of it has been read: that comes first, and it goes on by itself if nothing is left for them. */
  unread?: true
}
/** For whoever asks the person: nothing is written, and what could not be agreed to is refused as it would be then. */
export function foreseeAgreement(env: BuildEnv, item: Buildable, ask: Pick<AgreeAsk, 'then' | 'seen'>, host: Deciding): AgreeForeseen {
  const covered = coveredBy(env, item), { intents, view } = covered
  if (!view) refuse('not-an-intent', 'It was already agreed to and saved.')
  refuseNow(env, item, ask, covered)
  const needs = undecided(item, ask, host)
  return {
    version: view.version, ...goesWith(intents),
    specs: intents.map(record => ({ id: record.id, title: record.title, outcome: record.outcome, criteria: asAgreed(record).criteria.map(({ id, text, shown }) => ({
      ...(id ? { id } : {}), text, ...(shown ? { shown } : {}), ...(record.criteria.some(own => own.text === text) ? {} : { recommended: true as const }),
    })), decisions: record.decisions.filter(({ defining }) => defining).map(({ id, text, turned }) => ({ id, text, ...(turned ? { turned: true as const } : {}) })) })),
    ...(needs ? { needs } : {}), ...(intents.some(record => waitsFor(record, { ...ask, via: 'app' })) ? { unread: true as const } : {}),
  }
}
function goesWith(intents: readonly SpecRecord[]): Pick<AgreeOutcome, 'took' | 'careful' | 'setAside'> {
  const goes = intents.map(record => ({ id: record.id, ...goesWithYes(record) }))
  return { took: goes.flatMap(({ id, took }) => took.map(answer => ({ spec: id, ...answer }))), careful: [...new Set(goes.flatMap(({ careful }) => careful))], setAside: goes.flatMap(({ setAside }) => setAside) }
}

// ── Agreeing ────────────────────────────────────────────────────────────────────────────────

/** The version that was agreed to last: the same call twice is answered with how it stands, not refused. */
const agreedTo = new Map<string, { seen?: string; at: string }>()

export function agreeByPerson(author: ChangeAuthor, env: BuildEnv, item: Buildable, ask: AgreeAsk, host: AgreeHost): Promise<AgreeOutcome> {
  return oneAct(env, item, () => settle(author, env, item, ask, host))
}

async function settle(author: ChangeAuthor, env: BuildEnv, item: Buildable, ask: AgreeAsk, host: AgreeHost): Promise<AgreeOutcome> {
  const stillIt = refuseRenumbered(env, item)
  let covered = coveredBy(env, item)
  if (!covered.view) return nothingLeft(env, item, ask, host, covered)
  if (!ask.said && !ask.seen) refuse('missing-field', 'seen is the version of the Intent they have in front.')
  refuseNow(env, item, ask, covered)
  refuseUndecided(item, ask, host)
  const waits = covered.intents.flatMap(record => { const why = waitsFor(record, ask); return why ? [{ id: record.id, why }] : [] }), isBeingRead = waits.some(({ why }) => why === 'reading'), front = frontOf(covered, isBeingRead)
  if (ask.later && waits.length && (ask.said || isBeingRead)) return keep(author, env, item, ask, host, covered, front)
  if (waits.length) {
    await readAll(waits.map(({ id }) => id), host)
    stillIt()
    covered = coveredBy(env, item)
    if (!covered.view) return nothingLeft(env, item, ask, host, covered)
    refuseUnready(covered, env.repositories?.(), !!ask.said)
    const stray = strayed(covered, front, ask, true) ?? (covered.intents.some(intentUnread) ? changedSince() : null)
    if (stray) throw stray
  }
  return save(author, env, item, ask, host, covered)
}

/** A few at a time: the steps of a plan. */
async function readAll(ids: readonly number[], host: Pick<AgreeHost, 'read'>): Promise<void> {
  const left = [...ids]
  await Promise.all(Array.from({ length: Math.min(3, left.length) }, async () => { for (let id = left.shift(); id !== undefined; id = left.shift()) await host.read(id) }))
}

/** Writes it: all of it, or nothing. */
async function save(author: ChangeAuthor, env: BuildEnv, item: Buildable, ask: AgreeAsk, host: AgreeHost, covered: Covered): Promise<AgreeOutcome> {
  const at = env.now?.() ?? new Date().toISOString(), seen = new Map(covered.intents.map(record => [record.id, viewOf(env, record).version]))
  const yes = (record: SpecRecord): SpecRecord => {
    const read = ask.said && record.reading?.state === 'settling' ? closeReading(record, specHash, at) : record, left = unanswered(read)
    if (left.length) refuse('not-sufficient', 'Something is theirs to answer first.', left.map(({ question }) => question))
    return agree(read, { then: ask.then, via: ask.via, ...(ask.said ? { said: ask.said } : {}) }, at, env.repositories?.())
  }
  covered.intents.forEach(yes)
  const goes = goesWith(covered.intents)
  const changes = covered.intents.map(({ id }) => changeSpec(author, { ...env, now: () => at }, id, record => {
    const shown = shownIntent(env, record)
    if (shown.state !== 'intent' || viewOf(env, shown).version !== seen.get(id)) throw changedSince()
    return yes(shown)
  }, card => { const { conversationId } = covered.intents.find(record => record.id === id)!; if (conversationId) card.origin_conversation_id = conversationId }))
  agreedTo.set(agreementKey(env, item), { at, ...(ask.seen ? { seen: ask.seen } : {}) })
  for (const change of changes) host.changed(change)
  const outcome: AgreeOutcome = { records: changes.map(({ record }) => record), ...(covered.chain ? { chain: covered.chain } : {}), ...goes }
  return ask.then === 'save' ? outcome : { ...outcome, ...await begin(env, item, ask, host, outcome.records) }
}

/** Starts what is saved. It stays saved when it cannot start, and says why. */
async function begin(env: BuildEnv, item: Buildable, ask: AgreeAsk, host: AgreeHost, records: readonly SpecRecord[]): Promise<Partial<AgreeOutcome>> {
  const mode = ask.then as SpecMode, place = mode === 'alone' ? host.place() : undefined, waits = !!place && (place.running >= place.most || !!host.limit())
  try {
    const { record, chain } = await host.start(item, mode, ask.engine)
    return { started: { mode, ...(record?.conversationId ? { conversationId: record.conversationId } : {}) }, ...(record ? { records: [record] } : {}), ...(chain ? { chain } : {}), ...(waits ? { queued: true as const } : {}) }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error), first = records.find(({ state }) => state === 'saved')
    if (first) {
      try { host.changed(changeSpec(SPECRAILS, env, first.id, (record, at) => noteNotStarted(record, mode, reason, at))) } catch (failed) { console.error(`[harness] why spec ${first.id} did not start could not be written:`, failed) }
    }
    return { notStarted: { mode, reason }, records: records.map(record => record.id === first?.id ? loadSpec(env, record.id).record : record) }
  }
}

/** Nothing of it is an Intent any more: the same call again, a yes that came after it was saved, or something else. */
async function nothingLeft(env: BuildEnv, item: Buildable, ask: AgreeAsk, host: AgreeHost, { records, chain }: Covered): Promise<AgreeOutcome> {
  const agreed = records.find(record => record.agreed)?.agreed, last = agreedTo.get(agreementKey(env, item)), none = { took: [], careful: [], setAside: [] }
  const waits = chain ? chain.state === 'draft' : records[0].state === 'saved'
  const again = !!agreed && (ask.said ? agreed.said?.messageId === ask.said.messageId : !!ask.seen && last?.seen === ask.seen && last.at === agreed.at)
  // In words, starting what is saved has no other gesture; and of two presses at once, the one that only saves it may come first.
  if (ask.then !== 'save' && waits && (ask.said || (again && agreed.then === 'save'))) {
    refuseStart(env, item, { records, intents: [], ...(chain ? { chain } : {}) }, ask.then)
    refuseUndecided(item, ask, host)
    return { records, ...(chain ? { chain } : {}), ...none, ...await begin(env, item, ask, host, records) }
  }
  if (!again) refuse('not-an-intent', 'It was already agreed to and saved.')
  const built = chain ? undefined : records[0], notStarted = built?.notStarted
  const started = chain ? chain.state !== 'draft' && ask.then !== 'save' ? { mode: 'alone' as const } : undefined : built!.state === 'building' ? { mode: built!.mode ?? 'live', ...(built!.conversationId ? { conversationId: built!.conversationId } : {}) } : undefined
  return { records, ...(chain ? { chain } : {}), ...none, ...(started ? { started } : {}), ...(notStarted ? { notStarted: { mode: notStarted.mode, reason: notStarted.reason } } : {}) }
}

// ── A yes that waits for the reading ────────────────────────────────────────────────────────

interface Kept extends KeptAgreement { author: ChangeAuthor; ask: AgreeAsk; host: AgreeHost; front: Front; /** It is being looked at right now. */ busy: boolean; /** It was put in front of the reader for it. */ asked: boolean }
/** In case whoever read it ended without a word. */
const LOOK_AGAIN_MS = 5_000

function keep(author: ChangeAuthor, env: BuildEnv, item: Buildable, ask: AgreeAsk, host: AgreeHost, covered: Covered, front: Front): AgreeOutcome {
  const look = (): void => { void goOn(env, item, kept) }
  const watched = covered.intents.map(({ id }) => watchSpec(env, id, look)), timer = setInterval(look, LOOK_AGAIN_MS)
  timer.unref()
  // Its card can be deleted meanwhile, or its plan taken apart: then nobody shows it.
  const moved = (): void => { try { host.moved(item) } catch (error) { console.warn('[harness] a yes that was waiting has nothing to be shown on:', error instanceof Error ? error.message : error) } }
  const kept: Kept = { then: ask.then, stop: () => { clearInterval(timer); for (const stop of watched) stop() }, moved, author, ask, host, front, busy: false, asked: false }
  keepAgreement(env, item, kept)
  setImmediate(look)
  moved()
  return { records: covered.intents, ...(covered.chain ? { chain: covered.chain } : {}), kept: { then: ask.then }, ...goesWith(covered.intents), setAside: [] }
}

/** Looks whether what a yes waited for has ended: it goes on, waits some more, or no longer holds. */
async function goOn(env: BuildEnv, item: Buildable, kept: Kept): Promise<void> {
  const isMine = (): boolean => isKept(env, item, kept)
  if (kept.busy || !isMine()) return
  kept.busy = true
  let goesOn = false
  try {
    for (;;) {
      const covered = coveredBy(env, item)
      if (!covered.view) { dropKept(env, item); return }
      refuseUnready(covered, env.repositories?.(), !!kept.ask.said)
      const waits = covered.intents.map(record => ({ id: record.id, why: waitsFor(record, kept.ask) })), unread = waits.filter(({ why }) => why === 'unread')
      const isRead = waits.every(({ why }) => !why), stray = strayed(covered, kept.front, kept.ask, isRead)
      if (stray) throw stray
      if (unread.length) {
        if (kept.asked) throw new SpecRecordError('not-sufficient', 'It could not be read.')
        kept.asked = true
        await readAll(unread.map(({ id }) => id), kept.host)
        if (!isMine()) return
        continue
      }
      // Whoever is at it writes when it ends.
      if (!isRead) return
      goesOn = true
      endKept(env, item, kept)
      const { seen: _seen, ...ask } = kept.ask
      await agreeByPerson(kept.author, env, item, { ...ask, later: false, decided: true, ...(kept.ask.said ? {} : { seen: covered.view.version }) }, kept.host)
      kept.moved()
      return
    }
  } catch (error) {
    // Taken back while it was being read.
    if (!goesOn && !isMine()) return
    endKept(env, item, kept)
    kept.moved()
    try { tellAgent(env, item, kept, error) } catch (failed) { console.error('[harness] the agent could not be told that a yes no longer holds:', failed) }
  } finally { kept.busy = false }
}

/** They said it in the conversation, and may not have the card in front: its agent tells them why it was not agreed. */
function tellAgent(env: BuildEnv, item: Buildable, { ask, host }: Kept, error: unknown): void {
  if (!ask.said) return
  const { records, chain } = coveredBy(env, item), mission = chain ? chain.conversationId : records[0]?.conversationId
  if (!mission) return
  const what = chain ? `the plan "${chain.name}"` : `Spec ${records[0].id}`, code = error instanceof SpecRecordError ? error.code : ''
  const theirs = records.filter(record => record.state === 'intent').flatMap(record => unanswered(record).map(({ question }) => `"${question}"`))
  const why = theirs.length ? `the reading left something only they can answer: ${theirs.join(', ')}. Ask them`
    : code === 'changed-since' ? 'it changed after they said it. Tell them what is different, and ask them again'
      : `it could not be read (${error instanceof Error ? error.message : String(error)}). Their yes is not kept. Tell them: it is read again when they say yes again, here or on its card`
  host.tell(mission, `They said yes to ${what}, and it is not agreed: ${why}.`, `agree-kept:${chain ? chain.id : records[0].id}:${ask.said.messageId}`)
}
