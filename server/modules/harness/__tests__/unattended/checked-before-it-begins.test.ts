// Before something begins with nobody in front of it, what it needs is looked at. A project that is only on this computer is
// refused, as if its repository could not be reached; and having no connection reads the same as having no way in.
import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('../../../../auth', async original => ({ ...await original<typeof import('../../../../auth')>(), loadOrGenerateToken: () => 'a-test-token' }))
import { createOrderHost } from '../../../../cloud-profiles-orders'
import { initDb } from '../../../../db'
import { initDesktopDb } from '../../../../desktop-db'
import type { ProjectContext, ProjectRegistry } from '../../../../project-registry'
import { defaultGitRunner } from '../../../../worktree-manager'
import { record } from '../../../cloud-profiles/__fixtures__/disk'
import { LOCAL_OWNERSHIP } from '../../../specs/domain/spec-ownership'
import { writeSpecRecord } from '../../../specs/runtime/spec-record-store'
import type { BuildEnv } from '../../runtime/build-service'

let home: string
const git = (folder: string, ...args: string[]) => execFileSync('git', ['-C', folder, '-c', 'user.name=Ana', '-c', 'user.email=ana@example.com', '-c', 'commit.gpgsign=false', ...args], { stdio: 'ignore' })
/** What is looked at in a project whose fetch ends as `refused` says, or as git has it. */
function check(shop: string, refused?: string) {
  const env = { projectHome: path.join(home, 'project'), ticketStorePath: path.join(home, 'tickets.json'), ownership: LOCAL_OWNERSHIP } as unknown as BuildEnv
  const context = { project: { id: 'shop', slug: 'shop', name: 'Shop', path: shop, provider: 'claude' }, db: initDb(':memory:'), dailyBudgetRejection: () => null } as unknown as ProjectContext
  const db = initDesktopDb(':memory:'), registry = { desktopDb: db, getContext: () => context, listContexts: () => [context] } as unknown as ProjectRegistry
  writeSpecRecord(env.projectHome, record(1))
  return createOrderHost({
    registry, db, port: 4200, version: '4.2.0', envOf: () => env, detection: async () => ({ providers: { claude: { id: 'claude', displayName: 'Claude Code', usable: true, authState: 'authenticated' } } }) as never,
    git: { run: async (args, cwd) => refused && args[0] === 'fetch' ? { code: 128, stdout: '', stderr: refused } : defaultGitRunner.run(args, cwd) },
  }).preflight('shop', { spec: 1 }, undefined)
}
beforeEach(() => {
  home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'checked-before-')))
  vi.stubEnv('SPECRAILS_REGISTRY_HOME', home)
  for (const name of ['shop', 'project']) fs.mkdirSync(path.join(home, name))
  git(path.join(home, 'shop'), 'init', '-q', '-b', 'main'); fs.writeFileSync(path.join(home, 'shop', 'README.md'), 'Hello')
  git(path.join(home, 'shop'), 'add', '.'); git(path.join(home, 'shop'), 'commit', '-qm', 'First')
})
afterEach(() => { vi.unstubAllEnvs(); fs.rmSync(home, { recursive: true, force: true }) })

describe('what is looked at before a Spec is built with nobody there', () => {
  it('finds nothing missing in a project that has no remote repository', async () => {
    expect(await check(path.join(home, 'shop'))).toBeNull()
  })

  it('tells no connection, which comes back by itself, from no way in, which takes the person', async () => {
    const [there, here] = ['a', 'b'].map(name => { const copy = path.join(home, name); git(home, 'clone', '-q', path.join(home, 'shop'), copy); return copy })
    const offline = await check(there!, "fatal: unable to access 'https://github.com/example/shop.git/': Could not resolve host: github.com")
    const noWayIn = await check(here!, "fatal: Authentication failed for 'https://github.com/example/shop.git/'")
    expect(offline?.code).toBe('fetch')
    expect(noWayIn?.code).not.toBe(offline?.code)
  })
})
