import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { SpecFound } from '../../specs/domain/spec-record'
import { foundSince } from './found-since'

let root: string
const git = (cwd: string, ...args: string[]): string => execFileSync('git', ['-c', 'user.name=Shop', '-c', 'user.email=shop@example.test', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
const put = (repo: string, file: string, text: string): void => { fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true }); fs.writeFileSync(path.join(repo, file), text) }
const commit = (repo: string): string => { git(repo, 'add', '-A'); git(repo, 'commit', '-qm', 'change'); return git(repo, 'rev-parse', 'HEAD') }
function repository(name: string, files: Record<string, string>): { path: string; seenAt: string } {
  const repo = path.join(root, name)
  fs.mkdirSync(repo, { recursive: true })
  git(repo, 'init', '-q')
  for (const [file, text] of Object.entries(files)) put(repo, file, text)
  return { path: repo, seenAt: commit(repo) }
}
const found = (places: string[], commits: SpecFound['commits'], repositoryId?: string): SpecFound => ({ at: '2026-12-20T10:00:00.000Z', places: places.map(file => ({ path: file, why: 'w', ...(repositoryId ? { repositoryId } : {}) })), commits } as SpecFound)
const said = (seen: SpecFound | undefined, repositories: Array<{ id: string; path: string }>): Record<string, string | undefined> => { const place = foundSince(seen, { repositories: repositories as never }); return Object.fromEntries((seen?.places ?? []).map(item => [item.path, place(item)])) }

beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'found-since-')) })
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }) })

describe('what became of the places seen while a Spec was defined', () => {
  it('names the ones that are not as they were seen: changed, gone, or with a change inside when the place is a folder', () => {
    const app = repository('app', { 'src/export.ts': '1', 'src/menu.ts': '1', 'src/old.ts': '1', 'docs/guide/a.md': '1', 'src/quiet/b.ts': '1' })
    put(app.path, 'src/export.ts', '2'); fs.rmSync(path.join(app.path, 'src/old.ts')); put(app.path, 'docs/guide/new.md', '1')
    commit(app.path)
    const seen = found(['src/export.ts', 'src/menu.ts', 'src/old.ts', 'docs/guide', 'src/quiet/'], [{ repositoryId: 'app', sha: app.seenAt }])
    expect(said(seen, [{ id: 'app', path: app.path }])).toEqual({ 'src/export.ts': 'changed', 'src/menu.ts': undefined, 'src/old.ts': 'changed', 'docs/guide': 'changed', 'src/quiet/': undefined })
  })

  it('says of the ones seen with changes nobody committed that they are not in the copy, before anything else of them', () => {
    const app = repository('app', { 'src/export.ts': '1', 'src/menu.ts': '1' })
    put(app.path, 'src/export.ts', '2'); commit(app.path)
    expect(said(found(['src/export.ts', 'src/menu.ts', 'src/new.ts'], [{ repositoryId: 'app', sha: app.seenAt, uncommitted: ['src/export.ts', 'src/new.ts'] }]), [{ id: 'app', path: app.path }]))
      .toEqual({ 'src/export.ts': 'not-in-copy', 'src/menu.ts': undefined, 'src/new.ts': 'not-in-copy' })
  })

  it('looks at each repository of the Spec in its own checkout', () => {
    const app = repository('app', { 'index.ts': '1' }), api = repository('api', { 'index.ts': '1' })
    put(api.path, 'index.ts', '2'); commit(api.path)
    const repositories = [{ id: 'app', path: app.path }, { id: 'api', path: api.path }], commits = [{ repositoryId: 'app', sha: app.seenAt }, { repositoryId: 'api', sha: api.seenAt }]
    expect(said(found(['index.ts'], commits), repositories)).toEqual({ 'index.ts': undefined })
    expect(said(found(['index.ts'], commits, 'api'), repositories)).toEqual({ 'index.ts': 'changed' })
  })

  it('takes them for changed when the copy does not have the commit they were read at, and says nothing when nobody noted it', () => {
    const app = repository('app', { 'index.ts': '1' }), repositories = [{ id: 'app', path: app.path }]
    expect(said(found(['index.ts'], [{ repositoryId: 'app', sha: 'f'.repeat(40) }]), repositories)).toEqual({ 'index.ts': 'changed' })
    expect(said(found(['index.ts'], undefined), repositories)).toEqual({ 'index.ts': undefined })
    expect(said(undefined, repositories)).toEqual({})
  })
})
