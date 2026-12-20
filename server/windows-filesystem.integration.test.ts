import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addProject, addProjectRepository, getDesktopDbPath, getProject, initDesktopDb, listProjects } from './desktop-db'
import type { DbInstance } from './db'
import { canonicalRepositoryPath, repositoryPathKey } from './project-repositories'

// Real native filesystem + SQLite. Windows uses directory
// junctions, so these regressions require neither symlink privileges nor Developer Mode.
let root: string
let home: string
let db: DbInstance | undefined
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'specrails-windows-fs-'))
  home = path.join(root, 'José User Home')
  fs.mkdirSync(home, { recursive: true })
  vi.spyOn(os, 'homedir').mockReturnValue(home)
  vi.stubEnv('HOME', home)
  vi.stubEnv('SPECRAILS_REGISTRY_HOME', home)
  vi.stubEnv('USERPROFILE', home)
  vi.stubEnv('SPECRAILS_BUNDLED_RUNTIMES_PATH', '')
})
afterEach(() => {
  db?.close()
  db = undefined
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  fs.rmSync(root, { recursive: true, force: true })
})

describe('Windows filesystem persistence and recovery (native platform)', () => {
  it('reopens the same project catalog and repository IDs under a spaced Unicode profile', () => {
    const primary = path.join(root, 'Café App')
    const secondary = path.join(root, 'Service API')
    for (const dir of [primary, secondary]) fs.mkdirSync(dir)
    const filename = getDesktopDbPath()
    expect(filename).toBe(path.join(home, '.specrails', 'desktop.sqlite'))
    db = initDesktopDb()
    const project = addProject(db, { id: 'project', slug: 'cafe', name: 'Café', path: primary, providers: ['codex'], repositories: [{ path: secondary }] })
    const ids = project.repositories!.map((repo) => repo.id)
    expect(project.db_path.startsWith(path.join(home, '.specrails'))).toBe(true)
    db.close()
    db = initDesktopDb()
    expect(listProjects(db)).toHaveLength(1)
    const restored = getProject(db, 'project')!
    expect(restored.repositories!.map((repo) => repo.id)).toEqual(ids)
    expect(restored.repositories!.map((repo) => repositoryPathKey(repo.path))).toEqual([repositoryPathKey(primary), repositoryPathKey(canonicalRepositoryPath(secondary))])
    expect(restored.repositories!.every((repo) => repo.available)).toBe(true)
  })

  it('rejects duplicate membership through a junction and resolves new children through the same root', () => {
    const primary = path.join(root, 'Café App')
    const alias = path.join(root, 'Alias Project')
    fs.mkdirSync(primary)
    fs.symlinkSync(primary, alias, process.platform === 'win32' ? 'junction' : 'dir')
    db = initDesktopDb()
    addProject(db, { id: 'project', slug: 'cafe', name: 'Café', path: primary })
    expect(() => addProjectRepository(db!, 'project', { path: alias })).toThrow('distinct, non-overlapping')
    expect(canonicalRepositoryPath(path.join(alias, 'new folder', 'new.ts'))).toBe(path.join(fs.realpathSync(primary), 'new folder', 'new.ts'))
    if (process.platform === 'win32') {
      expect(() => addProjectRepository(db!, 'project', { path: primary.toUpperCase() })).toThrow('distinct, non-overlapping')
    }
    expect(getProject(db, 'project')!.repositories).toHaveLength(1)
  })
})
