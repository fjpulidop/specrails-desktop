import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { code, settle, spec } from '../__fixtures__/atlas'
import { startFakeCloud, type FakeCloud } from '../__fixtures__/fake-cloud'
import { letIn, MemoryProject, testComputer, type TestComputer } from '../__fixtures__/computers'
import type { OpeningItem, ProjectMeta } from '../domain/contract'

const CODE = '/PC/code'
let server: FakeCloud, mac: TestComputer, pc: TestComputer, profile: string
/** By name, whatever the order of their ids. */
let ids: Record<string, string>
beforeEach(() => { server = startFakeCloud(); vi.spyOn(console, 'warn').mockImplementation(() => undefined); vi.spyOn(console, 'error').mockImplementation(() => undefined) })
afterEach(async () => { await Promise.all([mac, pc].map(computer => computer.cloud.stop())); vi.restoreAllMocks() })

type Remotes = Record<string, string | null | ProjectMeta['repositories']>
/** A profile on the Mac with these projects, and a new PC that has just been let in. */
async function newComputer(remotes: Remotes): Promise<void> {
  mac = testComputer('Mac', server); pc = testComputer('PC', server); ids = {}
  await mac.signIn()
  profile = await mac.cloud.createProfile('Work')
  for (const [name, remote] of Object.entries(remotes)) {
    const project = mac.addProject(name, Array.isArray(remote) ? remote.find(({ primary }) => primary)!.remote : remote)
    project.set('spec/1', spec(1, `First of ${name}`))
    if (Array.isArray(remote)) project.read = known => new Map([...MemoryProject.prototype.read.call(project, known), ['meta', known('meta') ?? { name, repositories: remote }]])
    ids[name] = await mac.cloud.share(name, profile)
  }
  await pc.signIn(); await letIn(mac, pc); await settle(mac, pc)
}
const github = (...names: string[]): Remotes => Object.fromEntries(names.map(name => [name, `github.com/acme/${name}`]))
const opening = () => pc.cloud.view().opening
const states = (): Record<string, OpeningItem['state']> => Object.fromEntries(opening()?.items.map(({ name, state }) => [name, state]) ?? [])
const finished = (): Promise<void> => vi.waitFor(() => expect(opening()?.running ?? false).toBe(false), { timeout: 5_000 })
const openHere = (): string[] => pc.cloud.view().projects.filter(({ projectId }) => projectId).map(({ name }) => name).sort()
async function openAll(folder = CODE): Promise<void> { pc.cloud.openProfile(profile, folder); await finished() }

