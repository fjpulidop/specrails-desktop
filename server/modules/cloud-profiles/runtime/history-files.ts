/**
 * The history of each Spec on its way to the other computers and back: one document per Spec and computer, `history/<uid>/<computer>`,
 * written only by that computer with what was changed there (`specs/runtime/spec-history.ts`, which keeps it and reads what arrives).
 *
 * It is told once its Spec has a name in the cloud, and the Spec never waits for it, nor for a history that cannot be read or written. Who did each thing is what the computer that
 * tells it says: it is as much to be believed as the other things that computer writes in the profile.
 */
import { tellsTheSame, type HistoryDocument, type HistoryNames, type SpecHistory } from '../../specs/runtime/spec-history'
import type { Json, LocalName } from '../domain/contract'
import type { Computers, DocumentSource, SharedNames } from '../ports'
import { isObject } from './kept-values'

export interface HistoryFilesDeps {
  /** The one of the project, which is another after it is loaded again. Undefined while it is not. */
  history: () => SpecHistory | undefined
  /** `spendingComputer`: the same after signing in again. Null while nobody is signed in. */
  key: () => string | null
  computers: Computers
  names: SharedNames
  /** The history of a Spec that is here says something else. */
  changed: (spec: number) => void
}

function trying<T>(what: () => T): T | undefined { try { return what() } catch (error) { console.error('[cloud] a history of a Spec could not be read or written:', error); return undefined } }

export function createHistoryFiles({ history, key, computers, names, changed }: HistoryFilesDeps): DocumentSource {
  const inHistory: HistoryNames = { sharedOf: names.sharedOf, localOf: names.localOf, standing: spec => names.ofSpec(spec).standing, text: (spec, text) => names.ofSpec(spec).text(text) }
  /** How this computer is called for the others. */
  const nameHere = (): string => { const here = computers.here(); return here ? computers.nameOf(here) : '' }
  return {
    kinds: ['history'],
    read(known, versions = new Map()) {
      const kept = history(), computer = key()
      if (!kept || !computer) return new Map()
      const there = new Map<string, string[]>(), specs: Array<{ id: number; createdAt: string; uid: string }> = []
      for (const local of versions.keys()) {
        const [kind, id, of] = local.split('/')
        if (kind === 'history') there.set(id!, [...there.get(id!) ?? [], `${id}/${of}`])
        const spec = kind === 'spec' ? known(local) : undefined
        if (isObject(spec) && isObject(spec.card) && typeof spec.uid === 'string' && spec.uid && typeof spec.card.created_at === 'string') specs.push({ id: Number(id), createdAt: spec.card.created_at, uid: spec.uid })
      }
      const told = trying(() => kept.documents({ key: computer, name: nameHere() }, inHistory, specs, uid => (there.get(uid) ?? []).filter(name => known(`history/${name}`) !== null))) ?? new Map<string, HistoryDocument | null>()
      return new Map([...told].map(([name, document]): [LocalName, Json] => {
        // Two Specrails on one machine write in the same document: who has nothing new to say leaves it as the other wrote it.
        const local = `history/${name}`, there = document && known(local)
        return [local, there && tellsTheSame(document, there) ? there : document as unknown as Json]
      }))
    },
    // What this computer has of it is not what it says: what arrives is always given to it, and put together there.
    readOne: () => undefined,
    write(local, content) {
      const [, uid, computer] = local.split('/')
      // Deleted with its Spec, which says so itself.
      if (content === null || !uid || !computer) return
      const spec = trying(() => history()?.take({ uid, computer }, key(), content, inHistory))
      if (spec !== null && spec !== undefined) changed(spec)
    },
    fingerprint: () => `${key()} ${nameHere()} ${trying(() => history()?.mark()) ?? ''}`,
  }
}
