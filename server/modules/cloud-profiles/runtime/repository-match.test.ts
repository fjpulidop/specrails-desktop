import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { matchRepositories, normalizeRemote, readRemote } from './repository-match'

const folders: string[] = []
const folder = (): string => { const made = fs.mkdtempSync(path.join(os.tmpdir(), 'cloud-remote-')); folders.push(made); return made }
afterEach(() => { for (const made of folders.splice(0)) fs.rmSync(made, { recursive: true, force: true }) })

describe('normalizeRemote', () => {
  it('gives the same for every way of writing it', () => {
    for (const url of ['https://github.com/Acme/Shop.git', 'https://github.com/Acme/Shop', 'https://github.com/Acme/Shop/', 'https://GitHub.com:443/Acme/Shop.git', 'http://github.com:80/Acme/Shop', 'git@github.com:Acme/Shop.git', 'github.com:Acme/Shop', 'ssh://git@github.com/Acme/Shop.git', 'ssh://git@github.com:22/Acme/Shop.git', 'git+ssh://git@github.com/Acme/Shop.git', 'git://github.com/Acme/Shop.git', ' https://github.com/Acme/Shop.git\n']) expect(normalizeRemote(url), url).toBe('github.com/Acme/Shop')
  })
  it('never keeps credentials, a query or a fragment', () => {
    for (const url of ['https://ana:s3cret@git.example.com/team/app.git', 'https://s3cret@git.example.com/team/app', 'https://git.example.com/team/app.git?token=s3cret#x', 'ssh://ana:s3cret@git.example.com/team/app.git']) expect(normalizeRemote(url), url).toBe('git.example.com/team/app')
  })
  it('keeps what makes it another place', () => {
    expect(normalizeRemote('https://git.example.com:8443/a/b/c.git')).toBe('git.example.com:8443/a/b/c')
    expect(normalizeRemote('ssh://git@git.example.com:443/a/b')).toBe('git.example.com:443/a/b')
    expect(normalizeRemote('git@git.example.com:/srv/git/app.git')).toBe('git.example.com/srv/git/app')
  })
  it('says nothing of a folder of this computer', () => {
    for (const url of ['/srv/git/app.git', '../app', './app:1', 'file:///srv/git/app.git', 'C:\\work\\app', 'C:/work/app', '~/app', '', 'https://github.com', 'https://github.com/']) expect(normalizeRemote(url), url).toBeNull()
  })
})

describe('readRemote', () => {
  it('reads it from the repository, and never throws', () => {
    const repository = folder(), plain = folder()
    execFileSync('git', ['init', '-q', repository])
    expect(readRemote(repository)).toBeNull()
    execFileSync('git', ['-C', repository, 'remote', 'add', 'origin', 'git@github.com:acme/shop.git'])
    expect(readRemote(repository)).toBe('github.com/acme/shop')
    expect(readRemote(plain)).toBeNull()
    expect(readRemote(path.join(plain, 'gone'))).toBeNull()
  })
})

describe('matchRepositories', () => {
  const there = (id: string, name: string, remote: string | null = null, primary = false) => ({ id, name, remote, primary })
  const here = there
  it('keeps what is already known, whatever its name or remote say now', () => {
    expect(matchRepositories([there('s1', 'web', 'h/web'), there('s2', 'api', 'h/api')], [here('l1', 'web', 'h/web'), here('l2', 'api', 'h/api')], [{ sharedId: 's1', localId: 'l2' }])).toEqual([{ sharedId: 's1', localId: 'l2' }])
  })
  it('forgets a pair when either of the two is gone', () => {
    expect(matchRepositories([there('s1', 'web')], [here('l2', 'web')], [{ sharedId: 's1', localId: 'l1' }, { sharedId: 's0', localId: 'l2' }])).toEqual([{ sharedId: 's1', localId: 'l2' }])
  })
  it('matches by remote first, without case on GitHub', () => {
    expect(matchRepositories([there('s1', 'web', 'github.com/Acme/Web', true), there('s2', 'api', 'github.com/acme/api')], [here('l1', 'api', 'github.com/acme/API', true), here('l2', 'other', 'github.com/acme/web')], [])).toEqual([{ sharedId: 's1', localId: 'l2' }, { sharedId: 's2', localId: 'l1' }])
    expect(matchRepositories([there('s1', 'a', 'git.example.com/Acme/Web')], [here('l1', 'b', 'git.example.com/acme/web')], [])).toEqual([])
  })
  it('tells apart two folders of the same repository by their name', () => {
    expect(matchRepositories([there('s1', 'web', 'h/mono'), there('s2', 'api', 'h/mono')], [here('l1', 'api', 'h/mono'), here('l2', 'web', 'h/mono')], [])).toEqual([{ sharedId: 's1', localId: 'l2' }, { sharedId: 's2', localId: 'l1' }])
  })
  it('matches the main one with the main one, and then by name, unless their remotes say otherwise', () => {
    expect(matchRepositories([there('s1', 'shop', null, true), there('s2', 'docs')], [here('l1', 'tienda', 'h/shop', true), here('l2', 'docs', 'h/docs')], [])).toEqual([{ sharedId: 's1', localId: 'l1' }, { sharedId: 's2', localId: 'l2' }])
    expect(matchRepositories([there('s1', 'shop', 'h/shop', true), there('s2', 'docs', 'h/docs')], [here('l1', 'shop', 'h/fork', true), here('l2', 'docs', 'h/old-docs')], [])).toEqual([])
  })
})
