import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { FolderGap } from '../../../build-base'
import { commitsSeen, hasCode, notAsBuilt, placeIn, startsOf, type LookedAtRepository } from './intent-host'

let root: string
const repository = (name: string, kind: LookedAtRepository['kind'] = 'git'): LookedAtRepository => ({ id: `id-${name}`, name, path: path.join(root, name), kind })
function write(file: string, text = 'x'): void { const whole = path.join(root, file); fs.mkdirSync(path.dirname(whole), { recursive: true }); fs.writeFileSync(whole, text) }
const git = (name: string, ...args: string[]): string => execFileSync('git', ['-c', 'user.name=a', '-c', 'user.email=a@b.c', '-c', 'commit.gpgsign=false', ...args], { cwd: path.join(root, name), encoding: 'utf8' }).trim()

beforeEach(() => { root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'intent-host-'))) })
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }) })

describe('where a path is in the project', () => {
  beforeEach(() => { write('shop/src/export.ts'); write('shop/src/orders/index.ts'); write('api/src/export.ts') })
  it('is found however it was written, and only when it is there', () => {
    const place = placeIn([repository('shop')])
    for (const written of ['src/export.ts', './src/export.ts', 'src/export.ts:12', 'src/export.ts:12-40', 'src/export.ts#L12', 'shop/src/export.ts', path.join(root, 'shop/src/export.ts'), ' src/export.ts ']) expect(place(written), written).toEqual({ path: 'src/export.ts' })
    expect(place('src/orders/')).toEqual({ path: 'src/orders' })
    for (const written of ['src/gone.ts', '../api/src/export.ts', path.join(root, 'api/src/export.ts'), '/etc/hosts', '.', '']) expect(place(written), written).toBeUndefined()
  })
  it('says in which repository when the project has several, the one that was named first', () => {
    const place = placeIn([repository('shop'), repository('api')])
    expect(place('src/export.ts')).toEqual({ repositoryId: 'id-shop', path: 'src/export.ts' })
    expect(place('src/export.ts', 'api')).toEqual({ repositoryId: 'id-api', path: 'src/export.ts' })
    expect(place('api/src/export.ts')).toEqual({ repositoryId: 'id-api', path: 'src/export.ts' })
    expect(place('src/orders/index.ts', 'id-api')).toEqual({ repositoryId: 'id-shop', path: 'src/orders/index.ts' })
  })
  it('is the innermost repository\'s when the project is a folder that holds the others, however it was written', () => {
    write('README.md'); write('notes/plan.md')
    const holding: LookedAtRepository = { id: 'id-all', name: 'All of it', path: root, kind: 'folder' }
    for (const repositories of [[holding, repository('shop'), repository('api')], [repository('api'), repository('shop'), holding]]) {
      const place = placeIn(repositories)
      for (const written of ['shop/src/export.ts', './shop/src/export.ts:12', path.join(root, 'shop/src/export.ts')]) for (const named of [undefined, 'id-all', 'shop']) expect(place(written, named), written).toEqual({ repositoryId: 'id-shop', path: 'src/export.ts' })
      expect(place('api/src/')).toEqual({ repositoryId: 'id-api', path: 'src' })
      // What is of none of them is the folder's, and so is a whole repository named as a place.
      expect(place('notes/plan.md')).toEqual({ repositoryId: 'id-all', path: 'notes/plan.md' })
      expect(place('README.md')).toEqual({ repositoryId: 'id-all', path: 'README.md' })
      expect(place('shop')).toEqual({ repositoryId: 'id-all', path: 'shop' })
    }
  })
  it('is the one a link leads to, and stays as it was written when the link is inside one repository', () => {
    write('elsewhere/web/src/page.ts'); fs.mkdirSync(path.join(root, 'work')); fs.symlinkSync(path.join(root, 'elsewhere/web'), path.join(root, 'work/web'))
    fs.symlinkSync(path.join(root, 'elsewhere/web/src/page.ts'), path.join(root, 'elsewhere/web/home.ts'))
    const place = placeIn([repository('work', 'folder'), { ...repository('web'), path: path.join(root, 'elsewhere/web') }])
    expect(place('web/src/page.ts')).toEqual({ repositoryId: 'id-web', path: 'src/page.ts' })
    expect(place('home.ts', 'web')).toEqual({ repositoryId: 'id-web', path: 'home.ts' })
  })
})

