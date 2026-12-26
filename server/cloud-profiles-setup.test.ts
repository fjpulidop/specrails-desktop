import { execFileSync } from 'child_process'
import express from 'express'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { gzipSync } from 'zlib'
import request from 'supertest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
// The app calls its own routes with the token of whoever runs it: never the real one here.
vi.mock('./auth', async original => ({ ...await original<typeof import('./auth')>(), loadOrGenerateToken: () => 'cloud-setup-test-token' }))
import { attachmentManager } from './attachment-manager'
// What is installed on the computer that runs the tests does not matter, and finding it out is slow.
vi.mock('./setup-prerequisites', async original => ({ ...await original<typeof import('./setup-prerequisites')>(), getSetupPrerequisitesStatus: async () => ({ prerequisites: [{ key: 'gh', kind: 'tool', label: 'GitHub CLI', required: false, installed: true, executable: true, meetsMinimum: true, authenticated: false }] }) }))
vi.mock('./provider-detection', async original => ({ ...await original<typeof import('./provider-detection')>(), getDetectionSnapshot: async () => ({ providers: { claude: { id: 'claude', displayName: 'Claude Code', installed: false, executable: false, authState: 'unknown' } }, detected: [], at: 0 }) }))
import { setUpCloudProfiles } from './cloud-profiles-setup'
import type { DbInstance } from './db'
import { getDesktopSetting, recordAgentInvocation } from './desktop-db'
import { createDesktopRouter } from './desktop-router'
import { isCloudProfilesEnabled } from './feature-flags'
import { projectHomeDir } from './install-config-path'
import { recordInvocation } from './modules/accounting/runtime/ai-invocations'
import { bindSpentElsewhere } from './modules/accounting/runtime/spent-elsewhere'
import { addAgentMessage, createAgentConversation, getAgentConversation } from './modules/agents/runtime/agent-store'
import { bindMissionHomes, missionLiveElsewhere, setMissionHome } from './modules/agents/runtime/mission-home'
import { cloudCallback } from './modules/cloud-profiles/adapters/http'
import { bindProjectOwnership, ownershipOf } from './modules/cloud-profiles/runtime/binding'
import type { MissingView, SpendDocument } from './modules/cloud-profiles/domain/contract'
import type { CloudProfiles } from './modules/cloud-profiles/runtime/service'
import { goOn } from './modules/cloud-profiles/__fixtures__/atlas'
import { letIn, testComputer, type TestComputer } from './modules/cloud-profiles/__fixtures__/computers'
import { AT, record } from './modules/cloud-profiles/__fixtures__/disk'
import { missionsOf } from './modules/cloud-profiles/__fixtures__/missions'
import { ALL_FEATURES, startFakeCloud, type FakeCloud } from './modules/cloud-profiles/__fixtures__/fake-cloud'
import type { BuildEnv } from './modules/harness/runtime/build-service'
import type { ConversationFacts } from './modules/harness/runtime/rail-supervisor'
import { storeVerification, writeSpecWorkspace } from './modules/harness/runtime/spec-workspace'
import { LIMIT_CONTINUE_PROMPT } from './modules/missions/runtime/person-messages'
import { LOCAL_OWNERSHIP } from './modules/specs/domain/spec-ownership'
import { PERSON } from './modules/specs/domain/spec-history'
import { readProgress } from './modules/specs/domain/spec-progress'
import { applyReview, registerProof, startBuilding } from './modules/specs/domain/spec-record'
import { readSpecRecord, writeSpecRecord } from './modules/specs/runtime/spec-record-store'
import { mutateStore } from './modules/specs/runtime/ticket-store'
import { TicketWatcher } from './modules/specs/runtime/ticket-watcher'
import { resetProcessAdmissionForTests } from './process-admission'
import { ProjectRegistry } from './project-registry'
import { createProjectRouter } from './project-router'
import type { WsMessage } from './types'
import { localDayOf } from './util/local-day'
import { resolveProjectTicketsPath } from './workspace-resolution'

