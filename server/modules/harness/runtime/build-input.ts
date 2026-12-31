/** What the routes of a build take in and give back, between their JSON and the build itself. */
import type { AmendmentChange, ProofKind } from '../../specs/domain/spec-record'
import type { DeliveryAnswer } from '../domain/delivery-answer'
import { verificationForAgent } from '../domain/verification'
import type { AmendmentInput, DecisionInput, ProofInput, ProofRefusal } from './build-service'
import type { DeliverOutcome } from './deliver-service'

type Row = Record<string, unknown>
const rowOf = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {}
const text = (value: unknown): string => typeof value === 'string' ? value : ''
/** `list`: several at once; without it, one alone in the body itself. */
const rowsOf = (body: unknown, list: string): Row[] => { const row = rowOf(body), several = row[list]; return Array.isArray(several) ? several.map(rowOf) : [row] }

const KINDS: readonly ProofKind[] = ['test', 'evidence', 'note']
/** `{ proofs: [{ criterionId, kind: test | evidence | note, command?, artifact?, note? }] }`, or one. Null when one of them is of no kind there is. */
export function proofInputs(body: unknown): ProofInput[] | null {
  const read = rowsOf(body, 'proofs').map((given): ProofInput | null => {
    const kind = KINDS.find(item => item === given.kind), command = given.command && typeof given.command === 'object' ? given.command as ProofInput['command'] : undefined
    return kind ? { criterionId: text(given.criterionId), kind, ...(command ? { command } : {}), ...(typeof given.artifact === 'string' ? { artifact: given.artifact } : {}), ...(typeof given.note === 'string' ? { note: given.note } : {}) } : null
  })
  return read.includes(null) ? null : read as ProofInput[]
}
const replacesOf = ({ replaces }: Row): { replaces?: string[] } => Array.isArray(replaces) && replaces.length ? { replaces: replaces.map(String) } : {}
/** `{ decisions: [{ text, reason, criteria?, outsideSpec?, replaces?, beforePublishing? }] }`, or one. */
export const decisionInputs = (body: unknown): DecisionInput[] => rowsOf(body, 'decisions').map(given => ({ text: text(given.text), reason: text(given.reason), ...(Array.isArray(given.criteria) ? { criteria: given.criteria.map(String) } : {}), ...(given.outsideSpec === true ? { outsideSpec: true } : {}), ...replacesOf(given), ...(given.beforePublishing === true ? { beforePublishing: true } : {}) }))
/** `{ left: [{ id, reason }] }`: the remarks that stay as they are. */
export const leftInputs = (body: unknown): Array<{ id: string; reason: string }> => { const { left } = rowOf(body); return Array.isArray(left) ? left.map(rowOf).map(given => ({ id: text(given.id), reason: text(given.reason) })) : [] }

const CHANGES: readonly AmendmentChange[] = ['added', 'changed', 'retired']
/** `{ amendments: [{ change: added | changed | retired, criterionId?, text?, kind?, shown?, reason?, replaces? }], reason? }`, or one. One without a reason has the shared one. Null when one of them does not say what it does. */
export function amendmentInputs(body: unknown): AmendmentInput[] | null {
  const shared = text(rowOf(body).reason)
  const read = rowsOf(body, 'amendments').map((given): AmendmentInput | null => {
    const change = CHANGES.find(item => item === given.change), said = (key: 'criterionId' | 'text' | 'shown'): object => typeof given[key] === 'string' ? { [key]: given[key] } : {}
    return change ? { change, ...said('criterionId'), ...said('text'), ...(given.kind === 'judgement' || given.kind === 'checkable' ? { kind: given.kind } : {}), ...said('shown'), reason: text(given.reason) || shared, ...replacesOf(given) } : null
  })
  return !read.length || read.includes(null) ? null : read as AmendmentInput[]
}

/** The proofs that were not registered, each with why and what its run said. */
export const refusedProofs = (refused: readonly ProofRefusal[]): Array<{ criterionId: string; error: string; detail: string; details?: string[] }> =>
  refused.map(({ criterionId, error }) => ({ criterionId, error: error.code, detail: error.message, ...(error.details ? { details: error.details } : {}) }))

/** How a delivery ended. `planLeft`: the steps of the agent's plan that it never said it was at. `later`: what comes after it, when the person is there to be offered it. */
export function deliveryAnswer(outcome: DeliverOutcome, planLeft: readonly string[] = [], later: readonly string[] = []): DeliveryAnswer {
  const { remarks, apart, toFillIn } = outcome, left = { ...(remarks?.length ? { remarks } : {}), ...(toFillIn?.length ? { toFillIn: toFillIn.map(({ id, text }) => ({ id, text })) } : {}), ...(apart?.length ? { apart } : {}) }
  if (outcome.delivered) return { delivered: true, pullRequests: outcome.pullRequests, ...(outcome.notOpened?.length ? { notOpened: outcome.notOpened } : {}), summary: outcome.summary, withOpenFindings: outcome.withOpenFindings, unreviewedChanges: outcome.unreviewedChanges, ...left, ...(planLeft.length ? { planLeft: [...planLeft] } : {}), ...(later.length ? { later: [...later] } : {}) }
  const { step, reason, why, refs, refusals, verification, findings, stillOpen, forPerson } = outcome
  return { delivered: false, step, reason, ...(why ? { why } : {}), ...(refs ? { refs } : {}), ...(refusals?.length ? { refused: refusedProofs(refusals) } : {}), ...(verification ? { verification: verificationForAgent(verification) } : {}), ...(findings ? { findings } : {}), ...(stillOpen ? { stillOpen } : {}), ...left, ...(forPerson ? { forPerson: true } : {}) }
}