describe('opening a whole profile', () => {
  it('answers at once and clones its projects one after another, with everything in them', async () => {
    await newComputer(github('shop', 'notes', 'blog'))
    let atOnce = 0, most = 0
    pc.cloning = async () => { most = Math.max(most, ++atOnce); await new Promise(resolve => setTimeout(resolve, 5)); atOnce-- }
    pc.cloud.openProfile(profile, CODE)
    expect(opening()).toMatchObject({ profileId: profile, folder: CODE, running: true })
    expect(pc.clones).toEqual([])
    await finished()
    expect(states()).toEqual({ shop: 'opened', notes: 'opened', blog: 'opened' })
    expect([openHere(), pc.clones.length, most, [...pc.made]]).toEqual([['blog', 'notes', 'shop'], 3, 1, [CODE]])
    expect(opening()!.items.map(({ projectId }) => projectId).sort()).toEqual(['PC-blog', 'PC-notes', 'PC-shop'])
    // Nobody is taken from what they are doing to each project that arrives.
    expect(pc.takenTo).toEqual([])
    expect(pc.projects.get('PC-shop')!.spec(1).record.title).toBe('First of shop')
    // Whoever looks sees each step and nothing in between: one of them being opened, or the next one.
    const steps = pc.shown.map(({ opening: at }) => at && at.items.map(({ state }) => state).join()).filter((step, index, all) => step !== all[index - 1])
    expect(steps).toEqual([null, 'waiting,waiting,waiting', 'opening,waiting,waiting', 'opened,opening,waiting', 'opened,opened,opening', 'opened,opened,opened'])
  })
  it('links what this computer already has, clones the rest and leaves to the person what it cannot clone', async () => {
    await newComputer({ ...github('shop', 'notes', 'blog'), intranet: 'git.example.com/team/intranet', drafts: null, wiki: 'git.example.com/team/wiki' })
    pc.addProject('my-shop', 'github.com/Acme/Shop')
    pc.disk.set(`${CODE}/old-notes`, 'github.com/acme/notes'); pc.disk.set(`${CODE}/wiki`, 'git.example.com/team/wiki'); pc.disk.set(`${CODE}/blog`, null)
    const plan = await pc.cloud.planOpening(profile, CODE)
    expect(Object.fromEntries(plan.items.map(({ name, how }) => [name, how]))).toEqual({ shop: 'link', notes: 'link', wiki: 'link', blog: 'clone', intranet: 'manual', drafts: 'manual' })
    expect([pc.clones, openHere(), pc.made.size, opening()]).toEqual([[], [], 0, null])
    await openAll()
    expect(states()).toEqual({ shop: 'opened', notes: 'opened', wiki: 'opened', blog: 'opened', intranet: 'manual', drafts: 'manual' })
    expect(pc.clones).toEqual(['github.com/acme/blog'])
    // The project that was here is that one now, and the folder with another thing in it was not used.
    expect(pc.cloud.view().projects.find(({ name }) => name === 'shop')!.projectId).toBe('my-shop')
    const paths = (pc.db.prepare('SELECT name, path FROM projects').all() as Array<{ name: string; path: string }>).map(row => [row.name, row.path.split('?')[0]])
    expect(Object.fromEntries(paths)).toMatchObject({ 'PC-blog': `${CODE}/blog-2`, 'PC-notes': `${CODE}/old-notes`, 'PC-wiki': `${CODE}/wiki` })
  })
  it('does not take the folder of a project that is in another profile', async () => {
    await newComputer(github('shop'))
    const home = await pc.cloud.createProfile('Home')
    const [folder] = [`${CODE}/shop`]
    pc.disk.set(folder, 'github.com/acme/shop')
    await pc.cloud.sync()
    pc.cloud.openProfile(profile, CODE); await finished()
    // Now the same repository is wanted in another profile of the person.
    mac.addProject('shop-home', 'github.com/acme/shop')
    await settle(mac); await mac.cloud.share('shop-home', home); await settle(mac, pc)
    pc.cloud.openProfile(home, CODE); await finished()
    expect(opening()).toMatchObject({ profileId: home, items: [{ name: 'shop-home', state: 'opened' }] })
    expect(pc.clones).toEqual(['github.com/acme/shop'])
  })
  it('goes on after one that fails, says why, and tries that one again when asked', async () => {
    await newComputer(github('shop', 'notes', 'blog'))
    pc.unreadable = ['github.com/acme/notes']
    await openAll()
    expect(states()).toEqual({ shop: 'opened', notes: 'failed', blog: 'opened' })
    expect(opening()!.items.find(({ name }) => name === 'notes')).toMatchObject({ why: 'clone_failed', detail: 'no access' })
    pc.unreadable = []
    await openAll()
    expect(states()).toEqual({ shop: 'opened', notes: 'opened', blog: 'opened' })
    expect(pc.clones.filter(remote => remote.endsWith('shop') || remote.endsWith('blog'))).toHaveLength(2)
    // With nothing left to open, asking for it changes nothing.
    pc.cloud.openProfile(profile, CODE)
    expect(opening()).toMatchObject({ running: false })
  })
  it('stops when the connection is lost and goes on from there', async () => {
    await newComputer(github('shop', 'notes', 'blog'))
    pc.cloning = () => { if (pc.clones.length === 2) server.offline = true }
    await openAll()
    // The one that was half-way was opened: its files are here, and its Specs come with the connection.
    expect(opening()!.items.map(({ state, why }) => why ?? state)).toEqual(['opened', 'opened', 'offline'])
    expect(pc.clones).toHaveLength(2)
    server.offline = false; pc.cloning = null
    await openAll()
    expect(Object.values(states())).toEqual(['opened', 'opened', 'opened'])
    expect(pc.clones).toHaveLength(3)
    expect(new Set(pc.clones).size).toBe(3)
  })
  it('stops when the person signs out, and shows nothing of it until they are back', async () => {
    await newComputer(github('shop', 'notes', 'blog'))
    pc.cloning = async () => { if (pc.clones.length === 1) await pc.cloud.signOut(true) }
    pc.cloud.openProfile(profile, CODE)
    await vi.waitFor(() => expect(pc.cloud.view().session).toBe('out'))
    expect(opening()).toBeNull()
    expect(await code((async () => { pc.cloud.openProfile(profile, CODE) })())).toBe('signed_out')
    expect(await code((async () => pc.cloud.planOpening(profile, CODE))())).toBe('signed_out')
    await vi.waitFor(() => expect(pc.projects.size).toBe(1))
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(pc.clones).toHaveLength(1)
  })
  it('closed while it runs, finishes the one it is with and opens no more', async () => {
    await newComputer(github('shop', 'notes', 'blog'))
    pc.cloning = () => { if (pc.clones.length === 1) pc.cloud.closeOpening(profile) }
    pc.cloud.openProfile(profile, CODE)
    await vi.waitFor(() => expect(openHere()).toHaveLength(1))
    expect(opening()).toBeNull()
    await new Promise(resolve => setTimeout(resolve, 20))
    expect([pc.clones.length, openHere().length]).toEqual([1, 1])
    await openAll()
    expect(openHere()).toEqual(['blog', 'notes', 'shop'])
    pc.cloud.closeOpening('another'); expect(opening()).not.toBeNull()
    pc.cloud.closeOpening(profile); expect(opening()).toBeNull()
  })
  it('asked twice is the same one, and another profile waits for its turn to be asked', async () => {
    await newComputer(github('shop', 'notes'))
    const other = await pc.cloud.createProfile('Home')
    pc.cloud.openProfile(profile, CODE); pc.cloud.openProfile(profile, '/PC/elsewhere')
    expect(await code((async () => { pc.cloud.openProfile(other, CODE) })())).toBe('opening')
    await finished()
    expect([pc.clones.length, opening()!.folder]).toEqual([2, CODE])
  })
  it('closed and asked again at once, never opens two at the same time', async () => {
    await newComputer(github('shop', 'notes'))
    let atOnce = 0, most = 0
    pc.cloning = async () => {
      most = Math.max(most, ++atOnce)
      if (pc.clones.length === 1) { pc.cloud.closeOpening(profile); pc.cloud.openProfile(profile, CODE) }
      await new Promise(resolve => setTimeout(resolve, 5)); atOnce--
    }
    await openAll()
    expect([Object.values(states()), pc.clones.length, most]).toEqual([['opened', 'opened'], 2, 1])
  })
  it('counts as done one that the person opens alone meanwhile, before its turn or during it', async () => {
    await newComputer(github('shop', 'notes', 'blog'))
    const alone: Array<Promise<unknown>> = []
    pc.cloning = () => { if (pc.clones.length === 1) for (const name of ['shop', 'notes', 'blog']) alone.push(code(pc.cloud.open(ids[name]!, { destination: `/PC/alone/${name}` }))) }
    await openAll()
    await Promise.all(alone)
    expect(Object.values(states())).toEqual(['opened', 'opened', 'opened'])
    expect([pc.clones.length, pc.projects.size]).toEqual([3, 3])
  })
  it('ends without a word when the profile is deleted, and forgets a project that is taken out of it', async () => {
    await newComputer(github('shop', 'notes', 'blog'))
    pc.cloning = async () => { if (pc.clones.length === 1) { const next = opening()!.items[1]!.id; await mac.cloud.remove(next); await pc.cloud.sync() } }
    await openAll()
    expect([Object.values(states()), pc.clones.length]).toEqual([['opened', 'opened'], 2])
    await pc.cloud.leave(opening()!.items[0]!.id)
    expect(opening()!.items).toHaveLength(1)
    pc.cloning = async () => { await mac.cloud.deleteProfile(profile); await pc.cloud.sync() }
    pc.projects.delete('PC-shop'); pc.projects.delete('PC-notes'); pc.projects.delete('PC-blog')
    pc.cloud.openProfile(profile, '/PC/again')
    await vi.waitFor(() => expect(pc.cloud.view().profiles).toEqual([]))
    expect(opening()).toBeNull()
  })
  it('refuses a folder that cannot be used, and a profile that is not there, before touching anything', async () => {
    await newComputer(github('shop'))
    expect(await code((async () => { pc.cloud.openProfile(profile, 'code') })())).toBe('folder')
    expect(await code((async () => { pc.cloud.openProfile('gone', CODE) })())).toBe('not_found')
    expect([await code(pc.cloud.planOpening('gone', CODE)), await code(pc.cloud.missing('gone'))]).toEqual(['not_found', 'not_found'])
    expect([opening(), pc.clones]).toEqual([null, []])
  })
  it('is not kept after a restart: what was opened is, and the rest is not open here', async () => {
    await newComputer(github('shop', 'notes'))
    pc.unreadable = ['github.com/acme/notes']
    await openAll()
    pc.restart(); await pc.cloud.sync()
    expect([opening(), openHere()]).toEqual([null, ['shop']])
  })
})

