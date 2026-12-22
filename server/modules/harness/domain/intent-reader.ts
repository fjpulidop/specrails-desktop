/**
 * The fresh reader of an Intent: a model that was not in the conversation and gets
 * only the Intent, exactly as an agent on a rail will get the Spec. It marks what
 * cannot be observed, what the criteria leave uncovered and what it would have to
 * guess. It marks; it never rewrites.
 *
 * Pure: the prompt it is given and how its answer is read.
 */
import { activeCriteria, type ReaderFinding, type SpecRecord } from '../../specs/domain/spec-record'

interface ReaderScope { full: boolean; body: boolean; criteria: string[] }
export const READER_MARK_LIMIT = 8
/** What a criterion can hold: a longer suggestion could not become one, and cut short it would say something else. */
const SUGGESTION_LIMIT = 600

export const READER_SYSTEM_PROMPT = `You are reading a specification that someone else wrote. You were not in the conversation that produced it and you cannot ask anything: read it as the one who has to build it with nothing but this text.

Look for three things:
1. A criterion that cannot be observed. A criterion is observable when someone can look at the finished work and answer yes or no without guessing what was meant. A criterion marked "for the person to judge" is allowed to be subjective: never mark it for that.
2. A part of the outcome that no criterion would catch if it were missing.
3. Something you would have to guess in order to build it. Put it as a question.

Rules:
- Mark only what would change what gets built or how it is judged. No remarks on style or wording that is merely improvable.
- Do not propose how to build it and do not rewrite the rest of the specification.
- A mark about a criterion or about coverage always carries a suggestion: the full text of one criterion, exactly as it would stand in the list. It is put there as it is, with nobody editing it. So it is never advice about the criterion ("replace…", "define…"), offers no alternatives or examples to choose from, and has no blank or placeholder. It does not start with an identifier ("C2:"). For a criterion, it replaces the whole text: keep everything in it that was already fine. Where a value is missing, put a reasonable one that fits the rest. At most ${SUGGESTION_LIMIT} characters.
- At most one mark for each criterion: say everything about it there.
- When only the author can know something (a name, a list, a file, an account), do not make it up in a suggestion: put it as a question.
- What is fine gets no mark. An empty list is a good answer.
- At most ${READER_MARK_LIMIT} marks, the most important first.
- Write every mark and suggestion in the language the specification is written in: the person reads them beside their own text.

Answer with JSON only, in this shape:
{"marks":[{"about":"criterion","criterion":"C2","text":"why it cannot be observed","suggestion":"an observable wording"},{"about":"coverage","text":"what no criterion covers","suggestion":"the criterion that would cover it"},{"about":"question","text":"what you would have to guess"}]}`

/** The Intent as the reader sees it. */
export function intentText(record: SpecRecord): string {
  const list = (title: string, items: readonly string[]): string => items.length ? `${title}:\n${items.map(item => `- ${item}`).join('\n')}` : `${title}: none`
  return [
    `Title: ${record.title}`, `Problem: ${record.problem}`, `Outcome: ${record.outcome}`,
    'Criteria:\n' + activeCriteria(record).map(criterion => `- ${criterion.id}${criterion.kind === 'judgement' ? ' (for the person to judge)' : ''}: ${criterion.text}`).join('\n'),
    list('Constraints', record.constraints), list('Out of scope', record.outOfScope),
    ...(record.openQuestions.length ? ['Questions already settled:\n' + record.openQuestions.map(item => `- ${item.question} ${item.answer ? `Answer: ${item.answer}` : item.delegated ? 'Left for the builder to decide.' : 'Not answered.'}`).join('\n')] : []),
  ].join('\n\n')
}

/** How many earlier remarks of each kind the reader is reminded of: the latest ones. */
export const READER_MEMORY_LIMIT = 12
/**
 * What an earlier reading already said about the specification as a whole. A fresh reader
 * does not remember it, so without this it raises again what the author set aside, and
 * "it is fine as it is" would have to be said at every reading.
 */
function earlierRemarks(record: SpecRecord): string {
  const about = (state: 'dismissed' | 'open'): string[] => record.marks.filter(mark => mark.state === state && mark.about !== 'criterion').slice(-READER_MEMORY_LIMIT).map(mark => `- ${mark.text}`)
  const aside = about('dismissed'), waiting = about('open')
  return [
    ...(aside.length ? [`The author already read these remarks and decided the specification is fine as it is on each of them. Do not raise them again, in these words or in others:\n${aside.join('\n')}`] : []),
    ...(waiting.length ? [`These remarks are already in front of the author. Do not repeat them:\n${waiting.join('\n')}`] : []),
  ].join('\n\n')
}

export function readerUserPrompt(record: SpecRecord, scope: ReaderScope): string {
  const earlier = earlierRemarks(record)
  if (scope.full) return [intentText(record), earlier].filter(Boolean).join('\n\n')
  const parts = [scope.criteria.length ? `the criteria ${scope.criteria.join(', ')}` : '', scope.body ? 'whether the criteria as a whole cover the outcome, and what would have to be guessed' : ''].filter(Boolean)
  return [`${intentText(record)}\n\nThis specification was read before and only part of it changed. Judge only ${parts.join('; and ')}. Do not mark anything else: it was already accepted.`, earlier].filter(Boolean).join('\n\n')
}

function jsonIn(text: string): unknown {
  const start = text.indexOf('{'), end = text.lastIndexOf('}')
  if (start === -1 || end <= start) return undefined
  try { return JSON.parse(text.slice(start, end + 1)) } catch { return undefined }
}

/**
 * The reader's answer as findings, kept inside what it was asked to judge. `undefined`
 * when the answer is not the JSON it was asked for: that is a failure of the check,
 * never "no marks".
 */
export function parseReaderAnswer(text: string, record: SpecRecord, scope: ReaderScope): ReaderFinding[] | undefined {
  const parsed = jsonIn(text)
  const marks = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as { marks?: unknown }).marks : undefined
  if (!Array.isArray(marks)) return undefined
  const known = new Set(activeCriteria(record).map(criterion => criterion.id))
  const judgement = new Set(activeCriteria(record).filter(criterion => criterion.kind === 'judgement').map(criterion => criterion.id))
  const findings: ReaderFinding[] = []
  for (const entry of marks) {
    if (findings.length >= READER_MARK_LIMIT) break
    if (!entry || typeof entry !== 'object') continue
    const mark = entry as { about?: unknown; criterion?: unknown; text?: unknown; suggestion?: unknown }
    const text = typeof mark.text === 'string' ? mark.text.trim().slice(0, 600) : ''
    if (!text) continue
    // The list numbers its criteria: an identifier written into the wording ("C4: …") would be there twice.
    const suggested = typeof mark.suggestion === 'string' ? mark.suggestion.trim().replace(/^C\d+\s*[:.)–-]\s*/, '') : ''
    const suggestion = suggested && suggested.length <= SUGGESTION_LIMIT ? suggested : undefined
    if (mark.about === 'criterion') {
      const id = typeof mark.criterion === 'string' ? mark.criterion.trim() : ''
      // A criterion it was not asked about, or one that is the person's to judge, is not its to mark.
      if (!known.has(id) || judgement.has(id) || !(scope.full || scope.criteria.includes(id))) continue
      findings.push({ about: 'criterion', criterionId: id, text, ...(suggestion ? { suggestion } : {}) })
    } else if (mark.about === 'coverage' || mark.about === 'question') {
      if (!(scope.full || scope.body)) continue
      findings.push({ about: mark.about, text, ...(mark.about === 'coverage' && suggestion ? { suggestion } : {}) })
    }
  }
  return findings
}
