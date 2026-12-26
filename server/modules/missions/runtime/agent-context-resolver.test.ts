import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { addProject, initDesktopDb, type ProjectRow } from '../../../desktop-db'
import { initDb, type DbInstance } from '../../../db'
import type { ProjectContext } from '../../../project-registry'
import type { AgentMessage } from '../../agents/runtime/agent-store'
import { projectHomeDir } from '../../../install-config-path'
import { newIntent } from '../../specs/domain/spec-record'
import { writeSpecRecord } from '../../specs/runtime/spec-record-store'
import { resolveTicketStoragePath } from '../../specs/runtime/ticket-store'
import { PROJECT_SNAPSHOT_MAX_REPEATS, PROJECT_SNAPSHOT_UNCHANGED, buildAgentHistoryBlock, buildAgentProjectContextBlock, buildResolvedAgentContextBlock, projectSnapshotForTurn, rememberProjectSnapshot, type AgentContextReference, type AgentContextRegistry, type ProjectSnapshotMemory } from './agent-context-resolver'

describe('agent project context isolation', () => {
  let home: string
  let desktopDb: DbInstance
  let projects: ProjectRow[]
  let contexts: ProjectContext[]
  let registry: AgentContextRegistry

  function writeTicket(project: ProjectRow, title: string) {
    const file = resolveTicketStoragePath(project.path)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, JSON.stringify({ schema_version: '1.1', revision: 0, next_id: 2, tickets: { '1': {
      id: 1, title, description: 'Expected behavior', status: 'todo', priority: 'medium',
      created_at: '2026-01-01', updated_at: '2026-01-01',
    } } }))
  }

  const ref = (projectId?: string): AgentContextReference => ({ kind: 'spec', id: '1', label: 'Spec 1', token: '#1', ...(projectId ? { scope: { projectId } } : {}) })

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-agent-context-'))
    desktopDb = initDesktopDb(':memory:')
    projects = ['a', 'b'].map((id) => addProject(desktopDb, { id, slug: id, name: `Project ${id}`, path: path.join(home, id), providers: ['claude', 'codex'] }))
    contexts = projects.map((project) => ({ project, db: initDb(':memory:') } as ProjectContext))
    registry = {
      getContext: (id) => contexts.find((context) => context.project.id === id),
      getProjectRow: (id) => projects.find((project) => project.id === id),
      listContexts: () => contexts,
    }
  })

  afterEach(() => {
    for (const context of contexts) context.db.close()
    desktopDb.close()
    fs.rmSync(home, { recursive: true, force: true })
  })

  it('never replaces a missing explicitly scoped spec with another project spec', () => {
    writeTicket(projects[1], 'Only in B')
    const block = buildResolvedAgentContextBlock([ref('a')], { desktopDb, registry })
    expect(block).toContain('not found in the requested project')
    expect(block).not.toContain('Only in B')
  })

  it('reports an unreadable scoped store as an error rather than a missing spec or cross-project fallback', () => {
    writeTicket(projects[0], 'Original A spec')
    writeTicket(projects[1], 'Only in B')
    fs.writeFileSync(resolveTicketStoragePath(projects[0].path), '{broken')
    const block = buildResolvedAgentContextBlock([ref('a')], { desktopDb, registry })
    expect(block).toContain('resolution_error:')
    expect(block).toContain('invalid JSON')
    expect(block).not.toContain('not found')
    expect(block).not.toContain('Only in B')
  })

  it('keeps an unscoped spec inside the pinned project and reports ambiguous Home numbers', () => {
    writeTicket(projects[0], 'A specification')
    writeTicket(projects[1], 'B specification')
    const pinned = buildResolvedAgentContextBlock([ref()], { desktopDb, registry, fallbackProjectId: 'b' })
    expect(pinned).toContain('B specification')
    expect(pinned).not.toContain('A specification')
    const homeBlock = buildResolvedAgentContextBlock([ref()], { desktopDb, registry })
    expect(homeBlock).toContain('ambiguous across projects')
    expect(homeBlock).not.toContain('A specification')
    expect(homeBlock).not.toContain('B specification')
  })

  it('retains same-numbered chips from two explicitly selected projects', () => {
    writeTicket(projects[0], 'A specification')
    writeTicket(projects[1], 'B specification')
    const block = buildResolvedAgentContextBlock([ref('a'), ref('b'), ref('a')], { desktopDb, registry })
    expect(block).toContain('A specification')
    expect(block).toContain('B specification')
    expect(block.match(/spec.id: #1/g)).toHaveLength(2)
  })

  it('preserves same-path file references across repositories and refuses foreign repository scopes', () => {
    const project = projects[0]
    project.repositories = ['frontend', 'backend'].map((id, index) => {
      const directory = path.join(home, id)
      fs.mkdirSync(directory)
      fs.writeFileSync(path.join(directory, 'index.ts'), id)
      return { id, projectId: project.id, path: directory, name: id, kind: 'folder', isPrimary: index === 0, addedAt: '', integrationBranch: null }
    })
    const refs = project.repositories.map(repository => ({ kind: 'file', id: 'index.ts', label: 'index.ts', token: '@index.ts', scope: { projectId: project.id, repositoryId: repository.id } }))
    const block = buildResolvedAgentContextBlock(refs, { desktopDb, registry })
    expect(block.match(/resolution: scoped file reference/g)).toHaveLength(2)
    expect(block).toContain('repository.name: backend')
    const foreign = buildResolvedAgentContextBlock([{ ...refs[0], scope: { projectId: 'a', repositoryId: 'foreign' } }], { desktopDb, registry })
    expect(foreign).toContain('resolution_error: Repository does not belong')
    const ambiguous = buildResolvedAgentContextBlock([{ ...refs[0], scope: { projectId: 'a' } }], { desktopDb, registry })
    expect(ambiguous).toContain('repository required')
    expect(buildAgentProjectContextBlock({ desktopDb, registry, fallbackProjectId: 'a' })).toContain('Historical specs without repositoryIds target only the primary')
  })

  it('reads `#12` as Spec 12 of its own project only, and never parses a malformed id as a number', () => {
    writeTicket(projects[1], 'B-only spec')
    const other = buildResolvedAgentContextBlock([{ ...ref('a'), kind: 'trace', token: '#1' }], { desktopDb, registry })
    expect(other).not.toContain('B-only spec')
    writeTicket(projects[0], 'Valid spec')
    expect(buildResolvedAgentContextBlock([{ ...ref('a'), kind: 'trace', token: '#1' }], { desktopDb, registry })).toContain('Valid spec')
    const invalid = buildResolvedAgentContextBlock([{ ...ref('a'), id: '1junk' }], { desktopDb, registry })
    expect(invalid).toContain('unresolved spec id')
    expect(invalid).not.toContain('Valid spec')
  })

  it('provides a compact pin snapshot without requiring explicit chips', () => {
    writeTicket(projects[0], 'Pinned backlog item')
    const block = buildAgentProjectContextBlock({ desktopDb, registry, fallbackProjectId: 'a' })
    expect(block).toContain('project.id: a')
    expect(block).toContain('Project a')
    expect(block).toContain(projects[0].path)
    expect(block).toContain('claude, codex')
    expect(block).toContain('Pinned backlog item')
    expect(block).toContain('project.runtime: available')
    expect(block).not.toContain('Project b')
    expect(block.length).toBeLessThan(6700)
  })

  it('[prompt caching] gives the same bytes for the same project state: no clock, counts in key order', () => {
    const file = resolveTicketStoragePath(projects[0].path)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const ticket = (id: number, status: string) => ({ id, title: `Spec ${id}`, description: '', status, priority: 'medium', created_at: '2026-01-01', updated_at: '2026-01-01' })
    fs.writeFileSync(file, JSON.stringify({ schema_version: '1.1', revision: 0, next_id: 4, tickets: { '1': ticket(1, 'todo'), '2': ticket(2, 'done'), '3': ticket(3, 'in_progress') } }))
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(Date.parse('2026-12-12T09:00:00.000Z'))
      const first = buildAgentProjectContextBlock({ desktopDb, registry, fallbackProjectId: 'a' })
      vi.setSystemTime(Date.parse('2026-12-12T11:47:13.000Z'))
      expect(buildAgentProjectContextBlock({ desktopDb, registry, fallbackProjectId: 'a' })).toBe(first)
      expect(first).not.toContain('2026-12-12')
      expect(first).toContain('spec.counts: {"done":1,"in_progress":1,"todo":1}')
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not send the guides of the project again when only the board moved', () => {
    fs.mkdirSync(projects[0].path, { recursive: true })
    fs.writeFileSync(path.join(projects[0].path, 'AGENTS.md'), 'Prices are kept in cents.')
    const build = (): string => buildAgentProjectContextBlock({ desktopDb, registry, fallbackProjectId: 'a' })
    const before = build()
    expect(before).toContain('<guide file="AGENTS.md">\nPrices are kept in cents.\n</guide>')
    writeTicket(projects[0], 'A new card')
    const after = build(), previous: ProjectSnapshotMemory = { session: 'conv', snapshot: before, usedTokens: 40_000, repeats: 0 }
    const resumed = { session: 'conv', fresh: false, context: { usedTokens: 52_000 } }
    const told = projectSnapshotForTurn(after, previous, resumed)
    expect(told.unchanged).toBe(false)
    expect(told.text).toContain('A new card')
    expect(told.text).not.toContain('Prices are kept in cents.')
    expect(projectSnapshotForTurn(after, previous, { ...resumed, fresh: true }).text).toBe(after)
    // What was held back is sent whole after as many turns as the rest.
    expect(rememberProjectSnapshot(previous, { session: 'conv', snapshot: after, unchanged: false, usedTokens: 60_000 })?.repeats).toBe(1)
    fs.writeFileSync(path.join(projects[0].path, 'AGENTS.md'), 'Prices are kept in euros.')
    expect(projectSnapshotForTurn(build(), previous, resumed).text).toContain('Prices are kept in euros.')
  })

  it('says what of the folder is not what a build starts from, whole, between what the project is and its guides', () => {
    fs.mkdirSync(projects[0].path, { recursive: true })
    fs.writeFileSync(path.join(projects[0].path, 'AGENTS.md'), 'Prices are kept in cents.')
    for (let index = 0; index < 60; index++) writeTicket(projects[0], `A card with a long name ${index} `.repeat(20))
    const buildBase = `### What a build starts from\n\n${'- web/list.js '.repeat(150)}and no more.`
    const block = buildAgentProjectContextBlock({ desktopDb, registry, fallbackProjectId: 'a', buildBase })
    expect(block).toContain(buildBase)
    expect(block.indexOf('project.id: a')).toBeLessThan(block.indexOf(buildBase))
    expect(block.indexOf(buildBase)).toBeLessThan(block.indexOf('Prices are kept in cents.'))
    expect(buildAgentProjectContextBlock({ desktopDb, registry, fallbackProjectId: 'a' })).not.toContain('What a build starts from')
  })

  it('says what the person already decided in the project, in other missions than this one', () => {
    const previous = process.env.SPECRAILS_REGISTRY_HOME
    process.env.SPECRAILS_REGISTRY_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'decided-home-'))
    try {
      const build = (conversationId?: string): string => buildAgentProjectContextBlock({ desktopDb, registry, fallbackProjectId: 'a', ...(conversationId ? { conversationId } : {}) })
      expect(build('here')).not.toContain('already decided')
      const decide = (id: number, conversationId: string, answer: string): void => { writeSpecRecord(projectHomeDir(projects[0].slug), { ...newIntent(id, `2026-12-0${id}T10:00:00.000Z`), title: 'Discounts', state: 'closed', conversationId, openQuestions: [{ question: 'Once for each customer?', answer, settledBy: 'person' }] }) }
      decide(1, 'elsewhere', 'Once.'); decide(2, 'here', 'As often as they like.')
      expect(build('here')).toContain('### What they already decided here, in earlier Specs (the newest first, and it wins)\n\n- Once for each customer? Once. (Spec 1, Discounts)')
      expect(build('here')).not.toContain('As often as they like.')
      expect(build('another')).toContain('As often as they like.')
    } finally {
      fs.rmSync(process.env.SPECRAILS_REGISTRY_HOME!, { recursive: true, force: true })
      if (previous === undefined) delete process.env.SPECRAILS_REGISTRY_HOME
      else process.env.SPECRAILS_REGISTRY_HOME = previous
    }
  })

  it('lists the persisted Home catalog even when a project context is unavailable', () => {
    const block = buildAgentProjectContextBlock({ desktopDb, registry: { ...registry, getContext: () => undefined, listContexts: () => [] } })
    expect(block).toContain('registered.projects.total: 2')
    expect(block).toContain('"projectId":"a"')
    expect(block).toContain('"projectId":"b"')
    const unavailable = buildAgentProjectContextBlock({ desktopDb, registry: { ...registry, getContext: () => undefined }, fallbackProjectId: 'a' })
    expect(unavailable).toContain('project.runtime: unavailable')
    expect(unavailable).toContain('do not interpret this as a deleted project')
  })
})

