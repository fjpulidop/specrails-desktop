/**
 * What two computers changed at once and waits for the person: how it is shown, and what choosing does.
 *
 * A conflict is of a project of this computer, whatever became of it in the cloud. What is in force is read from its files
 * each time: whoever decides, decides on what is there now, and what has no place there any more is only read.
 */
import type { ChangeAuthor } from '../../specs/domain/spec-history'
import { refuseElsewhere, type SpecOwnership } from '../../specs/domain/spec-ownership'
import { PREFERENCES_NAME, documentName, type ConflictView, type DocumentKind, type Json, type JsonObject, type LocalName, type MergeConflict } from '../domain/contract'
import { canChoose, changedCriterion, chooseOther, sameContent, timeless, valueAt, type CriterionChange } from '../domain/merge'
import type { ProjectFiles } from '../ports'
import { itemOf, orNull } from './documents'
import type { CloudStore, StoredConflict } from './store'

export interface ConflictsDeps {
  store: CloudStore
  /** Throws when the project cannot be used now. */
  files: (projectId: string) => ProjectFiles
  preferences: { read(): JsonObject; write(content: JsonObject): void }
  ownership: (projectId: string) => SpecOwnership
  /** The person changes a criterion of a saved Spec, as an amendment. Throws when the app does not take it. */
  amend: (by: ChangeAuthor, projectId: string, spec: number, change: CriterionChange) => void
}
/** The other side has no place to be put in. The conflict stays. */
export class NoPlace extends Error { constructor() { super('It can no longer be put where it was'); this.name = 'NoPlace' } }

type Titled = { record?: { title?: string; state?: string }; card?: { title?: string }; name?: string } | null | undefined
const titleOf = (content: Json | undefined): string | undefined => { const { record, card, name } = (typeof content === 'object' ? content as Titled : null) ?? {}; return record?.title || card?.title || name }

const otherIn = (conflict: MergeConflict): Json => orNull(conflict[conflict.kept === 'mine' ? 'theirs' : 'mine'])
/** Where they still differ. Two computers may have come to the same state later, each in its own way: then it is in what goes with it. */
function placeOf(content: Json, conflict: MergeConflict): { path: string[]; other: Json } | null {
  const { path, together } = conflict, beside = (name: string): string[] => [...path.slice(0, -1), name]
  // With its name, or a moment would not be known for one: only when it happened is not a difference.
  const named = (at: string[], value: Json | undefined): Json | undefined => timeless({ [at.at(-1) ?? 'all']: orNull(value) })
  const differs = (at: string[], other: Json | undefined): boolean => !sameContent(named(at, valueAt(content, at)), named(at, other))
  if (differs(path, otherIn(conflict))) return { path, other: otherIn(conflict) }
  const name = Object.keys(together ?? {}).find(key => differs(beside(key), together![key]))
  return name === undefined ? null : { path: beside(name), other: together![name]! }
}
/** What gave way is in force after all: there is nothing left to decide. */
const isSettled = (content: Json, conflict: MergeConflict): boolean => canChoose(content, conflict) ? sameContent(chooseOther(content, conflict), content) : placeOf(content, conflict) === null

export function createConflicts(deps: ConflictsDeps) {
  const { store } = deps
  /** What was read of each document with conflicts, until its files change: the view is asked for at every step of a round. */
  const read = new Map<string, { print: string; content: Json }>()

  const known = (projectId: string) => (local: LocalName): Json | undefined => { const project = store.projectOf(projectId); return project && store.document(project.profileId, documentName(project.id, local))?.content }
  /** Null: it is not there. Undefined: it cannot be known now. */
  function contentOf({ projectId, name }: StoredConflict): Json | undefined {
    if (projectId === null) return deps.preferences.read()
    try {
      const source = deps.files(projectId), key = `${projectId} ${name}`, print = source.fingerprint(), before = read.get(key)
      if (before?.print === print) return before.content
      const content = orNull(source.readOne(name, known(projectId)))
      read.set(key, { print, content })
      return content
    } catch { return undefined }
  }
  function show(stored: StoredConflict): ConflictView | null {
    const { id, projectId, name, conflict, at } = stored, { kept, together } = conflict, content = contentOf(stored)
    if (content !== undefined && isSettled(content, conflict)) return null
    const { path, other } = (content !== undefined && placeOf(content, conflict)) || { path: conflict.path, other: otherIn(conflict) }
    const [kind, key] = name === PREFERENCES_NAME ? ['preferences' as const] : name.split('/') as [DocumentKind, string?]
    const title = kind === 'spec' || kind === 'chain' ? titleOf(content) ?? (path.length ? undefined : titleOf(conflict.mine) ?? titleOf(conflict.theirs)) : undefined
    return {
      id, projectId, path, at, about: { kind, ...(key ? { key } : {}), ...(title ? { title } : {}) },
      kept: orNull(content === undefined ? conflict[kept] : valueAt(content, path)), other, inForce: kept === 'mine' ? 'here' : 'cloud',
      ...(together ? { together } : {}), canChoose: content !== undefined && canChoose(content, conflict),
    }
  }
  function putOther(by: ChangeAuthor, { projectId, name, conflict }: StoredConflict): void {
    if (projectId === null) {
      const content = deps.preferences.read()
      if (!canChoose(content, conflict)) throw new NoPlace()
      deps.preferences.write(chooseOther(content, conflict) as JsonObject)
      return
    }
    const item = itemOf(name)
    if (item) refuseElsewhere(deps.ownership(projectId), item)
    let source: ProjectFiles, content: Json
    try { source = deps.files(projectId); content = orNull(source.readOne(name, known(projectId))) } catch { throw new NoPlace() }
    if (!canChoose(content, conflict)) throw new NoPlace()
    const chosen = chooseOther(content, conflict), change = changedCriterion(content, chosen), state = (content as Titled)?.record?.state
    // The criteria of a saved Spec only change through an amendment, whoever changes them.
    if (item && 'spec' in item && state && state !== 'intent' && change && change.change !== 'none') deps.amend(by, projectId, item.spec, change)
    else source.write(name, chosen, { chosen: by })
  }

  return {
    views(): ConflictView[] {
      const all = store.conflicts(), wanted = new Set(all.map(({ projectId, name }) => `${projectId} ${name}`))
      for (const key of read.keys()) if (!wanted.has(key)) read.delete(key)
      return all.flatMap(conflict => show(conflict) ?? [])
    },
    /** Between rounds, when what the files have is what stays: if somebody changes it later, it is another story. */
    forgetSettled(): void { for (const conflict of store.conflicts()) if (show(conflict) === null) store.forgetConflict(conflict.id) },
    /** One that is not there any more is already decided. */
    decide(id: string, keep: 'in-force' | 'other', by: ChangeAuthor): void {
      const conflict = store.conflict(id)
      if (!conflict) return
      if (keep === 'other') putOther(by, conflict)
      store.forgetConflict(id)
    },
  }
}
