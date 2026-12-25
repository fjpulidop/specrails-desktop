// The build stopped because a file with the keys of the project was missing. The person adds it where they work, launches
// the Spec again, and it stops for the same thing: the checkout it already had never got the file.
import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { initDb } from '../../../../db'
import { projectHomeDir } from '../../../../install-config-path'
import { buildStartDeps } from '../../../../project-router-tickets-build'
import { allAccepted } from '../../../accepted-commands/__fixtures__/all-accepted'
import { PERSON, SPECRAILS } from '../../../specs/domain/spec-history'
import { acceptCriteria, applyReaderPass, saveSpec, stopBuilding } from '../../../specs/domain/spec-record'
import { changeSpec } from '../../../specs/runtime/spec-records'
import type { BuildEnv } from '../../runtime/build-service'
import { presentIntent } from '../../runtime/intent-service'
import { startBuild } from '../../runtime/start-build'

let root: string, before: Record<string, string | undefined>
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'env-again-')))
  before = { SPECRAILS_REGISTRY_HOME: process.env.SPECRAILS_REGISTRY_HOME, GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL, GIT_CONFIG_NOSYSTEM: process.env.GIT_CONFIG_NOSYSTEM }
  fs.writeFileSync(path.join(root, 'gitconfig'), '[user]\n\tname = t\n\temail = t@t\n')
  Object.assign(process.env, { SPECRAILS_REGISTRY_HOME: path.join(root, 'home'), GIT_CONFIG_GLOBAL: path.join(root, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1' })
  for (const method of ['log', 'warn', 'info', 'error'] as const) vi.spyOn(console, method).mockImplementation(() => {})
})
afterEach(() => {
  for (const [key, value] of Object.entries(before)) { if (value === undefined) delete process.env[key]; else process.env[key] = value }
  vi.restoreAllMocks()
  fs.rmSync(root, { recursive: true, force: true })
})

/** A project in a real repository, and a Spec of it that was built alone and stopped. */
async function stopped({ copies }: { copies: boolean }) {
  const repo = path.join(root, 'shop')
  fs.mkdirSync(path.join(repo, '.specrails'), { recursive: true })
  fs.writeFileSync(path.join(repo, '.gitignore'), '.env\n.specrails\n')
  for (const args of [['init', '-q', '-b', 'main'], ['add', '.gitignore'], ['commit', '-qm', 'init']]) execFileSync('git', args, { cwd: repo })
  const db = initDb(':memory:')
  if (copies) db.prepare("INSERT OR REPLACE INTO queue_state (key, value) VALUES ('config.worktree_env_files', 'true')").run()
  const env: BuildEnv = { projectHome: projectHomeDir('shop'), ticketStorePath: path.join(repo, '.specrails', 'local-tickets.json'), projectChecks: () => ({ checks: [], setup: [] }), commands: allAccepted, verification: { verify: vi.fn(), baseline: vi.fn(), identify: vi.fn() } as unknown as BuildEnv['verification'] }
  const id = presentIntent(PERSON, env, { conversationId: 'c' }, { title: 'Export', problem: 'P', outcome: 'O', criteria: [{ text: 'C' }] }, 'person').record.id
  changeSpec(PERSON, env, id, (record, at) => saveSpec(applyReaderPass(acceptCriteria(record, undefined, at), [], text => text, at), at))
  const project = { id: 'shop', slug: 'shop', name: 'Shop', path: repo, db_path: ':memory:', added_at: '', last_seen_at: '' }
  const deps = buildStartDeps({ project, db } as never, id, 'claude')
  const start = () => startBuild(PERSON, env, id, 'alone', deps, 'c')
  const { workspace } = await start()
  changeSpec(SPECRAILS, env, id, (record, at) => stopBuilding(record, { rule: 'personOnly', reason: 'There is no .env with the key of the shop.' }, at))
  return { repo, start, checkout: workspace.repositories[0]!.path }
}

describe('a file with the keys of the project, added before launching the Spec again', () => {
  it('reaches the checkout the Spec already had', async () => {
    const { repo, start, checkout } = await stopped({ copies: true })
    fs.writeFileSync(path.join(repo, '.env'), 'KEY=fake-key-of-the-shop\n')
    const again = await start()
    expect(again.workspace.repositories[0]!.path).toBe(checkout)
    expect(fs.existsSync(path.join(checkout, '.env'))).toBe(true)
  })

  it('stays where it is in a project that did not ask for its copies', async () => {
    const { repo, start, checkout } = await stopped({ copies: false })
    fs.writeFileSync(path.join(repo, '.env'), 'KEY=fake-key-of-the-shop\n')
    await start()
    expect(fs.existsSync(path.join(checkout, '.env'))).toBe(false)
  })
})