/** The app as `index.ts` puts it together, without its processes: real projects in a folder of the test, and the cloud in memory. */
/** What the conversations were told of each mission, and the computer that anybody who read it then would see. */
let moved: Array<[string, string, string | null]>
const homeOf = ({ desktopDb }: ProjectRegistry, id: string): string | null => getAgentConversation(desktopDb, id)?.elsewhere?.name ?? null
const working = new Map<string, string>()
/** What is known here of whoever builds, and the Specs that go out at this moment. */
let builds: { facts?: ConversationFacts; delivering: number[] }
let home: string, server: FakeCloud, said: WsMessage[], asked: ReturnType<typeof vi.fn<typeof fetch>>, open: Array<() => Promise<void>>
const identityFile = (): string => path.join(home, '.specrails', 'cloud-identity.json')
const rowsIn = (db: DbInstance): number => (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'cloud_%'").all() as Array<{ name: string }>).reduce((sum, { name }) => sum + (db.prepare(`SELECT COUNT(*) AS count FROM ${name}`).get() as { count: number }).count, 0)

function envOf(registry: ProjectRegistry, projectId: string): BuildEnv | null {
  const project = registry.getContext(projectId)?.project
  return project ? { projectHome: projectHomeDir(project.slug), ticketStorePath: resolveProjectTicketsPath(project), ownership: ownershipOf(projectId), commands: { isAccepted: () => true } } as unknown as BuildEnv : null
}
/** One start of Specrails on this computer. `begin`: what `index.ts` does once every project is loaded. */
function app({ on = true, warm = true } = {}) {
  const broadcast = (message: WsMessage): void => { said.push(message) }
  const registry = new ProjectRegistry(broadcast, path.join(home, 'desktop.sqlite'))
  if (warm) registry.loadAll()
  let service: CloudProfiles | null = null
  if (on) {
    const cloud = service = setUpCloudProfiles({ registry, port: 4200, broadcast, watched: () => true, envOf: id => envOf(registry, id), handover: { projects: () => [], interrupt: () => {}, changed: () => {} } as unknown as Parameters<typeof setUpCloudProfiles>[0]['handover'], missions: { lost: id => { moved.push(['lost', id, homeOf(registry, id)]) }, taken: id => { moved.push(['taken', id, homeOf(registry, id)]) }, late: (id, messages) => { moved.push(['late', id, messages.join()]) } }, rails: { conversation: () => builds.facts, delivering: (_project, id) => builds.delivering.includes(id) }, announce: () => {}, working: id => working.get(id) ?? null })
    bindProjectOwnership(cloud.ownership)
    registry.onProjectRemoved(({ id }) => cloud.projectGone(id))
  }
  const http = express()
  http.use(express.json())
  http.get('/api/cloud/callback', (req, res) => { void cloudCallback(() => service, () => 'es')(req, res) })
  http.use('/api', createDesktopRouter(registry, broadcast, undefined, { cloudProfiles: () => service }))
  const close = async (): Promise<void> => {
    await Promise.allSettled([Promise.resolve().then(() => service?.stop()), Promise.resolve().then(() => registry.shutdown())]); bindProjectOwnership(null); bindSpentElsewhere(null); bindMissionHomes(null)
    // The app leaves these to the end of its process. Here it goes on, and Windows does not let go of an open file.
    for (const { db } of registry.listContexts()) db.close()
    registry.desktopDb.close()
  }
  open.push(close)
  return { registry, http, cloud: service!, close: async () => { open.splice(open.indexOf(close), 1); await close() } }
}
type App = ReturnType<typeof app>
/** A folder with a repository of GitHub. */
function repository(id: string, name = id): string {
  const folder = path.join(home, 'code', id)
  fs.mkdirSync(path.join(folder, '.git', 'refs'), { recursive: true }); fs.mkdirSync(path.join(folder, '.git', 'objects'))
  fs.writeFileSync(path.join(folder, '.git', 'HEAD'), 'ref: refs/heads/main\n'); fs.writeFileSync(path.join(folder, '.git', 'config'), `[core]\n\trepositoryformatversion = 0\n[remote "origin"]\n\turl = git@github.com:acme/${name}.git\n`)
  return folder
}
/** A project with one of them and one saved Spec. */
function addShop({ registry }: App, id = 'shop'): void {
  registry.addProject({ id, slug: id, name: id, path: repository(id) })
  addSpec({ registry }, id, 1)
}
function addSpec({ registry }: Pick<App, 'registry'>, id: string, number: number): void {
  const { ticketStorePath, projectHome } = envOf(registry, id)!
  mutateStore(null, ticketStorePath, store => {
    store.tickets[number] = { id: number, title: `Spec ${number}`, description: '', status: 'todo', priority: 'medium', labels: [], assignee: null, prerequisites: [], metadata: {}, created_at: AT, updated_at: AT, created_by: 'person', source: 'manual' } as never
    store.next_id = Math.max(store.next_id, number + 1)
  })
  writeSpecRecord(projectHome, record(number))
}
const problemOf = (registry: ProjectRegistry, id: string, number: number): string | undefined => readSpecRecord(projectHomeDir(registry.getProjectRow(id)!.slug), number)?.problem
async function signIn({ http, cloud }: App): Promise<void> {
  const { url } = (await request(http).post('/api/cloud/sign-in')).body as { url: string }, { state, code } = server.signIn(url)
  expect((await request(http).get('/api/cloud/callback').query({ state, code })).text).toContain('Has entrado')
  expect(cloud.view().session).toBe('in')
}
/** A GitHub that is a folder of the test, with the real Git, and the app's own routes over it. */
function realGit(here: App) {
  const git = (folder: string, ...args: string[]) => execFileSync('git', ['-C', folder, '-c', 'user.name=Ana', '-c', 'user.email=ana@example.com', '-c', 'commit.gpgsign=false', ...args], { stdio: 'ignore' })
  const origin = path.join(home, 'origin'); fs.mkdirSync(origin); git(origin, 'init', '-q', '-b', 'main'); fs.writeFileSync(path.join(origin, 'README.md'), 'Hello'); git(origin, 'add', '.'); git(origin, 'commit', '-qm', 'First')
  const copy = (folder: string, name: string): void => { git(home, 'clone', '-q', origin, folder); git(folder, 'remote', 'set-url', 'origin', `https://github.com/acme/${name}.git`) }
  const cloned: string[] = [], quiet: unknown[] = []
  asked.mockImplementation(async (input, init) => {
    const [, route] = /^http:\/\/127\.0\.0\.1:4200\/api(.*)$/.exec(String(input)) ?? []
    if (!route) return server.fetch(input, init)
    const body = JSON.parse(String(init!.body)) as { url: string; destination: string; path: string; name: string; quiet?: boolean }
    if (route === '/projects') quiet.push(body.quiet)
    if (route === '/projects') return Response.json({ project: here.registry.addProject({ id: body.name, slug: body.name, name: body.name, path: body.path }).project })
    cloned.push(body.url); copy(body.destination, path.basename(body.url))
    return Response.json({ path: body.destination })
  })
  return { copy, cloned, quiet }
}
/** The shop in a profile, and another computer that opened it from there. */
async function shared(here: App): Promise<{ pc: TestComputer; profile: string; cloudId: string; pcProject: string }> {
  addShop(here); await signIn(here)
  const { body: { id: profile } } = await request(here.http).post('/api/cloud/profiles').send({ name: 'Personal' })
  const { body: { id: cloudId } } = await request(here.http).post('/api/cloud/projects').send({ projectId: 'shop', profileId: profile })
  const pc = testComputer('PC', server)
  open.push(() => pc.cloud.stop())
  await pc.signIn(); await letIn({ cloud: here.cloud, name: os.hostname().replace(/\.local$/, '') } as TestComputer, pc); await pc.cloud.sync()
  const pcProject = await pc.cloud.open(cloudId, { destination: '/PC/shop' }); await pc.cloud.sync(); await here.cloud.sync()
  return { pc, profile, cloudId, pcProject }
}

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'cloud-setup-')); said = []; open = []; moved = []
  server = startFakeCloud(); working.clear(); builds = { delivering: [] }
  asked = vi.fn<typeof fetch>((input, init) => server.fetch(input, init))
  vi.stubGlobal('fetch', asked); vi.stubEnv('SPECRAILS_REGISTRY_HOME', home); vi.stubEnv('SPECRAILS_CLOUD_URL', server.url)
  vi.spyOn(os, 'homedir').mockReturnValue(home); vi.spyOn(TicketWatcher.prototype, 'start').mockImplementation(() => {})
})
afterEach(async () => {
  for (const close of open.splice(0)) await close()
  vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); resetProcessAdmissionForTests()
  fs.rmSync(home, { recursive: true, force: true })
})

