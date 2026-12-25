import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { initDesktopDb } from './desktop-db'
import { projectHomeDir } from './install-config-path'
import { resolveProjectTicketsPath } from './workspace-resolution'
import { intentReaderDeps } from './intent-reader-deps'
import { addAgentMessage, createAgentConversation } from './modules/agents/runtime/agent-store'
import { READER_MARK_LIMIT } from './modules/harness/domain/intent-reader'
import { newIntent, proposeIntent, type SpecRecord } from './modules/specs/domain/spec-record'
import { writeSpecChain, writeSpecRecord } from './modules/specs/runtime/spec-record-store'

const NOW = '2026-12-22T10:00:00.000Z'
let root: string, previousHome: string | undefined
let db: ReturnType<typeof initDesktopDb>
const project = () => ({ id: 'p1', slug: 'shop', path: path.join(root, 'shop'), provider: 'codex' })
const store = (id: number, title: string, over: Partial<SpecRecord> = {}): SpecRecord => writeSpecRecord(projectHomeDir('shop'), { ...proposeIntent(newIntent(id, NOW), { title }, 'agent', NOW), ...over })
/** The cards that are on the board: a step whose card was deleted counts for nothing. */
const cards = (ids: readonly number[]): void => {
  const file = resolveProjectTicketsPath(project())
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify({ schema_version: '1.0', revision: 1, last_updated: NOW, next_id: 99, tickets: Object.fromEntries(ids.map(id => [String(id), { id, title: `${id}` }])) }))
}
const plan = (specs: number[], conversationId = 'planner'): void => { writeSpecChain(projectHomeDir('shop'), { id: 'K1', name: 'Plan', specs, state: 'draft', conversationId, createdAt: NOW, updatedAt: NOW }) }

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'intent-reader-deps-'))
  previousHome = process.env.SPECRAILS_REGISTRY_HOME
  process.env.SPECRAILS_REGISTRY_HOME = path.join(root, 'home')
  fs.mkdirSync(project().path); db = initDesktopDb(':memory:')
})
afterEach(() => {
  if (previousHome === undefined) delete process.env.SPECRAILS_REGISTRY_HOME
  else process.env.SPECRAILS_REGISTRY_HOME = previousHome
  fs.rmSync(root, { recursive: true, force: true })
})

describe('who reads an Intent, and with what', () => {
  it('is the model of the mission that defines it, or that planned it, and else the project’s own', () => {
    const mission = createAgentConversation(db, { provider: 'claude', model: 'opus' }).id
    expect(intentReaderDeps(db, project(), store(1, 'Export'))).toMatchObject({ provider: 'codex', projectId: 'p1' })
    expect(intentReaderDeps(db, project(), store(2, 'Import', { conversationId: mission }))).toMatchObject({ provider: 'claude', model: 'opus' })
    const step = store(3, 'Reports')
    plan([2, 3], mission)
    expect(intentReaderDeps(db, project(), step)).toMatchObject({ provider: 'claude', model: 'opus' })
  })

  it('has the project’s guides and what was decided in earlier Specs of it, not in this one', () => {
    fs.writeFileSync(path.join(project().path, 'AGENTS.md'), 'Prices are kept in cents.')
    const answered = (answer: string) => ({ openQuestions: [{ question: 'Which separator?', answer, settledBy: 'person' as const }] })
    store(1, 'Export', { state: 'closed', ...answered('Semicolon') })
    const { given } = intentReaderDeps(db, project(), store(2, 'Import', { state: 'saved', ...answered('Comma') }))
    expect(given!.guide).toContain('Prices are kept in cents.')
    expect(given!.decided).toBe('- Which separator? Semicolon (Spec 1, Export)')
    expect(given).not.toHaveProperty('before')
  })

  it('has what the person wrote in its mission, since the last one that was agreed to in it', () => {
    const mission = createAgentConversation(db, { provider: 'claude', model: 'opus' }).id
    const write = (content: string, at: string, role: 'user' | 'assistant' = 'user'): void => { const { id } = addAgentMessage(db, { conversationId: mission, role, content }); db.prepare('UPDATE agent_messages SET created_at = ? WHERE id = ?').run(at, id) }
    const said = (record: SpecRecord): readonly string[] | undefined => intentReaderDeps(db, project(), record).given!.said
    write('Export the customers', '2026-12-22 09:00:00')
    write('Here it is.', '2026-12-22 09:01:00', 'assistant')
    write('With their mail too', '2026-12-22 09:02:00')
    const first = store(1, 'Export', { conversationId: mission })
    expect(said(first)).toEqual(['Export the customers', 'With their mail too'])
    store(1, 'Export', { conversationId: mission, state: 'saved', savedAt: '2026-12-22T09:30:00.000Z' })
    // One that was agreed to elsewhere says nothing of this mission.
    store(5, 'Reports', { conversationId: 'another', state: 'saved', savedAt: '2026-12-22T09:50:00.000Z' })
    write('Now the import', '2026-12-22 09:40:00')
    expect(said(store(2, 'Import', { conversationId: mission }))).toEqual(['Now the import'])
    expect(said(store(3, 'Prices'))).toBeUndefined()
  })

  it('has the rest of the plan of a step, and room for fewer marks the more steps are read at once', () => {
    for (const [id, title] of [[1, 'Export'], [2, 'Import'], [3, 'Reports']] as const) store(id, title)
    cards(Array.from({ length: 20 }, (_, index) => index + 1))
    plan([1, 2, 3])
    const { given } = intentReaderDeps(db, project(), store(2, 'Import'))
    expect([given!.before!.map(step => step.title), given!.beside!.map(step => step.title), given!.most]).toEqual([['Export'], ['Reports'], 4])
    plan([1, 2])
    expect(intentReaderDeps(db, project(), store(1, 'Export')).given!.most).toBe(Math.min(READER_MARK_LIMIT, 6))
    plan(Array.from({ length: 20 }, (_, index) => index + 1))
    expect(intentReaderDeps(db, project(), store(1, 'Export')).given!.most).toBe(1)
    plan([1, 2, 3])
    cards([1, 3])
    expect(intentReaderDeps(db, project(), store(1, 'Export')).given!.beside!.map(step => step.title)).toEqual(['Reports'])
  })
})
