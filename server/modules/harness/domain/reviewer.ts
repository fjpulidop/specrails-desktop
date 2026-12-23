/**
 * The independent review of a Spec's work: what the reviewer is told and how its
 * answer is read. Pure.
 *
 * The reviewer judges the work against the Spec, not against a description taken
 * from the code. It converges by construction: one full review; after it, rounds
 * that only check, where the reviewer settles the findings it already made and may
 * open a new one only about what changed since.
 */
import { activeCriteria, type FindingAbout, type ReviewFinding, type ReviewInput, type SpecRecord, type SpecRules } from '../../specs/domain/spec-record'
import type { VerificationResult } from './verification'

export const REVIEW_FINDING_LIMIT = 12
const ABOUT: readonly FindingAbout[] = ['criterion', 'constraint', 'out-of-scope', 'proof', 'amendment', 'defect']

export interface ReviewMaterial {
  record: SpecRecord
  rules: SpecRules
  kind: 'full' | 'check'
  /** One entry per repository: where it is, the commit the work started from and what changed since. */
  repositories: Array<{ id: string; name: string; path: string; baseSha: string; changedFiles: string[]; truncated?: boolean; /** The whole diff, in a file the reviewer can read whatever tools it has. */ diffFile?: string }>
  /** Tests that existed before the work and that it modified or removed. */
  touchedTests: string[]
  verification?: Pick<VerificationResult, 'status' | 'checks' | 'counts'>
  /** Check rounds: the findings still open, and the files that changed since the last review. */
  openFindings?: ReviewFinding[]
  changedSinceLastReview?: string[]
}

export function reviewSystemPrompt(kind: 'full' | 'check'): string {
  const common = `You review work that someone else built against a specification you are given. You did not take part in it. You can read the files of the work and the diff you are pointed to; you change nothing.

What you judge:
- Each criterion: is it met, and does its proof really show it? A proof that passes but checks something else is a finding about the proof.
- The constraints and what was declared out of scope: was any of it broken or touched?
- Each amendment: does it lower what was asked? Say so; an amendment is never a blocking finding, it is for the person to read.
- What was changed that nobody asked for, including tests that existed before and were modified or removed.
- Defects that make the outcome wrong.

A finding blocks when the Spec is not met: a criterion that fails, a proof that does not show its criterion, a broken constraint, a defect that makes the outcome wrong. A defect makes the outcome wrong when it shows in a case the Spec names or in the ordinary use it describes, or when it breaks, in such a case, something that worked before. A case you had to construct to find it, which neither the Spec nor ordinary use reaches, does not block: say it as a note. Do not extend the Spec: what it did not ask for is not owed. Anything else does not block either: it is a note for the person. Style, naming and things you would have done differently are not findings.

Every finding names what it is about and, when it is in the code, the file and line. Its text says what is wrong and, when you can tell, what would put it right. No more than ${REVIEW_FINDING_LIMIT} findings, the ones that block first. Write the summary and every finding in the language the specification is written in: the person reads them beside it.`
  const full = `\n\nThis is the full review. Read the whole change against the whole specification.`
  const check = `\n\nThis is a check after corrections, not a new review. For each finding listed as still open, decide whether it is now resolved. You may open a new finding only about a file that changed since the last review; everything else was already reviewed and stands.`
  const answer = `\n\nAnswer with JSON only:
{"summary":"two or three sentences","resolved":["R1"],"findings":[{"blocking":true,"about":"criterion|constraint|out-of-scope|proof|amendment|defect","ref":"C2","text":"what is wrong","file":"path/in/the/repository","line":12}]}`
  return common + (kind === 'full' ? full : check) + answer
}

function list(title: string, items: readonly string[], empty = 'none'): string { return items.length ? `${title}:\n${items.map(item => `- ${item}`).join('\n')}` : `${title}: ${empty}` }

