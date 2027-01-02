import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultExec, type Exec } from './pr-publisher'
import { isOnGithub, pullRequestRepositories, repositoryOfPullRequest } from './pr-repository'

const PR = 'https://github.com/acme/app/pull/28'
interface Remotes { [name: string]: string }
/** A computer whose folders have these remotes. `hosts`: what SSH calls a host. `now`: what GitHub says a repository is called now. */
function computer(folders: Record<string, Remotes | null>, { chosen = '', hosts = {}, now = {} }: { chosen?: string; hosts?: Record<string, string>; now?: Record<string, string> } = {}) {
  const calls: string[] = []
  const exec: Exec = {
    run: async (command, args, folder) => {
      calls.push([command, ...args].join(' '))
      const said = (stdout: string | undefined) => stdout === undefined ? { code: 1, stdout: '', stderr: 'no' } : { code: 0, stdout, stderr: '' }
      const remotes = folders[folder]
      if (command === 'git' && !remotes) return said(undefined)
      if (command === 'git' && args[1] === 'get-url') return said(remotes![args[2]!])
      if (command === 'git' && args[0] === 'remote') return said(Object.entries(remotes!).flatMap(([name, url]) => [`${name}\t${url} (fetch)`, `${name}\t${url} (push)`]).join('\n') + '\n')
      if (command === 'git' && args[0] === 'config') return said(chosen || undefined)
      if (command === 'ssh') return said(`user git\nhostname ${hosts[args[1]!] ?? args[1]}\nport 22\n`)
      return said(now[args[2]!] && JSON.stringify({ url: now[args[2]!] }))
    },
  }
  return { exec, calls }
}
const isOf = (origin: string, prUrl: string, more: Parameters<typeof computer>[1] = {}) => pullRequestRepositories(computer({ '/repo': { origin } }, more).exec)(['/repo'], prUrl)