describe('switched off, as it is unless somebody turns it on', () => {
  it('nothing is made, asked or written, and every project is only here', async () => {
    vi.stubEnv('SPECRAILS_CLOUD_URL', ''); vi.stubEnv('SPECRAILS_CLOUD_PROFILES', '')
    expect(isCloudProfilesEnabled()).toBe(false)
    const here = app({ on: false }); addShop(here)
    expect((await request(here.http).get('/api/cloud')).body.cloud).toMatchObject({ enabled: false, session: 'out', active: 'local', projects: [] })
    for (const [method, route] of [['post', 'sync'], ['put', 'active'], ['post', 'sign-in'], ['post', 'profiles'], ['post', 'projects'], ['post', 'takeover'], ['delete', 'projects/x']] as const) {
      const answer = await request(here.http)[method](`/api/cloud/${route}`).send({})
      expect([route, answer.status, answer.body.error]).toEqual([route, 404, 'disabled'])
    }
    expect((await request(here.http).get('/api/cloud/callback?code=a&state=b')).status).toBe(400)
    expect(ownershipOf('shop')).toBe(LOCAL_OWNERSHIP)
    expect([asked.mock.calls.length, fs.existsSync(identityFile()), rowsIn(here.registry.desktopDb), said.filter(({ type }) => type === 'desktop.cloud').length]).toEqual([0, false, 0, 0])
  })
  it('is set up in one place of the app, behind its switch', () => {
    const source = fs.readFileSync(path.join(__dirname, 'index.ts'), 'utf8').replaceAll('\r\n', '\n')
    expect(source.split('setUpCloudProfiles(').length - 1).toBe(1)
    const behind = /\n {2}if \(isCloudProfilesEnabled\(\)\) \{\n([\s\S]*?)\n {2}\}\n/.exec(source)![1]!
    // Who may build each Spec is known before the supervisor starts, and rounds begin once every project is loaded.
    for (const part of ['setUpCloudProfiles(', 'bindProjectOwnership(', 'onProjectRemoved(', 'whenWarm().then(() => cloudProfiles.start())', 'holdRestoredWaits(cloudProfiles.isShared, inStep)']) expect(behind).toContain(part)
    expect(source.indexOf(behind)).toBeLessThan(source.indexOf('startRailSupervisor(railPorts'))
    expect(source.indexOf("app.get('/api/cloud/callback', requireLoopback")).toBeLessThan(source.indexOf("\napp.use('/api', requireAuth)"))
  })
})