export function reviewUserPrompt(material: ReviewMaterial): string {
  const { record } = material
  const criteria = activeCriteria(record).map(criterion => {
    const proof = record.proofs.find(item => item.criterionId === criterion.id)
    const shown = !proof ? 'no proof' : proof.kind === 'note' ? `a note for the person: ${proof.note}` : `${proof.kind}${proof.command ? ` \`${[proof.command.command, ...proof.command.args].join(' ')}\` (${proof.command.repositoryId})` : ''}${proof.artifact ? ` ${proof.artifact}` : ''}`
    return `${criterion.id}${criterion.kind === 'judgement' ? ' (for the person to judge)' : ''}: ${criterion.text}\n  Proof: ${shown}`
  })
  const amendments = record.amendments.filter(item => item.state === 'applied').map(item => `${item.id} by the ${item.by}: ${item.change === 'added' ? `added ${item.criterionId}: "${item.after}"` : item.change === 'changed' ? `changed ${item.criterionId} from "${item.before}" to "${item.after}"` : `retired ${item.criterionId}: "${item.before}"`}. Reason: ${item.reason}`)
  const verification = material.verification
    ? `Verification: ${material.verification.status}.\n` + material.verification.checks.map(check => `- ${check.kind === 'proof' ? check.key + ': ' : ''}${[check.command, ...check.args].join(' ').slice(0, 200)}: ${check.class}${check.detail ? ` (${check.detail})` : ''}`).join('\n')
    : 'Verification: not available.'
  const parts = [
    `# Specification\n\nTitle: ${record.title}\nProblem: ${record.problem}\nOutcome: ${record.outcome}`,
    'Criteria:\n' + criteria.map(item => `- ${item}`).join('\n'),
    list('Constraints', record.constraints), list('Out of scope', record.outOfScope),
    list('Amendments made while building', amendments),
    list('Decisions taken while building', record.decisions.map(item => `${item.id}${item.outsideSpec ? ' (a repair outside the Spec)' : ''}: ${item.text} Reason: ${item.reason}`)),
    `# The work\n\n` + material.repositories.map(repository => `${repository.name} (${repository.id}) in ${repository.path}, started from ${repository.baseSha}. ${repository.diffFile ? `The whole diff is in the file ${repository.diffFile}: read it. The checkout is there for whatever else you need to look at.` : `Run \`git diff ${repository.baseSha}\` there to see it.`}\n` + list('Changed files', repository.changedFiles) + (repository.truncated ? '\n(The list is longer than shown.)' : '')).join('\n\n'),
    list('Tests that existed before and were modified or removed', material.touchedTests) + (material.rules.keepTheBar ? '\nThe rule in force is that nothing passes by deleting or disabling a test or lowering a threshold: judge each of these.' : '\nThe person allowed changing or removing tests for this Spec.'),
    verification,
  ]
  if (material.kind === 'check') {
    parts.push(list('# Findings still open', (material.openFindings ?? []).map(finding => `${finding.id}${finding.blocking ? ' (blocks)' : ''}${finding.ref ? ` about ${finding.ref}` : ''}: ${finding.text}${finding.file ? ` [${finding.file}${finding.line ? ':' + finding.line : ''}]` : ''}`)))
    parts.push(list('Files that changed since the last review', material.changedSinceLastReview ?? []))
  }
  return parts.join('\n\n')
}

function jsonIn(text: string): unknown {
  const start = text.indexOf('{'), end = text.lastIndexOf('}')
  if (start === -1 || end <= start) return undefined
  try { return JSON.parse(text.slice(start, end + 1)) } catch { return undefined }
}
const sameFile = (left: string, right: string): boolean => left === right || left.endsWith('/' + right) || right.endsWith('/' + left)

type ParsedReview = Pick<ReviewInput, 'summary' | 'findings' | 'closed'> & { /** New findings of a check round that were not about a changed file: left out. */ dropped: number }
/**
 * The reviewer's answer. `undefined` when it is not the JSON it was asked for: a
 * failure of the review, never an approval. In a check round a new finding counts
 * only when it names a file that changed since the last review; an amendment is
 * never a blocking finding.
 */
export function parseReview(text: string, material: Pick<ReviewMaterial, 'kind' | 'openFindings' | 'changedSinceLastReview'>): ParsedReview | undefined {
  const parsed = jsonIn(text)
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined
  const answer = parsed as { summary?: unknown; resolved?: unknown; findings?: unknown }
  if (typeof answer.summary !== 'string' || !Array.isArray(answer.findings)) return undefined
  const open = new Set((material.openFindings ?? []).map(finding => finding.id))
  const closed = Array.isArray(answer.resolved) ? [...new Set(answer.resolved.filter((id): id is string => typeof id === 'string' && open.has(id)))] : []
  const changed = material.changedSinceLastReview ?? []
  const findings: ParsedReview['findings'] = []
  let dropped = 0
  for (const entry of answer.findings) {
    if (!entry || typeof entry !== 'object') continue
    const item = entry as { blocking?: unknown; about?: unknown; ref?: unknown; text?: unknown; file?: unknown; line?: unknown }
    const body = typeof item.text === 'string' ? item.text.trim().slice(0, 2000) : ''
    if (!body) continue
    const about = ABOUT.includes(item.about as FindingAbout) ? item.about as FindingAbout : 'defect'
    const file = typeof item.file === 'string' && item.file.trim() ? item.file.trim().slice(0, 500) : undefined
    if (material.kind === 'check' && !(file && changed.some(path => sameFile(path, file)))) { dropped++; continue }
    if (findings.length >= REVIEW_FINDING_LIMIT) { dropped++; continue }
    findings.push({ blocking: item.blocking === true && about !== 'amendment', about, ...(typeof item.ref === 'string' && item.ref.trim() ? { ref: item.ref.trim().slice(0, 64) } : {}), text: body,
      ...(file ? { file } : {}), ...(Number.isInteger(item.line) && (item.line as number) > 0 ? { line: item.line as number } : {}) })
  }
  return { summary: answer.summary.trim().slice(0, 2000), findings, closed, dropped }
}