describe('agent fresh-session history', () => {
  it('retains recent scoped references and attachment provenance within a bounded history', () => {
    const messages = Array.from({ length: 20 }, (_, i) => ({
      id: String(i), conversation_id: 'conversation', role: i % 2 ? 'assistant' : 'user',
      content: `${i} ${'x'.repeat(5000)}`, created_at: '', attachment_ids: i === 19 ? ['attachment-19'] : [],
      context_refs: i === 19 ? [{ kind: 'spec', id: '1', label: '#1', token: '#1', scope: { projectId: 'b', repositoryId: 'backend' } }] : [],
    } as AgentMessage))
    const block = buildAgentHistoryBlock(messages)
    expect(block).toContain('19 xxx')
    expect(block).toContain('"projectId":"b"')
    expect(block).toContain('"repositoryId":"backend"')
    expect(block).toContain('Historical attachment content is not included.')
    expect(block).toContain('do not repeat completed actions')
    expect(block).toContain('earlier content may be omitted')
    expect(block.length).toBeLessThan(18000)
    expect(buildAgentHistoryBlock([])).toBe('')
  })
})

describe('projectSnapshotForTurn (prompt caching)', () => {
  const snapshot = '## Current Specrails project snapshot\n\nproject.id: a'
  const held: ProjectSnapshotMemory = { session: 'conv', snapshot, usedTokens: 40_000, repeats: 0 }
  const resumed = { session: 'conv', fresh: false, context: { usedTokens: 52_000 } }

  it('points back to a snapshot the same session holds, unchanged, with a context that only grew', () => {
    expect(projectSnapshotForTurn(snapshot, held, resumed)).toEqual({ text: PROJECT_SNAPSHOT_UNCHANGED, unchanged: true })
    // A session's first measured turn: nothing was measured when it got the snapshot.
    expect(projectSnapshotForTurn(snapshot, { ...held, usedTokens: null }, resumed).unchanged).toBe(true)
    expect(PROJECT_SNAPSHOT_UNCHANGED).toContain('specrails_overview(context)')
  })

  it('sends it whole whenever the session may not hold it', () => {
    const full = (previous: ProjectSnapshotMemory | null, turn: Parameters<typeof projectSnapshotForTurn>[2], text = snapshot) => expect(projectSnapshotForTurn(text, previous, turn)).toEqual({ text, unchanged: false })
    full(null, resumed)
    full(held, { ...resumed, fresh: true })
    full(held, { ...resumed, session: null })
    full(held, { ...resumed, session: 'conv:g1' })
    full(held, resumed, `${snapshot}\nspec.counts: {"todo":1}`)
    // Unmeasured, compacted, or smaller than before (renewed in place, compacted by an earlier turn).
    full(held, { ...resumed, context: null })
    full(held, { ...resumed, context: { usedTokens: null } })
    full(held, { ...resumed, context: { usedTokens: 90_000, compacted: true } })
    full(held, { ...resumed, context: { usedTokens: 12_000 } })
    full({ ...held, repeats: PROJECT_SNAPSHOT_MAX_REPEATS }, resumed)
  })

  it('remembers what the session holds after a settled turn', () => {
    expect(rememberProjectSnapshot(null, { session: 'conv', snapshot, unchanged: false, usedTokens: 40_000 })).toEqual(held)
    expect(rememberProjectSnapshot(held, { session: 'conv', snapshot, unchanged: true, usedTokens: 52_000 })).toEqual({ ...held, usedTokens: 52_000, repeats: 1 })
    expect(rememberProjectSnapshot({ ...held, repeats: 3 }, { session: 'conv', snapshot, unchanged: false, usedTokens: 60_000 })).toEqual({ ...held, usedTokens: 60_000, repeats: 0 })
    expect(rememberProjectSnapshot(held, { session: null, snapshot, unchanged: false, usedTokens: null })).toBeNull()
  })
})
