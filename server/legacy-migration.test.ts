import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import {
  isLegacyProject,
  isLegacyMigrationEnabled,
  migrateProject,
  runLegacyMigrationSweep,
  journalPathFor,
  readJournal,
  type MigrationProject,
} from './legacy-migration'
import { workspacePathFor } from './workspace-manager'

let priorHome: string | undefined
let homeDir: string
let repoDir: string

const project = (): MigrationProject => ({ id: 'proj-1', slug: 'my-app', path: repoDir })

function seedLegacyRepo(): void {
  // Repo-resident core install: version marker + state + framework files +
  // user files planted alongside them.
  fs.mkdirSync(path.join(repoDir, '.specrails', 'profiles'), { recursive: true })
  fs.writeFileSync(path.join(repoDir, '.specrails', 'specrails-version'), '4.2.0')
  fs.writeFileSync(path.join(repoDir, '.specrails', 'local-tickets.json'), JSON.stringify({
    schema_version: '1.1', next_id: 13, tickets: Array.from({ length: 12 }, (_, i) => ({ id: i + 1 })),
  }))
  fs.writeFileSync(path.join(repoDir, '.specrails', 'profiles', 'default.json'), '{"agents":[]}')

  fs.mkdirSync(path.join(repoDir, '.claude', 'agents'), { recursive: true })
  fs.writeFileSync(path.join(repoDir, '.claude', 'agents', 'sr-architect.md'), 'framework')
  fs.writeFileSync(path.join(repoDir, '.claude', 'agents', 'sr-merge-resolver.md'), 'retired in 5.x')
  fs.writeFileSync(path.join(repoDir, '.claude', 'agents', 'custom-mine.md'), 'user agent')

  fs.mkdirSync(path.join(repoDir, '.claude', 'commands', 'sr'), { recursive: true })
  fs.writeFileSync(path.join(repoDir, '.claude', 'commands', 'sr', 'implement.md'), 'legacy ns')
  fs.mkdirSync(path.join(repoDir, '.claude', 'commands', 'specrails'), { recursive: true })
  fs.mkdirSync(path.join(repoDir, '.claude', 'commands', 'openspec'), { recursive: true })
  fs.writeFileSync(path.join(repoDir, '.claude', 'commands', 'openspec', 'apply.md'), 'openspec-owned')

  fs.mkdirSync(path.join(repoDir, '.claude', 'agent-memory'), { recursive: true })
  fs.writeFileSync(path.join(repoDir, '.claude', 'agent-memory', 'notes.md'), 'memory')

  fs.mkdirSync(path.join(repoDir, '.claude', 'worktrees', 'wt-1'), { recursive: true })
  fs.mkdirSync(path.join(repoDir, 'openspec', 'specs'), { recursive: true })
  fs.writeFileSync(path.join(repoDir, 'openspec', 'specs', 'x.md'), 'spec')
  fs.writeFileSync(path.join(repoDir, 'CLAUDE.md'), 'user instructions (installer appended)')
  fs.writeFileSync(path.join(repoDir, '.mcp.json'), JSON.stringify({
    mcpServers: { serena: { command: 'uvx' }, myserver: { command: 'mine' } },
  }))
}

beforeEach(() => {
  priorHome = process.env.SPECRAILS_REGISTRY_HOME
  homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-home-'))
  repoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-repo-'))
  process.env.SPECRAILS_REGISTRY_HOME = homeDir
  delete process.env.SPECRAILS_LEGACY_MIGRATION
})

afterEach(() => {
  if (priorHome === undefined) delete process.env.SPECRAILS_REGISTRY_HOME
  else process.env.SPECRAILS_REGISTRY_HOME = priorHome
  fs.rmSync(homeDir, { recursive: true, force: true })
  fs.rmSync(repoDir, { recursive: true, force: true })
})

