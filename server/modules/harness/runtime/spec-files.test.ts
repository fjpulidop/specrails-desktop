import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { newIntent, type SpecRecord } from '../../specs/domain/spec-record'
import { specRecordDir, writeSpecChain } from '../../specs/runtime/spec-record-store'
import { specFiles } from './spec-files'

const AT = '2026-12-20T10:00:00.000Z'
let projectHome: string
const record = (more: Partial<SpecRecord> = {}): SpecRecord => ({ ...newIntent(1, AT, { title: 'Export' }), conversationId: 'building', ...more })
/** The pictures of each mission, on this computer. */
const pictures: Record<string, Record<string, string>> = { building: { p1: '/files/menu.png' }, planning: { p2: '/files/whole-plan.png' } }
const pictureIn = (mission: string, id: string): string | null => pictures[mission]?.[id] ?? null

beforeEach(() => { projectHome = fs.mkdtempSync(path.join(os.tmpdir(), 'spec-files-')) })
afterEach(() => { fs.rmSync(projectHome, { recursive: true, force: true }) })

describe('the files that go with a Spec', () => {
  it('are the drawing of the result and the pictures that are on this computer', () => {
    const sketch = path.join(specRecordDir(projectHome, 1), 'sketch.html'), one = record({ sketch: { hash: 'h', at: AT }, pictures: [{ id: 'p1', name: 'menu.png' }, { id: 'gone', name: 'gone.png' }] })
    // Its record came from another computer, and the drawing has not yet.
    expect(specFiles(projectHome, one, pictureIn)).toEqual(['/files/menu.png'])
    fs.mkdirSync(path.dirname(sketch), { recursive: true }); fs.writeFileSync(sketch, '<p>')
    expect(specFiles(projectHome, one, pictureIn)).toEqual([sketch, '/files/menu.png'])
    // A drawing that is no longer part of the Spec is not one of its files.
    expect(specFiles(projectHome, record(), pictureIn)).toEqual([])
  })

  it('of a step of a plan are looked for also in the mission that planned it', () => {
    const one = record({ pictures: [{ id: 'p1', name: 'menu.png' }, { id: 'p2', name: 'whole-plan.png' }] })
    expect(specFiles(projectHome, one, pictureIn)).toEqual(['/files/menu.png'])
    writeSpecChain(projectHome, { id: 'K1', name: 'Shop', specs: [1, 2], state: 'running', conversationId: 'planning', createdAt: AT, updatedAt: AT })
    expect(specFiles(projectHome, one, pictureIn)).toEqual(['/files/menu.png', '/files/whole-plan.png'])
    // One that cannot be looked at costs only that picture.
    expect(specFiles(projectHome, one, (mission, id) => { if (mission === 'building') throw new Error('no such mission'); return pictureIn(mission, id) })).toEqual(['/files/whole-plan.png'])
  })
})
