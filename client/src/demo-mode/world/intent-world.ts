/**
 * What happens to an Intent of the demo: it is read when its agent presents it and again when the person changes it by
 * hand, they agree to it in one gesture, also while it is being read, and they can take that back while nothing is built.
 *
 * What each of these does to it is the real domain (`intent-card.ts`); when they happen is told here as the server tells
 * it (`intent-reading.ts` and what agrees and undoes in `server/modules/harness/runtime/`).
 */
import { agree, asAgreed, beginReading, closeReading, goesWithYes, intentView, isUntouched, lacking, noteReading, unanswered, undoGesture, type IntentView } from '../../../../server/modules/specs/domain/intent-card'
import { openMarks, SpecRecordError, type AgreedNext, type SpecRecord } from '../../../../server/modules/specs/domain/spec-record'
import { buildWorld, RAIL_CAPACITY } from './build-world'
import { chainWorld } from './chain-world'
import { historyWorld } from './history-world'
import { missionWorld } from './mission-world'
import { DemoRefusal } from './refusal'
import type { Scene } from './scene'
import { demoHash, keptYes, readBy, specWorld, unread } from './spec-world'

const READING_MS = 2_400, SETTLING_MS = 1_800
/** What they change by hand is read once they have been quiet this long. */
const QUIET_MS = 3_000
let pace = 1
/** Raised by a reset: what an earlier scene was reading stops. */
let generation = 0
let scene: Pick<Scene, 'reader' | 'settles'> = { reader: () => [] }
const readings = new Map<number, Promise<void>>()
const changed = new Map<number, number>()
/** The mission each Spec was defined in: its building may have one of its own. */
const origins = new Map<number, string | undefined>()

const intentOf = (id: number): SpecRecord | undefined => { const record = specWorld.get(id); return record?.state === 'intent' ? record : undefined }

async function look(id: number): Promise<void> {
  const mine = generation, before = intentOf(id)
  if (!before || !unread(before) || lacking(before).length) return
  /** False: it was agreed to or given up meanwhile, or the scene is another one. */
  const after = async (ms: number): Promise<boolean> => { await new Promise(resolve => { window.setTimeout(resolve, pace * ms) }); return mine === generation && !!intentOf(id) }
  specWorld.change(id, (record, now) => beginReading(record, 1, now))
  if (!await after(READING_MS)) return
  const { settles, reader } = scene, read = specWorld.change(id, (record, now) => readBy(record, reader(record), now))
  if (settles && openMarks(read).length) {
    specWorld.change(id, (record, now) => noteReading(record, 'settling', now))
    if (!await after(SETTLING_MS)) return
    specWorld.change(id, settles)
  }
  specWorld.change(id, (record, now) => closeReading(record, demoHash, now))
}

/** What stops a yes to these, whatever they decide of its building. */
function refuseUnready(records: readonly SpecRecord[]): void {
  const lacks = records.flatMap(record => lacking(record)), questions = records.flatMap(record => unanswered(record).map(({ question }) => question))
  if (lacks.length) throw new SpecRecordError('not-sufficient', 'The Intent is not complete.', lacks)
  if (questions.length) throw new SpecRecordError('not-sufficient', 'Something is theirs to answer first.', questions)
}

export interface AgreeAsk { then: AgreedNext; seen: unknown; /** They were shown what had to be decided first. */ decided: boolean }
type Agreed = { spec: number } | { chain: string }
const keyOf = (what: Agreed): number | string => 'spec' in what ? what.spec : what.chain
/** `then`: built here with them, a plan starts with its first Spec, and a later one that still asks them something waits for its turn. */
function intentsOf(what: Agreed, then?: AgreedNext): SpecRecord[] {
  const intents = ('spec' in what ? [what.spec] : chainWorld.intentsOf(what.chain)).flatMap(id => intentOf(id) ?? []), first = 'chain' in what && then === 'live' ? chainWorld.view(what.chain).current : undefined
  return first === undefined ? intents : intents.filter(record => record.id === first || !(unanswered(record).length || lacking(record).length))
}
function viewOf(what: Agreed): IntentView | undefined {
  const [intent] = intentsOf(what)
  return 'chain' in what ? chainWorld.view(what.chain).intent : intent && intentView(intent, demoHash)
}
/** What a yes to it is to. Refused when it is not the one they have in front, or something of it is missing. */
function inFront(what: Agreed, then: AgreedNext, seen: unknown): { intents: SpecRecord[]; view: IntentView } {
  const intents = intentsOf(what, then), view = viewOf(what)
  if (!view) throw new SpecRecordError('not-an-intent', 'It was already agreed to and saved.')
  if (intents.some(({ autoCheck }) => autoCheck?.state === 'running')) throw new SpecRecordError('auto-checking', 'Auto Check is reading it. Wait for it to end, or stop it first.')
  if (seen !== view.version) throw new SpecRecordError('changed-since', 'It changed after they saw it. They have to look at it again.')
  refuseUnready(intents)
  return { intents, view }
}
/** What has to be decided before it is built alone. */
function undecided(then: AgreedNext): { place: { running: number; most: number } } | undefined {
  const running = buildWorld.working()
  return then === 'alone' && running >= RAIL_CAPACITY ? { place: { running, most: RAIL_CAPACITY } } : undefined
}
const isWaiting = (record: SpecRecord): boolean => readings.has(record.id) || unread(record)
const marksOf = (what: Agreed, then: AgreedNext): string[] => intentsOf(what, then).flatMap(record => openMarks(record).map(mark => `${record.id}:${mark.id}`))
const tellKept = (what: Agreed): void => { if ('spec' in what) specWorld.touch(what.spec); else chainWorld.touch(what.chain) }

