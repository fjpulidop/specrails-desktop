/**
 * The three-way merge of documents. `base` is what both sides last had in common, `mine` what this
 * computer has and `theirs` what is already published. What only one side did is taken; what both did
 * to the same place keeps one of them and is told as a conflict, so nothing disappears in silence.
 *
 * A `Rule` says how one place of a document is merged. The rules of each kind of document are made
 * of a few general ones: a value, the fields of an object, the elements of a list, the members of a set.
 */
import { questionsAsKept } from '../../specs/domain/intent-card'
import { boardStatus, type CriterionKind, type SpecQuestion, type SpecState } from '../../specs/domain/spec-record'
import type { DocumentKind, Json, JsonObject, LocalName, MergeConflict, MergeResult } from './contract'

type Value = Json | undefined
type Side = 'mine' | 'theirs'
/** The same place in the three documents. */
interface Place { base: Value; mine: Value; theirs: Value }
interface Walk {
  conflicts: MergeConflict[]
  /** This side stands whole here: what the other one changed is told, not taken. */
  wins?: Side
  /** What is merged here is nobody's decision: it never becomes a conflict. */
  silent?: boolean
}
type Rule = (walk: Walk, path: string[], place: Place) => Value

const isObject = (value: Value): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value)
const own = (value: Value, key: string): Value => isObject(value) && Object.hasOwn(value, key) ? value[key] : undefined
const listOf = (value: Value): Json[] => Array.isArray(value) ? value : []
const each = (place: Place, read: (value: Value) => Value): Place => ({ base: read(place.base), mine: read(place.mine), theirs: read(place.theirs) })
const inside = (place: Place, key: string): Place => each(place, value => own(value, key))
const objectOf = (entries: Array<[string, Value]>): JsonObject => Object.fromEntries(entries.filter(([, value]) => value !== undefined)) as JsonObject
const pick = (value: Value, keys: readonly string[]): JsonObject => objectOf(keys.map(key => [key, own(value, key)]))
const omit = (value: Value, keys: readonly string[]): Value => isObject(value) ? objectOf(Object.entries(value).filter(([key]) => !keys.includes(key))) : value

/** The order of the keys does not matter, and a key that holds `undefined` is one that is not there. */
export function sameContent(a: Json | undefined, b: Json | undefined): boolean {
  if (a === b) return true
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, index) => sameContent(item, b[index]))
  if (!isObject(a) || !isObject(b)) return false
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].every(key => sameContent(own(a, key), own(b, key)))
}

/** When something was done. Any other date (a deadline) is what somebody decided, and collides like the rest. */
const isMoment = (key: string, value: Value): boolean => /^(?:at|(?:created|updated|saved|dismissed|decided|registered|passed|delivered|started|ended|launched|done|full|applied)(?:At|_at))$/.test(key) && typeof value === 'string' && /^\d{4}-\d\d-\d\dT/.test(value)
/** What was done, without when: two people who did the same thing at different times agree. */
export function timeless(value: Value): Value {
  if (Array.isArray(value)) return value.map(item => timeless(item) as Json)
  return isObject(value) ? objectOf(Object.entries(value).filter(([key, item]) => !isMoment(key, item)).map(([key, item]) => [key, timeless(item)])) : value
}

// ── General rules ──────────────────────────────────────────────────────────────────────────

const report = (walk: Walk, path: string[], kept: Side, place: Place): void => { if (!walk.silent) walk.conflicts.push({ path, kept, ...place }) }
const otherSide = (side: Side): Side => side === 'mine' ? 'theirs' : 'mine'

/** One thing, taken whole. Against a deletion, what was changed stays; otherwise what is already published does. */
const value: Rule = (walk, path, place) => {
  const { base, mine, theirs } = place
  if (sameContent(mine, theirs)) return theirs
  const kept = walk.wins ?? (sameContent(base, mine) ? 'theirs' : sameContent(base, theirs) || theirs === undefined ? 'mine' : 'theirs')
  if (!sameContent(base, place[otherSide(kept)])) report(walk, path, kept, place)
  return place[kept]
}

/** Only one side changed it, or both did the same: there is nothing to merge inside. */
const unlessOneSided = (rule: Rule): Rule => (walk, path, place) => {
  const { base, mine, theirs } = place
  if (sameContent(mine, theirs)) return theirs
  if (walk.wins !== 'mine' && sameContent(base, mine)) return theirs
  if (walk.wins !== 'theirs' && sameContent(base, theirs)) return mine
  return rule(walk, path, place)
}
const quiet = (rule: Rule): Rule => (walk, path, place) => rule({ ...walk, silent: true }, path, place)
const stands = (side: Side, rule: Rule): Rule => (walk, path, place) => { rule({ ...walk, wins: side }, path, place); return place[side] }

const original: Rule = (_walk, _path, { base, mine, theirs }) => base ?? theirs ?? mine
const latest: Rule = (_walk, _path, { mine, theirs }) => typeof mine === 'string' && (typeof theirs !== 'string' || mine > theirs) ? mine : theirs
const moment: Rule = unlessOneSided(latest)
const larger: Rule = unlessOneSided((_walk, _path, { mine, theirs }) => typeof mine === 'number' && (typeof theirs !== 'number' || mine > theirs) ? mine : theirs)

// `eachField` and `eachElement` look inside whoever changed it, for the rules that depend on something else than this place.
const eachField = (rules: Record<string, Rule>): Rule => (walk, path, place) => {
  if (!isObject(place.mine) || !isObject(place.theirs)) return value(walk, path, place)
  return objectOf([...new Set([...Object.keys(place.theirs), ...Object.keys(place.mine)])].map(key => {
    const field = inside(place, key)
    const rule = Object.hasOwn(rules, key) ? rules[key]! : isMoment(key, field.mine) || isMoment(key, field.theirs) ? moment : anything
    return [key, rule(walk, [...path, key], field)]
  }))
}
const fields = (rules: Record<string, Rule>): Rule => unlessOneSided(eachField(rules))
/** Objects key by key, down to the values. A list nobody has described is a value. */
const anything: Rule = (walk, path, place) => fields({})(walk, path, place)

