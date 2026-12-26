// Who reads an Intent, and what they are told besides it. It is read by the model of the mission that defines it, or that
// planned the steps it is one of; else by the project's own provider. Shared by the routes of a Spec and those of a chain.

import { projectHomeDir } from './install-config-path'
import type { RepositoryProject } from './project-repositories'
import { resolveProjectTicketsPath } from './workspace-resolution'
import { decidedBefore } from './modules/specs/domain/decided-before'
import { chainOfSpec } from './modules/specs/domain/spec-chain'
import type { SpecRecord } from './modules/specs/domain/spec-record'
import { listSpecChains, listSpecRecords, readSpecRecord } from './modules/specs/runtime/spec-record-store'
import { onBoard } from './modules/specs/runtime/spec-records'
import { READER_MARK_LIMIT, type ReaderGiven } from './modules/harness/domain/intent-reader'
import { missionOf, type ReaderDeps } from './modules/harness/runtime/intent-service'
import { runPureModel } from './modules/harness/runtime/pure-model'
import { getAgentConversation } from './modules/agents/runtime/agent-store'
import { projectGuide } from './modules/missions/runtime/project-guide'
import { PROVIDER_DEFAULT_MODEL } from './modules/specs/runtime/spec-models'

/** What the project says about itself, for somebody who reads one Intent and nothing else. */
const GUIDE_CHARS = 12_000
/** The marks of a whole plan come at once, and its agent settles them all in one call. */
const PLAN_MARKS = 12

/** What the agent had when it wrote it, and the reader has to have too: otherwise it marks what is already answered. */
function givenFor(project: RepositoryProject & { slug: string }, projectHome: string, record: SpecRecord): ReaderGiven {
  const here = onBoard({ ticketStorePath: resolveProjectTicketsPath(project) })
  const steps = (chainOfSpec(listSpecChains(projectHome), record.id)?.specs ?? []).filter(id => here({ id })), place = steps.indexOf(record.id)
  const read = (ids: readonly number[]): SpecRecord[] => ids.flatMap(id => readSpecRecord(projectHome, id) ?? [])
  const guide = projectGuide(project, record.repositoryIds, GUIDE_CHARS), decided = decidedBefore(listSpecRecords(projectHome), [record.id, ...steps])
  return {
    ...(guide ? { guide } : {}), ...(decided ? { decided } : {}),
    ...(steps.length > 1 ? { before: read(steps.slice(0, place)), beside: read(steps.slice(place + 1)), most: Math.min(READER_MARK_LIMIT, Math.max(1, Math.floor(PLAN_MARKS / steps.length))) } : {}),
  }
}

export function intentReaderDeps(desktopDb: Parameters<typeof getAgentConversation>[0], project: RepositoryProject & { slug: string; provider?: string }, record: SpecRecord): ReaderDeps {
  const projectHome = projectHomeDir(project.slug), mission = missionOf({ projectHome }, record)
  const conversation = mission ? getAgentConversation(desktopDb, mission) : undefined
  const provider = conversation?.provider ?? project.provider ?? 'claude'
  return { runModel: runPureModel, projectId: project.id, project: { slug: project.slug, path: project.path }, provider, model: conversation?.model ?? PROVIDER_DEFAULT_MODEL[provider] ?? 'sonnet', given: givenFor(project, projectHome, record) }
}
