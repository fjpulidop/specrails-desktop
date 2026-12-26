/** What waits for the person across the demo's projects, read from its Specs and chains as the server's inbox reads them. */
import { intentView, unanswered } from '../../../../server/modules/specs/domain/intent-card'
import { pendingAmendments, type SpecRecord } from '../../../../server/modules/specs/domain/spec-record'
import type { InboxItem, InboxSnapshot } from '../../features/inbox/lib/inbox-model'
import { buildWorld } from './build-world'
import { chainWorld } from './chain-world'
import { chainItem, computers, specItem } from './computers'
import { missionWorld } from './mission-world'
import { projectWorld } from './project-world'
import { demoHash, keptYes, specWorld } from './spec-world'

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
  if (buildWorld.waitsForWord(record)) {
    items.push({ ...base, id: `${project.projectId}:delivery:${record.id}`, kind: 'delivery', detail: null, at: record.updatedAt, version: `delivery:word:${buildWorld.facts(record).candidateHash}`, delivery: { waits: 'word' } })
  }
  const holder = computers.of(specItem(record.id))
  // An Intent waits for their yes, or for an answer: not while it is read or its agent is at it, nor once they said yes and it only waits to be read.
  if (!holder && record.state === 'intent' && record.reading && !keptYes.has(record.id) && !missionWorld.busy(record.conversationId ?? '')) {
    const { stage, version } = intentView(record, demoHash), asks = unanswered(record)
    if (stage === 'ready' || stage === 'asks' || stage === 'unread') items.push({ ...base, id: `${project.projectId}:intent:${record.id}`, kind: 'intent', detail: asks[0]?.question ?? null, at: record.updatedAt, version: `intent:${version}`, intent: { asks: asks.length } })
  }
  if (!holder) return items
  // What another computer has asks there, unless nobody is there any more to answer.
  if (!computers.hasLeft(holder)) return []
  const asked = items.filter(({ kind }) => kind !== 'delivery')
  return asked.length || record.state !== 'building' ? asked : [{ ...base, ...abandoned(project, String(record.id), holder), at: record.updatedAt }]
}
/** Nobody goes on with it until it is continued here. */
const abandoned = ({ projectId }: Project, id: string, holder: string) => ({ id: `${projectId}:abandoned:${id}`, kind: 'abandoned' as const, detail: null, version: `abandoned:${computers.name(holder)}`, computer: computers.name(holder) })

/** A chain says something its stopped Spec does not only when others wait behind it, and one that nobody goes on with when its Spec does not say it. */
function ofChains(project: Project, told: ReadonlySet<number | null>): InboxItem[] {
  return chainWorld.views(project.projectId).flatMap(({ id, name, standing, current, done, total, updatedAt, doneAt = updatedAt, conversationId, members }): InboxItem[] => {
    const holder = computers.of(chainItem(id)), base = { ...project, title: name, at: updatedAt, action: 'open-chain' as const, subjectId: id, conversationId: conversationId ?? null, specId: current ?? null }
    if (holder && !computers.hasLeft(holder)) return []
    if (holder && (standing === 'working' || standing === 'checks')) return told.has(current ?? null) ? [] : [{ ...base, ...abandoned(project, id, holder) }]
    if (standing === 'done') return members.some(({ state }) => state === 'delivered') ? [{ ...base, id: `${project.projectId}:finished:${id}`, kind: 'finished', detail: null, at: doneAt, version: `finished:${doneAt}`, specId: members[members.length - 1]!.id, chain: { id, name, standing, done, total } }] : []
    return standing !== 'stopped' || current === undefined || total - done <= 1 ? [] : [{
      ...base, id: `${project.projectId}:chain:${id}`, kind: 'chain' as const, detail: specWorld.get(current)?.title ?? null, version: `chain:stopped:${current}:${updatedAt}`, chain: { id, name, standing: 'stopped' as const, current, done, total },
    }]
  })
}

export function inboxNow(): InboxSnapshot {
  const newest = (items: InboxItem[]): InboxItem[] => items.sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id))
  const all = projectWorld.list().map(({ id, name }) => {
    const project = { projectId: id, projectName: name }, items = specWorld.all().filter(record => projectWorld.homeOf(record.id) === id).flatMap(record => ofSpec(record, project))
    return { project, items: [...items, ...ofChains(project, new Set(items.map(({ specId }) => specId ?? null)))] }
  })
  return { items: newest(all.flatMap(({ items }) => items)), projects: all.map(({ project, items }) => ({ ...project, count: items.length })), generatedAt: new Date().toISOString() }
}
