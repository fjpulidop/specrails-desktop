import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { builderActs, checkoutCommits, checkoutLeftovers, checkoutLooks, checkoutReleasePorts, porcelainPaths, takenBackPorts } from './spec-checkout-release'
import { initDesktopDb } from './desktop-db'
import { getTerminalManager } from './modules/terminals/runtime/terminal-manager'
import { defaultGitRunner } from './worktree-manager'

// Against a real repository: the work of a Spec that is over is set aside, nothing but what
// Specrails put there is left, and the checkout goes while its branches stay.

let root: string, repo: string, checkout: string, previousHome: string | undefined
const git = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.test', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.test' } }).trim()

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'spec-checkout-release-')))
  previousHome = process.env.SPECRAILS_REGISTRY_HOME
  process.env.SPECRAILS_REGISTRY_HOME = path.join(root, 'home')
  repo = path.join(root, 'repo')
  fs.mkdirSync(repo)
  git(repo, 'init', '-q', '-b', 'main')
  // The person's repository has an author, as any repository Specrails delivers from (a CI machine has none of its own).
  git(repo, 'config', 'user.email', 'test@example.test'); git(repo, 'config', 'user.name', 'Test'); git(repo, 'config', 'commit.gpgsign', 'false')
  fs.writeFileSync(path.join(repo, 'app.txt'), 'one\n')
  git(repo, 'add', '.')
  git(repo, 'commit', '-q', '-m', 'first')
  checkout = path.join(root, 'wt', 'spec-1')
  git(repo, 'worktree', 'add', '-q', '-b', 'spec/1-export', checkout, 'main')
})
afterEach(() => {
  if (previousHome === undefined) delete process.env.SPECRAILS_REGISTRY_HOME; else process.env.SPECRAILS_REGISTRY_HOME = previousHome
  fs.rmSync(root, { recursive: true, force: true })
})

describe('taking the checkout of a Spec that is over off the disk', () => {
  it('sets aside what nobody committed, leaves only what Specrails put there, removes the checkout and keeps both branches', async () => {
    fs.writeFileSync(path.join(checkout, 'app.txt'), 'two\n')
    fs.writeFileSync(path.join(checkout, 'notes.md'), 'draft\n')
    fs.mkdirSync(path.join(checkout, '.claude'))
    fs.writeFileSync(path.join(checkout, '.claude', 'settings.local.json'), '{}')
    const item = { id: 'primary-p1', name: 'App', path: checkout, baseSha: git(repo, 'rev-parse', 'main'), branch: 'spec/1-export', excludes: ['.claude'] }
    const ports = checkoutReleasePorts({ id: 'p1', path: repo } as Parameters<typeof checkoutReleasePorts>[0])
    expect((await checkoutLeftovers(defaultGitRunner, item)).sort()).toEqual(['app.txt', 'notes.md'])
    const aside = await ports.setAside(item, 'spec-1')
    expect(aside).toBe('spec/1-export-set-aside-spec-1')
    expect(await ports.leftovers(item)).toEqual([])
    const endIdleIn = vi.spyOn(getTerminalManager(), 'endIdleIn')
    await ports.stopProcesses(1, [checkout])
    expect(endIdleIn).toHaveBeenCalledWith([checkout])
    await ports.remove(item)
    expect(fs.existsSync(checkout)).toBe(false)
    expect(git(repo, 'branch', '--format=%(refname:short)').split('\n').sort()).toEqual(['main', 'spec/1-export', 'spec/1-export-set-aside-spec-1'])
    // The work is on the branch it was set aside to, and what Specrails put there is not.
    expect(git(repo, 'show', 'spec/1-export-set-aside-spec-1:app.txt')).toBe('two')
    expect(git(repo, 'show', 'spec/1-export-set-aside-spec-1:notes.md')).toBe('draft')
    expect(git(repo, 'ls-tree', '-r', '--name-only', 'spec/1-export-set-aside-spec-1')).not.toContain('.claude')
    expect(git(repo, 'log', '-1', '--format=%B', 'spec/1-export-set-aside-spec-1')).toContain('its checkout was taken off the disk')
    expect(git(repo, 'worktree', 'list', '--porcelain')).not.toContain(checkout)
  })

  it('refuses a checkout of a repository the project no longer has', async () => {
    const ports = checkoutReleasePorts({ id: 'p1', path: repo } as Parameters<typeof checkoutReleasePorts>[0])
    await expect(ports.remove({ id: 'gone', name: 'Api', path: checkout, baseSha: 'a', branch: 'spec/1-export' })).rejects.toThrow('no longer part of the project')
    expect(fs.existsSync(checkout)).toBe(true)
  })

  it('reads the paths git names as they are on the disk, the new one of a rename included', async () => {
    expect(porcelainPaths(' M app.txt\0?? notes.md\0R  new.txt\0old.txt\0?? with space.txt\0?? dir/\0')).toEqual(['app.txt', 'notes.md', 'new.txt', 'with space.txt', 'dir'])
    git(checkout, 'mv', 'app.txt', 'aplicación.txt')
    for (const name of ['exportación.js', 'say "hi".txt']) fs.writeFileSync(path.join(checkout, name), 'x\n')
    expect((await checkoutLeftovers(defaultGitRunner, { path: checkout })).sort()).toEqual(['aplicación.txt', 'exportación.js', 'say "hi".txt'])
  })
})

