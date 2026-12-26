/** Where the page of a sketch is kept: beside the record of its Spec, which says only that there is one. */
import fs from 'fs'
import path from 'path'
import type { SpecRecord } from '../../specs/domain/spec-record'
import { specRecordDir, writeAtomic } from '../../specs/runtime/spec-record-store'
import type { Sketch } from '../domain/intent-sketch'

const pageOf = (projectHome: string, id: number): string => path.join(specRecordDir(projectHome, id), 'sketch.html')

export function keepSketchPage(projectHome: string, id: number, sketch: Sketch | null): void {
  if (sketch) writeAtomic(pageOf(projectHome, id), sketch.html)
  else fs.rmSync(pageOf(projectHome, id), { force: true })
}
/** The sketch of a Spec with its page. Undefined when it has none, or its page did not come from the computer that has it. */
export function sketchOf(projectHome: string, { id, sketch }: Pick<SpecRecord, 'id' | 'sketch'>): (Sketch & { hash: string }) | undefined {
  if (!sketch) return undefined
  try { return { html: fs.readFileSync(pageOf(projectHome, id), 'utf8'), ...(sketch.note ? { note: sketch.note } : {}), hash: sketch.hash } } catch { return undefined }
}
