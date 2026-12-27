/**
 * Which messages of a mission the person wrote, and whether they wrote the words an agent says they did.
 *
 * A destructive action of a live in-app turn runs only after the person's yes (server/mcp/v2/core/registry.ts):
 * the agent asks in its reply, ends the turn, and resends with the confirm token once the person answered. The server
 * checks that a message of the person arrived after the token was issued; nothing app-authored counts.
 *
 * What only the person decides about a Spec can also be done in their words: the agent copies them, and they are
 * looked for in what the person wrote.
 */
import type { DbInstance } from '../../../db'
import type { Said } from '../../specs/domain/spec-record'
import { CODE, QUOTATIONS, QUOTED_LINES, SHORT_UP_TO } from '../domain/person-yes'

/**
 * The context ref an automatic, app-authored turn carries (a session continued in a
 * fresh one, a rail supervisor's turn): clients render it as a muted briefing, never
 * as the person's speech. The value is on the wire and in stored messages.
 */
export const AUTOMATIC_TURN_REF_KIND = 'system-briefing'

/** The turn a continue the person scheduled at a usage-limit reset sends (app-authored text). */
export const LIMIT_CONTINUE_PROMPT = 'Your usage limit has reset. Continue where you left off: check what the last turn completed before repeating any step.'

/** SQLite `datetime('now')` text (UTC, seconds) of a time, floored to its second. */
function sqliteSecond(ms: number): string {
  return new Date(Math.floor(ms / 1000) * 1000).toISOString().slice(0, 19).replace('T', ' ')
}

function parseJson(raw: string | null | undefined): unknown {
  if (!raw) return null
  try { return JSON.parse(raw) as unknown } catch { return null }
}

/** A ref list that marks an automatic turn (its kind, or the automatic flag it carries). */
function automaticRefs(value: unknown): boolean {
  if (!Array.isArray(value)) return false
  return value.some((ref) => {
    if (!ref || typeof ref !== 'object') return false
    const row = ref as { kind?: unknown; metadata?: { automatic?: unknown } | null }
    return row.kind === AUTOMATIC_TURN_REF_KIND || row.metadata?.automatic === true
  })
}

/** A user message that Specrails wrote by itself. `refs`: what it names. */
export const isAppAuthored = (content: string, refs: unknown): boolean => content === LIMIT_CONTINUE_PROMPT || automaticRefs(refs)

interface Row {
  id: string
  content: string
  created_at: string
  context_refs: string | null
  turn_origin: string | null
  source_message_id: string | null
  remote_files: string | null
  by_order: string | null
  surface: string | null
  queue_id: string | null
  input_status: string | null
  input_created_at: string | null
  input_options: string | null
}

/**
 * The messages the person wrote in this conversation strictly after `sinceMs`, the latest first, counted in whole
 * seconds (a message stored in the same second does not count). Only a user message the agent received counts:
 * - not an automatic turn (a ref of kind `AUTOMATIC_TURN_REF_KIND`, or flagged automatic: rail
 *   supervisor, session continuation, network resume), not a turn Core started on its own
 *   (`turn_origin` subagent/system), not the scheduled limit continue, not history copied by a fork,
 *   not one that came from another computer (`remote_files` is only null in what was written here):
 *   what they said there is no answer to what is asked here;
 * - when it went through the input queue: delivered (not cancelled or interrupted), accepted after
 *   `sinceMs` (a message written before and delivered later does not count) and not sent by
 *   another mission's agent (`byAgent`);
 * - on a phone or another computer of theirs (`by_order`) it is the same as here, once this computer accepts
 *   orders from it, unless the agent said something that had not reached them when they wrote it (`unseen`).
 */
function personMessages(db: DbInstance, conversationId: string, sinceMs: number): Row[] {
  if (!Number.isFinite(sinceMs)) return []
  const since = sqliteSecond(sinceMs)
  return messagesSince(db, conversationId, since).filter((row) => !row.source_message_id && row.remote_files === null
    && isWritten(row) && !isUnseen(row) && (row.input_status === null || (row.input_created_at !== null && row.input_created_at > since)))
}
/** The user messages of a conversation after that second, the latest first. */
const messagesSince = (db: DbInstance, conversationId: string, since: string): Row[] => db.prepare(`SELECT m.id, m.content, m.created_at, m.context_refs, m.turn_origin, m.source_message_id, m.remote_files, m.by_order, m.surface,
      i.queue_id, i.status AS input_status, i.created_at AS input_created_at, i.options_json AS input_options
    FROM agent_messages m LEFT JOIN agent_inputs i ON i.message_id = m.id
    WHERE m.conversation_id = ? AND m.role = 'user' AND substr(m.created_at, 1, 19) > ? ORDER BY m.created_at DESC, m.rowid DESC`).all(conversationId, since) as Row[]