export const intentWorld = {
  reset(next: Pick<Scene, 'reader' | 'settles'>, options: { pace?: number } = {}): void {
    generation++
    scene = next
    pace = options.pace ?? 1
    for (const timer of changed.values()) window.clearTimeout(timer)
    readings.clear(); changed.clear(); origins.clear()
  },
  /** Reads what nobody has read of it and settles what comes up. Whoever asks meanwhile waits for the same reading. */
  read(id: number): Promise<void> {
    const mine = readings.get(id) ?? look(id).finally(() => { if (readings.get(id) === mine) readings.delete(id) })
    readings.set(id, mine)
    return mine
  },
  /** The person changed it by hand. One that nobody has read yet waits for them to ask. */
  byHand(record: SpecRecord): SpecRecord {
    window.clearTimeout(changed.get(record.id))
    if (record.readerSeen && unread(record)) changed.set(record.id, window.setTimeout(() => { void intentWorld.read(record.id) }, pace * QUIET_MS))
    return record
  },
  /** What their yes would take with it, for whoever asks them first: the door of a phone or of another agent. Nothing is done. */
  foresee(what: Agreed, then: AgreedNext, seen?: string) {
    const { intents, view } = inFront(what, then, seen ?? viewOf(what)?.version), needs = undecided(then), goes = intents.map(record => ({ id: record.id, ...goesWithYes(record) }))
    const asks = intentsOf(what).filter(({ id }) => !intents.some(record => record.id === id)).flatMap(record => unanswered(record).map(({ question }) => ({ spec: record.id, question })))
    return {
      version: view.version,
      specs: intents.map(record => ({
        id: record.id, title: record.title, outcome: record.outcome,
        criteria: asAgreed(record).criteria.map(({ id, text, shown }) => ({ id, text, shown, ...(record.criteria.some(own => own.text === text) ? {} : { recommended: true }) })),
        decisions: record.decisions.filter(({ defining }) => defining).map(({ id, text, turned }) => ({ id, text, turned })),
      })),
      took: goes.flatMap(({ id, took }) => took.map(answer => ({ spec: id, ...answer }))), careful: [...new Set(goes.flatMap(({ careful }) => careful))], setAside: goes.flatMap(({ setAside }) => setAside),
      ...(asks.length ? { asks } : {}), ...(needs ? { needs } : {}), ...(intents.some(isWaiting) ? { unread: true } : {}),
    }
  },
  /**
   * The person's one gesture over an Intent, or over all those of a plan: accepted and saved as they had them in front.
   * Nothing is written until all of it can be. When some of it has not been read their yes is `kept`, and goes on by
   * itself once it is. `goOn`: what comes of it when it is saved.
   */
  agree<T>(what: Agreed, { then, seen, decided }: AgreeAsk, goOn: (agreed: SpecRecord[]) => T): T | { kept: { then: AgreedNext } } {
    const { intents, view } = inFront(what, then, seen), needs = undecided(then)
    if (needs && !decided) throw new DemoRefusal('to-decide', 'Something has to be decided first, and nothing was done.', 409, { needs })
    const save = (): T => goOn(historyWorld.asPerson(() => intentsOf(what, then).map(({ id, conversationId }) => {
      origins.set(id, conversationId)
      return specWorld.change(id, (record, now) => agree(record, { then, via: 'app' }, now))
    })))
    if (!intents.some(isWaiting)) return save()
    const kept = { then }, marks = marksOf(what, then)
    keptYes.set(keyOf(what), kept)
    tellKept(what)
    void Promise.all(intents.map(({ id }) => intentWorld.read(id))).then(() => {
      if (keptYes.get(keyOf(what)) !== kept) return
      keptYes.delete(keyOf(what))
      // What they had in front, all of it read, and nothing that came up for them: anything else waits for another yes.
      const now = intentsOf(what, then), holds = viewOf(what)?.words === view.words && !marksOf(what, then).some(mark => !marks.includes(mark))
      if (holds && !now.some(record => unread(record) || lacking(record).length || unanswered(record).length)) save()
      tellKept(what)
    })
    return { kept }
  },
  /** They think better of a yes that still waits. */
  drop(what: Agreed): void { if (keptYes.delete(keyOf(what))) tellKept(what) },
  /** They start one that is saved. Taken back, it is in the mission it was in. */
  starts(id: number): void {
    const record = specWorld.get(id)
    if (record?.state === 'saved') origins.set(id, record.conversationId)
  },
  /** Their last gesture can be taken back: nothing of it is built yet. The Specs of a chain are taken back with it, not one by one. */
  undoable: (record: SpecRecord): boolean => isUntouched(record) && origins.has(record.id) && !chainWorld.shared(record.id) && (record.state === 'saved' ? !!record.agreed : buildWorld.untouched(record.id)),
  undo(id: number): void {
    const before = specWorld.get(id)!, origin = origins.get(id), builder = before.state === 'building' ? before.conversationId : undefined
    if (before.state === 'intent') return
    if (!intentWorld.undoable(before)) throw new SpecRecordError('being-built', 'Something was already done for this Spec: stop it, amend it or discard it.')
    specWorld.change(id, (record, now) => { const { conversationId: _conversationId, ...back } = undoGesture(record, now); return { ...back, ...(origin ? { conversationId: origin } : {}) } })
    if (!builder) return
    buildWorld.forgetStart(id)
    if (builder !== origin) missionWorld.putAway(builder)
  },
}