describe('isLegacyProject / kill switch', () => {
  it('legacy = repo version marker present and workspace unpopulated', () => {
    expect(isLegacyProject(project())).toBe(false)
    seedLegacyRepo()
    expect(isLegacyProject(project())).toBe(true)
    fs.mkdirSync(path.join(workspacePathFor('my-app'), '.specrails'), { recursive: true })
    fs.writeFileSync(path.join(workspacePathFor('my-app'), '.specrails', 'specrails-version'), '5.0.0')
    expect(isLegacyProject(project())).toBe(false)
  })

  it('kill switch disables the sweep', async () => {
    process.env.SPECRAILS_LEGACY_MIGRATION = 'false'
    expect(isLegacyMigrationEnabled()).toBe(false)
    seedLegacyRepo()
    const results = await runLegacyMigrationSweep([project()])
    expect(results).toEqual([])
    expect(fs.existsSync(path.join(repoDir, '.specrails', 'specrails-version'))).toBe(true)
  })
})

describe('migrateProject', () => {
  it('preserves nested Unicode state across a cross-device move before removing its source', async () => {
    const unicodeHome = path.join(homeDir, 'José User Home')
    fs.mkdirSync(unicodeHome)
    process.env.SPECRAILS_REGISTRY_HOME = unicodeHome
    seedLegacyRepo()
    const source = path.join(repoDir, '.claude', 'agent-memory')
    const nested = path.join('Guía española', '契約.md')
    fs.mkdirSync(path.dirname(path.join(source, nested)), { recursive: true })
    fs.writeFileSync(path.join(source, nested), 'User-authored memory survives migration')
    const renameSync = fs.renameSync
    const rename = vi.spyOn(fs, 'renameSync').mockImplementation((src, dest) => {
      if (src === source) throw Object.assign(new Error('Cross-device fixture'), { code: 'EXDEV' })
      return renameSync(src, dest)
    })
    try {
      const result = await migrateProject(project(), { removeMcpKeys: async () => {} })
      expect(result.migrated).toBe(true)
      expect(fs.readFileSync(path.join(workspacePathFor('my-app'), '.claude', 'agent-memory', nested), 'utf8'))
        .toBe('User-authored memory survives migration')
      expect(fs.existsSync(source)).toBe(false)
    } finally {
      rename.mockRestore()
    }
  })

  it('moves state into the workspace and leaves every other file of the repository in place', async () => {
    seedLegacyRepo()
    const removeMcpKeys = vi.fn(async (repoPath: string, keys: string[]) => {
      const p = path.join(repoPath, '.mcp.json')
      const data = JSON.parse(fs.readFileSync(p, 'utf-8'))
      for (const k of keys) delete data.mcpServers[k]
      fs.writeFileSync(p, JSON.stringify(data))
    })

    const result = await migrateProject(project(), { removeMcpKeys })
    expect(result.migrated).toBe(true)

    const ws = workspacePathFor('my-app')
    // Tickets survive (12 tickets readable from the workspace store).
    const store = JSON.parse(fs.readFileSync(path.join(ws, '.specrails', 'local-tickets.json'), 'utf-8'))
    expect(store.tickets).toHaveLength(12)
    expect(fs.existsSync(path.join(ws, '.specrails', 'profiles', 'default.json'))).toBe(true)
    expect(fs.existsSync(path.join(ws, '.claude', 'agent-memory', 'notes.md'))).toBe(true)

    // The project now reads its workspace: nothing is installed there, it is only marked.
    expect(isLegacyProject(project())).toBe(false)
    expect(fs.existsSync(path.join(ws, '.claude', 'agents'))).toBe(false)

    // What an older Specrails installed in the repository stays there, unused.
    expect(fs.readFileSync(path.join(repoDir, '.specrails', 'specrails-version'), 'utf-8')).toBe('4.2.0')
    expect(fs.existsSync(path.join(repoDir, '.claude', 'agents', 'sr-architect.md'))).toBe(true)
    expect(fs.existsSync(path.join(repoDir, '.claude', 'commands', 'sr', 'implement.md'))).toBe(true)
    // Moved state is gone from the repository (it lives in the workspace now).
    expect(fs.existsSync(path.join(repoDir, '.specrails', 'local-tickets.json'))).toBe(false)

    // User files + carve-outs untouched.
    expect(fs.existsSync(path.join(repoDir, '.claude', 'agents', 'custom-mine.md'))).toBe(true)
    expect(fs.existsSync(path.join(repoDir, 'openspec', 'specs', 'x.md'))).toBe(true)
    expect(fs.existsSync(path.join(repoDir, '.claude', 'worktrees', 'wt-1'))).toBe(true)
    expect(fs.readFileSync(path.join(repoDir, 'CLAUDE.md'), 'utf-8')).toContain('user instructions')
    expect(fs.existsSync(path.join(repoDir, '.claude', 'commands', 'openspec', 'apply.md'))).toBe(true)

    // Surgical mcp cleanup: serena removed, user key kept, file valid JSON.
    const mcp = JSON.parse(fs.readFileSync(path.join(repoDir, '.mcp.json'), 'utf-8'))
    expect(mcp.mcpServers.serena).toBeUndefined()
    expect(mcp.mcpServers.myserver).toBeDefined()

    // Journal complete.
    const journal = readJournal(journalPathFor('my-app'))
    expect(journal?.finishedAt).toBeTruthy()
    expect(journal?.entries.every((e) => e.executed)).toBe(true)
  })

  it('skips non-legacy projects', async () => {
    const result = await migrateProject(project())
    expect(result.migrated).toBe(false)
    expect(result.skippedReason).toBe('not-legacy')
  })

  it('skips, never executes, the deletions a journal from an older version still lists', async () => {
    seedLegacyRepo()
    const framework = path.join(repoDir, '.claude', 'agents', 'sr-architect.md')
    fs.mkdirSync(path.dirname(journalPathFor('my-app')), { recursive: true })
    fs.writeFileSync(journalPathFor('my-app'), JSON.stringify({
      schemaVersion: 1, projectId: 'proj-1', repoPath: repoDir, startedAt: new Date().toISOString(),
      entries: [
        { action: 'move', src: path.join(repoDir, '.specrails', 'local-tickets.json'), dest: path.join(workspacePathFor('my-app'), '.specrails', 'local-tickets.json'), reason: 'state', executed: false },
        { action: 'delete', src: framework, reason: 'framework agent (sr-*)', executed: false },
        { action: 'delete', src: path.join(repoDir, '.specrails'), reason: 'app-owned .specrails residue', executed: false },
      ],
    }))
    const result = await migrateProject(project(), { removeMcpKeys: async () => {} })
    expect(result.migrated).toBe(true)
    expect(fs.existsSync(framework)).toBe(true)
    expect(fs.existsSync(path.join(repoDir, '.specrails', 'specrails-version'))).toBe(true)
    expect(fs.existsSync(path.join(workspacePathFor('my-app'), '.specrails', 'local-tickets.json'))).toBe(true)
    const journal = readJournal(journalPathFor('my-app'))
    expect(journal?.entries.filter((e) => e.action === 'delete').every((e) => !e.executed && e.skipped)).toBe(true)
  })

  it('crash mid-cleanup is auditable and resumable (unexecuted entries only)', async () => {
    seedLegacyRepo()
    const removeMcpKeys = vi.fn()
      .mockRejectedValueOnce(new Error('EACCES'))
      .mockResolvedValue(undefined)

    const first = await migrateProject(project(), { removeMcpKeys })
    expect(first.migrated).toBe(false)
    const journalAfterFail = readJournal(journalPathFor('my-app'))
    expect(journalAfterFail?.finishedAt).toBeUndefined()
    const failedEntry = journalAfterFail?.entries.find((e) => !e.executed)
    expect(failedEntry?.error).toMatch(/EACCES/)
    const executedBefore = journalAfterFail?.entries.filter((e) => e.executed).length ?? 0

    // Second startup: resumes ONLY the unexecuted remainder.
    const second = await migrateProject(project(), { removeMcpKeys })
    expect(second.migrated).toBe(true)
    const journalDone = readJournal(journalPathFor('my-app'))
    expect(journalDone?.finishedAt).toBeTruthy()
    expect(journalDone?.entries.filter((e) => e.executed).length).toBeGreaterThan(executedBefore)
  })
})