describe('switched on', () => {
  it('asks for nothing until somebody signs in', async () => {
    const here = app(); addShop(here)
    here.cloud.start(); await here.cloud.sync()
    expect((await request(here.http).get('/api/cloud')).body.cloud).toMatchObject({ enabled: true, session: 'out' })
    expect([asked.mock.calls.length, fs.existsSync(identityFile()), rowsIn(here.registry.desktopDb)]).toEqual([0, false, 0])
    await ownershipOf('shop').claim({ spec: 1 })
    expect(asked).not.toHaveBeenCalled()
  })
  it('keeps the files of a project in step with another computer, and tells the windows', async () => {
    const here = app(), { pc, pcProject } = await shared(here), onPc = pc.projects.get(pcProject)!
    expect(onPc.spec(1).record.problem).toBe('Slow checkout')
    onPc.edit(1, document => { document.record.problem = 'Slow from the PC' }); await pc.cloud.sync(); said = []
    await here.cloud.sync()
    expect(problemOf(here.registry, 'shop', 1)).toBe('Slow from the PC')
    expect(said.filter(message => 'projectId' in message).every(message => (message as { projectId: string }).projectId === 'shop')).toBe(true)
    addSpec(here, 'shop', 2); await here.cloud.sync(); await pc.cloud.sync()
    expect(onPc.spec(2).record.title).toBe('Spec 2')
  })
  it('its missions are on the other computer with what was said, whether their agent works and what their files are called; what arrives is told to every window', async () => {
    const here = app(), { pc, pcProject } = await shared(here), db = here.registry.desktopDb
    const { id } = createAgentConversation(db, { pinnedProjectId: 'shop', title: 'Checkout' }), { id: alone } = createAgentConversation(db, { title: 'Of no project' })
    // Its folder is of the home of whoever runs this, not of the test: nothing is read there.
    vi.spyOn(attachmentManager, 'getAgentMeta').mockImplementation((mission, file) => mission !== id ? null : { 'file-1': { filename: 'cart.txt' }, 'file-2': { filename: 'cart.png', writtenAs: 'docs/cart.png' } }[file] as ReturnType<typeof attachmentManager.getAgentMeta> ?? null)
    // The text already says which picture the second one is.
    addAgentMessage(db, { conversationId: id, role: 'user', content: 'It is slow', attachmentIds: ['file-1', 'file-2'] }); addAgentMessage(db, { conversationId: alone, role: 'user', content: 'Private' })
    working.set(id, '2026-12-23T10:00:00.000Z')
    await here.cloud.sync(); await pc.cloud.sync()
    expect([pc.missions.row(id), pc.missions.said(id), pc.missions.row(alone)]).toMatchObject([{ title: 'Checkout', pinned_project_id: pcProject, home_working_since: '2026-12-23T10:00:00.000Z' }, ['It is slow'], undefined])
    expect(pc.db.prepare('SELECT remote_files FROM agent_messages').pluck().get()).toBe('["cart.txt"]')
    working.delete(id); await here.cloud.sync(); await pc.cloud.sync(); said = []
    pc.missions.say(id, 'from-the-pc', 'And from here', { created_at: '2099-01-01 00:00:00' }); await pc.cloud.sync(); await here.cloud.sync(); await new Promise(done => setImmediate(done))
    expect(missionsOf(db).said(id)).toEqual(['It is slow', 'And from here'])
    // Its agent has a session here that knows nothing of it.
    expect(moved).toEqual([['late', id, 'from-the-pc']])
    expect(said.filter(({ type }) => type.startsWith('agent_conversation'))).toEqual([{ type: 'agent_conversation_changed', conversationId: id, timestamp: expect.any(String) }])
  })
  it('a mission is not put away from another computer while a Spec is being built in it here, nor from here while one is there', async () => {
    const here = app(), { pc, pcProject } = await shared(here), db = here.registry.desktopDb, { id } = createAgentConversation(db, { pinnedProjectId: 'shop', title: 'Checkout' }), projectHome = projectHomeDir('shop')
    addAgentMessage(db, { conversationId: id, role: 'user', content: 'Build it' })
    await ownershipOf('shop').claim({ spec: 1 })
    writeSpecRecord(projectHome, { ...record(1), conversationId: id, state: 'building' })
    await here.cloud.sync(); await pc.cloud.sync()
    expect([pc.cloud.isMissionLive(id), here.cloud.isMissionLive(id)]).toEqual([true, false])
    pc.missions.set(id, { archived_at: '2099-01-01 00:00:00' }); await pc.cloud.sync(); await here.cloud.sync(); await pc.cloud.sync()
    expect([getAgentConversation(db, id)!.archivedAt, pc.missions.row(id)!.archived_at]).toEqual([null, null])
    // The PC goes on with both, and now it is this one that asks.
    await goOn(pc, id)
    pc.projects.get(pcProject)!.edit(1, document => { document.record.state = 'building' }); await pc.cloud.sync(); await here.cloud.sync(); await here.close()
    const again = app()
    // Nothing is said of a computer that nobody has been asked about yet.
    expect([homeOf(again.registry, id), missionLiveElsewhere(id)]).toEqual(['PC', false])
    await again.cloud.sync()
    expect([homeOf(again.registry, id), missionLiveElsewhere(id)]).toEqual(['PC', true])
  })
  it('goes on after a restart, also with a project that is not loaded yet', async () => {
    const first = app(), { pc, pcProject } = await shared(first); await first.close()
    pc.projects.get(pcProject)!.edit(1, document => { document.record.problem = 'While it was closed' }); await pc.cloud.sync()
    const again = app({ warm: false }), warm = again.registry.startWarmup()
    expect(again.registry.warmupStatus()).toEqual({ pending: 1, loaded: 0 })
    // Known from what is written, before anything is asked.
    expect(again.cloud.view()).toMatchObject({ session: 'in', projects: [{ projectId: 'shop' }] })
    await again.cloud.sync(); await warm
    expect(problemOf(again.registry, 'shop', 1)).toBe('While it was closed')
  })
  it('says which project cannot be loaded, and goes on with the others', async () => {
    const first = app(), { pc, profile, pcProject } = await shared(first)
    addShop(first, 'blog'); const { body: { id: blog } } = await request(first.http).post('/api/cloud/projects').send({ projectId: 'blog', profileId: profile })
    await first.cloud.sync(); await pc.cloud.sync(); const pcBlog = await pc.cloud.open(blog, { destination: '/PC/blog' }); await pc.cloud.sync(); await first.close()
    for (const [id, text] of [[pcProject, 'Shop from the PC'], [pcBlog, 'Blog from the PC']] as const) pc.projects.get(id)!.edit(1, document => { document.record.problem = text })
    await pc.cloud.sync()
    const jobs = path.join(projectHomeDir('blog'), 'jobs.sqlite'), aside = path.join(home, 'aside')
    fs.mkdirSync(aside)
    const files = ['', '-wal', '-shm'].map(part => jobs + part).filter(file => fs.existsSync(file)), move = (file: string): string => path.join(aside, path.basename(file))
    for (const file of files) fs.renameSync(file, move(file))
    fs.writeFileSync(jobs, 'this is not a database'); vi.spyOn(console, 'error').mockImplementation(() => {})
    const again = app(); await again.cloud.sync()
    expect(again.registry.getContext('blog')).toBeUndefined()
    expect([problemOf(again.registry, 'shop', 1), problemOf(again.registry, 'blog', 1)]).toEqual(['Shop from the PC', 'Slow checkout'])
    const { sync } = again.cloud.view().profiles[0]!
    expect([sync.state, sync.problem?.code, sync.problem?.detail]).toEqual(['attention', 'local', expect.stringMatching(/^blog: /)])
    await again.close(); fs.rmSync(jobs); for (const file of files) fs.renameSync(move(file), file)
    const well = app(); await well.cloud.sync()
    expect([well.cloud.view().profiles[0]!.sync.state, problemOf(well.registry, 'blog', 1)]).toEqual(['synced', 'Blog from the PC'])
  })
  it('a project removed from this computer stays in the cloud, on the others, and can be opened again', async () => {
    const here = app(), { pc, cloudId, pcProject } = await shared(here)
    // In the middle of a round too.
    pc.projects.get(pcProject)!.edit(1, document => { document.record.problem = 'Meanwhile' }); await pc.cloud.sync()
    const round = here.cloud.sync(); here.registry.removeProject('shop'); await round; await here.cloud.sync()
    expect(here.cloud.view()).toMatchObject({ projects: [{ id: cloudId, projectId: null }], profiles: [{ sync: { state: 'synced' } }] })
    await pc.cloud.sync()
    expect([pc.cloud.view().projects[0]!.projectId, pc.projects.get(pcProject)!.spec(1).record.problem, pc.cloud.view().recent]).toEqual([pcProject, 'Meanwhile', []])
    here.registry.addProject({ id: 'shop-2', slug: 'shop-2', name: 'shop', path: path.join(home, 'code', 'shop') })
    expect((await request(here.http).post(`/api/cloud/projects/${cloudId}/open`).send({ projectId: 'shop-2' })).body).toMatchObject({ projectId: 'shop-2' })
    await here.cloud.sync()
    expect(problemOf(here.registry, 'shop-2', 1)).toBe('Meanwhile')
  })
  it('a mission of another computer has its name, and goes on here only through the cloud; without its project in it, it is of here', async () => {
    const here = app(); await shared(here)
    const { desktopDb } = here.registry, there = here.cloud.view().computers.find(({ name }) => name === 'PC')!.id
    const [mission, own] = ['Checkout', 'Notes'].map(title => createAgentConversation(desktopDb, { title, provider: 'claude', pinnedProjectId: 'shop' }).id) as [string, string]
    const goOn = async (id: string): Promise<unknown[]> => { const { status, body } = await request(here.http).post(`/api/cloud/missions/${id}/continue`); return [status, (body as { error?: string }).error] }
    setMissionHome(desktopDb, mission, there)
    await here.cloud.sync()
    expect([homeOf(here.registry, mission), await goOn(own), await goOn('another'), moved]).toEqual(['PC', [200, undefined], [404, 'not_found'], []])
    await request(here.http).post(`/api/cloud/projects/${here.cloud.view().projects[0]!.id}/leave`)
    await here.cloud.sync()
    // Whoever is told reads it as it already is.
    expect([homeOf(here.registry, mission), moved]).toEqual([null, [['taken', mission, null]]])
  })
  it('a mission that was on its way here is still so when the app starts again, until the cloud has it', async () => {
    const first = app(); addShop(first); await signIn(first)
    const { body: { id: profileId } } = await request(first.http).post('/api/cloud/profiles').send({ name: 'Personal' }); await request(first.http).post('/api/cloud/projects').send({ projectId: 'shop', profileId })
    const mission = createAgentConversation(first.registry.desktopDb, { provider: 'claude', pinnedProjectId: 'shop' }).id
    setMissionHome(first.registry.desktopDb, mission, first.cloud.view().computers.find(item => item.here)!.id)
    await first.close()
    const again = app()
    expect([getAgentConversation(again.registry.desktopDb, mission)!.elsewhere, moved]).toEqual([expect.objectContaining({ coming: true }), []])
    // The next round says it, and it is here.
    await again.cloud.sync()
    expect([getAgentConversation(again.registry.desktopDb, mission)!.elsewhere, moved]).toEqual([undefined, [['taken', mission, null]]])
  })
  it('when its first round has ended it is known who went on with a mission while the app was closed, or that nobody can be asked', async () => {
    const first = app(), { pc } = await shared(first)
    const mission = createAgentConversation(first.registry.desktopDb, { provider: 'claude', pinnedProjectId: 'shop' }).id
    await first.cloud.sync(); await pc.cloud.sync(); await first.close()
    await pc.cloud.continueMission(mission); await pc.cloud.sync()
    asked.mockImplementation(async () => { throw new TypeError('fetch failed') })
    const offline = app()
    // Known before its first round: a wait of one of its missions is held from the start.
    expect(offline.cloud.isShared('shop')).toBe(true)
    await offline.cloud.start()
    expect([homeOf(offline.registry, mission), moved]).toEqual([null, []])
    await offline.close()
    asked.mockImplementation((input, init) => server.fetch(input, init))
    const again = app(); await again.cloud.start()
    expect([homeOf(again.registry, mission), moved]).toEqual(['PC', [['lost', mission, 'PC']]])
  })
  it('a mission of another computer whose project is removed from this one is of here', async () => {
    const here = app(); await shared(here)
    const { desktopDb } = here.registry, mission = createAgentConversation(desktopDb, { provider: 'claude', pinnedProjectId: 'shop' }).id
    setMissionHome(desktopDb, mission, here.cloud.view().computers.find(({ name }) => name === 'PC')!.id)
    here.registry.removeProject('shop')
    expect([homeOf(here.registry, mission), getAgentConversation(desktopDb, mission)!.pinned_project_id]).toEqual([null, null])
  })
  it('clones over https, and once over SSH when that cannot read the repository; what is wrong with the folder is said at once', async () => {
    const here = app(), { pc, profile } = await shared(here), urls: string[] = []
    pc.addProject('api'); const id = await pc.cloud.share('api', profile); await here.cloud.sync()
    /** What the app's own routes answer to each clone, in order. */
    let answers: Array<[number, object]> = []
    asked.mockImplementation(async (input, init) => {
      const [, route] = /^http:\/\/127\.0\.0\.1:4200\/api(.*)$/.exec(String(input)) ?? []
      if (!route) return server.fetch(input, init)
      const body = JSON.parse(String(init!.body)) as { url: string; path: string }
      if (route === '/projects') return Response.json({ project: here.registry.addProject({ id: 'api', slug: 'api', name: 'api', path: body.path }).project })
      urls.push(body.url); const [status, said] = answers.shift()!
      return Response.json(said, { status })
    })
    const opened = async (...next: typeof answers) => { answers = next; urls.length = 0; const { status, body } = await request(here.http).post(`/api/cloud/projects/${id}/open`).send({ destination: path.join(home, 'code', 'api') }); return [status, body.detail ?? body.projectId, [...urls]] }
    const unread: [number, object] = [502, { error: 'Clone failed.', code: 'clone_failed' }], https = 'https://github.com/acme/api', ssh = 'git@github.com:acme/api'
    expect(await opened([409, { error: 'The destination already exists.', code: 'clone_destination_exists' }])).toEqual([502, 'The destination already exists.', [https]])
    expect(await opened(unread, unread)).toEqual([502, 'Clone failed.', [https, ssh]])
    expect(await opened(unread, [201, { path: repository('api') }])).toEqual([200, 'api', [https, ssh]])
  })
  it('opens a whole profile with real folders and the real Git: what is here is linked and the rest is cloned', async () => {
    const here = app(), { pc, profile } = await shared(here), code = path.join(home, 'work')
    for (const name of ['api', 'notes']) { pc.addProject(name); await pc.cloud.share(name, profile) }
    pc.projects.get('notes')!.set('settings', { settings: { worktreeEnvPassthrough: ['NOTES_TOKEN'] } })
    await pc.cloud.sync(); await here.cloud.sync()
    const { copy, cloned, quiet } = realGit(here)
    // One that the person had already cloned by hand under another name.
    fs.mkdirSync(code); copy(path.join(code, 'my-notes'), 'notes'); fs.mkdirSync(path.join(code, 'api'))
    expect((await request(here.http).post(`/api/cloud/profiles/${profile}/open`).send({ folder: code })).status).toBe(200)
    await vi.waitFor(() => expect(here.cloud.view().opening!.running).toBe(false), { timeout: 10_000 })
    expect(here.cloud.view().opening!.items.map(({ name, state }) => [name, state]).sort()).toEqual([['api', 'opened'], ['notes', 'opened']])
    expect([cloned, quiet]).toEqual([['https://github.com/acme/api'], [true, true]])
    // Compared as they are on the disk: Windows and macOS have two names for some folders.
    expect(['api', 'notes'].map(id => fs.realpathSync(here.registry.getProjectRow(id)!.path))).toEqual(['api-2', 'my-notes'].map(name => fs.realpathSync(path.join(code, name))))
    expect(getDesktopSetting(here.registry.desktopDb, 'cloud_cloning')).toBe('[]')
    // What this computer lacks is told by name.
    const missing = (await request(here.http).get(`/api/cloud/profiles/${profile}/missing`)).body.missing as MissingView
    expect(missing).toMatchObject({ tools: [{ id: 'gh', why: 'signed_out' }], providers: [{ id: 'claude', name: 'Claude Code', why: 'not_installed' }], projects: [{ projectId: 'notes', name: 'notes', variables: ['NOTES_TOKEN'], repositories: [] }] })
  })

  it('does not put a copy in the place of a project whose folder is gone, which would make it that one', async () => {
    const here = app(), { pc, profile } = await shared(here), work = path.join(home, 'work'), { copy, cloned } = realGit(here)
    pc.addProject('api'); await pc.cloud.share('api', profile); await here.cloud.sync()
    copy(path.join(work, 'api'), 'api'); here.registry.addProject({ id: 'old-api', slug: 'old-api', name: 'old-api', path: path.join(work, 'api') }); addSpec(here, 'old-api', 7)
    fs.rmSync(path.join(work, 'api'), { recursive: true, force: true })
    await request(here.http).post(`/api/cloud/profiles/${profile}/open`).send({ folder: work })
    await vi.waitFor(() => expect(here.cloud.view().opening!.running).toBe(false), { timeout: 10_000 })
    expect(here.cloud.view().opening!.items).toEqual([expect.objectContaining({ name: 'api', state: 'opened', projectId: 'api' })])
    expect([cloned, fs.readdirSync(work)]).toEqual([['https://github.com/acme/api'], ['api-2']])
    await here.cloud.sync(); await pc.cloud.sync()
    expect(pc.projects.get('api')!.names()).not.toContain('spec/7')
  })
  it('looks again at a folder that had no repository a moment ago', async () => {
    const here = app(), { pc, profile } = await shared(here), folder = path.join(home, 'work', 'api'), { copy } = realGit(here)
    pc.addProject('api'); const id = await pc.cloud.share('api', profile); await here.cloud.sync()
    const opened = async () => { const { status, body } = await request(here.http).post(`/api/cloud/projects/${id}/open`).send({ path: folder }); return [status, body.error ?? body.projectId] }
    expect(await opened()).toEqual([409, 'other_repository'])
    // The person clones it by hand and tries again.
    copy(folder, 'api')
    expect(await opened()).toEqual([200, 'api'])
  })

  it('adds what was spent on another computer to the analytics, and tells it what was spent here', async () => {
    const here = app(), { pc, cloudId, pcProject } = await shared(here), pcFiles = pc.projects.get(pcProject)!, now = new Date(), at = now.toISOString(), today = localDayOf(now), month = today.slice(0, 7), key = '1'.repeat(36)
    here.http.use('/api/projects', createProjectRouter(here.registry))
    const get = async (route: string): Promise<Record<string, any>> => (await request(here.http).get(`/api${route}${route.includes('?') ? '&' : '?'}tzOffsetMinutes=${-now.getTimezoneOffset()}`)).body // eslint-disable-line @typescript-eslint/no-explicit-any
    recordInvocation(here.registry.getContext('shop')!.db, { id: 'one', project_id: 'shop', provider: 'claude', surface: 'job', status: 'success', started_at: at, total_cost_usd: 3 })
    recordAgentInvocation(here.registry.desktopDb, { id: 'two', conversation_id: null, project_id: 'shop', provider: 'claude', surface: 'flow', status: 'success', started_at: at, total_cost_usd: 2 })
    await here.cloud.sync()
    expect([(await get('/projects/shop/spending')).elsewhere, (await get('/analytics')).elsewhere, (await get('/projects/shop/budget')).elsewhereToday]).toEqual([undefined, undefined, undefined])

    pcFiles.set(`spend/${key}/${month}`, { computer: pc.cloud.computers.here()!, ledgers: { a: { last: 'x', rows: [{ day: today, category: 'missions', provider: 'claude', model: 'opus', usd: 7, estimatedUsd: 0, unpriced: 0, runs: 2, workedMs: 0, tokensIn: 5, tokensOut: 0, cacheRead: 0, cacheCreate: 0 }] } } })
    said = []; await pc.cloud.sync(); await here.cloud.sync(); await new Promise(resolve => setImmediate(resolve))
    expect(said.filter(({ type }) => type === 'spending.invalidated')).toEqual([{ type: 'spending.invalidated', projectId: 'shop' }])
    const mine = [...pcFiles.documents].filter(([name]) => name.startsWith('spend/') && !name.includes(key))
    expect(mine.map(([name]) => name.slice(-7))).toEqual([month]); expect(JSON.stringify(mine)).toMatch(/"usd":5/)

    expect(await get('/projects/shop/spending')).toMatchObject({ summary: { totalCostUsd: 5 }, elsewhere: { costUsd: 7, count: 2, computers: [{ id: key, name: 'PC', costUsd: 7 }], byDay: [{ date: today, byCategory: { missions: 7 } }] } })
    expect(await get('/projects/shop/spending?status=failed')).toMatchObject({ elsewhereLeftOut: true })
    expect(await get('/analytics')).toMatchObject({ kpi: { totalCostUsd: 5, costToday: 5 }, elsewhere: { costUsd: 7, today: { costUsd: 7 }, byProject: [{ projectId: 'shop', costUsd: 7 }] } })
    // The limits are held against what is spent here, and say so.
    for (const [route, today] of [['/projects/shop/budget', { costToday: 5, elsewhereToday: { costUsd: 7 } }], ['/budget', { costToday: 5, elsewhereToday: { costUsd: 7 } }], ['/projects/shop/budget/caps', { spend: { day: { usd: 5 } } }], ['/budget/caps', { spend: { day: { usd: 5 } } }]] as const) expect(await get(route), route).toMatchObject({ onlyThisComputer: true, ...today })
    const csv = (await request(here.http).get('/api/projects/shop/analytics/export?format=csv&period=7d')).text
    expect(csv).toContain('# Other computers\ncomputer,count,costUsd,estimatedCostUsd,tokens\nPC,2,7,0,5')

    said = []; await here.cloud.leave(cloudId)
    // An analytics page that is open asks again, and is of this computer alone.
    expect(said).toContainEqual({ type: 'spending.invalidated', projectId: 'shop' })
    expect((await get('/projects/shop/spending'))).not.toHaveProperty('elsewhere'); expect(await get('/projects/shop/budget')).not.toHaveProperty('onlyThisComputer')
  })
  it('tells another computer who changed a Spec here, and the windows when it tells what was done there', async () => {
    const here = app(), { pc, pcProject } = await shared(here), pcFiles = pc.projects.get(pcProject)!, { ticketStorePath } = envOf(here.registry, 'shop')!, key = '1'.repeat(8) + '-1111-4111-8111-' + '1'.repeat(12)
    here.http.use('/api/projects', createProjectRouter(here.registry))
    const history = async (): Promise<Array<Record<string, unknown>>> => (await request(here.http).get('/api/projects/shop/tickets/1/history')).body.changes
    mutateStore(PERSON, ticketStorePath, store => { store.tickets[1]!.priority = 'high' })
    await here.cloud.sync(); await pc.cloud.sync()
    const [name, mine] = [...pcFiles.documents].find(([local]) => local.startsWith('history/'))!
    expect([name.split('/')[1], mine]).toMatchObject([pc.cloud.documentsOf(pcProject, 'spec').map(({ content }) => (content as { uid: string }).uid)[0], { computer: name.split('/')[2], forgotten: [], cleared: {} }])
    const line = { id: '2'.repeat(8) + '-2222-4222-8222-' + '2'.repeat(12), at: new Date().toISOString(), actor: 'agent', via: 'app', op: 'edited', changed: ['title'], content: { title: 'Theirs' } }
    pcFiles.set(`history/${name.split('/')[1]!}/${key}`, { computer: key, name: 'PC', older: 0, forgotten: [], cleared: {}, entries: gzipSync(JSON.stringify([line])).toString('base64') })
    said = []; await pc.cloud.sync(); await here.cloud.sync()
    expect(said).toContainEqual({ type: 'spec_history_changed', projectId: 'shop', ticketId: 1, timestamp: expect.any(String) })
    expect(await history()).toContainEqual(expect.objectContaining({ actor: 'agent', computer: { id: key, name: 'PC' }, current: false }))
  })
  it('does what the person asks from another computer through its own routes, and its history says so', async () => {
    server = startFakeCloud({ features: ['orders'] })
    const here = app(), { pc, pcProject } = await shared(here), mine = here.cloud.view().computers.find(({ here: own }) => own)!.id, theirs = pc.cloud.view().computers.find(({ here: own }) => own)!.id
    here.http.use('/api/projects', createProjectRouter(here.registry))
    asked.mockImplementation(async (input, init) => {
      const route = /^http:\/\/127\.0\.0\.1:4200(\/api.*)$/.exec(String(input))?.[1]
      if (!route) return server.fetch(input, init)
      const answer = await request(here.http).post(route).set(init!.headers as Record<string, string>).send(JSON.parse(String(init!.body)) as object)
      return Response.json(answer.body, { status: answer.status })
    })
    const discard = async () => {
      const { id } = await pc.cloud.orders.send({ to: mine, projectId: pcProject, kind: 'spec.discard', item: 'spec/1' })
      await here.cloud.sync(); await here.cloud.orders.idle(); await here.cloud.sync(); await pc.cloud.sync()
      return pc.cloud.orders.one(id)
    }
    // Off until the person says so here.
    expect(await discard()).toMatchObject({ state: 'refused', code: 'not_accepted' })
    expect(readSpecRecord(envOf(here.registry, 'shop')!.projectHome, 1)!.state).not.toBe('discarded')
    pc.clock = 2_000; here.cloud.orders.accept(theirs, true)
    expect(await discard()).toMatchObject({ state: 'done' })
    expect(readSpecRecord(envOf(here.registry, 'shop')!.projectHome, 1)!.state).toBe('discarded')
    expect((await request(here.http).get('/api/projects/shop/tickets/1/history')).body.changes[0]).toMatchObject({ actor: 'person', via: 'order' })
    expect(here.cloud.view().recent).toContainEqual(expect.objectContaining({ code: 'order', computer: 'PC', kind: 'spec.discard', about: 'spec/1' }))
    // It says which Specrails it is, and to whom it listens.
    expect(pc.cloud.view().computers.find(({ id }) => id === mine)!.there).toEqual({ app: expect.stringMatching(/^\d+\./), accepts: true, projects: [expect.any(String)] })
    expect(pc.cloud.versionOf(mine)).toMatch(/^\d+\./)
  })
  it('asks another computer nothing that the person has already said here: a choice that they wrote after, though its agent ended without a word, and a delivery on its way', async () => {
    server = startFakeCloud({ features: ['orders'] })
    const here = app(), { pc, pcProject } = await shared(here), db = here.registry.desktopDb, projectHome = projectHomeDir('shop'), { id } = createAgentConversation(db, { pinnedProjectId: 'shop', title: 'Checkout' })
    const say = (role: 'user' | 'assistant', content: string, more: object = {}): void => { addAgentMessage(db, { conversationId: id, role, content, ...more }) }, choice = '```options\n["One","Two"]\n```'
    const cards = async (): Promise<string[]> => { await here.cloud.sync(); await pc.cloud.sync(); return pc.cloud.orders.asksOf(id).asks.map(({ card }) => card.split(':')[1]!) }
    say('assistant', `Which one?\n${choice}`)
    expect(await cards()).toEqual(['options'])
    // What Specrails writes by itself is no answer.
    say('user', LIMIT_CONTINUE_PROMPT); say('user', 'It woke up', { turnOrigin: 'system' })
    expect(await cards()).toEqual(['options'])
    say('user', 'Two')
    expect(await cards()).toEqual([])
    // The folders of a project are approved whenever the person wants, whatever was said since.
    say('assistant', '```workspace-plan\n{"project":{"mode":"create","name":"Checkout"},"repositories":[{"url":"acme/checkout-web"}]}\n```'); say('user', 'Wait')
    expect(await cards()).toEqual(['workspace-plan'])

    await ownershipOf('shop').claim({ spec: 1 })
    const built = applyReview(registerProof(startBuilding(record(1), 'live', AT, id), { criterionId: 'C1', kind: 'test', command: { repositoryId: 'main', command: 'npm', args: ['test'] } }, AT), { kind: 'full', candidateHash: 'hash-1', summary: 'Reviewed.', findings: [] }, AT).record
    writeSpecRecord(projectHome, built); writeSpecWorkspace(projectHome, 1, { repositories: [{ id: 'main', name: 'shop', path: path.join(home, 'wt'), baseSha: 'a'.repeat(40), branch: 'spec/1' }], createdAt: AT })
    builds.facts = { turnLive: false, held: 'no', workedMs: 60_000, spentUsd: 1, turnsEnded: 1 }; storeVerification(projectHome, 1, { standing: { candidateHash: 'hash-1', deliverable: true, status: 'passed' } as never })
    const waits = async (): Promise<unknown> => { await here.cloud.sync(); await pc.cloud.sync(); const [{ asks, delivering: goes }] = Object.values(readProgress(pc.projects.get(pcProject)!.spec(1).progress)); return [asks?.delivery?.waits, goes] }
    expect(await waits()).toEqual(['word', undefined])
    builds.delivering = [1]
    expect(await waits()).toEqual([undefined, true])
  })
  it('names as a computer that would stop with new keys only the one that says nothing of its version', async () => {
    server = startFakeCloud({ features: [...ALL_FEATURES] })
    const here = app(), { pc } = await shared(here), mine = here.cloud.view().computers.find(({ here: own }) => own)!.name
    const old = testComputer('Old', server)
    open.push(() => old.cloud.stop())
    // What it has is from before computers said anything of themselves.
    old.before = request => { if (/^POST .*changes/.test(request)) throw new TypeError('fetch failed') }
    await old.signIn(); await letIn({ cloud: here.cloud, name: mine } as TestComputer, old)
    await here.cloud.sync(); await pc.cloud.sync()
    // The PC has not compared its letters: that one gets no keys from it, whatever its version.
    expect([here, pc].map(({ cloud }) => cloud.view().keys!).map(({ stops, without }) => [stops, without].map(them => them.map(({ name }) => name)))).toEqual([[['Old'], []], [[], ['Old']]])
  })
  it('a project that is added again: what was spent before is of this computer, and the pages of the app count it once', async () => {
    const here = app(), { cloudId, pc, pcProject } = await shared(here), now = new Date(), at = now.toISOString()
    here.http.use('/api/projects', createProjectRouter(here.registry))
    const get = async (route: string): Promise<Record<string, any>> => (await request(here.http).get(`/api${route}${route.includes('?') ? '&' : '?'}tzOffsetMinutes=${-now.getTimezoneOffset()}`)).body // eslint-disable-line @typescript-eslint/no-explicit-any
    recordInvocation(here.registry.getContext('shop')!.db, { id: 'one', project_id: 'shop', provider: 'claude', surface: 'job', status: 'success', started_at: at, total_cost_usd: 3 })
    recordAgentInvocation(here.registry.desktopDb, { id: 'two', conversation_id: null, project_id: 'shop', provider: 'claude', surface: 'agent-chat', status: 'success', started_at: at, total_cost_usd: 10 })
    await here.cloud.sync()
    const again = async (): Promise<void> => {
      here.registry.addProject({ id: 'again', slug: 'again', name: 'again', path: repository('again', 'shop') })
      await here.cloud.open(cloudId, { projectId: 'again' }); await here.cloud.sync()
    }
    const countsOnce = async (rows: Array<[string, number]>, elsewhere: number): Promise<void> => {
      const all = await get('/analytics?period=7d'), budget = await get('/budget')
      expect([all.kpi.totalCostUsd + (all.elsewhere?.costUsd ?? 0), all.kpi.costToday + (all.elsewhere?.today.costUsd ?? 0), budget.costToday + (budget.elsewhereToday?.costUsd ?? 0)]).toEqual([13, 13, 13])
      expect(all.projectBreakdown.map((row: { projectId: string; totalCostUsd: number }) => [row.projectId, row.totalCostUsd])).toEqual(rows); expect(all.elsewhere?.costUsd ?? 0).toBe(elsewhere)
    }
    // Out of the profile, and opened again from it beside the one there was: the app has everything it spent.
    await here.cloud.leave(cloudId); await again()
    await countsOnce([['shop', 13], ['again', 0]], 0)
    expect(await get('/projects/again/spending')).toMatchObject({ summary: { totalCostUsd: 0 }, elsewhere: { costUsd: 13, computers: [{ here: true, costUsd: 13 }] } })
    // Removed: only the turns of its missions stay in the app.
    here.registry.removeProject('shop')
    await countsOnce([['app:no-project', 10], ['again', 0]], 3)
    expect((await get('/analytics')).elsewhere).toMatchObject({ computers: [{ here: true, costUsd: 3 }], byProject: [{ projectId: 'again', costUsd: 3 }] })
    expect(await get('/projects/again/spending')).toMatchObject({ summary: { totalCostUsd: 0 }, elsewhere: { costUsd: 13 } })
    // What was spent here is not of the other computers, wherever it is told.
    expect(await get('/projects/again/budget')).toMatchObject({ costToday: 0, elsewhereToday: { costUsd: 13, count: 2, hereBefore: { costUsd: 13, count: 2 } } })
    expect(await get('/budget')).toMatchObject({ costToday: 10, elsewhereToday: { costUsd: 3, hereBefore: { costUsd: 3 } } })
    // The other computer goes on seeing it once.
    await pc.cloud.sync()
    expect([...pc.projects.get(pcProject)!.documents].filter(([name]) => name.startsWith('spend/')).flatMap(([, content]) => Object.values((content as unknown as SpendDocument).ledgers).flatMap(({ rows }) => rows.map(({ usd }) => usd))).sort()).toEqual([10, 3])
  })
  it('stops with a round under way, asks for nothing more, and loses nothing', async () => {
    const first = app(), { pc, pcProject } = await shared(first); first.cloud.start()
    addSpec(first, 'shop', 2)
    let answer: () => void = () => {}, arrived: () => void = () => {}
    const sent = new Promise<void>(resolve => { arrived = resolve })
    asked.mockImplementation(async (input, init) => { const held = init?.method === 'POST' && String(input).endsWith('/changes'), said = await server.fetch(input, init); if (held) { arrived(); await new Promise<void>(resolve => { answer = resolve }) } return said })
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {}), round = first.cloud.sync(); await sent
    const closing = first.close(); answer(); await closing; await round
    const requests = asked.mock.calls.length; await new Promise(resolve => setTimeout(resolve, 400))
    expect([asked.mock.calls.length, errors.mock.calls]).toEqual([requests, []])
    asked.mockImplementation((input, init) => server.fetch(input, init))
    const again = app(); await again.cloud.sync(); await pc.cloud.sync(); await again.cloud.sync()
    expect([pc.projects.get(pcProject)!.names().filter(name => name.startsWith('spec/')), again.cloud.view().profiles[0]!.sync.state]).toEqual([['spec/1', 'spec/2'], 'synced'])
  })
})
