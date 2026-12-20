import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync, symlinkSync, lstatSync } from 'fs'
import os from 'os'
import path from 'path'
import { mirrorProjectEntryWithPrevious, workspaceLayout, resolveHome, type MirrorProjectInput } from './artifact-registry'
import {
  resolveProjectExecution,
  isWorkspacePopulated,
} from './workspace-resolution'

/** The mirrored entry (what earlier tests read from the old one-value wrapper). */
const mirrorProjectEntry = (input: MirrorProjectInput, home?: string) => mirrorProjectEntryWithPrevious(input, home).entry

let home: string
let repo: string

beforeEach(() => {
  home = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'specrails-wsres-home-')))
  mkdirSync(path.join(home, '.specrails'), { recursive: true })
  repo = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'specrails-wsres-repo-')))
})

afterEach(() => {
  rmSync(home, { recursive: true, force: true })
  rmSync(repo, { recursive: true, force: true })
})

/** Seed a registry entry AND populate the workspace with the core marker file so
 *  the project is considered fully relocated. Returns the workspace dir. */
function seedRelocated(slug: string): string {
  mirrorProjectEntry({ repoPath: repo, slug, providers: ['claude'], desktopProjectId: 'p1' }, home)
  const ws = workspaceLayout(resolveHome(home), slug, repo).workspaceDir
  mkdirSync(path.join(ws, '.specrails'), { recursive: true })
  writeFileSync(path.join(ws, '.specrails', 'specrails-version'), '4.8.0\n')
  return ws
}

describe('isWorkspacePopulated', () => {
  it('false when the workspace has no .specrails/specrails-version marker', () => {
    const ws = path.join(home, '.specrails', 'projects', 'acme', 'workspace')
    mkdirSync(ws, { recursive: true })
    expect(isWorkspacePopulated(ws)).toBe(false)
  })

  it('true once the marker file exists', () => {
    const ws = path.join(home, '.specrails', 'projects', 'acme', 'workspace')
    mkdirSync(path.join(ws, '.specrails'), { recursive: true })
    writeFileSync(path.join(ws, '.specrails', 'specrails-version'), '4.8.0\n')
    expect(isWorkspacePopulated(ws)).toBe(true)
  })

  it('true for the bundled-framework SYMLINKED providerDir layout (marker is a real file, subtrees are symlinks)', () => {
    // Simulate `assemble`: a real .specrails/specrails-version marker, but the
    // providerDir static subtrees are SYMLINKS into framework/current/<provider>/.
    const fwAgents = path.join(home, '.specrails', 'framework', 'current', '.claude', 'agents')
    mkdirSync(fwAgents, { recursive: true })
    writeFileSync(path.join(fwAgents, 'sr-architect.md'), '# arch')

    const ws = path.join(home, '.specrails', 'projects', 'linked', 'workspace')
    mkdirSync(path.join(ws, '.claude'), { recursive: true })
    symlinkSync(fwAgents, path.join(ws, '.claude', 'agents'))
    // commands as a whole-dir symlink too.
    const fwCommands = path.join(home, '.specrails', 'framework', 'current', '.claude', 'commands')
    mkdirSync(fwCommands, { recursive: true })
    symlinkSync(fwCommands, path.join(ws, '.claude', 'commands'))
    // The version marker is a REAL file.
    mkdirSync(path.join(ws, '.specrails'), { recursive: true })
    writeFileSync(path.join(ws, '.specrails', 'specrails-version'), '5.0.0\n')

    // Sanity: providerDir subtrees really ARE symlinks.
    expect(lstatSync(path.join(ws, '.claude', 'agents')).isSymbolicLink()).toBe(true)
    expect(lstatSync(path.join(ws, '.claude', 'commands')).isSymbolicLink()).toBe(true)
    // Gate accepts it as populated.
    expect(isWorkspacePopulated(ws)).toBe(true)
  })
})

