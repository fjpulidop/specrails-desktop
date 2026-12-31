/**
 * Whether what the person wrote is a yes. An agent brings their words to save an Intent, to have it built or to deliver
 * it, and here only the words are looked at: no model is asked, and it takes no time.
 *
 * It errs on the side of asking: "shall I deliver it?" once more costs a word, and what is delivered leaves the computer.
 * So nothing is a yes because it does not look like a no. And where there is a yes with something beside it that these
 * words do not say, whoever brought it reads the whole message once more before the person is asked again. People tell
 * things around a yes: "tomorrow", "my wife says" or "I had no time" take it back when they are said of it, and not when
 * they are part of a story, that is, of words that nobody knows here.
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
/** What is said between two pauses, in which sentence, and whether it is a question, by its mark or by its words. `isSo`: it is what they make of what came before ("so deliver it"). `isNext`: it comes right after an order, without a pause ("do it later in the evening"). */
interface Clause { bits: Bit[]; sentence: number; asked: boolean; isSo?: boolean; isNext?: boolean }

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
const PARTS = /(?<run>[\p{L}\p{M}\p{N}]+|\p{Extended_Pictographic}|\uE000)|(?<opens>¿)|(?<asks>[?？؟]+)|(?<ends>[.!…]+(?=\s|$)|;(?=\s|$)|[。！；\n]+)|(?<pause>[,，、:：()（）—–]|\s-\s|(?<=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー])[ \u3000]+(?=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]))/gu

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
const IN_HIRAGANA = /^\p{Script=Hiragana}+$/u, PICTURE = /\p{Extended_Pictographic}/u
/** The longest phrases that are known, one after another. */
function phrasesIn(words: string[]): Found[] {
  const found: Found[] = [], spoken = words.filter(word => !PICTURE.test(word)).length
  for (let at = 0; at < words.length;) {
    let length = Math.min(longest, words.length - at), meanings: Meaning[] = []
    // In hiragana the end of a word that is not known looks like another one: "しまって" is not "まって".
    const isInside = !!found.at(-1) && !found.at(-1)!.meanings.length && IN_HIRAGANA.test(words[at - 1]!)
    for (; length > 0; length -= 1) {
      const key = words.slice(at, at + length).join(' ')
      meanings = (PHRASES.get(key) ?? PHRASES.get(key.replaceAll(SI, 'si')) ?? []).filter(({ alone }) => !alone || length === spoken)
      if (isInside && IN_HIRAGANA.test(key.replaceAll(' ', '')) && !meanings.some(({ kind }) => kind === 'so')) meanings = []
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
const ABROAD: WordKind[] = ['yes', 'go', 'save', 'build', 'deliver', 'no', 'stop', 'yet', 'thanks']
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
  const all = stretches.flatMap(({ words, ...where }) => {
    const bits = phrasesIn(words.map(word => meant(word, languages))).map(bitOf), clauses: Clause[] = [{ bits: [], ...where }]
    for (const [index, bit] of bits.entries()) {
      // "I want to watch, so let's build it here": what comes after the "so" is said apart. "It is so lovely" is one thing.
      const isSo = says(bit, 'so') && says(bits.slice(index + 1).find(other => !says(other, 'fine', 'only', 'thanks')), ...ANY_ORDER)
      // "Do it on your own then I look": what comes next is another thing. "Do it later" is not.
      const isNext = says(bit, 'then') && index + 1 < bits.length && has(clauses.at(-1)!, 'how', ...ANY_ORDER)
      if (says(bit, 'and') || (isSo && clauses.at(-1)!.bits.length) || isNext) clauses.push({ bits: [], ...where, ...(isNext ? { isNext } : {}) })
      if (!says(bit, 'and')) clauses.at(-1)!.bits.push(inPlace(bit, bits[index - 1], bits[index + 1]))
      if (says(bit, 'so') && clauses.at(-1)!.bits.length < 2) clauses.at(-1)!.isSo = true
    }
    return clauses.filter(clause => clause.bits.length).map(({ bits, ...clause }) => ({ ...clause, bits: bits.map((bit, at) => says(bit, 'wants') ? { ...bit, says: isWhatTheyWant(bits, at) ? HOLDS_NOTHING : HOLDS_IT } : bit) }))
  })
  // "My mother, who trusts no screen", "nothing bothered me, which is rare": it goes on with what it was telling. In Chinese
  // and Japanese what asks is in any place, and says "whoever" as well as "who": it asks where the sentence ends.
  const goesOn = (clause: Clause, index: number): boolean => clause.bits.some(areSigns) ? all[index + 1]?.sentence === clause.sentence
    : all[index - 1]?.sentence === clause.sentence && !isWhole(all[index - 1]!)
  // "Deliver it, ok?" asks nothing of what is done. "You deliver it, right?" and "can you deliver it, ok?" do.
  const isBeforeTag = (clause: Clause): boolean => { const last = all.filter(({ sentence }) => sentence === clause.sentence).at(-1)!; return last !== clause && last.bits.every(bit => says(bit, 'heard')) }
  return all.map((clause, index) => ({ ...clause, asked: (clause.asked && !isBeforeTag(clause)) || (wonders(clause) && !goesOn(clause, index)) }))
}
const HOLDS_NOTHING: ReadonlySet<WordKind> = new Set(['fine']), HOLDS_IT: ReadonlySet<WordKind> = new Set(['wait'])
/** What they want is to have it done, how, or when: nothing is between that and the "I want" that is not understood. In Chinese and Japanese the "I want" may come after it. */
function isWhatTheyWant(bits: Bit[], at: number): boolean {
  const leads = (others: Bit[]): boolean => says(others.find(other => !isKnown(other) || !says(other, 'fine') || says(other, 'how')), 'save', 'build', 'go', 'how', 'later')
  // "Here, better", and not "do it better".
  return leads(bits.slice(at + 1)) || (areSigns(bits[at]!) && leads(bits.slice(0, at).reverse())) || (at === bits.length - 1 && says(bits[at - 1], 'how'))
}
/** What some words say, knowing what is beside them. */
function inPlace(bit: Bit, before: Bit | undefined, after: Bit | undefined): Bit {
  // "Si" without its accent opens a condition, unless nothing hangs on it: it ends there, or an order or a "please" comes next.
  if (bit.words.length === 1 && bit.words[0] === 'si' && says(bit, 'yes', 'when')) return { ...bit, says: new Set([!after || says(after, ...ANY_ORDER, 'how', 'thanks') ? 'yes' : 'when']) }
  // "Guárdala que hoy no puedo": right after an order it opens its reason.
  if (bit.words.length === 1 && /^(?:que|che)$/.test(bit.words[0]!) && says(before, ...ANY_ORDER)) return { ...bit, isWhy: true }
  // "The build", "the save button", "el botón de guardar": it names a thing.
  if (bit.words.length === 1 && says(bit, ...ANY_ORDER) && !areSigns(bit) && says(before, 'names')) return { ...bit, says: new Set() }
  if (areSigns(bit) && says(bit, ...ANY_ORDER) && after && areSigns(after) && says(after, 'names')) return { ...bit, says: new Set() }
  return bit
}

/** What says by itself what is asked for. */
const ORDERS: Record<YesTo, WordKind[]> = { save: ['save', 'build'], build: ['build'], deliver: ['deliver'] }
const has = ({ bits }: Clause, ...kinds: WordKind[]): boolean => bits.some(bit => says(bit, ...kinds))
const isKnown = (bit: Bit): boolean => bit.says.size > 0 && !says(bit, 'which')
/** Nothing in it is left without understanding. */
const isWhole = ({ bits }: Clause): boolean => bits.every(isKnown)
/** How many of its words nobody knows here. A sign is about half a word. */
const unknownIn = (bits: Bit[]): number => bits.reduce((sum, bit) => sum + (isKnown(bit) ? 0 : areSigns(bit) ? 0.5 : 1), 0)
const saysNothing = ({ says: kinds }: Bit): boolean => [...kinds].some(kind => kind === 'yes' || kind === 'but' || kind === 'and' || kind === 'so' || kind === 'thanks' || kind === 'fine' || kind === 'seen')
/** Said plainly: nothing else is in the clause, or it opens with it. In the middle of a story the same words are about something else. */
const isPlain = (clause: Clause, ...kinds: WordKind[]): boolean => has(clause, ...kinds) && (isWhole(clause) || says(clause.bits.find(bit => says(bit, ...kinds) || !isKnown(bit) || !saysNothing(bit)), ...kinds))
/** A question without its mark: it opens with what is asked. In "build it as you described" it does not. */
const wonders = (clause: Clause): boolean => isPlain({ ...clause, bits: [...clause.bits, NOTHING] }, 'asks', 'could') || clause.bits.some(bit => areSigns(bit) && says(bit, 'asks', 'could'))
const NOTHING: Bit = { words: [], says: new Set() }
/** They hold it: they say so, or they take an order back. */
const isHeld = (clause: Clause): boolean => isPlain(clause, 'stop') || clause.bits.some((bit, at) => says(bit, 'no', 'stop', 'yet') && clause.bits.some((order, index) => says(order, ...ANY_ORDER) && (at <= index || clause.bits.slice(index, at).every(isKnown))))
/** "…, ok?" after an order asks nothing. */
const isTag = (clause: Clause): boolean => clause.asked && isWhole(clause) && has(clause, 'yes', 'thanks', 'heard') && !has(clause, 'asks', 'could', ...ANY_ORDER)
/** An order that stands, or a yes: where it is, whether nothing in it is left without understanding, whether something around it makes one doubt, and whether a "but" hangs on it. */
interface Order { clause: Clause; isClear: boolean; isSure: boolean; hangs: boolean }
/** Nothing it hangs on, in it or before it in its sentence, and nothing after it that takes it back. Why something is done, after it, is nothing of this. */
function standing(said: Clause[], order: Clause, kinds: WordKind[], leaves: boolean, isLong: boolean): Order | null {
  const from = order.bits.findIndex(bit => says(bit, ...kinds)), isLoose = (index: number): boolean => order.bits.slice(index).some(bit => !isKnown(bit))
  // "Ship it before Friday" says by when, and "before you ship it" what comes first. In Chinese and Japanese it is the other way round.
  const isBy = (bit: Bit, index: number): boolean => says(bit, 'by') && (areSigns(bit) ? index < from : index > from)
  // It goes from its deadline, or to it, and ends where its reason begins or with a "please" that nothing known comes after.
  const start = Math.max(0, ...order.bits.map((bit, index) => areSigns(bit) && isBy(bit, index) ? index + 1 : 0))
  const end = order.bits.findIndex((bit, index) => index > from && (bit.isWhy || isBy(bit, index) || (says(order.bits[index - 1], 'thanks') && index - 1 > from && isLoose(index))))
  const itself: Clause = { ...order, bits: order.bits.slice(start, end < 0 ? undefined : end) }, at = said.indexOf(order), isNear = ({ sentence }: Clause): boolean => sentence === order.sentence
  if (has(itself, 'stop', 'yet', 'wait', 'later', 'when', 'told', 'no', ...(leaves ? ['but', 'change'] as const : []))) return null
  // "I was about to tell you to deliver it": what opens with something else is an order only when nothing in the whole message
  // holds it. In Japanese the verb comes last, and what it opens with is what it is done to.
  const isLast = order.bits[from]!.words.some(word => IN_HIRAGANA.test(word))
  if (unknownIn(isLast ? order.bits.slice(from + 1) : order.bits.slice(start, from)) > 1 && said.some(clause => has(clause, 'stop', 'yet', 'wait', 'first', 'later', 'when', 'told'))) return null
  // "My partner says deliver it" is hers, and "my partner says it is lovely, so deliver it" is theirs.
  const before = said.slice(0, at).filter(isNear), last = before.at(-1)
  if (last && ((has(last, 'first', 'when', 'told') && !order.isSo) || (has(last, 'wait') && isWhole(last)))) return null
  if (before.slice(0, -1).some(clause => isPlain(clause, 'wait', 'first', 'when', 'told'))) return null
  const after = said.slice(at + 1)
  // Words that are not known here, in it or, in another sentence, before it: "but that another day" is said of the photos it was telling of.
  const tells = (clause: Clause): boolean => !isWhole(clause) || (!isNear(clause) && unknownIn(after.slice(0, after.indexOf(clause)).filter(({ sentence }) => sentence === clause.sentence).flatMap(({ bits }) => bits)) > 1)
  // "Deliver it, says my boss", and not "deliver it, my boss says it is lovely".
  const isTheirs = (clause: Clause, index: number): boolean => has(clause, 'told') && (isNear(clause) ? index < 2 && !clause.bits[0]!.isWhy && !has(clause, 'thanks', 'seen') : index === 0 && has(clause, 'whose'))
  const holds = (clause: Clause): boolean => has(clause, 'yet') || (has(clause, 'first') && !has(clause, 'go', ...kinds)) || (has(clause, 'when') && isNear(clause))
    || (has(clause, 'later') && (has(clause, 'but') || clause.bits.every(bit => says(bit, 'later', 'fine', 'thanks'))))
  if (after.some((clause, index) => isHeld(clause) || isTheirs(clause, index) || (holds(clause) && !tells(clause)))) return null
  // In a long message, what comes after it may be the story of why it is not one.
  const isDoubtful = (clause: Clause): boolean => has(clause, 'wait', 'when', 'told') || !!clause.isNext || holds(clause) || wonders(clause) || (isLong && !isNear(clause) && !isWhole(clause))
  return { clause: order, isClear: isWhole(itself), isSure: !start && (end < 0 || !!order.bits[end]!.isWhy) && !has(itself, 'first', 'when') && !before.some(clause => has(clause, 'wait', 'told', 'first', 'when')) && !after.some(isDoubtful), hangs: after.some(clause => has(clause, 'but') && (isNear(clause) || !tells(clause))) }
}

/** Next to nothing of it is known here: it may be a yes in a language these words are not in, and asking again would get the same. */
function isForeign(said: Clause[]): boolean {
  const bits = said.flatMap(clause => clause.bits), size = (all: Bit[]): number => all.reduce((sum, { words }) => sum + words.length, 0)
  return !bits.some(areSigns) && size(bits.filter(bit => bit.says.size)) * 3 < size(bits)
}

/** From how many words that nobody knows here on a message tells something around what it answers. */
const A_STORY = 6
/** What a message says when they were asked to say yes to `act`. */
export function readAs(message: string, act: YesTo): Reading {
  const all = clausesOf(message), is = readClauses(all, act, message.trim().length > SHORT_UP_TO)
  return act === 'save' && is !== 'yes' && is !== 'look' ? toKeepIt(all) ?? is : is
}
/** To save it is what is done with what is not for now: "not today, save it for later" asks for it, and "later" answers "shall I just save it?". */
function toKeepIt(all: Clause[]): 'yes' | 'look' | null {
  const said = all.filter(({ asked }) => !asked), at = said.findIndex(clause => isPlain(clause, 'save') && !has(clause, 'no', 'stop', 'yet', 'wait', 'when', 'told', 'asks', 'could'))
  if (at < 0) return said.some(clause => isWhole(clause) && has(clause, 'later')) && !said.some(clause => has(clause, 'yet', 'wait', 'first', 'when', 'told') || isPlain(clause, 'stop')) ? 'look' : null
  if (said.some((clause, index) => (has(clause, 'no') && has(clause, 'save')) || (index > at && isPlain(clause, 'stop')))) return null
  return !has(said[at]!, 'later') && all.every(clause => isTag(clause) || (!clause.asked && isWhole(clause) && !has(clause, 'told', 'but', 'change', 'when'))) ? 'yes' : 'look'
}
function readClauses(all: Clause[], act: YesTo, isLong: boolean): Reading {
  const said = all.filter(({ asked }) => !asked), leaves = act === 'deliver'
  const best = (...kinds: WordKind[]): Order | undefined => said.filter(clause => has(clause, ...kinds)).map(clause => standing(said, clause, kinds, leaves, isLong)).filter(order => order !== null)
    .sort((one, other) => Number(other.isClear) + Number(other.isSure) - Number(one.isClear) - Number(one.isSure))[0]
  const order = best(...ORDERS[act]), goes = leaves ? best('go') : best('go', 'deliver'), yes = best('yes')
  const inSentenceOf = (clause: Clause): Clause[] => said.filter(({ sentence }) => sentence === clause.sentence)
  /** People tell things, and end with what they decide: a yes that opens a sentence, or an order to go on, with nothing after it that holds it. */
  const endsWithYes = (): boolean => {
    const orders: WordKind[] = ['go', ...ORDERS[act]], holds = (clause: Clause): boolean => (clause.asked && !isTag(clause)) || isHeld(clause) || has(clause, 'no', 'yet', 'wait', 'first', 'later', 'when', 'told', ...(leaves ? ['but', 'change'] as const : []))
    // "Your list suits me": it opens the clause, or closes it.
    const isSaid = ({ bits }: Clause): boolean => { const left = bits.filter(bit => !isKnown(bit) || !saysNothing(bit) || says(bit, 'yes')); return says(left[0], 'yes', ...orders) || says(left.at(-1), 'yes', ...orders) }
    const opens = (clause: Clause): boolean => { const all = inSentenceOf(clause); return all.slice(0, all.indexOf(clause)).every(other => isWhole(other) && !holds(other)) }
    const last = said.filter(clause => isSaid(clause) && (has(clause, ...orders) ? standing(said, clause, orders, leaves, isLong) : !holds(clause) && opens(clause))).at(-1)
    return !!last && unknownIn(all.flatMap(({ bits }) => bits)) >= A_STORY && !all.slice(all.findIndex(({ bits }) => bits === last.bits) + 1).some(holds)
  }
  /** What stays here is taken back with a press. Where the order, or the way, is somewhere in what they tell and nothing weighs it, whoever asked reads it. "Here" is also where they are. */
  const isTold = (): boolean => !leaves && unknownIn(all.flatMap(({ bits }) => bits)) >= A_STORY && !all.some(clause => has(clause, 'wait', 'first', 'told') || (clause.asked && !isTag(clause) && !has(clause, 'could')))
    && all.some(clause => clause.bits.some(bit => says(bit, 'go', ...ORDERS[act]) || (says(bit, 'how') && !says(bit, 'fine'))) && !has(clause, 'no', 'stop', 'yet', 'when'))
  const not = (why: NotYes): Reading => endsWithYes() || isTold() ? 'look' : why
  const questions = all.filter(clause => clause.asked && !isTag(clause))
  if (!said.length || (questions.length && !order && (leaves || !goes))) {
    // "Can you just save it?" may be how they ask for it. To deliver, they are asked again.
    const isRequest = (clause: Clause): boolean => isWhole(clause) && !has(clause, 'asks') && has(clause, 'go', 'how', ...ORDERS[act])
    return !leaves && questions.length && questions.every(isRequest) && !said.some(clause => isHeld(clause) || has(clause, 'wait', 'first', 'told')) ? 'look' : not('question')
  }
  // What is missing and they leave for another day is not asked for now.
  const wants = (clause: Clause): boolean => isPlain(clause, 'change') && !inSentenceOf(clause).slice(inSentenceOf(clause).indexOf(clause)).some(other => has(other, 'later', 'yet'))
  if (leaves && said.some(wants)) return not('more')
  const isHeldOnce = said.some(clause => isHeld(clause) || isPlain(clause, 'yet') || (leaves && isPlain(clause, 'change')))
  // "Together and on your own, what is the difference": a question in its very sentence may be all there is.
  const isPlainly = ({ isClear, isSure, clause }: Order): boolean => isClear && isSure && !isHeldOnce && !all.some(other => other.asked && !isTag(other) && other.sentence === clause.sentence)
  if (order) return isPlainly(order) ? 'yes' : 'look'
  // "Go ahead, the photos are for another day": what is left for later may be another thing.
  const saves = act === 'build' ? best('save') : undefined
  if (saves) return goes && has(saves.clause, 'which') ? 'look' : 'only-save'
  if (said.some(isHeld)) return endsWithYes() ? 'look' : 'wait'
  const isAllKnown = said.every(clause => isWhole(clause) && (!has(clause, 'no', 'yet') || clause.bits.length === 1))
  if (goes && !leaves) return isPlainly(goes) ? 'yes' : 'look'
  // "On its own", "here, I want to watch": it answers which way to have it built, and whoever asked knows what they asked.
  // With a yes beside it ("yes, both of them") that is what it is.
  const opens = (clause: Clause): boolean => inSentenceOf(clause).slice(0, inSentenceOf(clause).indexOf(clause) + 1).every(isWhole)
  if (!leaves && !(yes && isPlainly(yes)) && said.some(clause => has(clause, 'how') && opens(clause) && standing(said, clause, ['how'], leaves, isLong))) return 'look'
  if (goes) return !goes.isClear || goes.hangs ? not('more') : isAllKnown && isPlainly(goes) ? 'yes' : 'look'
  // "Yes, please do." as a sentence of its own is one whatever they tell in the others.
  const isApart = !!yes?.isClear && inSentenceOf(yes.clause).every(isWhole)
  if (said.some(clause => has(clause, 'wait', 'first') || (!isApart && has(clause, 'yet', 'later', 'when')))) return not('wait')
  if (said.some(clause => (!isApart && has(clause, 'told')) || (has(clause, 'no') && clause.bits.length === 1))) return not('unclear')
  if (!yes?.isClear) return isForeign(said) || (!leaves && !isLong && !isAllKnown) ? 'look' : 'unclear'
  if (leaves && yes.hangs) return not('more')
  return isAllKnown && yes.isSure && !said.some(clause => has(clause, 'no', 'yet', 'later', 'when', 'told', 'but', 'change', 'seen')) ? 'yes' : 'look'
}

/** All it does is ask to know: "how would it look in English?" changes nothing. "Can you…?" and "what if…?" ask for something. */
export function onlyAsks(message: string): boolean {
  const clauses = clausesOf(message), wantsToKnow = (clause: Clause): boolean => clause.asked && has(clause, 'asks') && !has(clause, 'could')
  return clauses.some(wantsToKnow) && clauses.every(clause => wantsToKnow(clause) || (clause.asked ? !has(clause, 'could', 'no', 'stop', 'yet', 'change') : isWhole(clause) && !has(clause, 'stop', 'yet', 'change', ...ANY_ORDER)))
}

/** They have the work stopped: "stop", "páralo", "can you stop?". Not "don't stop", nor a question about it. */
export function asksToStop(message: string): boolean {
  return !onlyAsks(message) && clausesOf(message).some(clause => isPlain(clause, 'stop') && !has(clause, 'no') && (!clause.asked || has(clause, 'could')))
}

/**
 * What a message says when it is to ask for something these words have no name for: to throw a Spec away, to close it, or
 * what they were asked in the conversation. A question does not ask for it, nor does one with a "no" or a "not yet" in it.
 */
export function readOrder(message: string): 'yes' | 'look' | 'question' | 'wait' {
  const clauses = clausesOf(message)
  if (onlyAsks(message) || (clauses.length && clauses.every(clause => clause.asked && !isTag(clause)))) return 'question'
  if (clauses.some(clause => has(clause, 'no', 'stop', 'yet', 'wait', 'first', 'later', 'when'))) return 'wait'
  // "Yes, erase it": it opens with the yes, and what comes after it takes nothing back.
  const isAgreed = message.trim().length <= SHORT_UP_TO && !!clauses[0] && isWhole(clauses[0]) && has(clauses[0], 'yes') && !clauses.some(clause => (clause.asked && !isTag(clause)) || has(clause, 'but', 'told'))
  return isAgreed || readAs(message, 'build') === 'yes' ? 'yes' : 'look'
}