it('knows a project with nothing to open yet', () => {
  write('empty/README.md'); write('empty/LICENSE'); write('empty/.gitignore'); fs.mkdirSync(path.join(root, 'empty/src'))
  expect(hasCode([repository('empty')])).toBe(false)
  write('empty/src/index.html')
  expect(hasCode([repository('empty')])).toBe(true)
  write('flat/main.py')
  expect(hasCode([repository('gone'), repository('flat')])).toBe(true)
})

describe('the commit a place was seen at', () => {
  it('is the one of its repository, with what was not in it as it was seen', async () => {
    write('shop/src/export.ts'); write('shop/src/list.ts'); git('shop', 'init', '-q'); git('shop', 'add', '.'); git('shop', 'commit', '-qm', 'a')
    write('shop/src/list.ts', 'changed'); write('shop/src/new file.ts'); write('notes/plan.txt')
    const repositories = [repository('shop'), repository('notes', 'folder')], at = (file: string) => ({ repositoryId: 'id-shop', path: file, why: '' })
    expect(await commitsSeen([at('src/export.ts')], repositories)).toEqual([{ repositoryId: 'id-shop', sha: git('shop', 'rev-parse', 'HEAD') }])
    expect(await commitsSeen([at('src'), { repositoryId: 'id-notes', path: 'plan.txt', why: '' }], repositories)).toEqual([{ repositoryId: 'id-shop', sha: expect.any(String), uncommitted: ['src/list.ts', 'src/new file.ts'] }])
    expect(await commitsSeen([], repositories)).toEqual([])
  })
  it('is said of a repository inside the folder that the project is', async () => {
    write('shop/src/export.ts'); git('shop', 'init', '-q'); git('shop', 'add', '.'); git('shop', 'commit', '-qm', 'a')
    const repositories: LookedAtRepository[] = [{ id: 'id-all', name: 'all', path: root, kind: 'folder' }, repository('shop')]
    const seen = placeIn(repositories)('shop/src/export.ts')!
    expect(await commitsSeen([{ ...seen, why: '' }], repositories)).toEqual([{ repositoryId: 'id-shop', sha: git('shop', 'rev-parse', 'HEAD') }])
  })
  it('is not said when the repository has none', async () => {
    write('shop/a.ts'); git('shop', 'init', '-q')
    expect(await commitsSeen([{ path: 'a.ts', why: '' }], [repository('shop')])).toEqual([])
  })
})