/** What tells one element of a list from the others, and names it in the path of a conflict. */
const IDENTITY: Record<string, readonly string[]> = {
  criteria: ['id'], decisions: ['id'], amendments: ['id'], findings: ['id'], marks: ['id'], proofs: ['criterionId'], reviews: ['round'],
  ruleChanges: ['at', 'rule'], openQuestions: ['question'], keptQuestions: ['question'], comments: ['id'], addenda: ['id'], repositories: ['id'], messages: ['id'], pictures: ['id'],
}
function byName(list: Value, listName: string): Map<string, Json> {
  const found = new Map<string, Json>()
  for (const element of listOf(list)) {
    let name = IDENTITY[listName]!.map(key => own(element, key)).join(' ').trim() || JSON.stringify(element)
    // Written twice (the same question asked again): both are there.
    while (found.has(name)) name += ' +'
    found.set(name, element)
  }
  return found
}

function sameOrder<T>(a: readonly T[], b: readonly T[]): boolean {
  const inA = new Set(a), inB = new Set(b), rest = b.filter(item => inA.has(item))
  return a.filter(item => inB.has(item)).every((item, index) => item === rest[index])
}
/** The order they had, then what theirs adds, then what mine adds. A new order of one side is kept; of both, theirs. */
function orderOf(base: string[], mine: string[], theirs: string[]): string[] {
  if (sameContent(mine, theirs)) return theirs
  const leader = sameOrder(base, theirs) && !sameOrder(base, mine) ? mine : theirs
  const known = new Set(base), led = new Set(leader), next = leader.filter(name => known.has(name)).values()
  return [...new Set([...base.map(name => led.has(name) ? next.next().value! : name), ...theirs, ...mine])]
}
const eachElement = (listName: string, rule: Rule): Rule => (walk, path, place) => {
  const base = byName(place.base, listName), mine = byName(place.mine, listName), theirs = byName(place.theirs, listName)
  return orderOf([...base.keys()], [...mine.keys()], [...theirs.keys()])
    .map(name => rule(walk, [...path, name], { base: base.get(name), mine: mine.get(name), theirs: theirs.get(name) }))
    .filter(element => element !== undefined)
}
const elements = (listName: string, rule: Rule): Rule => unlessOneSided(eachElement(listName, rule))
/** An element that says one thing (a proof, an answer): half of each side would say what nobody said. */
const whole: Rule = (walk, path, place) => {
  const agreed = !sameContent(place.base, place.mine) && !sameContent(place.base, place.theirs) && sameContent(timeless(place.mine), timeless(place.theirs))
  return agreed ? place.theirs : value(walk, path, place)
}

/** Labels, lines: what either side adds is there, what either removes is not. They can only collide where one side stands whole. */
const members: Rule = unlessOneSided((walk, path, place) => {
  const base = new Set(listOf(place.base)), mine = new Set(listOf(place.mine)), theirs = new Set(listOf(place.theirs))
  const shared = [...base].filter(item => mine.has(item) && theirs.has(item))
  const first = sameOrder(shared, [...mine]) && !sameOrder(shared, [...theirs]) ? [...theirs, ...mine] : [...mine, ...theirs]
  const merged = [...new Set(first)].filter(item => !base.has(item) || (mine.has(item) && theirs.has(item)))
  if (!walk.wins) return merged
  const winner = walk.wins === 'mine' ? mine : theirs
  if (merged.length !== winner.size || merged.some(item => !winner.has(item))) report(walk, path, walk.wins, place)
  return place[walk.wins]
})

/** What `other` added and removed, done on the order of `lead`: each addition goes before the one it had after it. */
function weave(base: Set<Json>, lead: Json[], other: Json[]): Json[] {
  const result = lead.filter(item => !base.has(item) || other.includes(item))
  for (let index = other.length - 1; index >= 0; index--) {
    const item = other[index]!
    if (base.has(item) || result.includes(item)) continue
    const next = other.slice(index + 1).find(later => result.includes(later))
    result.splice(next === undefined ? result.length : result.indexOf(next), 0, item)
  }
  return result
}
/** A list whose order is what it says: the Specs of a chain. */
const sequence: Rule = unlessOneSided((walk, path, place) => {
  const base = new Set(listOf(place.base)), mine = listOf(place.mine), theirs = listOf(place.theirs)
  const shared = [...base].filter(item => mine.includes(item) && theirs.includes(item)), moved = (side: Json[]): boolean => !sameOrder(shared, side)
  const clash = moved(mine) && moved(theirs) && !sameOrder(mine.filter(item => shared.includes(item)), theirs)
  const merged = moved(mine) && !moved(theirs) ? weave(base, mine, theirs) : weave(base, theirs, mine)
  if (clash || (walk.wins && !sameContent(merged, place[walk.wins]))) report(walk, path, walk.wins ?? 'theirs', place)
  return walk.wins ? place[walk.wins] : merged
})

/**
 * Fields that only make sense together come all from one side (`lead`, when something else already says which).
 * They are told once, at the first of `names` that this loses: two deliveries are both `delivered`. `untold`: what
 * only goes with the rest, and by itself is no disagreement.
 */
function moveTogether(names: readonly string[], walk: Walk, path: string[], place: Place, lead?: Side, untold: readonly string[] = []): JsonObject {
  const group = each(place, side => pick(side, names))
  const kept = walk.wins ?? lead ?? (!sameContent(group.base, group.mine) && sameContent(group.base, group.theirs) ? 'mine' : 'theirs')
  const lost = group[otherSide(kept)] as JsonObject
  const first = names.find(name => !untold.includes(name) && !sameContent(own(group.base, name), lost[name]) && !sameContent(timeless(pick(group[kept], [name])), timeless(pick(lost, [name]))))
  if (first) walk.conflicts.push({ path: [...path, first], kept, ...inside(place, first), together: lost })
  return group[kept] as JsonObject
}

// ── Numbers of their own (C1, D1, A1, R1, M1, comments) ────────────────────────────────────

