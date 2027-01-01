// The history of a Spec in the person's words. What arrives from another computer may name
// something this version does not know: it is left out, never shown as a code.

import type { SpecT } from './spec-words'
import { ruleLabel } from './spec-words'
import { SPEC_RULE_NAMES, type SpecRuleName, type SpecStop } from '../../lib/spec-record'
import { isVersionField, type BringBackPreview, type HistoryLine, type SpecVersion, type SpecVersionField } from '../../lib/spec-history'

const OPS = ['baseline', 'outside', 'merged', 'created', 'edited', 'amended', 'saved', 'started', 'stopped', 'delivered', 'reviewed', 'rules', 'closed', 'discarded', 'reopened', 'trashed', 'restored', 'brought_back', 'cleared'] as const
const WHO = ['person', 'agent', 'specrails', 'jira'] as const
const WAYS = ['mcp', 'companion', 'schedule', 'order'] as const
const STOPS: readonly SpecStop['rule'][] = [...SPEC_RULE_NAMES, 'person', 'prClosed', 'missionElsewhere', 'missionArchived', 'cardDeleted']
const REFUSALS = ['unknown-version', 'nothing-to-bring-back', 'changed-since', 'being-built', 'person-only'] as const
const known = <T extends string>(value: string, all: readonly T[]): value is T => all.includes(value as T)

/** A field as the panel and the card already call it. */
function fieldWords(t: SpecT, field: SpecVersionField): string {
  if (field === 'assignee') return t('tickets:detailModal.assignee')
  if (field === 'intent') return t('tickets:intent.title')
  return t(`cloudProfiles:field.${field === 'repositories' ? 'repositoryIds' : field === 'nonGoals' ? 'outOfScope' : field}`)
}
/** Two of them may have the same name: it is said once. */
export const fieldsWords = (t: SpecT, fields: readonly string[]): string => [...new Set(fields.filter(isVersionField).map((field) => fieldWords(t, field)))].join(', ')

/** What happened, and to what of the Spec when that says something. */
export function changeWords(t: SpecT, { op, changed, ref }: Pick<HistoryLine, 'op' | 'changed' | 'ref'>): string {
  const what = t(`history.op.${known(op, OPS) ? op : 'edited'}`)
  const about = op === 'rules' ? changed.filter((name): name is SpecRuleName => known(name, SPEC_RULE_NAMES)).map((rule) => ruleLabel(t, rule)).join(', ')
    : op === 'stopped' ? (ref && known(ref, STOPS) ? ruleLabel(t, ref) : '')
    // Its amendments, as the section of decisions numbers them.
    : op === 'amended' ? (ref && /^A\d+(?:, A\d+)*$/.test(ref) ? ref : '')
    : op === 'baseline' || op === 'created' || op === 'saved' || op === 'trashed' || op === 'restored' ? '' : fieldsWords(t, changed)
  return about ? t('history.withFields', { what, fields: about }) : what
}
/** Who did it, from where and on which computer. `named`: some of the lines are of another one, so this one is said too. */
export function byWords(t: SpecT, { actor, via, computer }: Pick<HistoryLine, 'actor' | 'via' | 'computer'>, named: boolean): string {
  return [
    known(actor, WHO) ? t(`history.who.${actor}`) : '', known(via, WAYS) ? t(`history.via.${via}`) : '',
    computer ? computer.name || t('cloudProfiles:conflicts.fromOther') : named ? t('history.here') : '',
  ].filter(Boolean).join(' · ')
}

/** One field of a version as text. */
export function versionWords(t: SpecT, version: SpecVersion, field: SpecVersionField, nameOfRepository: (id: string) => string): string {
  const parts = (() => {
    switch (field) {
      case 'criteria': return version.criteria?.map(({ id, text, kind, shown }) => `${id}. ${text}${kind === 'judgement' ? ` (${t('criteria.kind.judgement')})` : ''}${shown ? `\n${t('card.shown', { how: shown })}` : ''}`)
      case 'decisions': return version.decisions?.map(({ text, reason }) => reason ? `${text}\n${reason}` : text)
      case 'openQuestions': return version.openQuestions?.map(({ question, answer, delegated }) => [question, answer ? `→ ${answer}` : delegated ? `→ ${t('intent.delegated')}` : ''].filter(Boolean).join('\n'))
      case 'repositories': return version.repositories?.map(nameOfRepository)
      case 'priority': return version.priority && [t(`tickets:priority.${version.priority as 'high'}`, { defaultValue: version.priority })]
      case 'intent': {
        const said = version.intent
        return said && [said.problem, said.outcome, said.hypothesis ?? '', ...said.successSignals ?? [], ...said.affects ?? [], ...said.constraints ?? [], ...(said.openQuestions ?? []).map(({ question, answer }) => answer ? `${question}\n→ ${answer}` : question)].filter(Boolean)
      }
      default: { const said = version[field]; return typeof said === 'string' ? [said] : said }
    }
  })()
  return parts && parts.length ? parts.join('\n') : t('history.nothing')
}

export const isBringBackRefusal = (code: string): code is typeof REFUSALS[number] => known(code, REFUSALS)
/** Why a version cannot come back now. */
export function refusedWords(t: SpecT, { way, version, refused }: Pick<BringBackPreview, 'way' | 'version' | 'refused'>): string {
  if (!refused) return ''
  if (refused.code === 'nothing-to-bring-back' && way === 'amendments' && !version.criteria?.length) return t('history.refused.no-criteria-then')
  return isBringBackRefusal(refused.code) ? t(`history.refused.${refused.code}`) : refused.detail
}
