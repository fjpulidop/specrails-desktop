/**
 * What goes with a Spec and is not in its checkout: the drawing of the result, and the
 * pictures that came with what was asked. Only what is on this computer: the pictures
 * stay on the one they were given to.
 */
import fs from 'fs'
import path from 'path'
import { chainOfSpec } from '../../specs/domain/spec-chain'
import type { SpecRecord } from '../../specs/domain/spec-record'
import { listSpecChains, specRecordDir } from '../../specs/runtime/spec-record-store'

/** `pictureIn`: the file of a picture given in a mission, or null when it is not there. */
export function specFiles(projectHome: string, record: SpecRecord, pictureIn: (conversationId: string, id: string) => string | null): string[] {
  const sketch = path.join(specRecordDir(projectHome, record.id), 'sketch.html')
  // A step of a plan is built in a mission of its own: its pictures are in the one that planned it.
  const missions = record.pictures?.length ? [record.conversationId, chainOfSpec(listSpecChains(projectHome), record.id)?.conversationId].filter((id): id is string => !!id) : []
  const fileOf = (id: string): string | undefined => { for (const mission of missions) { try { const file = pictureIn(mission, id); if (file) return file } catch { /* not one of that mission */ } } return undefined }
  return [...(record.sketch && fs.existsSync(sketch) ? [sketch] : []), ...(record.pictures ?? []).flatMap(({ id }) => fileOf(id) ?? [])]
}
