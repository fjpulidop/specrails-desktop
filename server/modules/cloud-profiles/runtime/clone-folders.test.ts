import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isPathSafe } from '../../../util/path-safety'
import { clearingCutClones, createCloneFolders } from './clone-folders'

/** Real folders and the real Git: what a cut clone leaves behind is its business. */
let root: string
beforeEach(() => { root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'clone-folders-'))); vi.spyOn(console, 'warn').mockImplementation(() => undefined) })
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true }) })
const at = (...parts: string[]): string => path.join(root, ...parts)
const git = (folder: string, ...args: string[]): string => execFileSync('git', ['-C', folder, '-c', 'user.name=Ana', '-c', 'user.email=ana@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
/** A repository with one commit, cloned from there. */
function repository(name: string, remote: string | null): string {
  const folder = at(name)
  fs.mkdirSync(folder, { recursive: true })
  git(folder, 'init', '-q', '-b', 'main'); fs.writeFileSync(path.join(folder, 'README.md'), name); git(folder, 'add', '.'); git(folder, 'commit', '-qm', 'First')
  if (remote) git(folder, 'remote', 'add', 'origin', remote)
  return folder
}

describe('the folder for the copies', () => {
  const folders = createCloneFolders(isPathSafe)
  it('may not exist yet, but where it goes does', () => {
    expect(folders.check(` ${root} `)).toBe(root)
    expect(folders.check(at('new'))).toBe(at('new'))
    expect(fs.existsSync(at('new'))).toBe(false)
    folders.make(at('new')); folders.make(at('new'))
    expect(fs.statSync(at('new')).isDirectory()).toBe(true)
    fs.writeFileSync(at('file'), '')
    for (const [folder, why] of [['code', /whole path/], [at('no', 'such'), /does not exist/], [at('file'), /not a folder/], [at('file', 'inside'), /not a folder|does not exist/]] as const) expect(() => folders.check(folder)).toThrow(why)
  })
  it('is never one of the system', () => {
    fs.mkdirSync(at('system'))
    const outside = createCloneFolders(folder => folder !== at('system') && !folder.startsWith(at('system') + path.sep))
    for (const folder of [at('system'), at('system', 'new')]) expect(() => outside.check(folder)).toThrow(/system/)
    expect(outside.check(at('new'))).toBe(at('new'))
  })
  it('may be the root of a drive: no project goes there, and each copy has its own folder in it', () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
    const safe = (...parts: string[]): boolean => isPathSafe(path.win32.join(...parts))
    expect([safe('D:\\'), safe('D:\\', 'shop'), safe('C:\\Windows', 'shop'), safe('C:\\Program Files', 'shop')]).toEqual([false, true, false, false])
    vi.restoreAllMocks()
    // As that one: the folder itself is refused, and what is in it is not.
    expect(createCloneFolders(folder => folder !== root).check(root)).toBe(root)
  })
  it.skipIf(process.platform === 'win32')('is read where a link leads, and has to be writable', () => {
    fs.mkdirSync(at('real')); fs.symlinkSync(at('real'), at('link'))
    expect(folders.check(at('link'))).toBe(at('real'))
    expect(folders.check(at('link', 'new'))).toBe(at('real', 'new'))
    if (process.getuid?.() === 0) return
    fs.mkdirSync(at('closed'), { mode: 0o500 })
    expect(() => folders.check(at('closed'))).toThrow(/cannot write/)
  })
  it('knows the repositories in it: not their other checkouts, half a clone or what has no remote', async () => {
    repository('shop', 'git@github.com:acme/shop.git'); repository('drafts', null); repository(path.join('deep', 'api'), 'https://github.com/acme/api.git')
    git(at('shop'), 'worktree', 'add', '-q', at('shop-feature'))
    fs.mkdirSync(at('half')); git(at('half'), 'init', '-q'); git(at('half'), 'remote', 'add', 'origin', 'https://github.com/acme/notes.git')
    fs.mkdirSync(at('photos')); fs.writeFileSync(at('file'), '')
    expect(await folders.repositories(root)).toEqual([{ path: at('shop'), remote: 'github.com/acme/shop' }])
    // What it remembers of one goes with its settings.
    git(at('shop'), 'remote', 'set-url', 'origin', 'https://github.com/acme/other-shop.git')
    expect(await folders.repositories(root)).toEqual([{ path: at('shop'), remote: 'github.com/acme/other-shop' }])
    expect(await folders.repositories(at('nowhere'))).toEqual([])
  })
  it('gives a name that nothing has', () => {
    const nobody = (): boolean => false
    expect(folders.free(root, 'shop', nobody)).toBe(at('shop'))
    fs.mkdirSync(at('shop')); fs.writeFileSync(at('shop-2'), '')
    expect(folders.free(root, 'shop', nobody)).toBe(at('shop-3'))
    // Of a project of this computer whose folder is gone: what is put there would be that project.
    expect(folders.free(root, 'shop', place => place === at('shop-3'))).toBe(at('shop-4'))
  })
})

describe('a clone that was cut', () => {
  const REMOTE = 'github.com/acme/shop'
  let kept: Map<string, string>
  const settings = { get: (key: string) => kept.get(key), set: (key: string, value: string) => { kept.set(key, value) } }
  beforeEach(() => { kept = new Map() })
  /** The app ends in the middle of a clone that has got this far, and is started again. */
  async function cut(leaves: (folder: string) => void): Promise<void> {
    void clearingCutClones(settings, (_remote, destination) => { leaves(destination); return new Promise(() => undefined) })(REMOTE, at('shop'))
    await vi.waitFor(() => expect(kept.get('cloud_cloning')).toContain('shop'))
  }
  /** What the next clone finds in that place. */
  async function next(destination = at('shop')): Promise<string[] | null> {
    let found: string[] | null = null
    const clone = clearingCutClones(settings, async (_remote, folder) => { found = fs.existsSync(at('shop')) ? fs.readdirSync(at('shop')) : null; return folder })
    await clone(REMOTE, destination)
    expect(kept.get('cloud_cloning')).toBe('[]')
    return found
  }
  const begun = (folder: string): void => { fs.mkdirSync(folder); git(folder, 'init', '-q'); git(folder, 'remote', 'add', 'origin', `https://${REMOTE}.git`) }

  it('leaves its place to the next one, however far it got', async () => {
    await cut(() => undefined); expect(await next()).toBeNull()
    await cut(folder => fs.mkdirSync(folder)); expect(await next()).toBeNull()
    await cut(begun); expect(await next()).toBeNull()
    await cut(folder => { begun(folder); fs.writeFileSync(path.join(folder, '.git', 'index.lock'), ''); fs.writeFileSync(path.join(folder, 'README.md'), 'half') }); expect(await next()).toBeNull()
    // Also when the next one goes elsewhere.
    await cut(begun); expect(await next(at('notes'))).toBeNull()
  })
  it('is gone soon after the app starts again, so the next one has its own name', async () => {
    await cut(begun)
    expect(createCloneFolders(() => true).free(root, 'shop', () => false)).toBe(at('shop-2'))
    clearingCutClones(settings, async (_remote, folder) => folder)
    await vi.waitFor(() => expect(kept.get('cloud_cloning')).toBe('[]'))
    expect(createCloneFolders(() => true).free(root, 'shop', () => false)).toBe(at('shop'))
  })
  it('is not removed when it had finished after all, or when somebody has put anything else there', async () => {
    await cut(() => { repository('shop', `https://${REMOTE}.git`) })
    expect(await next(at('notes'))).toEqual(expect.arrayContaining(['.git', 'README.md']))
    fs.rmSync(at('shop'), { recursive: true, force: true })
    for (const work of [
      (folder: string) => { fs.mkdirSync(folder); fs.writeFileSync(path.join(folder, 'notes.txt'), 'mine') },
      (folder: string) => { fs.mkdirSync(folder); git(folder, 'init', '-q'); fs.writeFileSync(path.join(folder, 'notes.txt'), 'mine') },
      (folder: string) => { begun(folder); fs.writeFileSync(path.join(folder, 'notes.txt'), 'mine') },
      (folder: string) => { fs.mkdirSync(folder); git(folder, 'init', '-q'); git(folder, 'remote', 'add', 'origin', 'https://github.com/acme/another.git') },
    ]) {
      await cut(work)
      const before = fs.readdirSync(at('shop'))
      expect(await next(at('notes'))).toEqual(before)
      fs.rmSync(at('shop'), { recursive: true, force: true })
    }
  })
  it('is not taken for one that is still going on, nor for a folder that was there before', async () => {
    let end: () => void = () => undefined
    const clone = clearingCutClones(settings, async (remote, folder) => { if (remote === REMOTE) { begun(folder); await new Promise<void>(resolve => { end = resolve }) } return folder })
    const first = clone(REMOTE, at('shop'))
    await clone('github.com/acme/notes', at('notes'))
    expect(fs.existsSync(at('shop'))).toBe(true)
    end(); await first
    expect(kept.get('cloud_cloning')).toBe('[]')
    const refused = clearingCutClones(settings, async () => { expect(kept.get('cloud_cloning')).toBe('[]'); throw new Error('It already exists.') })
    await expect(refused(REMOTE, at('shop'))).rejects.toThrow('It already exists.')
  })
})
