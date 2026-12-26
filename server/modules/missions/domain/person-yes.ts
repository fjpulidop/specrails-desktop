/**
 * Whether what the person wrote is a yes. An agent brings their words to save an Intent, to have it built or to deliver
 * it, and here only the words are looked at: no model is asked, and it takes no time.
 *
 * It errs on the side of asking: "shall I deliver it?" once more costs a word, and what is delivered leaves the computer.
 * So nothing is a yes because it does not look like a no. And where there is a yes with something beside it that these
 * words do not say, whoever brought it reads the whole message once more before the person is asked again.
 */
import { PERSON_WORDS, type WordKind } from './person-yes-words'

export type YesTo = 'save' | 'build' | 'deliver'
export type NotYes =
  /** They ask something. */
  | 'question'
  /** They hold it, or there is something to do before. */
  | 'wait'
  /** They ask for something else too, and it is not to leave the computer without it. */
  | 'more'
  /** It asks to save it, and says nothing of building it. */
  | 'only-save'
  /** There is no yes in it. */
  | 'unclear'
/** `look`: there is a yes in it and something else that is not understood here, or next to nothing of it is. */
export type Reading = 'yes' | 'look' | NotYes

/** Some words, and what they say in the language of the message. Nothing: nobody knows. `isWhy`: they open a reason ("so the others can see it"). */
interface Bit { words: string[]; says: ReadonlySet<WordKind>; isWhy?: boolean }
/** What is said between two pauses, in which sentence, and whether it is a question, by its mark or by its words. */
interface Clause { bits: Bit[]; sentence: number; asked: boolean }

const TOGETHER = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]/u
const OTHER_LATIN: Record<string, string> = { ß: 'ss', ø: 'o', ł: 'l', đ: 'd', æ: 'ae', œ: 'oe', ı: 'i' }
/** A word as anybody may write it: without capitals, nor the accents of the Latin letters. */
const plain = (word: string): string => word.normalize('NFKC').toLowerCase().normalize('NFD').replace(/(\p{Script=Latin})\p{M}+/gu, '$1').normalize('NFC').replace(/[ßøłđæœı]/g, letter => OTHER_LATIN[letter]!)
/** "Sí" with its accent is a yes. Without it, it may be an "if". */
const SI = 'sí'
/** A run of letters in its words. Where they are written together, each sign is one. */
function wordsIn(run: string): string[] {
  const words: string[] = []
  let letters = ''
  const close = (): void => { if (letters) words.push(/^s[íì]$/iu.test(letters) ? SI : plain(letters)); letters = '' }
  for (const sign of run.normalize('NFKC').replace(/(?!う[ー〜]+ん)(\p{Script=Hiragana})[ー〜]+/gu, '$1')) {
    if (!TOGETHER.test(sign)) { letters += sign; continue }
    close()
    words.push(sign)
  }
  close()
  return words
}

const RUN = /[\p{L}\p{M}\p{N}]+|\p{Extended_Pictographic}/gu
interface Meaning { kind: WordKind; language: number; alone: boolean }
const PHRASES = new Map<string, Meaning[]>()
let longest = 1
for (const [kind, languages] of Object.entries(PERSON_WORDS) as Array<[WordKind, readonly string[]]>) for (const [language, list] of languages.entries()) for (const entry of list.split(',')) {
  const words = [...entry.matchAll(RUN)].flatMap(found => wordsIn(found[0])), key = words.join(' ')
  PHRASES.set(key, [...PHRASES.get(key) ?? [], { kind, language, alone: entry.trim().startsWith('=') }])
  longest = Math.max(longest, words.length)
}
const WITHOUT_DOUBLES = (word: string): string => word.replace(/(\p{L})\1+/gu, '$1')
/** The words of each language, and each of them without its doubled letters. */
const KNOWN = PERSON_WORDS.yes.map(() => new Map<string, string>())
for (const [key, meanings] of PHRASES) for (const { language } of meanings) for (const word of key.split(' ')) KNOWN[language]!.set(word, word).set(WITHOUT_DOUBLES(word), KNOWN[language]!.get(WITHOUT_DOUBLES(word)) ?? word)
/** From how many letters on a word with a slip in it is still that word. With two letters changed about, one less is enough. */
const LONG = 6