describe('what was committed in a checkout since it was cut', () => {
  const cut = (): Parameters<typeof checkoutCommits>[1] => ({ path: checkout, branch: 'spec/1-export', baseSha: git(repo, 'rev-parse', 'main') })
  const commit = (name: string): string => { fs.writeFileSync(path.join(checkout, name), 'x\n'); git(checkout, 'add', '.'); git(checkout, 'commit', '-q', '-m', name); return git(checkout, 'rev-parse', 'HEAD') }
  const made = async (since = new Date(Date.now() - 1000).toISOString(), at = cut()): Promise<string> => { const { made: yes, loose } = await checkoutCommits(defaultGitRunner, at, since); return yes ? loose ? 'made, and in no branch' : 'made' : 'nothing' }

  it('is nothing where nobody committed, also when it looked at something from before', async () => {
    expect(await made()).toBe('nothing')
    git(repo, 'commit', '-q', '--allow-empty', '-m', 'second'); git(checkout, 'checkout', '-q', '--detach', 'main')
    expect(await made(new Date(Date.now() + 1000).toISOString(), { ...cut(), baseSha: git(repo, 'rev-parse', 'main~1') })).toBe('nothing')
  })
  it.each([
    ['its branch, with the checkout back at the start', () => { const base = cut().baseSha; commit('export.js'); git(checkout, 'checkout', '-q', '--detach', base) }, 'made'],
    ['its branch, with another one to compare', () => { const base = cut().baseSha; commit('export.js'); git(checkout, 'switch', '-q', '-c', 'compare', base) }, 'made'],
    ['another branch', () => { git(checkout, 'switch', '-q', '-c', 'mine'); commit('export.js'); git(checkout, 'switch', '-q', 'spec/1-export') }, 'made'],
    ['no branch', () => { git(checkout, 'checkout', '-q', '--detach'); commit('export.js'); git(checkout, 'switch', '-q', 'spec/1-export') }, 'made, and in no branch'],
    ['a stash', () => { fs.writeFileSync(path.join(checkout, 'export.js'), 'x\n'); git(checkout, 'stash', '-u', '-q') }, 'made'],
    ['a stash made on no branch', () => { git(checkout, 'checkout', '-q', '--detach'); fs.writeFileSync(path.join(checkout, 'export.js'), 'x\n'); git(checkout, 'stash', 'push', '-u', '-q', '-m', 'later: the rest'); git(checkout, 'switch', '-q', 'spec/1-export') }, 'made'],
  ])('sees it in %s', async (_where, work, expected) => {
    work()
    expect(await made()).toBe(expected)
  })
  it('does not take for it what others keep in the same repository, nor what Specrails set aside', async () => {
    fs.writeFileSync(path.join(repo, 'app.txt'), 'two\n'); git(repo, 'stash', '-q')
    git(repo, 'switch', '-q', '-c', 'theirs'); git(repo, 'commit', '-q', '--allow-empty', '-m', 'Another thing')
    fs.writeFileSync(path.join(checkout, 'coverage.txt'), 'x\n')
    expect(await checkoutReleasePorts({ id: 'p1', path: repo } as Parameters<typeof checkoutReleasePorts>[0]).setAside({ id: 'primary-p1', name: 'App', ...cut() }, 'spec-1')).toBe('spec/1-export-set-aside-spec-1')
    expect(await made()).toBe('nothing')
  })
  it('still sees where the checkout stands when git keeps no log of it', async () => {
    git(repo, 'config', 'core.logAllRefUpdates', 'false')
    checkout = path.join(root, 'wt', 'spec-2')
    git(repo, 'worktree', 'add', '-q', '-b', 'spec/2-import', checkout, 'main'); git(checkout, 'checkout', '-q', '--detach')
    const at = { ...cut(), path: checkout, branch: 'spec/2-import' }
    expect(await made(undefined, at)).toBe('nothing')
    commit('import.js')
    expect(await made(undefined, at)).toBe('made, and in no branch')
  })
  it('is an error when it cannot be read, and never nothing', async () => {
    fs.rmSync(checkout, { recursive: true, force: true })
    await expect(checkoutCommits(defaultGitRunner, cut(), new Date().toISOString())).rejects.toThrow('could not be read')
  })
  it('counts what its agent is known to have done from then on', () => {
    const acts = [{ at: '2026-12-18T10:01:00.000Z', what: 'src/a.ts', wrote: true }, { at: '2026-12-18T10:03:00.000Z', what: 'npm test', wrote: false }], looks = checkoutLooks({ service: { mayHaveWritten: () => acts } })
    expect(looks.did({ conversationId: 'conv-1' } as Parameters<typeof looks.did>[0], '2026-12-18T10:02:00.000Z')).toEqual([acts[1]])
    expect(looks.did({} as Parameters<typeof looks.did>[0], '2026-12-18T10:00:00.000Z')).toEqual([])
  })
})