/** The agent received it, and neither Specrails nor another mission's agent wrote it. */
function isWritten(row: Row): boolean {
  if (row.turn_origin === 'subagent' || row.turn_origin === 'system' || isAppAuthored(row.content, parseJson(row.context_refs))) return false
  if (row.input_status === null) return true
  const options = parseJson(row.input_options) as { byAgent?: unknown; contextRefs?: unknown } | null
  return row.input_status === 'delivered' && options?.byAgent !== true && !automaticRefs(options?.contextRefs)
}
/** Sent from a phone or another computer before what the agent said last was in front of them. */
const isUnseen = (row: Row): boolean => (parseJson(row.input_options) as { unseen?: unknown } | null)?.unseen === true

/** How much of what was written somebody who was not there is given: the first message, which says what it is about, and the latest ones. */
const WRITTEN_CHARS = 6_000, FIRST_CHARS = 2_000
/**
 * What was asked for in this mission after `since` (or from the start), in order, for whoever has to understand what came
 * of it. Wherever it was written, and also what an assistant outside the app wrote for the person: these words answer
 * nothing, so they are never a yes (`personSaid`).
 */
export function whatWasWritten(db: DbInstance, conversationId: string, since?: string): string[] {
  const short = (text: string, most: number): string => text.length > most ? `${text.slice(0, most - 1).trimEnd()}…` : text
  try {
    const texts = messagesSince(db, conversationId, since ? sqliteSecond(Date.parse(since)) : '').filter((row) => isWritten(row) && !wordedByTheApp(row)).map((row) => row.content.trim()).filter(Boolean)
    if (!texts.length) return []
    const first = short(texts.pop()!, FIRST_CHARS), latest: string[] = []
    let left = WRITTEN_CHARS - first.length
    for (const text of texts) {
      const kept = short(text, FIRST_CHARS)
      if (kept.length > left) break
      latest.unshift(kept)
      left -= kept.length
    }
    return [first, ...latest]
  } catch { return [] }
}

/** Whether the person wrote a message in this conversation after `sinceMs`. Never throws: a failing read counts as "not written". */
export function personWroteSince(db: DbInstance, conversationId: string, sinceMs: number): boolean {
  try { return personMessages(db, conversationId, sinceMs).length > 0 } catch { return false }
}

/** Nobody has read what was put in front of them this recently. */
const NOT_READ_YET_MS = 3_000
/** From when on what the person writes can be about what they were shown at `shownAt`: what was sent sooner was typed before seeing it. */
export const answersFrom = (shownAt: string): number => Date.parse(shownAt) + NOT_READ_YET_MS

/** When its agent had last told them something that they could read before writing that message, wherever it was in the queue since. */
export function toldBefore(db: DbInstance, conversationId: string, { messageId }: Pick<Said, 'messageId'>): string | undefined {
  try {
    const wrote = db.prepare('SELECT COALESCE(i.created_at, m.created_at) FROM agent_messages m LEFT JOIN agent_inputs i ON i.message_id = m.id WHERE m.id = ? AND m.conversation_id = ?').pluck().get(messageId, conversationId) as string | undefined
    const readBy = wrote && new Date(Date.parse(isoOf(wrote)) - NOT_READ_YET_MS).toISOString().replace('T', ' ').replace('Z', '')
    const told = readBy && db.prepare("SELECT created_at FROM agent_messages WHERE conversation_id = ? AND role = 'assistant' AND created_at <= ? ORDER BY created_at DESC, rowid DESC LIMIT 1").pluck().get(conversationId, readBy) as string | undefined
    return told ? isoOf(told) : undefined
  } catch { return undefined }
}

/** An assistant outside the app wrote it for the person, in a mission: its words, not theirs. */
const fromOutside = (row: Row): boolean => row.surface === 'mcp' || (parseJson(row.input_options) as { surface?: unknown } | null)?.surface === 'mcp'
/**
 * The person pressed a button and the app worded it, by how its key begins: to go on with a turn that was cut (`resumeQueueId`
 * in the client), or to have defined what comes after an Intent (`REST_KEY` in the harness).
 */
const WORDED_BY_THE_APP = ['resume-', 'define-later:']
const wordedByTheApp = (row: Row): boolean => WORDED_BY_THE_APP.some((key) => row.queue_id?.startsWith(key))

/**
 * What the person wrote in the words an agent copied (`quote`), in this conversation and after `sinceMs`: those same
 * words as they wrote them, and in which message. Null when they did not write them, or somebody else did.
 */