/** Two letters changed about, or, in a longer one, a letter wrong, missing or left over. It begins and ends the same. */
function isASlip(written: string, meant: string): boolean {
  if (written[0] !== meant[0] || written.slice(-2) !== meant.slice(-2)) return false
  let at = 0
  while (at < written.length && written[at] === meant[at]) at += 1
  const left = written.slice(at), right = meant.slice(at)
  if (left[0] === right[1] && left[1] === right[0] && left.slice(2) === right.slice(2)) return true
  return Math.min(written.length, meant.length) >= LONG && (left.slice(1) === right.slice(1) || left.slice(1) === right || left === right.slice(1))
}
/** The word of a language that is meant: drawn out ("yesss"), with a letter that goes double, or with a slip of the finger where it cannot be another one. */
function meantIn(language: number, word: string): string {
  const known = KNOWN[language]!
  const short = WITHOUT_DOUBLES(word)
  if (known.has(short) && (short.length >= LONG - 2 || /(\p{L})\1{2}/u.test(word))) return known.get(short)!
  return word.length < LONG - 1 ? word : [...known.values()].find(other => other.length >= LONG - 1 && isASlip(word, other)) ?? word
}
/** The word they meant, in the languages the message may be in: the one they wrote when any of them has it. */
const meant = (word: string, languages: number[]): string => TOGETHER.test(word) || languages.some(language => KNOWN[language]!.get(word) === word) ? word
  : languages.map(language => meantIn(language, word)).find(other => other !== word) ?? word