describe('taking off the disk the checkout of a start that was taken back', () => {
  let item: Parameters<ReturnType<typeof takenBackPorts>['remove']>[0], ports: ReturnType<typeof takenBackPorts>
  const branches = (): string[] => git(repo, 'branch', '--format=%(refname:short)').split('\n').sort()
  beforeEach(() => {
    ports = takenBackPorts({ id: 'p1', slug: 'shop', path: repo } as Parameters<typeof takenBackPorts>[0])
    const folder = path.join(root, 'home', '.specrails', 'projects', 'shop', 'worktrees', 'spec-3', 'ticket-3')
    git(repo, 'worktree', 'add', '-q', '-b', 'spec/3-filter', folder, 'main')
    item = { id: 'primary-p1', name: 'App', path: folder, baseSha: git(repo, 'rev-parse', 'main'), branch: 'spec/3-filter' }
  })

  it('goes with its branch, which has nothing of its own, and with what git kept of that branch', async () => {
    git(repo, 'config', 'branch.spec/3-filter.description', 'The filter')
    expect(await ports.standing(item)).toBe('checkout')
    await ports.remove(item)
    expect([await ports.standing(item), fs.existsSync(item.path), branches(), git(repo, 'worktree', 'list', '--porcelain').includes(item.path)]).toEqual(['gone', false, ['main', 'spec/1-export'], false])
    expect(git(repo, 'config', '--local', '--list')).not.toContain('spec/3-filter')
    // Once more, as when Specrails closed before it could be written down.
    await ports.remove(item)
  })
  it('leaves a branch that got a commit, and one that somebody has in another checkout', async () => {
    fs.writeFileSync(path.join(item.path, 'filter.js'), 'x\n'); git(item.path, 'add', '.'); git(item.path, 'commit', '-q', '-m', 'The filter')
    await ports.remove(item)
    expect([fs.existsSync(item.path), branches()]).toEqual([false, ['main', 'spec/1-export', 'spec/3-filter']])
    git(repo, 'branch', '-f', 'spec/3-filter', 'main'); git(repo, 'switch', '-q', 'spec/3-filter')
    await ports.remove(item)
    expect(branches()).toContain('spec/3-filter')
  })
  it('finishes one that could not go whole, and touches nothing outside where the checkouts are cut', async () => {
    const locked = path.join(item.path, 'cache')
    fs.mkdirSync(locked); fs.writeFileSync(path.join(locked, 'open'), 'x'); fs.chmodSync(locked, 0o555)
    // A folder nobody may write in stands for a file that is open.
    if (process.platform !== 'win32' && process.getuid?.() !== 0) {
      await expect(ports.remove(item)).rejects.toThrow()
      // Inside another repository, git would answer for that one.
      git(path.dirname(path.dirname(item.path)), 'init', '-q')
      expect(await ports.standing(item)).toBe('remains')
    }
    fs.chmodSync(locked, 0o755)
    await ports.remove(item)
    expect([fs.existsSync(item.path), branches()]).toEqual([false, ['main', 'spec/1-export']])
    const theirs = path.join(root, 'theirs')
    fs.mkdirSync(theirs); fs.writeFileSync(path.join(theirs, 'notes.md'), 'x')
    await ports.remove({ ...item, path: theirs })
    expect(fs.existsSync(path.join(theirs, 'notes.md'))).toBe(true)
  })
})

describe('what is known of the agent that builds a Spec', () => {
  const at = (minute: number): string => `2026-12-18T10:0${minute}:00.000Z`

  it('is what it did, and when each of its turns ended, whatever happened in them', () => {
    const db = initDesktopDb(':memory:'), turn = db.prepare('INSERT INTO agent_invocations (id, conversation_id, provider, surface, status, started_at, finished_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    turn.run('t1', 'conv-1', 'claude', 'agent-chat', 'success', at(0), at(1)); turn.run('t2', 'conv-1', 'claude', 'flow', 'failed', at(3), at(4))
    turn.run('t3', 'conv-1', 'claude', 'agent-reviewer', 'success', at(4), at(5)); turn.run('t4', 'conv-2', 'claude', 'agent-chat', 'success', at(4), at(5))
    const acts = [{ at: at(1), what: 'src/a.ts', wrote: true }, { at: at(3), what: 'npm test', wrote: false }], did = builderActs({ service: { mayHaveWritten: () => acts } }, db, 'conv-1')!
    expect(did.did(at(2))).toEqual([acts[1]])
    expect(did.did(at(5))).toEqual([])
    expect(did.turnsEnded(at(2))).toEqual([at(4)])
    db.close()
  })

  it('is nothing at all for an agent whose acts are not written down, which is not the same as one that did nothing', () => {
    const db = initDesktopDb(':memory:')
    expect(builderActs({ service: { mayHaveWritten: () => [] } }, db, 'conv-1')!.did(at(0))).toBeUndefined()
    expect(builderActs(undefined, db, 'conv-1')).toBeUndefined()
    db.close()
  })
})