describe('a place that a build will have in another way than the folder', () => {
  const at = (file: string, repositoryId = 'id-shop') => ({ repositoryId, path: file, why: '' })
  const gap = (seen: string[] = [], over: Partial<FolderGap> = {}): FolderGap => ({ repositoryId: 'id-shop', name: 'shop', ref: 'origin/main', sha: 'newest', head: 'old', behind: 3, ahead: 0, seen: new Set(seen), files: [{ path: 'src/list.ts', is: 'changed' }, { path: 'src/cart/new.ts', is: 'new' }, { path: 'src/old.ts', is: 'gone' }], ...over })
  let repositories: LookedAtRepository[], head: string
  beforeEach(() => {
    write('shop/src/list.ts'); write('shop/src/old.ts'); write('shop/src/export.ts'); write('api/src/list.ts')
    for (const name of ['shop', 'api']) { git(name, 'init', '-q'); git(name, 'add', '.'); git(name, 'commit', '-qm', 'a') }
    repositories = [repository('shop'), repository('api')]; head = git('shop', 'rev-parse', 'HEAD')
  })

  it('is there when only a build will have it, and never in another repository', () => {
    const place = placeIn(repositories, [gap()])
    expect(place('src/cart/new.ts')).toEqual({ repositoryId: 'id-shop', path: 'src/cart/new.ts' })
    expect(place('src/cart/')).toEqual({ repositoryId: 'id-shop', path: 'src/cart' })
    expect(place('src/cart/new.ts:12', 'api')).toEqual({ repositoryId: 'id-shop', path: 'src/cart/new.ts' })
    expect([place('src/car'), place('src/cart/other.ts'), placeIn(repositories)('src/cart/new.ts')]).toEqual([undefined, undefined, undefined])
  })

  it('was seen at what a build starts from when it was looked at there, or is the same there', async () => {
    const seenAt = async (places: string[], seen: string[] = []): Promise<string> => (await commitsSeen(places.map(file => at(file)), repositories, [gap(seen)]))[0]!.sha
    expect(await seenAt(['src/export.ts'])).toBe('newest')
    expect(await seenAt(['src/list.ts'])).toBe(head)
    expect(await seenAt(['src/list.ts'], ['src/list.ts'])).toBe('newest')
    expect(await seenAt(['src'], ['src/list.ts'])).toBe(head)
    expect(await seenAt(['src'], ['src/list.ts', 'src/cart/new.ts', 'src/old.ts'])).toBe('newest')
    expect((await commitsSeen([at('src/list.ts', 'id-api')], repositories, [gap()]))[0]!.sha).toBe(git('api', 'rev-parse', 'HEAD'))
  })

  it('is of a repository whose build starts from elsewhere, and only that one is said', () => {
    expect(startsOf([at('src/export.ts'), at('src/list.ts', 'id-api')], repositories, [gap([], { ahead: 1 })])).toEqual([{ repositoryId: 'id-shop', ref: 'origin/main', behind: 3, ahead: 1 }])
    expect(startsOf([at('src/list.ts', 'id-api')], repositories, [gap()])).toEqual([])
    // In a project with one, a place does not say which.
    expect(startsOf([{ path: 'src/export.ts', why: '' }], [repositories[0]!], [gap()])).toEqual([{ repositoryId: 'id-shop', ref: 'origin/main', behind: 3 }])
  })

  it('is not said to be half written when it was looked at there', async () => {
    write('shop/src/list.ts', 'half written'); write('shop/src/export.ts', 'half written')
    expect(await commitsSeen([at('src/list.ts'), at('src/export.ts')], repositories, [gap(['src/list.ts'])])).toEqual([{ repositoryId: 'id-shop', sha: 'newest', uncommitted: ['src/export.ts'] }])
  })

  it('is told to whoever looked at it in the folder only: what changed, and what is no longer there', () => {
    expect(notAsBuilt([at('src/export.ts'), at('src/list.ts', 'id-api')], repositories, [gap()])).toEqual([])
    expect(notAsBuilt([at('src')], repositories, [gap(['src/list.ts', 'src/cart/new.ts', 'src/old.ts'])])).toEqual([])
    expect(notAsBuilt([at('src')], repositories, [gap()])).toEqual([
      'A build starts from origin/main, where this is not as in the folder: src/list.ts, src/cart/new.ts. Look at it there (specrails_integrations code_read with options.at "build") and correct what that changes.',
      'A build starts from origin/main, which does not have this any more: src/old.ts. Look for what does it there (code_search with options.at "build") and correct what that changes.',
    ])
    const many = Array.from({ length: 9 }, (_, index) => ({ path: `src/${index}.ts`, is: 'changed' as const }))
    expect(notAsBuilt([at('src')], repositories, [gap([], { files: many })])[0]).toContain('src/5.ts and 3 more.')
  })
})