const NUMBER = /^([CDARM]|comments\/|addenda\/)(\d+)$/
/** Everything a Spec has given a number to. A criterion an amendment asks for has its number before it exists. */
function numbered(document: Value): Map<string, Json> {
  const record = own(document, 'record'), found = new Map<string, Json>()
  for (const amendment of listOf(own(record, 'amendments'))) if (own(amendment, 'change') === 'added') found.set(String(own(amendment, 'criterionId')), amendment)
  for (const list of ['criteria', 'decisions', 'amendments', 'findings', 'marks']) for (const element of listOf(own(record, list))) found.set(String(own(element, 'id')), element)
  for (const list of ['comments', 'addenda']) for (const element of listOf(own(own(document, 'card'), list))) found.set(`${list}/${String(own(element, 'id'))}`, element)
  return new Map([...found].filter(([id]) => NUMBER.test(id)))
}
/** The highest number of each family that was ever given. `ids`: some more that are in use. */
function highest(documents: Value[], ids: string[] = []): Map<string, number> {
  const top = new Map<string, number>()
  const raise = (family: string, number: Value): void => { if (typeof number === 'number') top.set(family, Math.max(number, top.get(family) ?? 0)) }
  for (const document of documents) for (const [letter, number] of Object.entries(own(own(document, 'record'), 'counters') ?? {})) raise(letter, number)
  for (const id of [...documents.flatMap(document => [...numbered(document).keys()]), ...ids]) { const [, family, number] = NUMBER.exec(id)!; raise(family!, Number(number)) }
  return top
}
function nextOf(top: Map<string, number>, id: string): string {
  const family = NUMBER.exec(id)![1]!, number = top.get(family)! + 1
  top.set(family, number)
  return family + number
}
const countersOf = (records: Value[], ids: string[] = []): JsonObject => Object.fromEntries(highest(records.map(record => objectOf([['record', record]])), ids))

/** What each number stands for, whatever it became later. A criterion is the words it was added with, or the ones it has: two with the same ones are one, as in an Intent. */
function meanings(document: Value): Map<string, Json> {
  const asked = new Map(listOf(own(own(document, 'record'), 'amendments')).filter(amendment => own(amendment, 'change') === 'added').map(amendment => [String(own(amendment, 'criterionId')), own(amendment, 'after')]))
  return new Map([...numbered(document)].map(([id, what]) => [id, id.startsWith('C') ? [asked.get(id), own(what, 'text')].filter(text => text !== undefined) as Json[] : pick(what, ['text', 'reason', 'after', 'at', 'body', 'created_at'])]))
}
const sameMeaning = (a: Value, b: Value): boolean => Array.isArray(a) && Array.isArray(b) ? a.some(words => b.includes(words)) : sameContent(a, b)

const REFERENCES = new Set(['id', 'criterionId', 'retiredBy', 'answeredBy', 'criteria', 'ref', 'drop', 'marks', 'replaces', 'replacedBy'])
type Rename = (id: string) => string
/** The content with other ids, wherever it names them. A finding may name several, or a constraint by its text. */
function follow(content: Value, rename: Rename, key = ''): Value {
  if (typeof content === 'string') return REFERENCES.has(key) && /^(?:[CDARM]\d+[\s,]*)+$/.test(content) ? content.replace(/[CDARM]\d+/g, id => rename(id)) : content
  if (Array.isArray(content)) return content.map(item => follow(item, rename, key) as Json)
  // What the reader has seen of each criterion is kept under its id.
  return isObject(content) ? objectOf(Object.entries(content).map(([name, item]) => [key === 'criteria' ? rename(name) : name, follow(item, rename, name)])) : content
}
function renamed(document: JsonObject, names: ReadonlyMap<string, string>): JsonObject {
  const card = own(document, 'card')
  const lists = ['comments', 'addenda'].filter(list => own(card, list) !== undefined).map((list): [string, Json] => [list, listOf(own(card, list)).map(element => {
    const id = own(element, 'id'), name = names.get(`${list}/${String(id)}`)?.slice(list.length + 1)
    return name === undefined ? element : { ...(element as JsonObject), id: typeof id === 'number' ? Number(name) : name }
  })])
  return objectOf([...Object.entries(document), ['record', follow(own(document, 'record'), id => names.get(id) ?? id)], ['card', isObject(card) ? { ...card, ...Object.fromEntries(lists) } : card]])
}
/** Two computers gave the same number to different things: both stay, and mine takes the next free one. */
function renumbered(base: Value, mine: JsonObject, theirs: Value): JsonObject {
  const known = numbered(base), there = numbered(theirs), top = highest([base, mine, theirs])
  for (;;) {
    const names = new Map<string, string>()
    for (const [id, what] of numbered(mine)) if (!known.has(id) && there.has(id) && !sameContent(what, there.get(id))) names.set(id, nextOf(top, id))
    if (!names.size) return mine
    // Again: what names something that got another number is no longer the same as theirs either.
    mine = renamed(mine, names)
  }
}

// ── A Spec ─────────────────────────────────────────────────────────────────────────────────

/** How the person agreed to it, and that it could not start then: the same Spec saved twice is no disagreement. */
const HOW_AGREED = ['agreed', 'notStarted'] as const
/** What says most of them comes first. */
export const SPEC_LIFECYCLE = ['state', 'delivery', 'stop', 'mode', 'autoCheck', 'savedAt', ...HOW_AGREED] as const
/** What an Intent defines, and saving fixes. An Intent has no other decisions than the ones taken while defining it. */
const SPEC_TEXT = [
  'title', 'problem', 'outcome', 'criteria', 'constraints', 'outOfScope', 'openQuestions', 'keptQuestions', 'marks', 'readerSeen', 'repositoryIds', 'decisions',
  'found', 'seeing', 'sketch', 'pictures', 'completes', 'later', 'small', 'careful', 'wordedAt', 'passed', 'reading',
] as const
/** The part of it that the card's description shows. */
const CARD_TEXT = ['problem', 'outcome', 'criteria', 'constraints', 'outOfScope'] as const