/** Up to here a message is one thing: it is copied whole, and what it puts between quotation marks is said by them. */
export const SHORT_UP_TO = 200
/** Lines they quote, code, and in a long message what is between quotation marks: somebody else wrote it, or nobody said it. */
export const QUOTED_LINES = /^[ \t]*>.*$/gm, CODE = /```[\s\S]*?(?:```|$)/g
export const QUOTATIONS = /"[^"]+"|“[^”]+”|„[^“”]+[“”]|«[^»]+»|「[^」]+」|『[^』]+』|‘[^’\n]+’(?!\p{L})|(?<![^\s(,])'[^'\n]+'(?!\p{L})/gu
const withoutOthers = (message: string): string => [QUOTED_LINES, CODE, /`[^`\n]+`/g, ...(message.trim().length > SHORT_UP_TO ? [QUOTATIONS] : [])].reduce((text, theirs) => text.replace(theirs, ` ${NOBODY} `), message)
const NOBODY = '\uE000'
/** The colour of a hand, and what makes one picture of two. */
const IN_A_PICTURE = /[\uFE0E\uFE0F\u{1F3FB}-\u{1F3FF}]|\u200D[\u2640\u2642]?/gu
/** Words, pictures, the marks of a question, where a sentence ends, and the pauses inside it. */
const PARTS = /(?<run>[\p{L}\p{M}\p{N}]+|\p{Extended_Pictographic}|\uE000)|(?<opens>¿)|(?<asks>[?？؟]+)|(?<ends>[.!…]+(?=\s|$)|;(?=\s|$)|[。！；\n]+)|(?<pause>[,，、:：()（）—–]|\s-\s)/gu

interface Stretch { words: string[]; asked: boolean; sentence: number }
/** A message between its pauses, and what of it is a question: from where it opens, or its whole sentence. */
function stretchesOf(message: string): Stretch[] {
  const all: Stretch[] = [{ words: [], asked: false, sentence: 0 }]
  let sentence = 0, opened = -1
  const cut = (isNew = false): number => all.push({ words: [], asked: false, sentence: isNew ? all.length : sentence }) - 1
  const ask = (from: number): void => { for (const stretch of all.slice(from)) stretch.asked = true }
  for (const { groups } of withoutOthers(message).replace(IN_A_PICTURE, '').matchAll(PARTS)) {
    if (groups!.run) all.at(-1)!.words.push(...groups!.run === NOBODY ? [NOBODY] : wordsIn(groups!.run))
    else if (groups!.opens) opened = cut()
    else if (groups!.pause) cut()
    else {
      if (groups!.asks) ask(opened < 0 ? sentence : opened)
      sentence = cut(true)
      opened = -1
    }
  }
  if (opened >= 0) ask(opened)
  return all.filter(({ words }) => words.length)
}

interface Found { words: string[]; meanings: Meaning[] }
const IN_HIRAGANA = /^\p{Script=Hiragana}+$/u
/** The longest phrases that are known, one after another. */
function phrasesIn(words: string[]): Found[] {
  const found: Found[] = []
  for (let at = 0; at < words.length;) {
    let length = Math.min(longest, words.length - at), meanings: Meaning[] = []
    // In hiragana the end of a word that is not known looks like another one: "しまって" is not "まって".
    const isInside = !!found.at(-1) && !found.at(-1)!.meanings.length && IN_HIRAGANA.test(words[at - 1]!)
    for (; length > 0; length -= 1) {
      const key = words.slice(at, at + length).join(' ')
      if (isInside && IN_HIRAGANA.test(key.replaceAll(' ', ''))) continue
      meanings = (PHRASES.get(key) ?? PHRASES.get(key.replaceAll(SI, 'si')) ?? []).filter(({ alone }) => !alone || length === words.length)
      if (meanings.length) break
    }
    length = Math.max(length, 1)
    found.push({ words: words.slice(at, at + length), meanings })
    at += length
  }
  return found
}
/** The languages after the eight of the app. */
const OTHER = 8, EVERY = [...KNOWN.keys()]
/** What people say in English inside another language. */
const ABROAD: WordKind[] = ['yes', 'go', 'save', 'build', 'deliver', 'no', 'stop', 'thanks']
const says = (bit: Bit | undefined, ...kinds: WordKind[]): boolean => !!bit && kinds.some(kind => bit.says.has(kind))
const ANY_ORDER: WordKind[] = ['save', 'build', 'deliver', 'go']
const areSigns = ({ words }: Bit): boolean => TOGETHER.test(words[0]!)

/** What a message says, clause by clause. A word is read in the language the message is in: elsewhere it may say something else. */
function clausesOf(message: string): Clause[] {
  const stretches = stretchesOf(message), weight = new Map<number, number>()
  for (const { words, meanings } of stretches.flatMap(stretch => phrasesIn(stretch.words))) if (/\p{L}/u.test(words[0]!)) for (const language of new Set(meanings.map(meaning => meaning.language))) weight.set(language, (weight.get(language) ?? 0) + words.length)
  const most = Math.max(0, ...weight.values()), languages = weight.size ? [...weight.keys()].filter(language => weight.get(language) === most).sort() : EVERY
  const isHere = ({ language, kind }: Meaning, words: string[]): boolean => languages.includes(language) || (language === 0 && ABROAD.includes(kind)) || (language === OTHER && !/\p{Script=Latin}/u.test(words[0]!))
  const bitOf = ({ words, meanings }: Found): Bit => {
    const here = meanings.filter(({ language }) => languages.includes(language)), others = meanings.filter(meaning => isHere(meaning, words))
    return { words, says: new Set((here.length ? here : others).map(({ kind }) => kind)), isWhy: [...meanings, ...PHRASES.get(words[0]!) ?? []].some(({ language, kind }) => kind === 'why' && languages.includes(language)) }
  }
  return stretches.flatMap(({ words, ...where }) => {
    const bits = phrasesIn(words.map(word => meant(word, languages))).map(bitOf), clauses: Clause[] = [{ bits: [], ...where }]
    for (const [index, bit] of bits.entries()) {
      if (says(bit, 'and')) clauses.push({ bits: [], ...where })
      else clauses.at(-1)!.bits.push(inPlace(bit, bits[index - 1], bits[index + 1]))
    }
    return clauses.filter(clause => clause.bits.length).map(clause => ({ ...clause, asked: clause.asked || wonders(clause) }))
  })
}
/** What some words say, knowing what is beside them. */
function inPlace(bit: Bit, before: Bit | undefined, after: Bit | undefined): Bit {
  // "Si" without its accent opens a condition, unless nothing hangs on it: it ends there, or an order or a "please" comes next.
  if (bit.words.length === 1 && bit.words[0] === 'si' && says(bit, 'yes', 'when')) return { ...bit, says: new Set([!after || says(after, ...ANY_ORDER, 'thanks') ? 'yes' : 'when']) }
  // "The build", "the save button", "el botón de guardar": it names a thing.
  if (bit.words.length === 1 && says(bit, ...ANY_ORDER) && !areSigns(bit) && says(before, 'names')) return { ...bit, says: new Set() }
  if (areSigns(bit) && says(bit, ...ANY_ORDER) && after && areSigns(after) && says(after, 'names')) return { ...bit, says: new Set() }
  return bit
}

/** What says by itself what is asked for. */
const ORDERS: Record<YesTo, WordKind[]> = { save: ['save', 'build'], build: ['build'], deliver: ['deliver'] }
const has = ({ bits }: Clause, ...kinds: WordKind[]): boolean => bits.some(bit => says(bit, ...kinds))
const isKnown = (bit: Bit): boolean => bit.says.size > 0
const saysNothing = ({ says: kinds }: Bit): boolean => [...kinds].some(kind => kind === 'yes' || kind === 'but' || kind === 'and' || kind === 'thanks' || kind === 'fine' || kind === 'seen')
/** Said plainly: nothing else is in the clause, or it opens with it. In the middle of a story the same words are about something else. */
const isPlain = (clause: Clause, ...kinds: WordKind[]): boolean => has(clause, ...kinds) && (clause.bits.every(isKnown) || says(clause.bits.find(bit => says(bit, ...kinds) || !isKnown(bit) || !saysNothing(bit)), ...kinds))
/** A question without its mark: it opens with what is asked. In "build it as you described" it does not. */
const wonders = (clause: Clause): boolean => isPlain({ ...clause, bits: [...clause.bits, NOTHING] }, 'asks', 'could') || clause.bits.some(bit => areSigns(bit) && says(bit, 'asks', 'could'))
const NOTHING: Bit = { words: [], says: new Set() }
/** They hold it: they say so, or they take an order back. */
const isHeld = (clause: Clause): boolean => isPlain(clause, 'stop') || (has(clause, 'no', 'stop') && has(clause, ...ANY_ORDER))
/** "…, ok?" after an order asks nothing. */
const isTag = (clause: Clause): boolean => clause.asked && clause.bits.every(isKnown) && has(clause, 'yes', 'thanks') && !has(clause, 'asks', 'could', ...ANY_ORDER)
/** An order that stands, whether nothing in it is left without understanding, and whether something after it makes one doubt. */
interface Order { isClear: boolean; isSure: boolean }
/** Nothing it hangs on, in it or before it in its sentence, and nothing after it that takes it back. Why something is done, after it, is nothing of this. */
function standing(said: Clause[], order: Clause, kinds: WordKind[], leaves: boolean, isLong: boolean): Order | null {
  const from = order.bits.findIndex(bit => says(bit, ...kinds)), isLoose = (index: number): boolean => order.bits.slice(index).some(bit => !isKnown(bit))
  // It ends where its reason begins, or with a "please" that nothing known comes after.
  const end = order.bits.findIndex((bit, index) => index > from && (bit.isWhy || (says(order.bits[index - 1], 'thanks') && index - 1 > from && isLoose(index))))
  const itself: Clause = { ...order, bits: end < 0 ? order.bits : order.bits.slice(0, end) }, at = said.indexOf(order)
  if (has(itself, 'stop', 'wait', 'first', 'later', 'when', 'told', 'no', ...(leaves ? ['but', 'change'] as const : []))) return null
  if (said.slice(0, at).some((clause, index) => clause.sentence === order.sentence && (index === at - 1 ? has(clause, 'wait', 'first', 'when', 'told') : isPlain(clause, 'wait', 'first', 'when', 'told')))) return null
  const after = said.slice(at + 1)
  if (after.some((clause, index) => isHeld(clause) || has(clause, 'first') || (has(clause, 'told') && index < 2) || (has(clause, 'when') && clause.sentence === order.sentence)
    || (has(clause, 'later') && (has(clause, 'but') || clause.bits.every(bit => says(bit, 'later', 'fine', 'thanks')))))) return null
  // In a long message, what comes after it may be the story of why it is not one.
  const isDoubtful = (clause: Clause): boolean => has(clause, 'wait', 'when', 'told') || (isLong && clause.sentence !== order.sentence && !clause.bits.every(isKnown))
  return { isClear: itself.bits.every(isKnown), isSure: !(end > 0 && !order.bits[end]!.isWhy) && !after.some(isDoubtful) }
}

/** Less than half of it is known here: it may be a yes in a language these words are not in, and asking again would get the same. */
function isForeign(said: Clause[]): boolean {
  const bits = said.flatMap(clause => clause.bits), size = (all: Bit[]): number => all.reduce((sum, { words }) => sum + words.length, 0)
  return size(bits.filter(isKnown)) * 2 < size(bits)
}

/** What a message says when they were asked to say yes to `act`. */
export function readAs(message: string, act: YesTo): Reading {
  const all = clausesOf(message), said = all.filter(({ asked }) => !asked), leaves = act === 'deliver', isLong = message.trim().length > SHORT_UP_TO
  const best = (...kinds: WordKind[]): Order | undefined => said.filter(clause => has(clause, ...kinds)).map(clause => standing(said, clause, kinds, leaves, isLong)).filter(order => order !== null)
    .sort((one, other) => Number(other.isClear) + Number(other.isSure) - Number(one.isClear) - Number(one.isSure))[0]
  const order = best(...ORDERS[act]), goes = leaves ? best('go') : best('go', 'deliver')
  if (!said.length || (all.some(clause => clause.asked && !isTag(clause)) && !order && (leaves || !goes))) return 'question'
  if (leaves && said.some(clause => isPlain(clause, 'change'))) return 'more'
  if (order) return order.isClear && order.isSure && !said.some(isHeld) ? 'yes' : 'look'
  if (act === 'build' && best('save')) return 'only-save'
  if (said.some(isHeld)) return 'wait'
  const isWhole = said.every(clause => clause.bits.every(isKnown) && (!has(clause, 'no') || clause.bits.length === 1)), hangs = said.some(clause => has(clause, 'but'))
  if (goes && !leaves) return goes.isClear && goes.isSure ? 'yes' : 'look'
  if (goes) return !goes.isClear || hangs ? 'more' : isWhole && goes.isSure ? 'yes' : 'look'
  if (said.some(clause => has(clause, 'wait', 'first', 'later', 'when'))) return 'wait'
  const agreed = said.findIndex(clause => clause.bits.every(isKnown) && has(clause, 'yes'))
  if (said.some(clause => has(clause, 'told') || (has(clause, 'no') && clause.bits.length === 1))) return 'unclear'
  if (agreed < 0) return isForeign(said) || (!leaves && !isWhole) ? 'look' : 'unclear'
  if (leaves && said.slice(agreed).some(clause => has(clause, 'but'))) return 'more'
  return isWhole && !said.some(clause => has(clause, 'no', 'but', 'change', 'seen')) ? 'yes' : 'look'
}

/** All it does is ask to know: "how would it look in English?" changes nothing. "Can you…?" and "what if…?" ask for something. */
export function onlyAsks(message: string): boolean {
  const clauses = clausesOf(message), wantsToKnow = (clause: Clause): boolean => clause.asked && has(clause, 'asks') && !has(clause, 'could')
  return clauses.some(wantsToKnow) && clauses.every(clause => wantsToKnow(clause) || (clause.asked ? !has(clause, 'could', 'no', 'stop', 'change') : clause.bits.every(isKnown) && !has(clause, 'stop', 'change', ...ANY_ORDER)))
}

/**
 * What a message says when it is to ask for something these words have no name for: to throw a Spec away, to close it, or
 * what they were asked in the conversation. A question does not ask for it, nor does one with a "no" or a "not yet" in it.
 */
export function readOrder(message: string): 'yes' | 'look' | 'question' | 'wait' {
  const clauses = clausesOf(message)
  if (onlyAsks(message) || (clauses.length && clauses.every(clause => clause.asked && !isTag(clause)))) return 'question'
  if (clauses.some(clause => has(clause, 'no', 'stop', 'wait', 'first', 'later', 'when'))) return 'wait'
  // "Yes, erase it": it opens with the yes, and what comes after it takes nothing back.
  const isAgreed = message.trim().length <= SHORT_UP_TO && !!clauses[0] && clauses[0].bits.every(isKnown) && has(clauses[0], 'yes') && !clauses.some(clause => (clause.asked && !isTag(clause)) || has(clause, 'but', 'told'))
  return isAgreed || readAs(message, 'build') === 'yes' ? 'yes' : 'look'
}
