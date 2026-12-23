// The history of a Spec as the server tells it (server/modules/specs/domain/spec-history.ts and
// server/modules/harness/runtime/bring-back-service.ts). Pure: no React, no network.

import type { SpecIntent } from './spec-intent'
import type { CriterionKind, SpecQuestion } from './spec-record'

/** What a Spec said at one moment. `description`: only of a card that has no Spec yet. */
export interface SpecVersion {
  title: string
  description?: string
  problem?: string
  outcome?: string
  criteria?: Array<{ id: string; text: string; kind: CriterionKind }>
  constraints?: string[]
  outOfScope?: string[]
  openQuestions?: SpecQuestion[]
  repositories?: string[]
  priority?: string
  labels?: string[]
  assignee?: string
  nonGoals?: string[]
  intent?: SpecIntent
}
export type SpecVersionField = keyof SpecVersion
/** In the order a person reads them. */
const FIELDS: readonly SpecVersionField[] = ['title', 'description', 'problem', 'outcome', 'criteria', 'constraints', 'outOfScope', 'openQuestions', 'repositories', 'priority', 'labels', 'assignee', 'nonGoals', 'intent']
export const isVersionField = (field: string): field is SpecVersionField => FIELDS.includes(field as SpecVersionField)

export interface HistoryLine {
  id: string
  at: string
  /** Codes: one that this version does not know may arrive from another computer. */
  actor: string
  via: string
  op: string
  changed: string[]
  ref?: string
  forgotten?: true
  /** Null: this computer. */
  computer: { id: string; name: string } | null
  /** What the Spec said then is kept here. */
  kept: boolean
  /** It is how the Spec is now. */
  current: boolean
}
export interface HistoryView { changes: HistoryLine[]; total: number; older: number; unexplained: boolean; next: string | null }

/** `card`: there is no Spec yet, only its card. `new`: another Intent, and this Spec stays as it is. */
export type BringBackWay = 'card' | 'intent' | 'amendments' | 'new'
export interface BringBackPreview {
  way: BringBackWay
  line: HistoryLine
  version: SpecVersion
  now: SpecVersion
  after: SpecVersion
  changes: SpecVersionField[]
  /** What of that version does not come back. */
  stays: SpecVersionField[]
  /** What it was made on: bringing it back asks for it. */
  expect: string
  refused?: { code: string; detail: string }
  /** What is changed in its Jira issue too. */
  jira: SpecVersionField[]
}

/** The fields in which two versions do not say the same. A criterion that came back may have another id. */
export function differingFields(a: SpecVersion, b: SpecVersion): SpecVersionField[] {
  const said = (version: SpecVersion, field: SpecVersionField): string => {
    const value = field === 'criteria' ? version.criteria?.map(({ text, kind }) => [text, kind]) : version[field]
    return value === undefined || value === '' || (Array.isArray(value) && !value.length) ? '' : JSON.stringify(value)
  }
  return FIELDS.filter((field) => said(a, field) !== said(b, field))
}