const wording = (criterion: Value): JsonObject => pick(criterion, ['text', 'kind'])
/** Retired on both sides: by which amendment is nobody's disagreement. */
const retirement: Rule = (walk, path, place) => place.mine !== undefined && place.theirs !== undefined ? place[walk.wins ?? 'theirs'] : value(walk, path, place)
/** An acceptance is of a wording: one given to other words never makes the person accept these. */
const criterion: Rule = unlessOneSided((walk, path, place) => {
  // Who proposed it, and what the person had before, go with its words.
  const merged = eachField({ retiredBy: retirement, proposedBy: quiet(value), before: quiet(value) })(walk, path, place), { mine, theirs } = place
  if (!isObject(merged) || !isObject(mine) || !isObject(theirs) || sameContent(wording(mine), wording(theirs))) return merged
  const accepted = (side: JsonObject): boolean => side.accepted === true
  const read = [mine, theirs].every(accepted) || [mine, theirs].some(side => accepted(side) && sameContent(wording(side), wording(merged)))
  if (accepted(merged) && !read) report(walk, [...path, 'accepted'], accepted(theirs) ? 'mine' : 'theirs', inside(place, 'accepted'))
  const author = sameContent(mine.text, theirs.text) ? merged : sameContent(merged.text, theirs.text) ? theirs : mine
  return objectOf([...Object.entries(merged), ['accepted', read], ['proposedBy', author.proposedBy], ['before', author.before]])
})

const PASSING = ['passedOn', 'passedAt'] as const
/** On which content it last passed is a machine's word: it is not the person's to choose, and it is found out again. */
const proof: Rule = unlessOneSided((walk, path, place) => sameContent(omit(place.mine, PASSING), omit(place.theirs, PASSING)) ? place[walk.wins ?? 'theirs'] : whole(walk, path, place))
/** A proof passed for the words its criterion had then. Where none of these records had it for the present ones, it has to be shown again. */
function shownAgain(record: JsonObject, ...before: Value[]): JsonObject {
  const [now, ...then] = [record, ...before].map(side => ({ criteria: byName(own(side, 'criteria'), 'criteria'), proofs: byName(own(side, 'proofs'), 'proofs') }))
  const stands = (id: string, proof: Json): boolean => own(proof, 'passedOn') === undefined || then.some(side => sameContent(side.proofs.get(id), proof) && sameContent(wording(side.criteria.get(id)), wording(now!.criteria.get(id))))
  return Array.isArray(record.proofs) ? { ...record, proofs: [...now!.proofs].map(([id, proof]) => stands(id, proof) ? proof : omit(proof, PASSING) as Json) } : record
}

/** It says one thing, written whole each time, and nobody has to choose: what was found, how the reading went. The last one stands. `when`: the first of these it has says when it was. */
const newest = (...when: string[]): Rule => unlessOneSided((walk, _path, { mine, theirs }) => {
  const at = (side: Value): string => String(when.map(key => own(side, key)).find(moment => moment !== undefined) ?? '')
  return walk.wins === 'mine' || (!walk.wins && at(mine) > at(theirs)) ? mine : theirs
})
/** Whether it is a small change: what the person said of it goes before what their agent did, and between two alike, that it is not. */
const small: Rule = unlessOneSided((walk, _path, { mine, theirs }) => {
  const weight = (side: Value): number => (own(side, 'by') === 'person' ? 2 : 0) + (own(side, 'on') === false ? 1 : 0)
  return walk.wins === 'mine' || (!walk.wins && weight(mine) > weight(theirs)) ? mine : theirs
})

// Half of one limit and half of another may not be a rule at all.
const specRules = fields({ noProgress: value })
const RECORD: Record<string, Rule> = {
  schemaVersion: original, id: original, createdAt: original, updatedAt: latest,
  criteria: elements('criteria', criterion),
  ...Object.fromEntries(['decisions', 'amendments', 'findings', 'marks', 'reviews', 'ruleChanges', 'openQuestions'].map(list => [list, elements(list, whole)])),
  proofs: elements('proofs', proof),
  constraints: members, outOfScope: members, rules: specRules,
  // What is told of a question is told of the question itself.
  keptQuestions: quiet(elements('keptQuestions', whole)),
  // Only fingerprints of what a reader read: one that is not of the present text makes it be read again.
  readerSeen: quiet(anything),
  careful: members, small, found: newest('at'), sketch: newest('at'), reading: newest('endedAt', 'startedAt'), pictures: quiet(elements('pictures', whole)),
  // A yes in words has to come after the last change of either, and covers no more small ones than it did.
  wordedAt: latest, passed: larger,
}

const isIntent = (state: Value): boolean => state === 'intent'
const isDiscarded = (state: Value): boolean => state === 'discarded'
const isPastIntent = (state: Value): boolean => state !== undefined && !isIntent(state) && !isDiscarded(state)
const isActive = (criterion: Value): boolean => criterion !== undefined && own(criterion, 'retiredBy') === undefined

const find = (record: Value, list: string, name: string): Value => byName(own(record, list), list).get(name)
/** Of the criteria that only one side has retired, the one retired last, with the side that still has it. It does not depend on who merges. */
function lastRetired(place: Place): [string, Side] | undefined {
  const retired = (['mine', 'theirs'] as const).flatMap(has => [...byName(own(place[has], 'criteria'), 'criteria')].flatMap(([id, criterion]) => {
    const gone = place[otherSide(has)], there = find(gone, 'criteria', id), amendment = find(gone, 'amendments', String(own(there, 'retiredBy')))
    return isActive(criterion) && !isActive(there) ? [{ id, has, at: String(own(amendment, 'decidedAt') ?? own(amendment, 'at') ?? '') }] : []
  }))
  const last = retired.sort((a, b) => a.at === b.at ? Number(a.id.slice(1)) - Number(b.id.slice(1)) : a.at < b.at ? -1 : 1).at(-1)
  return last && [last.id, last.has]
}

/** An earlier version writes every question again when one changes, with less in them: the others are not its change. */
const asAsked = (record: Value): Value => {
  const asked = own(record, 'openQuestions'), kept = own(record, 'keptQuestions')
  return isObject(record) && Array.isArray(asked) && Array.isArray(kept) ? { ...record, openQuestions: questionsAsKept(asked as unknown as SpecQuestion[], kept as unknown as SpecQuestion[]) as unknown as Json[] } : record
}

