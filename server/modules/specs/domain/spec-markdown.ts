/**
 * A Spec as a document a person can read: the Spec itself, then everything that
 * was added to it on the way to a delivery. Pure; the stored record is the truth
 * and this text is written beside it every time it changes.
 */
import { carefulOf } from './intent-card'
import { effectiveRules, toFillIn, type SpecDecision, type SpecRecord, type SpecRules } from './spec-record'

const STATE: Record<SpecRecord['state'], string> = { intent: 'Intent (not saved yet)', saved: 'Saved', building: 'Being built', stopped: 'Stopped', delivered: 'Delivered', closed: 'Closed', discarded: 'Discarded' }

function list(items: readonly string[], empty = '_None._'): string { return items.length ? items.map(item => `- ${item}`).join('\n') : empty }
function section(title: string, body: string): string { return `## ${title}\n\n${body}\n` }

function rulesText(rules: SpecRules, changed: ReadonlySet<string>): string {
  const mark = (name: string): string => changed.has(name) ? ' (changed for this Spec)' : ''
  const limit = (value: number | null, unit: string): string => value === null ? 'no limit' : `${value} ${unit}`
  return list([
    `Machine: ${rules.machine.strict ? 'strict' : 'relaxed'}${rules.machine.allow.length ? `; allowed: ${rules.machine.allow.join('; ')}` : ''}${mark('machine')}`,
    `Keep the bar: ${rules.keepTheBar ? 'on' : 'off'}${mark('keepTheBar')}`,
    `Budget: ${limit(rules.budget.minutes, 'minutes')}, ${rules.budget.spendUsd === null ? 'no spend limit' : `${rules.budget.spendUsd} USD`}${mark('budget')}`,
    `What only a person has: ${rules.personOnly.provided.length ? `provided: ${rules.personOnly.provided.join('; ')}` : 'stop and say so'}${mark('personOnly')}`,
    `No progress: ${rules.noProgress ? `warn at ${rules.noProgress.warnAt}, stop at ${rules.noProgress.stopAt}` : 'off'}${mark('noProgress')}`,
    `Specrails failure: ${rules.specrailsFailure.retries} ${rules.specrailsFailure.retries === 1 ? 'retry' : 'retries'}${mark('specrailsFailure')}`,
  ])
}

