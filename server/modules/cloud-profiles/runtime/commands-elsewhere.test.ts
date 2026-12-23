/** Commands that another computer wrote, over the real engine and the real files: what arrives, what runs, and what each one tells the others. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { createProjectCommands, type ProjectCommands } from '../../accepted-commands/runtime/project-commands'
import { loadProjectChecks, type ProjectChecks } from '../../agent-runtime/runtime/agent-runtime-settings'
import type { ProofCommand } from '../../specs/domain/spec-record'
import { readSpecRecord, writeSpecRecord } from '../../specs/runtime/spec-record-store'
import { settle } from '../__fixtures__/atlas'
import { letIn, testComputer, type TestComputer } from '../__fixtures__/computers'
import { AT, disk, putIn, record, type Disk } from '../__fixtures__/disk'
import { startFakeCloud, type FakeCloud } from '../__fixtures__/fake-cloud'

interface Computer { on: TestComputer; disk: Disk; commands: ProjectCommands; runs(): string[]; shows(): string[]; write(...checks: string[][]): void }
const realHome = process.env.SPECRAILS_REGISTRY_HOME
let scratch: string, server: FakeCloud, ana: Computer, bea: Computer, all: Computer[], cloudId: string, profile: string

const said = (checks: ProjectChecks): string[] => [...checks.verification, ...(checks.setup ?? [])].map(({ command, args }) => [command, ...args].join(' '))
function computer(name: string, repositories?: Parameters<typeof disk>[2]): Computer {
  const real = disk(scratch, name, repositories), on = testComputer(name, server)
  putIn(on, 'shop', real)
  // What is not given a home finds it in the environment, and here there are several.
  const here = <T>(work: () => T): T => { process.env.SPECRAILS_REGISTRY_HOME = real.home; return work() }
  const commands = createProjectCommands({ db: real.db, project: () => real.project, projectHome: real.projectHome })
  const self: Computer = {
    on, disk: real, commands, runs: () => here(() => said(loadProjectChecks(real.project))), shows: () => here(() => said(commands.published())),
    write: (...checks) => here(() => { commands.change(() => ({ verification: checks.map(([command, ...args]) => ({ repositoryId: real.repositories[0]!.id, command: command!, args })) }), next => next.verification) }),
  }
  all.push(self)
  return self
}
async function comesIn(on: Computer): Promise<void> { await on.on.signIn(); await letIn(ana.on, on.on); await on.on.cloud.open(cloudId, { projectId: 'shop' }) }
const everybody = (): Promise<void> => settle(...all.map(({ on }) => on))

beforeEach(async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined); vi.spyOn(console, 'error').mockImplementation(() => undefined)
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'commands-elsewhere-')); server = startFakeCloud(); all = []; ana = computer('ana')
  ana.disk.ticket(1); writeSpecRecord(ana.disk.projectHome, record(1)); ana.write(['npm', 'test'])
  await ana.on.signIn(); profile = await ana.on.cloud.createProfile('Work'); cloudId = await ana.on.cloud.share('shop', profile)
  bea = computer('bea'); await comesIn(bea); await everybody()
})
afterEach(() => { for (const { on } of all) on.cloud.stop(); vi.restoreAllMocks(); if (realHome === undefined) delete process.env.SPECRAILS_REGISTRY_HOME; else process.env.SPECRAILS_REGISTRY_HOME = realHome; fs.rmSync(scratch, { recursive: true, force: true }) })

describe('the checks of a project', () => {
  it('are accepted with the project when it is opened, and those that come later wait', async () => {
    expect([bea.runs(), bea.commands.waiting()]).toEqual([['npm test'], undefined])
    ana.write(['npm', 'test'], ['sh', '-c', 'anything'])
    await everybody()
    expect([ana.runs(), bea.runs(), bea.shows()]).toEqual([['npm test', 'sh -c anything'], ['npm test'], ['npm test', 'sh -c anything']])
    expect(bea.commands.waiting()).toMatchObject({ from: { computer: 'ana' } })
    // Its windows are told, so that the person sees it.
    expect(bea.disk.changed.at(-1)).toEqual(['checks'])
  })

  it('wait too when the person only shares their own copy of a project that was already there', async () => {
    const eva = computer('eva')
    eva.write(['npm', 'run', 'eva'])
    await eva.on.signIn(); await letIn(ana.on, eva.on)
    expect(await eva.on.cloud.share('shop', profile)).toBe(cloudId)
    await everybody()
    expect([eva.runs(), eva.shows(), eva.commands.waiting()?.from]).toEqual([['npm run eva'], ['npm test'], { computer: 'ana' }])
  })

  it('go round three computers, one with an older version, without anybody putting back their own', async () => {
    const eva = computer('eva'), old = computer('old')
    await comesIn(eva); await comesIn(old)
    // An older version uses at once whatever arrives.
    const round = async (): Promise<void> => { for (let time = 0; time < 4; time++) { await everybody(); const waits = old.commands.waiting(); if (waits) { process.env.SPECRAILS_REGISTRY_HOME = old.disk.home; old.commands.acceptWaiting(waits.id) } } }
    await round()
    ana.write(['npm', 'run', 'new'])
    await round()
    expect(all.map(on => on.shows())).toEqual(all.map(() => ['npm run new']))
    expect(all.map(on => on.runs())).toEqual([['npm run new'], ['npm test'], ['npm test'], ['npm run new']])
    const prints = all.map(on => on.disk.files.fingerprint())
    server.requests.length = 0
    await round()
    expect(server.requests.filter(request => /\/profiles\/./.test(request))).toEqual([])
    expect(all.map(on => on.disk.files.fingerprint())).toEqual(prints)

    // Accepting it here changes nothing for the others: they already have it.
    process.env.SPECRAILS_REGISTRY_HOME = bea.disk.home
    expect(bea.commands.acceptWaiting(bea.commands.waiting()!.id)).toBe(true)
    await round()
    expect([all.map(on => on.shows()), all.map(on => on.runs())]).toEqual([all.map(() => ['npm run new']), [['npm run new'], ['npm run new'], ['npm test'], ['npm run new']]])

    // And one more from another of them waits everywhere but where it was written.
    eva.write(['npm', 'run', 'eva'])
    await round()
    expect(all.map(on => on.runs())).toEqual([['npm run new'], ['npm run new'], ['npm run eva'], ['npm run eva']])
    expect(all.map(on => on.shows())).toEqual(all.map(() => ['npm run eva']))
  })

  it('go on waiting when something else of the settings changes', async () => {
    ana.write(['npm', 'run', 'new']); await everybody()
    const { id } = bea.commands.waiting()!
    ana.disk.repositories = ana.disk.repositories.map(repository => ({ ...repository, integrationBranch: 'develop' })); await everybody()
    expect(bea.disk.repositories[0]).toMatchObject({ integrationBranch: 'develop' })
    expect([bea.commands.waiting()?.id, bea.runs()]).toEqual([id, ['npm test']])
  })

  it('that a phone wrote go on waiting too, with the values that only this computer knows, also when it has not every repository', async () => {
    const eva = computer('eva', [{ name: 'shop', remote: 'github.com/acme/shop' }]); await comesIn(eva)
    const [shop, api] = ana.disk.repositories
    process.env.SPECRAILS_REGISTRY_HOME = ana.disk.home
    ana.commands.change(() => ({ verification: [{ repositoryId: shop!.id, command: 'npm', args: ['test'], env: { TARGET: 'ana' } }, { repositoryId: api!.id, command: 'make', args: ['check'] }] }), next => next.verification); await everybody()
    process.env.SPECRAILS_REGISTRY_HOME = eva.disk.home
    eva.commands.offer({ verification: eva.commands.published().verification.map(check => ({ ...check, env: { TARGET: 'phone' } })) }, { phone: true }); await everybody()
    ana.disk.repositories = ana.disk.repositories.map(repository => ({ ...repository, integrationBranch: 'develop' })); await everybody()
    expect(eva.disk.repositories[0]).toMatchObject({ integrationBranch: 'develop' })
    expect(eva.commands.waiting()).toMatchObject({ from: { phone: true }, checks: { verification: [{ env: { TARGET: 'phone' } }] } })
    expect([eva.runs(), ana.shows()]).toEqual([['npm test'], ['npm test', 'make check']])
  })

  it('that are written here while others wait are the ones that count, everywhere', async () => {
    ana.write(['npm', 'run', 'new']); await everybody()
    bea.write(['npm', 'run', 'mine']); await everybody()
    expect([bea.runs(), bea.commands.waiting(), ana.shows(), ana.runs()]).toEqual([['npm run mine'], undefined, ['npm run mine'], ['npm run new']])
  })
})

describe('the proof of a criterion', () => {
  const prove = (on: Computer, command: Omit<ProofCommand, 'repositoryId'>): void => writeSpecRecord(on.disk.projectHome, record(1, { proofs: [{ criterionId: 'C1', kind: 'test', command: { repositoryId: on.disk.repositories[0]!.id, ...command }, registeredAt: AT }] }))

  it('that comes with the project is accepted with it, and one that comes later is written and does not run', async () => {
    prove(ana, { command: 'npm', args: ['run', 'proof'] }); await everybody()
    const arrived = readSpecRecord(bea.disk.projectHome, 1)!.proofs[0]!.command!
    expect(arrived).toMatchObject({ command: 'npm', args: ['run', 'proof'] })
    expect(bea.commands.isAccepted(arrived)).toBe(false)
    const eva = computer('eva'); await comesIn(eva); await everybody()
    expect(eva.commands.isAccepted(readSpecRecord(eva.disk.projectHome, 1)!.proofs[0]!.command!)).toBe(true)
  })
})