const record: Rule = unlessOneSided((walk, path, written) => {
  const place = each(written, asAsked)
  if (!isObject(place.mine) || !isObject(place.theirs)) return value(walk, path, place)
  const state = inside(place, 'state')
  const facing = (one: (state: Value) => boolean, other: (state: Value) => boolean): Side | undefined =>
    walk.wins ? undefined : one(state.mine) && other(state.theirs) ? 'mine' : one(state.theirs) && other(state.mine) ? 'theirs' : undefined
  // A saved Spec's text only changes through amendments: what the other side still wrote in the Intent does not enter.
  const ahead = facing(isPastIntent, isIntent)

  // Some criteria go whole with one side, and their proofs with them.
  const goesWith = new Map<string, Side>()
  if (!walk.wins) {
    // Retired on one side and written again on the other: like anything that is removed and changed, it stays.
    for (const id of byName(own(place.base, 'criteria'), 'criteria').keys()) {
      const { base, mine, theirs } = each(place, side => find(side, 'criteria', id)), retired = [mine, theirs].map(side => own(side, 'retiredBy') !== undefined)
      if (!mine || !theirs || retired[0] === retired[1] || own(base, 'retiredBy') !== undefined) continue
      if (!sameContent(wording(base), wording(retired[0] ? theirs : mine))) goesWith.set(id, retired[0] ? 'theirs' : 'mine')
    }
    // An amendment that was accepted on one side and rejected on the other: its criterion goes with the answer that is kept.
    const answers: MergeConflict[] = []
    RECORD.amendments!({ conflicts: answers }, [], inside(place, 'amendments'))
    for (const answer of answers) goesWith.set(String(own(answer.theirs, 'criterionId')), 'theirs')
  }
  const following = (rule: Rule): Rule => (inner, where, element) => { const side = goesWith.get(where.at(-1)!); return (side ? stands(side, rule) : rule)(inner, where, element) }
  const criteria = eachElement('criteria', following(criterion)), proofs = eachElement('proofs', following((inner, where, element) => {
    // The proof that a retired criterion lost is part of its retirement, and told with it.
    const retired = inner.wins && own(find(place[otherSide(inner.wins)], 'criteria', where.at(-1)!), 'retiredBy') !== undefined
    return (retired ? quiet(proof) : proof)(inner, where, element)
  }))
  // The app never retires the last criterion of a Spec. When each side left another one, the last retirement is the one that waits.
  if (!walk.wins && !isIntent(state.mine) && !isIntent(state.theirs) && !listOf(criteria({ conflicts: [] }, [], inside(place, 'criteria'))).some(isActive)) {
    const last = lastRetired(place)
    if (last) goesWith.set(...last)
  }

  const rules: Record<string, Rule> = {
    ...RECORD, ...(goesWith.size ? { criteria, proofs } : {}),
    counters: (_walk, _path, counters) => ({ ...(quiet(anything)(walk, path, counters) as JsonObject | undefined), ...countersOf([place.base, place.mine, place.theirs]) }),
  }
  if (ahead) for (const name of SPEC_TEXT) rules[name] = stands(ahead, RECORD[name] ?? anything)
  const merged = {
    ...eachField(rules)(walk, path, each(place, side => omit(side, SPEC_LIFECYCLE))) as JsonObject,
    // An Intent somebody still works on is not discarded under them.
    ...moveTogether(SPEC_LIFECYCLE, walk, path, place, ahead ?? facing(isIntent, isDiscarded), HOW_AGREED),
  }
  for (const conflict of walk.conflicts) {
    const [, list, name, field] = conflict.path, amendment = list === 'amendments' ? conflict[otherSide(conflict.kept)] : undefined, change = own(amendment, 'change')
    const id = amendment ? String(own(amendment, 'criterionId')) : name!
    // An amendment cannot have changed what is not there.
    const amends = !!amendment && (change === 'added' || !!find(place[conflict.kept], 'criteria', id)), retires = amendment ? amends && change === 'retired' : list === 'criteria' && field === 'retiredBy'
    const also = [...(amends ? ['criteria'] : []), ...(retires ? ['proofs'] : [])]
      .map((what): MergeConflict => ({ path: [...path, what, id], kept: conflict.kept, ...each(place, side => find(side, what, id)) })).filter(({ mine, theirs }) => !sameContent(mine, theirs))
    if (also.length) conflict.also = also
  }
  return shownAgain(merged, place.mine, place.theirs)
})

/** The card shows what its record says: each of these comes from the side the record took, and is nobody's change. */
function mirrors(records: Place, merged: Value): Record<string, Rule> {
  if (!isObject(records.mine) || !isObject(records.theirs)) return {}
  const like = (names: readonly string[]): Rule => (walk, path, place) => {
    const says = each(records, side => pick(side, names)), taken = pick(merged, names)
    // Unless somebody wrote it on the card itself.
    const byHand = (side: Side): boolean => {
      const said = own(records[side], path.at(-1)!)
      return !sameContent(place.base, place[side]) && (sameContent(says.base, says[side]) || (!!said && !sameContent(said, place[side])))
    }
    if (byHand('mine') || byHand('theirs')) return value(walk, path, place)
    if (sameContent(says.mine, says.theirs) || (!sameContent(taken, says.mine) && !sameContent(taken, says.theirs))) return sameContent(place.base, place.theirs) ? place.mine : place.theirs
    return sameContent(taken, says.mine) ? place.mine : place.theirs
  }
  return { title: like(['title']), description: like(CARD_TEXT), status: like(['state']), repositoryIds: like(['repositoryIds']) }
}

/** In the trash on one side and changed on the other: it stays out of the trash. The conflict is the whole document's. */
function trashedAt(walk: Walk, place: Place): Value {
  const at = inside(place, 'trashedAt')
  if ((at.mine === undefined) === (at.theirs === undefined)) return moment(walk, [], at)
  const kept = walk.wins ?? (at.mine === undefined ? 'mine' : 'theirs')
  if (!sameContent(at.base, at[otherSide(kept)])) report(walk, [], kept, place)
  return at[kept]
}