describe('whose a pull request is', () => {
  it('is known whatever way the remote is written', async () => {
    for (const origin of ['https://github.com/acme/app', 'https://github.com/acme/app.git', 'https://github.com/acme/app/', 'https://someone:secret@github.com/acme/app.git', 'https://www.github.com/acme/app', 'https://GitHub.com/Acme/App.git',
      'git@github.com:acme/app.git', 'git@github.com:acme/app', 'github.com:acme/app.git', 'git@github.com:/acme/app.git', 'ssh://git@github.com/acme/app.git', 'ssh://git@github.com:22/acme/app', 'git+ssh://git@github.com/acme/app.git', 'git://github.com/acme/app.git', 'git@github.com:ACME/App.git']) {
      expect(await isOf(origin, PR), origin).toBe(true)
    }
  })

  it('is known whatever way its own address is written', async () => {
    for (const prUrl of [PR, `${PR}/`, 'https://GitHub.com/Acme/APP/pull/28', 'https://www.github.com/acme/app/pull/28', 'http://github.com/acme/app/pull/28', 'https://github.com:443/acme/app/pull/28']) {
      expect(await isOf('git@github.com:acme/app.git', prUrl), prUrl).toBe(true)
    }
  })

  it('is not guessed from how a name begins or ends', async () => {
    for (const prUrl of ['https://github.com/acme/app-evil/pull/28', 'https://github.com/acme/ap/pull/28', 'https://github.com/acme-evil/app/pull/28', 'https://github.com/evil/app/pull/28', 'https://github.com/evil/acme/app/pull/28', 'https://github.com/acme/app/app/pull/28', 'https://github.com.evil.example/acme/app/pull/28', 'https://evil-github.com/acme/app/pull/28', 'https://evil.example/github.com/acme/app/pull/28', 'https://git.example/acme/app/pull/28']) {
      expect(await isOf('https://github.com/acme/app.git', prUrl), prUrl).toBe(false)
    }
  })

  it('only an address that is, whole, the one of a pull request is one', async () => {
    for (const prUrl of ['', 'github.com/acme/app/pull/28', '28', '#28', 'feat/branch', '--repo=evil/app', '-R', 'https://github.com/acme/app', 'https://github.com/acme/app/pull/', 'https://github.com/acme/app/pull/28x', 'https://github.com/acme/app/issues/28', 'https://github.com/acme/app/pull/28/files', 'https://github.com/acme/app/pull/28?x=1', 'https://github.com/acme/app/pull/28#x',
      `${PR}\n`, ` ${PR}`, `${PR} --admin`, `${PR}\nhttps://github.com/evil/app/pull/1`, 'https://github.com@evil.example/acme/app/pull/28', 'https://someone@github.com/acme/app/pull/28', 'https://evil.example\\@github.com/acme/app/pull/28', 'https://github.com/acme/app/../../evil/app/pull/28', 'https://github.com/acme/app%2F..%2Fevil/pull/28', 'https://github.com/acme//app/pull/28', 'https://-github.com/acme/app/pull/28', 'https://gıthub.com/acme/app/pull/28', 'file:///acme/app/pull/28', 'ssh://github.com/acme/app/pull/28']) {
      expect(repositoryOfPullRequest(prUrl), JSON.stringify(prUrl)).toBeNull()
      const { exec, calls } = computer({ '/repo': { origin: 'https://github.com/acme/app.git' } })
      expect(await pullRequestRepositories(exec)(['/repo'], prUrl), JSON.stringify(prUrl)).toBe(false)
      expect(calls).toEqual([])
    }
  })

  it('may be of any repository of the project, and of any of its remotes', async () => {
    const { exec } = computer({ '/app': { origin: 'git@github.com:someone/app.git', upstream: 'https://github.com/acme/app.git' }, '/api': { origin: 'https://git.example/acme/api.git' }, '/notes': null })
    const ofProject = pullRequestRepositories(exec)
    expect(await ofProject(['/app', '/api', '/notes'], PR)).toBe(true)
    expect(await ofProject(['/app', '/api', '/notes'], 'https://github.com/someone/app/pull/1')).toBe(true)
    expect(await ofProject(['/app', '/api', '/notes'], 'https://git.example/acme/api/pull/3')).toBe(true)
    // The same name on the server of another one of them.
    expect(await ofProject(['/app', '/api', '/notes'], 'https://github.com/acme/api/pull/3')).toBe(false)
    expect(await ofProject(['/api'], PR)).toBe(false)
  })

  it('may be of the one the person told GitHub\'s command to open them in', async () => {
    const chosen = 'remote.origin.gh-resolved acme/app\n'
    expect(await isOf('git@github.com:someone/app.git', PR, { chosen })).toBe(true)
    expect(await isOf('git@github.com:someone/app.git', 'https://git.example/acme/app/pull/28', { chosen })).toBe(false)
    expect(await isOf('git@github.com:someone/app.git', PR, { chosen: 'remote.origin.gh-resolved base\n' })).toBe(false)
  })

  it('knows a host by the name the person gave it in SSH, and only then', async () => {
    const hosts = { work: 'github.com', 'GitHub-Work': 'github.com', 'ssh.github.com': 'ssh.github.com', other: 'git.example' }
    expect(await isOf('git@work:acme/app.git', PR, { hosts })).toBe(true)
    expect(await isOf('ssh://git@ssh.github.com:443/acme/app.git', PR, { hosts })).toBe(true)
    // SSH does tell upper case from lower case in the names of its settings.
    expect(await isOf('git@GitHub-Work:acme/app.git', PR, { hosts })).toBe(true)
    expect(await isOf('ssh://git@GitHub-Work/acme/app.git', PR, { hosts })).toBe(true)
    expect(await isOf('git@github-work:acme/app.git', PR, { hosts })).toBe(false)
    expect(await isOf('git@work:acme/app-evil.git', PR, { hosts })).toBe(false)
    expect(await isOf('git@other:acme/app.git', PR, { hosts })).toBe(false)
    // Over https there are no such names.
    expect(await isOf('https://work/acme/app.git', PR, { hosts })).toBe(false)
  })

  it('never hands SSH a host that it would read as an option', async () => {
    const { exec, calls } = computer({ '/repo': { origin: '-oProxyCommand=x:acme/app.git' } })
    expect(await pullRequestRepositories(exec)(['/repo'], PR)).toBe(false)
    expect(calls.filter(call => call.startsWith('ssh'))).toEqual([])
  })

  it('follows a repository that was renamed or given to another owner, asking GitHub now and then', async () => {
    const { exec, calls } = computer({ '/repo': { origin: 'https://github.com/old/name.git' } }, { now: { 'github.com/old/name': 'https://github.com/Acme/App' } })
    let time = 0
    const ofProject = pullRequestRepositories(exec, () => time), asked = () => calls.filter(call => call.startsWith('gh ')).length
    expect(await ofProject(['/repo'], PR)).toBe(true)
    expect(await ofProject(['/repo'], PR)).toBe(true)
    expect(await ofProject(['/repo'], 'https://github.com/evil/app/pull/1')).toBe(false)
    expect(asked()).toBe(1)
    time = 10 * 60 * 1000
    expect(await ofProject(['/repo'], PR)).toBe(true)
    expect(asked()).toBe(2)
    // Of a server that no remote is on, there is nothing to ask.
    expect(await ofProject(['/repo'], 'https://evil.example/acme/app/pull/1')).toBe(false)
    expect(asked()).toBe(2)
  })

  it('is not of the project when it cannot be known, and is asked again', async () => {
    const now: Record<string, string> = {}
    const { exec, calls } = computer({ '/repo': { origin: 'https://github.com/old/name.git' }, '/gone': null }, { now })
    const ofProject = pullRequestRepositories(exec)
    expect(await ofProject(['/repo'], PR)).toBe(false)
    now['github.com/old/name'] = 'https://github.com/acme/app'
    expect(await ofProject(['/repo'], PR)).toBe(true)
    expect(calls.filter(call => call.startsWith('gh '))).toHaveLength(2)
    expect(await ofProject(['/gone'], PR)).toBe(false)
    expect(await ofProject([], PR)).toBe(false)
    expect(await pullRequestRepositories({ run: vi.fn(async () => { throw new Error('spawn failed') }) })(['/repo'], PR)).toBe(false)
  })
})

