/**
 * What a delivery says about itself: the description of its pull request and the
 * summary the person reads when a Spec is delivered. Written by Specrails from the
 * Spec, never by the agent that built it. Pure.
 */
import { activeCriteria, decisionsInForce, openFindings, toFillIn, type ReviewFinding, type SpecDecision, type SpecRecord } from './spec-record'

export interface DeliveryFacts {
  /** Checks that already failed on the unchanged code. */
  preexisting: string[]
  /** Checks that failed and passed when run again. */
  flaky: string[]
  /** What the host installed to be able to verify. */
  installed: string[]
  withOpenFindings: boolean
  unreviewedChanges: boolean
  /** Changes of rules the person made for this Spec. */
  changedRules: string[]
}

const list = (items: readonly string[]): string => items.map(item => `- ${item}`).join('\n')
function section(title: string, items: readonly string[]): string { return items.length ? `### ${title}\n\n${list(items)}\n` : '' }
/** What was decided and why, as two sentences whichever way they were written. */
const decided = ({ id, text, reason }: SpecDecision): string => `**${id}** ${/[.!?…]$/.test(text) ? text : `${text}.`} ${reason}`.trimEnd()

export function renderDeliverySummary(record: SpecRecord, facts: DeliveryFacts): string {
  const criteria = activeCriteria(record)
  const proofOf = (id: string): string => {
    const proof = record.proofs.find(item => item.criterionId === id)
    if (!proof) return 'no proof'
    if (proof.kind === 'note') return `for you to look at: ${proof.note}`
    // The note says which test of the command it is, or what the file shows.
    const says = (proof.note ?? '').replace(/\s+/g, ' ').trim()
    return `${proof.kind}${proof.command ? ` \`${[proof.command.command, ...proof.command.args].join(' ')}\`` : ''}${proof.artifact ? ` (${proof.artifact})` : ''}${says ? `: ${says}` : ''}`
  }
  // What holds, and beside it what it took the place of: nobody reads two things that say the opposite.
  const inPlaceOf = ({ replaces }: { replaces?: string[] }): string => replaces?.length ? ` _(in place of ${replaces.map(id => `${id}, "${record.decisions.find(item => item.id === id)?.text ?? ''}"`).join(' and ')})_` : ''
  const found = (finding: ReviewFinding): string => `**${finding.id}**${finding.ref ? ` (${finding.ref})` : ''} ${finding.text}${finding.file ? ` — \`${finding.file}${finding.line ? ':' + finding.line : ''}\`` : ''}${finding.left ? ` _Left as it is: ${finding.left}_` : ''}`
  const open = openFindings(record), holds = decisionsInForce(record)
  const parts = [
    record.outcome ? `${record.outcome}\n` : '',
    section('To fill in before it is published', toFillIn(record).map(({ id, text }) => `**${id}** ${text}`)),
    facts.withOpenFindings ? '> **Delivered with review findings that still block.** The reviews ran out before they were settled: read them below before merging.\n' : '',
    facts.unreviewedChanges ? '> **Some changes were made after the last review** and no review was left to look at them.\n' : '',
    section('Criteria', criteria.filter(criterion => criterion.kind === 'checkable').map(criterion => `**${criterion.id}** ${criterion.text} — ${proofOf(criterion.id)}`)),
    section('For you to judge', criteria.filter(criterion => criterion.kind === 'judgement').map(criterion => `**${criterion.id}** ${criterion.text} — ${proofOf(criterion.id)}`)),
    section('Amendments to what was asked', record.amendments.filter(item => item.state === 'applied').map(item => `**${item.id}** (${item.by}) ${item.change === 'added' ? `added ${item.criterionId}: ${item.after}` : item.change === 'changed' ? `${item.criterionId}: "${item.before}" → "${item.after}"` : `retired ${item.criterionId}: "${item.before}"`}. ${item.reason}${inPlaceOf(item)}`)),
    section('Decisions', holds.filter(item => !item.outsideSpec).map(item => decided(item) + inPlaceOf(item))),
    section('Repairs outside the Spec', holds.filter(item => item.outsideSpec).map(item => decided(item) + inPlaceOf(item))),
    section('Review findings that still block', open.filter(finding => finding.blocking).map(found)),
    section('Review notes', open.filter(finding => !finding.blocking).map(found)),
    section('Already failing before this change', facts.preexisting),
    section('Passed on a second run', facts.flaky),
    section('Installed on this machine to verify', facts.installed),
    section('Rules changed for this Spec', facts.changedRules),
  ].filter(Boolean)
  return parts.join('\n').trim() + '\n'
}

/** The first line of the commit and the title of the pull request. */
export function deliveryTitle(record: Pick<SpecRecord, 'title' | 'id'>): string {
  const title = (record.title || `Spec ${record.id}`).replace(/\s+/g, ' ').trim()
  return title.length > 72 ? title.slice(0, 71).trimEnd() + '…' : title
}