const spec: Rule = (walk, path, { base, mine, theirs }) => {
  const place: Place = { base, mine: isObject(mine) ? renumbered(base, mine, theirs) : mine, theirs }
  const records = inside(place, 'record'), merged = record(walk, [...path, 'record'], records)
  const content = eachField({
    uid: original,
    record: () => merged,
    card: eachField({
      id: original, created_at: original, updated_at: latest, labels: members, prerequisites: members, nonGoals: members,
      comments: elements('comments', anything), addenda: elements('addenda', anything), ...mirrors(records, merged),
    }),
    // Written by the computer that builds it, never by a person.
    rail: quiet(value), texts: quiet(anything), mission: quiet(value), progress: quiet(eachField({})),
    // The page goes with what its record says of it.
    sketch: (_walk, _path, page) => { const drawn = each(place, side => own(own(own(side, 'record'), 'sketch'), 'hash')), kept = own(own(merged, 'sketch'), 'hash'); return kept === undefined ? undefined : kept === drawn.theirs ? page.theirs ?? page.mine : page.mine ?? page.theirs },
    trashedAt: () => trashedAt(walk, place),
  })(walk, path, place)
  if (walk.wins) {
    const taken = new Set([base, theirs].flatMap(side => [...numbered(side).keys()])), given = [...meanings(place.mine)].filter(([id]) => !taken.has(id))
    for (const conflict of walk.conflicts) {
      const named = namedIn(conflict), meant = given.filter(([id]) => named.has(id))
      if (meant.length) conflict.given = Object.fromEntries(meant)
    }
  }
  return content
}
/** The numbers that the side that was not kept names in a conflict. A whole document brings its own. */
function namedIn({ path, mine, also = [] }: MergeConflict): Set<string> {
  const ids = new Set<string>(path[0] === 'card' ? [path.slice(1).join('/')] : [])
  if (path.length) for (const side of [mine, ...also.map(conflict => conflict.mine)]) follow(side, id => { ids.add(id); return id }, path.at(-1))
  return ids
}

// ── The other documents ────────────────────────────────────────────────────────────────────

export const CHAIN_LIFECYCLE = ['state', 'heldReason', 'heldStart', 'launchedAt', 'doneAt', 'cancelled', 'asking'] as const
const chain: Rule = (walk, path, place) => ({
  // Who builds is one choice: the model of one provider means nothing to another.
  ...eachField({ id: original, createdAt: original, updatedAt: latest, specs: sequence, engine: value })(walk, path, each(place, side => omit(side, CHAIN_LIFECYCLE))) as JsonObject,
  ...moveTogether(CHAIN_LIFECYCLE, walk, path, place, undefined, ['heldStart']),
})

const meta: Rule = (walk, path, place) => {
  const merged = fields({ repositories: elements('repositories', anything) })(walk, path, place)
  const repositories = listOf(own(merged, 'repositories')), primary = repositories.filter(repository => own(repository, 'primary') === true)
  if (primary.length < 2) return merged
  // Each side chose another main repository, and there is one.
  const chosen = byName(own(place.theirs, 'repositories'), 'repositories')
  const main = primary.find(repository => own(chosen.get(String(own(repository, 'id'))), 'primary') === true) ?? primary[0]
  return { ...(merged as JsonObject), repositories: repositories.map(repository => primary.includes(repository) && repository !== main ? { ...(repository as JsonObject), primary: false } : repository) }
}

/** What somebody said is there while either side has it. What the app wrote itself can be taken back. */
const said: Rule = (walk, path, place) => place.mine === undefined || place.theirs === undefined
  ? own(place.mine ?? place.theirs, 'role') === 'system' ? value(walk, path, place) : place.theirs ?? place.mine
  : whole(walk, path, place)
/** Nothing said in it is ever lost, wherever it was said, and nobody is asked: the computer that has it is the one the cloud says. */
const mission: Rule = (walk, path, place) => {
  const merged = eachField({ createdAt: original, home: value, workingSince: value, asks: value, usage: eachField({}), messages: eachElement('messages', said) })(walk, path, place)
  // As they were said. What was said in the same second stays as it was already published.
  const messages = listOf(own(merged, 'messages')).map((message, at) => ({ message, at, when: String(own(message, 'at')) })).sort((a, b) => a.when < b.when ? -1 : a.when > b.when ? 1 : a.at - b.at).map(({ message }) => message)
  return { ...(merged as JsonObject), messages }
}

const RULES: Record<DocumentKind, Rule> = { spec, chain, meta, mission, spend: value, history: value, rules: specRules, settings: anything, instructions: anything, preferences: anything }
/** What the person is never asked about: every difference is settled by its rule. */
const UNASKED: ReadonlySet<DocumentKind> = new Set<DocumentKind>(['mission', 'spend', 'history'])
/** Nor about these, unless what one side has is to stand whole. */
const ASKED_WHOLE: ReadonlySet<DocumentKind> = new Set<DocumentKind>(['meta', 'preferences'])
const isSilent = (kind: DocumentKind, wins?: Side): boolean => UNASKED.has(kind) || (!wins && ASKED_WHOLE.has(kind))
/** Their values give way to the cloud's the first time, and that is told once. */
const TOLD: ReadonlySet<DocumentKind> = new Set<DocumentKind>(['settings', 'rules', 'instructions', 'preferences'])

/** Something that was here is not any more. What only has more in it now gave way to nothing. */
function gaveWay(here: Value, now: Value): boolean {
  if (sameContent(here, now)) return false
  if (Array.isArray(here) && Array.isArray(now)) return now.length <= here.length || here.some(item => !now.some(one => sameContent(item, one)))
  if (!isObject(here) || !isObject(now)) return true
  return Object.keys(here).some(name => gaveWay(own(here, name), own(now, name)))
}