describe('whether its pull requests are opened on GitHub', () => {
  const at = (origin: string) => isOnGithub(computer({ '/repo': { origin } }, { hosts: { work: 'github.com', other: 'git.example' } }).exec, '/repo', 'origin')

  it.each(['https://github.com/acme/app.git', 'git@github.com:acme/app.git', 'ssh://git@ssh.github.com:443/acme/app.git', 'git@work:acme/app.git', 'https://github.example/acme/app', 'https://acme.ghe.com/acme/app.git'])('they are: %s', async origin => { expect(await at(origin)).toBe(true) })
  it.each(['/srv/git/app.git', '../github/app.git', 'file:///srv/github/app.git', 'C:\\github\\app', 'https://git.example/github/app.git', 'git@git.example:acme/app.git', 'git@other:acme/app.git'])('they are not: %s', async origin => { expect(await at(origin)).toBe(false) })
  it('it is not said of one whose address cannot be read', async () => { expect(await isOnGithub(computer({ '/repo': {} }).exec, '/repo', 'origin')).toBe(true) })
})

describe('with real repositories', () => {
  let folder = ''
  const git = (...args: string[]) => execFileSync('git', args, { cwd: folder, stdio: 'ignore', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' } })
  beforeEach(() => { folder = fs.mkdtempSync(path.join(os.tmpdir(), 'specrails-pr-repository-')); git('init') })
  afterEach(() => { fs.rmSync(folder, { recursive: true, force: true }) })

  it('reads the remotes, the shortened ones and the chosen one from Git', async () => {
    const ofProject = pullRequestRepositories({ run: (command, args, cwd) => command === 'git' ? defaultExec.run(command, args, cwd) : Promise.resolve({ code: 1, stdout: '', stderr: '' }) })
    expect(await ofProject([folder], PR)).toBe(false)
    git('config', 'url.https://github.com/.insteadOf', 'gh:')
    git('remote', 'add', 'origin', 'gh:someone/app.git')
    git('remote', 'add', 'blobless', 'https://git.example/acme/tools.git')
    git('config', 'remote.blobless.promisor', 'true')
    git('config', 'remote.blobless.partialclonefilter', 'blob:none')
    expect(await ofProject([folder], 'https://github.com/someone/app/pull/1')).toBe(true)
    expect(await ofProject([folder], 'https://git.example/acme/tools/pull/1')).toBe(true)
    expect(await ofProject([folder], PR)).toBe(false)
    git('config', 'remote.origin.gh-resolved', 'acme/app')
    expect(await ofProject([folder], PR)).toBe(true)
  })
})
