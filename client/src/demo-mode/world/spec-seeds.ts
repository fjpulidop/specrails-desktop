/** Specs that already exist when a scene opens, brought to where they stand by the rules of a Spec themselves. */
import type { LocalTicket } from '../../types'
import {
  acceptCriteria, activeCriteria, applyReaderPass, applyReview, closeSpec, markDelivered, markProofsPassed, newIntent, proposeIntent, registerProof, saveSpec, setRepositories, startBuilding, stopBuilding,
  type SpecRecord, type SpecStop,
} from '../../../../server/modules/specs/domain/spec-record'
import { DEMO_REPOSITORY } from './project'
import { demoHash } from './spec-world'

export interface SeedIntent { title: string; problem: string; outcome: string; criteria: Array<{ text: string; kind?: 'judgement' }>; constraints?: string[]; outOfScope?: string[] }

/** Defined, read and saved: ready to be built. */
export function savedSpec(id: number, intent: SeedIntent, at: string, conversationId?: string): SpecRecord {
  const defined = proposeIntent(setRepositories(newIntent(id, at, conversationId ? { conversationId } : {}), [DEMO_REPOSITORY.id], at), { ...intent }, 'person', at)
  return saveSpec(applyReaderPass(acceptCriteria(defined, undefined, at), [], demoHash, at), at)
}

const proveAll = (record: SpecRecord, at: string): SpecRecord => activeCriteria(record).reduce((current, criterion) =>
  registerProof(current, { criterionId: criterion.id, kind: 'test', command: { repositoryId: DEMO_REPOSITORY.id, command: 'npx', args: ['vitest', 'run'] } }, at), record)

/** Built alone and delivered: its pull request is open. */
export function deliveredSpec(saved: SpecRecord, delivery: { branch: string; prUrl: string; review: string }, conversationId: string, at: string): SpecRecord {
  const hash = demoHash(`${saved.id}:past`), built = proveAll(startBuilding(saved, 'alone', at, conversationId), at)
  const verified = markProofsPassed(built, activeCriteria(built).map(item => item.id), hash, at)
  const reviewed = applyReview(verified, { kind: 'full', candidateHash: hash, findings: [], summary: delivery.review, reviewer: 'claude' }, at).record
  const { branch, prUrl } = delivery
  return markDelivered(reviewed, { branch, prUrl, prNumber: Number(prUrl.split('/').pop()), commit: demoHash(`${saved.id}:commit`).slice(1, 8), candidateHash: hash, pullRequests: [{ repositoryId: DEMO_REPOSITORY.id, branch, prUrl }] }, at)
}
export const closedSpec = (delivered: SpecRecord, at: string): SpecRecord => closeSpec(delivered, at)

/** Built alone until a rule stopped it: it waits for the person. */
export const stoppedSpec = (saved: SpecRecord, stop: Omit<SpecStop, 'at'>, conversationId: string, at: string): SpecRecord =>
  stopBuilding(startBuilding(saved, 'alone', at, conversationId), stop, at)

/** The card of a Spec on the board; its column follows the Spec (`demo-server.ts`). */
export function cardOf(record: SpecRecord, extra: Partial<LocalTicket> = {}): LocalTicket {
  return {
    id: record.id, title: record.title, description: record.problem, status: 'todo', priority: null, labels: [], assignee: null, prerequisites: [], metadata: {}, repositoryIds: [DEMO_REPOSITORY.id],
    ...(record.conversationId ? { origin_conversation_id: record.conversationId } : {}), created_at: record.createdAt, updated_at: record.updatedAt, created_by: 'hub', source: 'hub', ...extra,
  }
}