function merge(kind: DocumentKind, base: Value, mine: Value, theirs: Value, wins?: Side): MergeResult {
  const conflicts: MergeConflict[] = []
  // Deleted, or never there: for what to do now it is the same.
  const place = each({ base, mine, theirs }, side => side ?? undefined)
  if (place.mine === undefined || place.theirs === undefined) {
    const content = value({ conflicts, wins, silent: isSilent(kind, wins) }, [], place) ?? null
    return { content, conflicts: conflicts.map(conflict => ({ ...conflict, mine: conflict.mine ?? null, theirs: conflict.theirs ?? null })) }
  }
  if (place.base === undefined && (kind === 'spec' || kind === 'chain') && !sameContent(mine, theirs)) throw new Error(`Two documents of kind ${kind} that never had anything in common cannot be merged`)
  const silent = isSilent(kind, wins) || (!wins && place.base === undefined)
  const content = unlessOneSided(RULES[kind])({ conflicts, wins, silent }, [], place) ?? null
  // The first time a project is opened in another computer nearly every setting would collide: the cloud's are in force, and which ones changed is told once.
  const replaced = !wins && place.base === undefined && TOLD.has(kind) ? Object.keys(place.mine ?? {}).filter(name => gaveWay(own(place.mine, name), own(content, name))) : []
  return { content, conflicts, ...(replaced.length ? { replaced } : {}) }
}

export function mergeDocument(kind: DocumentKind, base: Json | undefined, mine: Json | undefined, theirs: Json | undefined): MergeResult {
  return merge(kind, base, mine, theirs)
}

/** Another computer decides about this document: what it published stands, and what was changed here is told. */
export function takeTheirs(kind: DocumentKind, base: Json | undefined, mine: Json | undefined, theirs: Json | undefined): MergeResult {
  return { content: theirs ?? null, conflicts: merge(kind, base, mine, theirs, 'theirs').conflicts }
}

// ── Two chains with the same Spec ──────────────────────────────────────────────────────────

export interface ChainWithout { id: string; loses: number[]; /** The chain without them. */ content: JsonObject }
/**
 * A Spec is in one chain at most, and two computers can have put it in two. Given all the chains of a project, the ones
 * that lose a Spec: it stays where it is being built (`holder` says which computer has the turn of `spec/7` or `chain/K2`),
 * else in the one that runs, then in one that was launched, else in the lowest id. The same on every computer.
 */
export function chainsWithoutRepeats(chains: readonly Json[], holder: (item: LocalName) => string | null | undefined = () => undefined): ChainWithout[] {
  const known = chains.filter(isObject).map(content => ({ id: String(content.id), specs: listOf(content.specs) as number[], content }))
  const rank = ({ state }: JsonObject): number => state === 'running' ? 0 : state === 'held' ? 1 : state === 'done' ? 2 : 3
  const keeper = (spec: number): string => {
    const at = holder(`spec/${spec}`), builds = (id: string): number => at && holder(`chain/${id}`) === at ? 0 : 1
    return known.filter(chain => chain.specs.includes(spec)).sort((a, b) => builds(a.id) - builds(b.id) || rank(a.content) - rank(b.content) || Number(a.id.slice(1)) - Number(b.id.slice(1)))[0]!.id
  }
  return known.flatMap(({ id, specs, content }) => {
    const loses = specs.filter(spec => keeper(spec) !== id)
    return loses.length ? [{ id, loses, content: { ...content, specs: specs.filter(spec => !loses.includes(spec)) } }] : []
  })
}

// ── Choosing the other one ─────────────────────────────────────────────────────────────────

const isList = (name: string): boolean => Object.hasOwn(IDENTITY, name)
/** What a document says now in the place of a conflict. */
export function valueAt(content: Value, [step, ...rest]: string[], listName = ''): Value {
  if (step === undefined) return content
  return valueAt(Array.isArray(content) ? isList(listName) ? byName(content, listName).get(step) : undefined : own(content, step), rest, step)
}
/** Undefined when the place is not there any more. */
function put(content: Value, path: string[], other: Value, listName = ''): Json | undefined {
  const [step, ...rest] = path as [string, ...string[]]
  // A list with nothing in it may not be written at all.
  if (Array.isArray(content) || (content === undefined && !rest.length && other !== undefined)) {
    if (!isList(listName)) return undefined
    const list = listOf(content), index = [...byName(list, listName).keys()].indexOf(step)
    if (index === -1) return rest.length ? undefined : other === undefined ? list : [...list, other]
    const element = rest.length ? put(list[index], rest, other) : other
    if (rest.length && element === undefined) return undefined
    return list.flatMap((item, at) => at !== index ? [item] : element === undefined ? [] : [element])
  }
  if (!isObject(content)) return undefined
  if (!rest.length) return other === undefined ? omit(content, [step]) as JsonObject : { ...content, [step]: other }
  const next = put(own(content, step), rest, other, step)
  return next === undefined ? undefined : { ...content, [step]: next }
}