describe('resolveProjectExecution — LEGACY (the gate stays closed)', () => {
  it('no registry entry ⇒ legacy: cwd = repo, repoDir = repo, empty env', () => {
    const exec = resolveProjectExecution({ slug: 'acme', path: repo }, home)
    expect(exec.relocated).toBe(false)
    expect(exec.cwd).toBe(repo)
    expect(exec.repoDir).toBe(repo)
    expect(exec.workspaceDir).toBeNull()
    expect(exec.env).toEqual({})
    expect(exec.ticketsPath).toBe(path.join(repo, '.specrails', 'local-tickets.json'))
    expect(exec.backlogConfigPath).toBe(path.join(repo, '.specrails', 'backlog-config.json'))
    expect(exec.profilesDir).toBe(path.join(repo, '.specrails', 'profiles'))
    expect(exec.stateDir).toBe(path.join(repo, '.claude'))
  })

  it('registry entry, unmarked workspace, and already files under <repo>/.specrails ⇒ they stay there; only the spec store is in the workspace', () => {
    mirrorProjectEntry({ repoPath: repo, slug: 'acme', providers: ['claude'] }, home)
    mkdirSync(path.join(repo, '.specrails', 'profiles'), { recursive: true })
    const exec = resolveProjectExecution({ slug: 'acme', path: repo }, home)
    expect(exec.relocated).toBe(false)
    expect(exec.cwd).toBe(repo)
    expect(exec.profilesDir).toBe(path.join(repo, '.specrails', 'profiles'))
    expect(exec.env).toEqual({ SPECRAILS_TICKETS_PATH: exec.ticketsPath })
    expect(exec.ticketsPath).toBe(path.join(home, '.specrails', 'projects', 'acme', 'workspace', '.specrails', 'local-tickets.json'))
    expect(isWorkspacePopulated(path.join(home, '.specrails', 'projects', 'acme', 'workspace'))).toBe(false)
  })

  it('registry entry and an in-repo spec store or installation ⇒ everything stays in the repository', () => {
    mirrorProjectEntry({ repoPath: repo, slug: 'acme', providers: ['claude'] }, home)
    mkdirSync(path.join(repo, '.specrails'), { recursive: true })
    writeFileSync(path.join(repo, '.specrails', 'specrails-version'), '4.8.0\n')
    const exec = resolveProjectExecution({ slug: 'acme', path: repo }, home)
    expect(exec.relocated).toBe(false)
    expect(exec.env).toEqual({})
    expect(exec.ticketsPath).toBe(path.join(repo, '.specrails', 'local-tickets.json'))
  })
})

describe('resolveProjectExecution — a project registered now (nothing of Specrails in the repository)', () => {
  it('uses its workspace from the start, marks it, and writes nothing into the repository', () => {
    mirrorProjectEntry({ repoPath: repo, slug: 'acme', providers: ['claude'] }, home)
    const ws = path.join(home, '.specrails', 'projects', 'acme', 'workspace')
    const exec = resolveProjectExecution({ slug: 'acme', path: repo }, home)
    expect(exec.relocated).toBe(true)
    expect(exec.cwd).toBe(ws)
    // The same spec store a not-yet-installed project always used.
    expect(exec.ticketsPath).toBe(path.join(ws, '.specrails', 'local-tickets.json'))
    expect(isWorkspacePopulated(ws)).toBe(true)
    expect(existsSync(path.join(repo, '.specrails'))).toBe(false)
    // The answer stays the same whatever appears in the repository later.
    mkdirSync(path.join(repo, '.specrails'), { recursive: true })
    writeFileSync(path.join(repo, '.specrails', 'local-tickets.json'), '{}')
    expect(resolveProjectExecution({ slug: 'acme', path: repo }, home).ticketsPath).toBe(exec.ticketsPath)
  })
})

