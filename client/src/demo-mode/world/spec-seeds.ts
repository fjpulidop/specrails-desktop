/** Specs that already exist when a scene opens, brought to where they stand by the rules of a Spec themselves. */
import type { LocalTicket } from '../../types'
import { beginReading, closeReading } from '../../../../server/modules/specs/domain/intent-card'
import {
  acceptCriteria, activeCriteria, applyReaderPass, applyReview, closeSpec, markDelivered, markProofsPassed, newIntent, proposeIntent, registerProof, saveSpec, setRepositories, startBuilding, stopBuilding,
  type SpecRecord, type SpecStop,
} from '../../../../server/modules/specs/domain/spec-record'
import { DEMO_REPOSITORY } from './project'
import type { BuildScript, Scene } from './scene'
import { demoHash } from './spec-world'

export interface SeedIntent {
  title: string; problem: string; outcome: string; criteria: Array<{ text: string; kind?: 'judgement' }>; constraints?: string[]; outOfScope?: string[]
  /** What the person decided in the conversation. */
  openQuestions?: Array<{ question: string; answer: string }>
}

/** Defined, read and saved: ready to be built. */
export function savedSpec(id: number, intent: SeedIntent, at: string, conversationId?: string): SpecRecord {
  const defined = proposeIntent(setRepositories(newIntent(id, at, conversationId ? { conversationId } : {}), [DEMO_REPOSITORY.id], at), { ...intent }, 'person', at)
  return saveSpec(applyReaderPass(acceptCriteria(defined, undefined, at), [], demoHash, at), at)
}

/** Presented and read, with what the reading asked already settled: it waits for the person's yes. */
export function alreadyRead(presented: SpecRecord, { reader, settles }: Pick<Scene, 'reader' | 'settles'>, at: string): SpecRecord {
  const read = applyReaderPass(beginReading(presented, 1, at), reader(presented), demoHash, at)
  return closeReading(settles?.(read, at) ?? read, demoHash, at)
}

type SeedProof = NonNullable<BuildScript['steps'][number]['proofs']>[number]
/** Built, verified and reviewed: only its delivery is missing. */
export function builtSpec(saved: SpecRecord, build: { mode: 'live' | 'alone'; review: string; proofs?: SeedProof[] }, conversationId: string, at: string): SpecRecord {
  const hash = demoHash(`${saved.id}:past`), proofs: SeedProof[] = build.proofs ?? activeCriteria(saved).map(({ id }) => ({ criterionId: id, kind: 'test', command: { command: 'npx', args: ['vitest', 'run'] } }))
  const built = proofs.reduce((record, { criterionId, kind, command, note }) => registerProof(record, { criterionId, kind, ...(command ? { command: { repositoryId: DEMO_REPOSITORY.id, ...command } } : {}), ...(note ? { note } : {}) }, at), startBuilding(saved, build.mode, at, conversationId))
  const verified = markProofsPassed(built, activeCriteria(built).map(item => item.id), hash, at)
  return applyReview(verified, { kind: 'full', candidateHash: hash, findings: [], summary: build.review, reviewer: 'claude' }, at).record
}

/** Built alone and delivered: its pull request is open. */
export function deliveredSpec(saved: SpecRecord, delivery: { branch: string; prUrl: string; review: string; proofs?: SeedProof[] }, conversationId: string, at: string): SpecRecord {
  const { branch, prUrl, ...build } = delivery, hash = demoHash(`${saved.id}:past`), reviewed = builtSpec(saved, { mode: 'alone', ...build }, conversationId, at)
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