export function renderSpecMarkdown(record: SpecRecord, projectRules: SpecRules): string {
  const parts: string[] = [`# ${record.title || 'Untitled'}\n`, `Spec ${record.id} · ${STATE[record.state]}${record.savedAt ? ` · saved ${record.savedAt.slice(0, 10)}` : ''}\n`]
  parts.push(section('Problem', record.problem || '_Not written yet._'))
  parts.push(section('Outcome', record.outcome || '_Not written yet._'))
  parts.push(section('Criteria', record.criteria.length ? record.criteria.map(criterion => {
    const proof = record.proofs.find(item => item.criterionId === criterion.id)
    const notes = [criterion.kind === 'judgement' ? 'for the person to judge' : '', criterion.retiredBy ? `retired by ${criterion.retiredBy}` : '', record.state === 'intent' && !criterion.accepted ? 'not accepted yet' : '',
      proof ? `proof: ${proof.kind}${proof.command ? ` \`${[proof.command.command, ...proof.command.args].join(' ')}\`` : ''}${proof.artifact ? ` ${proof.artifact}` : ''}${proof.passedAt ? ', passed' : ''}` : ''].filter(Boolean)
    return `- **${criterion.id}** ${criterion.retiredBy ? `~~${criterion.text}~~` : criterion.text}${notes.length ? ` _(${notes.join('; ')})_` : ''}${criterion.shown ? `\n  - Shown by: ${criterion.shown}` : ''}${proof?.note ? `\n  - ${proof.note}` : ''}`
  }).join('\n') : '_None yet._'))
  if (record.seeing) parts.push(section('How it will be seen', record.seeing))
  const careful = carefulOf(record)
  if (careful.length) parts.push(section('Careful', list(careful)))
  const agreed = record.decisions.filter(decision => decision.defining), taken = record.decisions.filter(decision => !decision.defining), empty = toFillIn(record)
  const says = ({ text, replacedBy }: Pick<SpecDecision, 'text' | 'replacedBy'>): string => replacedBy ? `~~${text}~~ _(replaced by ${replacedBy})_` : text
  if (empty.length) parts.push(section('To fill in before it is published', list(empty.map(({ id, text }) => `**${id}** ${text}`))))
  if (agreed.length) parts.push(section('Decided while defining it', agreed.map(({ id, text, reason, turned, otherwise, replacedBy }) => `- **${id}** ${says({ text, replacedBy })}${turned ? `\n  - The person's own. It was: ${turned.text}` : `\n  - Why: ${reason}${otherwise ? `\n  - Instead: ${otherwise.text}` : ''}`}`).join('\n')))
  if (record.completes) parts.push(section('Completed later', record.completes))
  parts.push(section('Constraints', list(record.constraints)))
  parts.push(section('Out of scope', list(record.outOfScope)))
  if (record.later?.length) parts.push(section('What comes after it', list(record.later)))
  if (record.openQuestions.length) parts.push(section('Open questions', record.openQuestions.map(item => `- ${item.question}${item.answer ? `\n  - ${item.answer}` : item.delegated ? '\n  - _Left to the agent._' : ''}`).join('\n')))
  const marks = record.marks.filter(mark => mark.state !== 'resolved')
  if (marks.length) parts.push(section('Reader marks', marks.map(mark => `- **${mark.id}**${mark.criterionId ? ` (${mark.criterionId})` : ''} ${mark.text}${mark.state === 'dismissed' ? ' _(dismissed by the person)_' : ''}${mark.suggestion ? `\n  - Suggested: ${mark.suggestion}` : ''}`).join('\n')))
  if (taken.length) parts.push(section('Decisions', taken.map(decision => `- **${decision.id}** ${says(decision)}${decision.outsideSpec ? ' _(outside the Spec)_' : ''}\n  - Why: ${decision.reason} _(${decision.by}, ${decision.at.slice(0, 10)})_`).join('\n')))
  if (record.amendments.length) parts.push(section('Amendments', record.amendments.map(amendment => {
    const what = amendment.change === 'added' ? `added ${amendment.criterionId}: ${amendment.after}` : amendment.change === 'changed' ? `changed ${amendment.criterionId}: "${amendment.before}" → "${amendment.after}"` : `retired ${amendment.criterionId}: "${amendment.before}"`
    return `- **${amendment.id}** ${what} _(${amendment.by}, ${amendment.state})_${amendment.shown ? `\n  - Shown by: ${amendment.shown}` : ''}\n  - Why: ${amendment.reason}`
  }).join('\n')))
  if (record.reviews.length) parts.push(section('Review', [
    ...record.reviews.map(round => `- Round ${round.round} (${round.kind}): ${round.approved ? 'approved' : 'not approved'}. ${round.summary}`),
    ...record.findings.map(finding => `- **${finding.id}** ${finding.blocking ? 'blocks' : 'does not block'}, ${finding.state}${finding.ref ? ` (${finding.ref})` : ''}: ${finding.text}${finding.file ? ` — \`${finding.file}${finding.line ? ':' + finding.line : ''}\`` : ''}${finding.left ? `\n  - Left as it is: ${finding.left}` : ''}`),
  ].join('\n')))
  if (record.delivery) parts.push(section('Delivery', list([record.delivery.prUrl ? `Pull request: ${record.delivery.prUrl}` : '', record.delivery.branch ? `Branch: ${record.delivery.branch}` : '', `Delivered: ${record.delivery.deliveredAt}`, record.delivery.withOpenFindings ? 'Delivered with review findings that still block.' : ''].filter(Boolean))))
  if (record.stop) parts.push(section('Stopped', `Rule: ${record.stop.rule}. ${record.stop.reason} _(${record.stop.at})_`))
  if (record.state !== 'intent' || Object.keys(record.rules).length) parts.push(section('Rules', rulesText(effectiveRules(projectRules, record.rules), new Set(Object.keys(record.rules)))))
  return parts.join('\n')
}