describe('resolveProjectExecution — RELOCATED (entry + populated workspace)', () => {
  it('flips relocated: cwd = workspace, repoDir = repo, SPECRAILS_REPO_DIR injected', () => {
    const ws = seedRelocated('acme')
    const exec = resolveProjectExecution({ slug: 'acme', path: repo }, home)
    expect(exec.relocated).toBe(true)
    expect(exec.cwd).toBe(ws)
    expect(exec.workspaceDir).toBe(ws)
    expect(exec.repoDir).toBe(repo)
    expect(exec.env.SPECRAILS_REPO_DIR).toBe(repo)
    expect(exec.env.SPECRAILS_WORKSPACE_DIR).toBe(ws)
    expect(exec.env.SPECRAILS_TICKETS_PATH).toBe(path.join(ws, '.specrails', 'local-tickets.json'))
    expect(exec.env.SPECRAILS_STATE_DIR).toBeDefined()
  })

  it('artifact paths point at the workspace when relocated', () => {
    const ws = seedRelocated('acme')
    const exec = resolveProjectExecution({ slug: 'acme', path: repo }, home)
    expect(exec.ticketsPath).toBe(path.join(ws, '.specrails', 'local-tickets.json'))
    expect(exec.profilesDir).toBe(path.join(ws, '.specrails', 'profiles'))
    expect(exec.pluginsStateDir).toBe(path.join(ws, '.specrails', 'plugins'))
    expect(exec.fileSummariesDir).toBe(path.join(ws, '.specrails', 'file-summaries'))
  })

  it('(re)creates the workspace ./project symlink pointing at the repo', () => {
    const ws = seedRelocated('acme')
    resolveProjectExecution({ slug: 'acme', path: repo }, home)
    const link = path.join(ws, 'project')
    // Either a symlink to the repo, or (fallback) a project-path.txt with the path.
    const fs = require('fs') as typeof import('fs')
    if (fs.existsSync(link)) {
      expect(realpathSync(link)).toBe(repo)
    } else {
      const txt = fs.readFileSync(path.join(ws, 'project-path.txt'), 'utf8')
      expect(txt).toBe(repo)
    }
  })

  it('uses the REGISTRY slug for the workspace, not the passed desktop slug', () => {
    // Core adopted the repo under a different slug than desktop would pick.
    const ws = seedRelocated('core-allocated-slug')
    // Pass a DIFFERENT desktop slug — resolution must still land on the registry
    // entry's workspace (keyed by repo path), never recompute from 'desktop-slug'.
    const exec = resolveProjectExecution({ slug: 'desktop-slug', path: repo }, home)
    expect(exec.relocated).toBe(true)
    expect(exec.cwd).toBe(ws)
    expect(exec.workspaceDir).toBe(ws)
  })
})

describe('a project that shares its repository with another', () => {
  it('runs in its own workspace, and never in the repo or the owner\'s workspace', () => {
    const ownerWs = seedRelocated('ios-app')
    mirrorProjectEntry({ repoPath: repo, slug: 'premium-markers', providers: ['claude'], desktopProjectId: 'p2' }, home)
    const sharedWs = workspaceLayout(resolveHome(home), 'premium-markers', repo).workspaceDir
    // The owner keeps an in-repo install; the shared project's workspace is still assembling.
    mkdirSync(path.join(repo, '.specrails'), { recursive: true })
    writeFileSync(path.join(repo, '.specrails', 'specrails-version'), '4.8.0\n')
    const pending = resolveProjectExecution({ slug: 'premium-markers', path: repo }, home)
    expect(pending.ticketsPath).toBe(path.join(sharedWs, '.specrails', 'local-tickets.json'))
    mkdirSync(path.join(sharedWs, '.specrails'), { recursive: true })
    writeFileSync(path.join(sharedWs, '.specrails', 'specrails-version'), '4.8.0\n')
    const ready = resolveProjectExecution({ slug: 'premium-markers', path: repo }, home)
    expect(ready.relocated).toBe(true)
    expect(ready.cwd).toBe(sharedWs)
    expect(resolveProjectExecution({ slug: 'ios-app', path: repo }, home).cwd).toBe(ownerWs)
  })
})
