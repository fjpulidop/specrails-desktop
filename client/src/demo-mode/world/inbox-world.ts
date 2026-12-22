/** What waits for the person across the demo's projects, read from its Specs and chains as the server's inbox reads them. */
import { pendingAmendments, deliveryGaps, type SpecRecord } from '../../../../server/modules/specs/domain/spec-record'
import type { InboxItem, InboxSnapshot } from '../../features/inbox/lib/inbox-model'
import { buildWorld } from './build-world'
import { chainWorld } from './chain-world'
import { missionWorld } from './mission-world'
import { projectWorld } from './project-world'
import { specWorld } from './spec-world'

type Project = { projectId: string; projectName: string }

function ofSpec(record: SpecRecord, project: Project): InboxItem[] {
  const base = { ...project, title: record.title, conversationId: record.conversationId ?? null, specId: record.id, action: 'open-spec' as const, subjectId: String(record.id) }
  const items: InboxItem[] = []
  if (record.state === 'stopped' && record.stop) {
    const { rule, reason, at } = record.stop
    items.push({ ...base, id: `${project.projectId}:stopped:${record.id}`, kind: 'stopped', detail: reason, at, version: `stopped:${rule}:${at}`, stop: { rule, reason } })
  }
  for (const { id, change, criterionId, reason, at, after } of pendingAmendments(record)) {
    items.push({ ...base, id: `${project.projectId}:amendment:${record.id}:${id}`, kind: 'amendment', detail: reason, at, version: `amendment:${id}`, amendment: { id, change, criterionId, reason, ...(after ? { text: after } : {}) } })
  }
  // Built with the person: when nothing is left between it and a delivery, it waits for their word.
  const { candidateHash, verification } = buildWorld.facts(record)
  if (record.state === 'building' && record.mode !== 'alone' && verification && !(record.conversationId && missionWorld.busy(record.conversationId)) && !deliveryGaps(record, candidateHash, verification).length) {
    items.push({ ...base, id: `${project.projectId}:delivery:${record.id}`, kind: 'delivery', detail: null, at: record.updatedAt, version: `delivery:word:${candidateHash}`, delivery: { waits: 'word' } })
  }
  return items
}

/** A chain says something its stopped Spec does not only when others wait behind it. */
function ofChains(project: Project): InboxItem[] {
  return chainWorld.views(project.projectId).flatMap(({ id, name, standing, current, done, total, updatedAt, conversationId }) =>
    standing !== 'stopped' || current === undefined || total - done <= 1 ? [] : [{
      ...project, id: `${project.projectId}:chain:${id}`, kind: 'chain' as const, title: name, detail: specWorld.get(current)?.title ?? null, at: updatedAt, version: `chain:stopped:${current}:${updatedAt}`,
      action: 'open-chain' as const, subjectId: id, conversationId: conversationId ?? null, specId: current, chain: { id, name, standing: 'stopped' as const, current, done, total },
    }])
}

export function inboxNow(): InboxSnapshot {
  const newest = (items: InboxItem[]): InboxItem[] => items.sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id))
  const all = projectWorld.list().map(({ id, name }) => {
    const project = { projectId: id, projectName: name }
    return { project, items: [...specWorld.all().filter(record => projectWorld.homeOf(record.id) === id).flatMap(record => ofSpec(record, project)), ...ofChains(project)] }
  })
  return { items: newest(all.flatMap(({ items }) => items)), projects: all.map(({ project, items }) => ({ ...project, count: items.length })), generatedAt: new Date().toISOString() }
}