/** Lists that are merged line by line. */
const LINES = new Set(['card/labels', 'card/prerequisites', 'card/nonGoals', 'record/constraints', 'record/outOfScope', 'record/careful', 'specs'])
/** The other side as it can enter now. `ids`: the numbers it brings. */
function comingBack(content: JsonObject, conflict: MergeConflict): { path: string[]; other: Value; ids: string[] } {
  const { path, given = {} } = conflict, last = path.at(-1)!, now = valueAt(content, path), kept = conflict[conflict.kept]
  // A number that did not enter may be something else's by now: then it takes the next free one, or the one it got if it came back before.
  const there = meanings(content), top = highest([content]), names = new Map<string, string>()
  for (const [id, meant] of Object.entries(given)) {
    if (!there.has(id) || sameMeaning(there.get(id), meant)) continue
    const back = [...there].find(([name, what]) => NUMBER.exec(name)![1] === NUMBER.exec(id)![1] && sameMeaning(what, meant))
    names.set(id, back?.[0] ?? nextOf(top, id))
  }
  const rename: Rename = id => names.get(id) ?? id, ids = Object.keys(given).map(rename)
  let other = follow(conflict[otherSide(conflict.kept)], rename, last)
  // What was added to the list or taken from it since then stays done.
  if (LINES.has(path.join('/'))) { const list = weave(new Set(listOf(kept)), listOf(other), listOf(now)); return { path, other: list.length || other !== undefined ? list : undefined, ids } }
  if (path.length !== 3) return { path, other, ids }
  const [place, list] = path as [string, string, string]
  if (place === 'card') {
    const name = rename(`${list}/${last}`).slice(list.length + 1)
    if (name !== last) other = { ...(other as JsonObject), id: typeof own(other, 'id') === 'number' ? Number(name) : name }
    return { path: [place, list, name], other, ids }
  }
  if (place === 'record' && list === 'reviews' && kept === undefined && now !== undefined && isObject(other)) {
    const round = Math.max(...listOf(valueAt(content, [place, list])).map(review => Number(own(review, 'round')) || 0)) + 1
    return { path: [place, list, String(round)], other: { ...other, round }, ids }
  }
  return { path: [place, list, rename(last)], other, ids }
}
/** What follows from the record: no id in use is ever given again, and the card shows the title, the state and the repositories it has now. */
function settled(before: JsonObject, after: JsonObject, ids: string[]): JsonObject {
  const { record: was } = before, { record: is, card } = after
  if (!isObject(is) || sameContent(was, is)) return after
  const changed = (key: string): boolean => is[key] !== undefined && !sameContent(own(was, key), is[key])
  const seen = { ...(changed('title') && is.title ? { title: is.title } : {}), ...(changed('state') ? { status: boardStatus(is.state as SpecState) } : {}), ...(changed('repositoryIds') ? { repositoryIds: is.repositoryIds! } : {}) }
  return { ...after, record: { ...shownAgain(is, was), counters: { ...(is.counters as JsonObject | undefined), ...countersOf([is], ids.filter(id => !id.includes('/'))) } }, ...(isObject(card) ? { card: { ...card, ...seen } } : {}) }
}

/** What the app takes no amendment for: a Spec that is not one yet or is finished, or one that would be left without a criterion. */
const refusesAmendment = (record: Value): boolean => !isPastIntent(own(record, 'state')) || own(record, 'state') === 'closed' || !listOf(own(record, 'criteria')).some(isActive)
/** Undefined when the other value cannot be put. */
function choose(content: Json, conflict: MergeConflict): Json | undefined {
  const { path, together, also = [], given, kept } = conflict
  // Moving a Spec or a chain has effects: it is done with its own actions.
  if (together) return undefined
  if (!path.length) {
    const other = conflict[otherSide(kept)] ?? null, was = conflict[kept]
    if (other === null) return null
    // When both sides have it they only disagree about the trash, and what was written since stays.
    if (isObject(was) && isObject(content)) return objectOf([...Object.entries(omit(content, ['trashedAt'])!), ['trashedAt', own(other, 'trashedAt')]])
    // Deleted: it comes back, but not to stay in the trash, nor over one that is there again.
    return content !== null || (isObject(was) && own(other, 'trashedAt') !== undefined) ? undefined : other
  }
  if (!isObject(content)) return undefined
  // Retired in the end by both: by which amendment is nobody's disagreement, and two of the same number would look the same.
  if (path[1] === 'criteria' && path[3] === 'retiredBy' && conflict[otherSide(kept)] !== undefined && valueAt(content, path) !== undefined) return content
  const coming = comingBack(content, conflict), after = put(content, coming.path, coming.other)
  if (after === undefined) return undefined
  // What it did somewhere else comes with it, unless that has changed again since.
  const chosen = also.reduce<JsonObject>((now, one) => {
    const whole: MergeConflict = { ...one, ...(given ? { given } : {}) }
    return sameContent(valueAt(content, comingBack(now, whole).path), one[one.kept]) ? chooseOther(now, whole) as JsonObject : now
  }, settled(content, after as JsonObject, coming.ids))
  return path[1] === 'amendments' && changedCriteria(content, chosen).length && refusesAmendment(chosen.record) ? undefined : chosen
}
/** The document with the value that was not kept put in its place. Where it cannot be put, nothing changes. */
export function chooseOther(content: Json, conflict: MergeConflict): Json {
  const chosen = choose(content, conflict)
  return chosen === undefined ? content : chosen
}
/** False for what is only to be read: the state of a Spec or a chain, and what has no place in the document as it is now. */
export const canChoose = (content: Json, conflict: MergeConflict): boolean => choose(content, conflict) !== undefined

const criteriaOf = (content: Json): Map<string, Json> => byName(own(own(content, 'record'), 'criteria'), 'criteria')
function changedCriteria(content: Json, chosen: Json): string[] {
  const before = criteriaOf(content), after = criteriaOf(chosen)
  return [...new Set([...before.keys(), ...after.keys()])].filter(id => !sameContent(before.get(id), after.get(id)))
}
export interface CriterionChange {
  id: string
  /** `text`: it says something else, or is shown in another way (`kind`). `restored`: it was retired. `none`: only its acceptance, or one that is not in force. */
  change: 'added' | 'text' | 'retired' | 'restored' | 'none'
  /** What it says once chosen; of a retired one, what it said. */
  text: string
  kind?: CriterionKind
}
/** The criterion that a choice changes, for whoever has to write the amendment. Null when there is none to write: no criterion changes, or it comes with its own. */
export function changedCriterion(content: Json, chosen: Json): CriterionChange | null {
  const [id, ...more] = changedCriteria(content, chosen), amendments = (side: Json): Value => own(own(side, 'record'), 'amendments')
  if (id === undefined || more.length || !sameContent(amendments(content), amendments(chosen))) return null
  const was = criteriaOf(content).get(id), is = criteriaOf(chosen).get(id), kind = own(is ?? was, 'kind')
  const change = isActive(was) ? !isActive(is) ? 'retired' : sameContent(wording(was), wording(is)) ? 'none' : 'text' : !isActive(is) ? 'none' : was === undefined ? 'added' : 'restored'
  return { id, change, text: String(own(is ?? was, 'text') ?? ''), ...(kind === 'checkable' || kind === 'judgement' ? { kind } : {}) }
}