describe('a project with several repositories', () => {
  const repositories = (...others: Array<[string, string | null]>): ProjectMeta['repositories'] => [{ id: 'main', name: 'shop', remote: 'github.com/acme/shop', primary: true }, ...others.map(([name, remote]) => ({ id: name, name, remote, primary: false }))]
  it('takes the ones that are already in the folder, clones the others and tells which are missing', async () => {
    await newComputer({ shop: repositories(['api', 'github.com/acme/shop-api'], ['web', 'github.com/acme/shop-web'], ['docs', null]) })
    pc.disk.set(`${CODE}/shop-api`, 'github.com/acme/shop-api'); pc.unreadable = ['github.com/acme/shop-web']
    await openAll()
    expect(pc.clones).toEqual(['github.com/acme/shop', 'github.com/acme/shop-web'])
    expect(pc.others).toEqual([{ name: 'api', path: `${CODE}/shop-api?remote=github.com/acme/shop-api` }])
    expect(pc.cloud.view().recent).toEqual([expect.objectContaining({ code: 'not_cloned', projectId: 'PC-shop', names: ['web', 'docs'] })])
    // The projects of the test have only their main one: here all the others are missing.
    expect(await pc.cloud.missing(profile)).toEqual({ tools: [], providers: [], projects: [{ projectId: 'PC-shop', name: 'PC-shop', variables: [], repositories: ['api', 'web', 'docs'] }] })
  })
})

describe('what is missing on this computer', () => {
  it('says it of the projects that are open here, by name', async () => {
    await newComputer(github('shop', 'notes'))
    await openAll()
    expect(await pc.cloud.missing(profile)).toEqual({ tools: [], providers: [], projects: [] })
    pc.projects.get('PC-shop')!.withoutValue = ['STRIPE_KEY']
    pc.equipment.tools = [{ id: 'gh', name: 'GitHub CLI', why: 'signed_out' }]
    expect(await pc.cloud.missing(profile)).toEqual({ tools: [{ id: 'gh', name: 'GitHub CLI', why: 'signed_out' }], providers: [], projects: [{ projectId: 'PC-shop', name: 'PC-shop', variables: ['STRIPE_KEY'], ofChecks: ['STRIPE_KEY'], repositories: [] }] })
    pc.equipment.variables.sure = false
    expect((await pc.cloud.missing(profile, true)).unchecked).toBe(true)
  })
})
