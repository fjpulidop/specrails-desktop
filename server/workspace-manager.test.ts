import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import path from 'path'
import os from 'os'
import {
  ensureWorkspace,
  removeWorkspace,
  workspacePathFor,
} from './workspace-manager'

describe('workspace-manager', () => {
  let home: string
  let projectRoot: string

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-home-'))
    projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-project-'))
    fs.writeFileSync(path.join(projectRoot, 'README.md'), '# user project (must not be touched)\n')
    fs.mkdirSync(path.join(projectRoot, 'src'), { recursive: true })
    fs.writeFileSync(path.join(projectRoot, 'src', 'foo.ts'), 'export const foo = 1\n')
  })

  afterEach(() => {
    fs.rmSync(home, { recursive: true, force: true })
    fs.rmSync(projectRoot, { recursive: true, force: true })
  })

  it('workspacePathFor composes the expected path', () => {
    expect(workspacePathFor('myslug', home)).toBe(
      path.join(home, '.specrails', 'projects', 'myslug', 'workspace'),
    )
  })

  it('BUG-ARTREG-01: honors SPECRAILS_REGISTRY_HOME (matches artifact-registry) when no explicit home is threaded', () => {
    const prev = process.env.SPECRAILS_REGISTRY_HOME
    process.env.SPECRAILS_REGISTRY_HOME = home
    try {
      // No explicit home arg → must resolve through resolveHome() and land in the
      // SAME tree the registry uses, not os.homedir().
      expect(workspacePathFor('envslug')).toBe(
        path.join(home, '.specrails', 'projects', 'envslug', 'workspace'),
      )
      const ws = ensureWorkspace('envslug2', projectRoot)
      expect(ws).toBe(path.join(home, '.specrails', 'projects', 'envslug2', 'workspace'))
      expect(fs.existsSync(ws)).toBe(true)
      expect(fs.lstatSync(path.join(ws, 'project')).isSymbolicLink()).toBe(true)
    } finally {
      if (prev === undefined) delete process.env.SPECRAILS_REGISTRY_HOME
      else process.env.SPECRAILS_REGISTRY_HOME = prev
    }
  })

  it('ensureWorkspace creates the dir and a project symlink to the repo', () => {
    const ws = ensureWorkspace('proj1', projectRoot, home)
    expect(ws).toBe(workspacePathFor('proj1', home))
    expect(fs.existsSync(ws)).toBe(true)
    const linkPath = path.join(ws, 'project')
    expect(fs.lstatSync(linkPath).isSymbolicLink()).toBe(true)
    // The user's repo is reachable via the link.
    expect(fs.readFileSync(path.join(linkPath, 'src', 'foo.ts'), 'utf-8')).toContain('foo = 1')
  })

  it('ensureWorkspace is idempotent', () => {
    const ws1 = ensureWorkspace('proj1', projectRoot, home)
    const ws2 = ensureWorkspace('proj1', projectRoot, home)
    expect(ws2).toBe(ws1)
    expect(fs.lstatSync(path.join(ws2, 'project')).isSymbolicLink()).toBe(true)
  })

  it('ensureWorkspace recreates the symlink when the project path changes', () => {
    const other = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-other-'))
    try {
      ensureWorkspace('proj1', projectRoot, home)
      ensureWorkspace('proj1', other, home)
      const linkPath = path.join(workspacePathFor('proj1', home), 'project')
      const target = fs.readlinkSync(linkPath)
      expect(path.resolve(path.dirname(linkPath), target)).toBe(path.resolve(other))
    } finally {
      fs.rmSync(other, { recursive: true, force: true })
    }
  })

  it('removeWorkspace deletes the dir and unlinks the project symlink without following', () => {
    ensureWorkspace('proj1', projectRoot, home)
    const userFile = path.join(projectRoot, 'README.md')
    expect(fs.existsSync(userFile)).toBe(true)

    removeWorkspace('proj1', home)
    expect(fs.existsSync(workspacePathFor('proj1', home))).toBe(false)
    // The user's project must remain entirely intact.
    expect(fs.existsSync(userFile)).toBe(true)
    expect(fs.existsSync(path.join(projectRoot, 'src', 'foo.ts'))).toBe(true)
  })

  it('removeWorkspace is a no-op when the dir does not exist', () => {
    expect(() => removeWorkspace('never-existed', home)).not.toThrow()
  })

  it('does not leave a stale project-path.txt when the symlink succeeds', () => {
    const ws = ensureWorkspace('proj-fb', projectRoot, home)
    const linkPath = path.join(ws, 'project')
    const fallback = path.join(ws, 'project-path.txt')
    expect(fs.lstatSync(linkPath).isSymbolicLink()).toBe(true)
    expect(fs.existsSync(fallback)).toBe(false)
  })

  it('installs nothing: no openspec link, no provider directories, nothing in the repository', () => {
    const ws = ensureWorkspace('bare', projectRoot, home)
    expect(fs.readdirSync(ws).sort()).toEqual(['project'])
    expect(fs.existsSync(path.join(projectRoot, 'openspec'))).toBe(false)
    expect(fs.readdirSync(projectRoot).sort()).toEqual(['README.md', 'src'])
  })

  it('removeWorkspace unlinks an openspec link an older installation left WITHOUT deleting the repo openspec', () => {
    const ws = ensureWorkspace('osp5', projectRoot, home)
    fs.mkdirSync(path.join(projectRoot, 'openspec'), { recursive: true })
    fs.writeFileSync(path.join(projectRoot, 'openspec', 'keep.md'), '# keep\n')
    fs.symlinkSync(path.join(projectRoot, 'openspec'), path.join(ws, 'openspec'), process.platform === 'win32' ? 'junction' : 'dir')
    removeWorkspace('osp5', home)
    expect(fs.existsSync(ws)).toBe(false)
    // Repo openspec + its files survive (link unlinked, never followed).
    expect(fs.readFileSync(path.join(projectRoot, 'openspec', 'keep.md'), 'utf8')).toContain('keep')
  })
})