export function personSaid(db: DbInstance, conversationId: string, sinceMs: number, quote: string): Said | null {
  try {
    for (const row of personMessages(db, conversationId, sinceMs)) {
      const text = fromOutside(row) || wordedByTheApp(row) ? null : quotedFrom(row.content, quote)
      if (text !== null) return { text: text.length > SAID_LIMIT ? `${text.slice(0, SAID_LIMIT - 1).trimEnd()}…` : text, at: isoOf(row.created_at), messageId: row.id }
    }
  } catch { /* what cannot be read was not said */ }
  return null
}
/** The last thing they wrote themselves in this conversation after `sinceMs`, whole. */
export function lastTheyWrote(db: DbInstance, conversationId: string, sinceMs = 0): Said | null {
  try {
    const row = personMessages(db, conversationId, sinceMs).find((message) => !fromOutside(message) && !wordedByTheApp(message))
    return row ? { text: row.content, at: isoOf(row.created_at), messageId: row.id } : null
  } catch { return null }
}
/** Those words are in the mission, and an assistant outside the app is who wrote them: whoever refuses them can say what to do instead. */
export function outsiderSaid(db: DbInstance, conversationId: string, sinceMs: number, quote: string): boolean {
  try { return personMessages(db, conversationId, sinceMs).some((row) => fromOutside(row) && quotedFrom(row.content, quote) !== null) } catch { return false }
}
/** Those words are the person's, and leave out something else of what they wrote with them: who refuses them can ask for all of it. */
export function saidInPart(db: DbInstance, conversationId: string, sinceMs: number, quote: string): boolean {
  const wanted = wordsOf(quote)
  if (!wanted.some((word) => word !== ASKS)) return false
  try {
    return personMessages(db, conversationId, sinceMs).some((row) => {
      if (fromOutside(row) || wordedByTheApp(row)) return false
      const words = sentencesOf(row.content).flatMap((sentence) => sentence.words)
      return words.some((word, at) => word.theirs && wanted.every((says, index) => words[at + index]?.says === says))
    })
  } catch { return false }
}
/** The whole message some words are from, where the conversation is. */
export function wholeMessage(db: DbInstance, { text, messageId }: Said): string {
  try { return (db.prepare('SELECT content FROM agent_messages WHERE id = ?').get(messageId) as { content: string } | undefined)?.content ?? text } catch { return text }
}
const isoOf = (sqlite: string): string => new Date(`${sqlite.replace(' ', 'T')}Z`).toISOString()

/** What is kept of their words where the conversation is not. */
const SAID_LIMIT = 600
/** Words, pictures, and the mark that makes a question of what would be an order. */
const WORD = /[\p{L}\p{M}\p{N}]+|\p{Extended_Pictographic}|[?？؟]/gu
const ASKS = '?'
const SENTENCE_END = /[.!?…]+(?=\s|$)|[。！？；]+|;(?=\s|$)|\n+/g

interface Word { says: string; from: number; theirs: boolean }
interface Sentence { from: number; to: number; words: Word[] }

const plain = (word: string): string => /^[?？؟]$/.test(word) ? ASKS : word.normalize('NFKC').toLowerCase()
const wordsOf = (quote: string): string[] => [...quote.matchAll(WORD)].map((found) => plain(found[0]))
/** Whether two texts say the same, word by word. */
export const isSaidTheSame = (one: string, other: string): boolean => wordsOf(one).join(' ') === wordsOf(other).join(' ')

/** A text in its sentences. A short one is a single one, and what stands between quotation marks never ends one. */
function sentencesOf(text: string): Sentence[] {
  const isLong = text.trim().length > SHORT_UP_TO
  const others = [...text.matchAll(QUOTED_LINES), ...text.matchAll(CODE), ...(isLong ? text.matchAll(QUOTATIONS) : [])].map((found) => ({ from: found.index, to: found.index + found[0].length }))
  const isOthers = (at: number): boolean => others.some((part) => at >= part.from && at < part.to)
  const ends = isLong ? [...text.matchAll(SENTENCE_END)].filter((found) => !isOthers(found.index)).map((found) => found.index + found[0].length) : []
  const words = [...text.matchAll(WORD)].map((found): Word => ({ says: plain(found[0]), from: found.index, theirs: !isOthers(found.index) }))
  let from = 0
  return [...ends, text.length].flatMap((to) => {
    const sentence = { from, to, words: words.filter((word) => word.from >= from && word.from < to) }
    from = to
    return sentence.words.length ? [sentence] : []
  })
}

/**
 * The part of `message` that says what `quote` says, as it is written in it: all of it when it is short, else whole
 * sentences, one after another, at least one of them their own. Case, spaces, punctuation and quotation marks do not count.
 */
export function quotedFrom(message: string, quote: string): string | null {
  const wanted = wordsOf(quote)
  if (!wanted.some((word) => word !== ASKS)) return null
  const sentences = sentencesOf(message)
  for (const [first, { from }] of sentences.entries()) {
    const words: Word[] = []
    for (const sentence of sentences.slice(first)) {
      words.push(...sentence.words)
      if (words.length > wanted.length || words.some((word, index) => word.says !== wanted[index])) break
      if (words.length === wanted.length) return words.some((word) => word.theirs) ? message.slice(from, sentence.to).trim() : null
    }
  }
  return null
}
