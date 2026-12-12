import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createExecutionSlotsService, type ExecutionSlotsService, type SlotProject, type SlotsStateMessage } from '../runtime/service'
import { applyExecutionSlotEnv, applyExecutionSlotEnvForScope, bindExecutionSlots } from '../runtime/binding'
import { slotPaths, type SlotPaths } from '../adapters/filesystem'
import { resolveProjectAgentEnv } from '../../../project-env'
import { SLOT_PERSONA_LINE, type ExecutionSlotClassSetting } from '../domain'

let home: string
let paths: SlotPaths
let capability: boolean
let settings: Map<string, ExecutionSlotClassSetting[]>
let messages: SlotsStateMessage[]
const web: SlotProject = { id: 'p-web', slug: 'web', name: 'Web shop', db: { db: 'web' } }
const api: SlotProject = { id: 'p-api', slug: 'api', name: 'API', db: { db: 'api' } }
const stale = { releaseStale: vi.fn(async () => ({ removed: [{ class: 'machine/heavy', kind: 'holder', slot: 0, pid: 9 }] })) }

function service(overrides: Partial<Parameters<typeof createExecutionSlotsService>[0]> = {}): ExecutionSlotsService {
  return createExecutionSlotsService({
    paths,
    projects: () => [web, api],
    classesOf: (project) => settings.get(project.id) ?? [],
    capability: async () => capability,
    coreCommand: () => ({ node: '/runtime/node', coreBin: '/core/bin/specrails-core.mjs' }),
    stale,
    probes: { host: os.hostname(), platform: 'darwin', pidAlive: (pid) => pid === 4242, groupAlive: () => false },
    broadcast: (message) => messages.push(message),
    pollMs: 60_000,
    log: () => {},
    ...overrides,
  })
}

const read = (...parts: string[]) => fs.readFileSync(path.join(...parts), 'utf8')
const exists = (...parts: string[]) => fs.existsSync(path.join(...parts))

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'slots-service-'))
  paths = slotPaths({ home, env: {}, platform: 'darwin' })
  capability = true
  messages = []
  settings = new Map([
    ['p-web', [{ name: 'heavy', capacity: 2, scope: 'machine', maxWaitSec: 600 }, { name: 'e2e', capacity: 1, scope: 'project', commands: ['suite-runner'], match: ['run e2e *'] }]],
    ['p-api', [{ name: 'heavy', capacity: 1, scope: 'machine' }]],
  ])
})
afterEach(() => {
  bindExecutionSlots(null)
  fs.rmSync(home, { recursive: true, force: true })
})

describe('capability gating', () => {
  it('does nothing with a Core that does not advertise slots', async () => {
    capability = false
    const slots = service()
    await slots.start()
    const env = { PATH: '/usr/bin' }
    expect(slots.available()).toBe(false)
    expect(slots.envFor(web.db, env)).toBe(env)
    expect(slots.envForScope('web', env, { always: true })).toBe(env)
    expect(slots.turnContext('p-web')).toBeNull()
    expect(slots.roleNote(web.db)).toBeNull()
    expect(slots.snapshot()).toEqual({ available: false, classes: [] })
    expect(exists(home, '.specrails')).toBe(false)
    expect(messages.at(-1)).toMatchObject({ type: 'slots.state', available: false, classes: [] })
    slots.dispose()
  })

  it('applies everything once the Core advertises slots', async () => {
    capability = false
    const slots = service()
    await slots.start()
    capability = true
    await slots.projectChanged('p-web')
    expect(slots.available()).toBe(true)
    expect(exists(paths.binDir, 'sr-slot')).toBe(true)
    expect(exists(paths.root, 'machine', 'heavy', 'class.json')).toBe(true)
    slots.dispose()
  })
})

describe('what is written', () => {
  it('writes the wrapper, each project\'s shims and ledger, and Core\'s declarations (machine classes merged strictly)', async () => {
    const slots = service()
    await slots.start()
    expect(read(paths.binDir, 'sr-slot')).toContain(`exec '/runtime/node' '/core/bin/specrails-core.mjs' slot "$@"`)
    expect(read(paths.binDir, 'projects', 'web', 'suite-runner')).toContain(`run 'e2e'`)
    expect(fs.readdirSync(path.join(paths.binDir, 'projects', 'api'))).toEqual(['.slot-classes.json'])
    expect(JSON.parse(read(paths.root, 'machine', 'heavy', 'class.json'))).toEqual({ name: 'heavy', capacity: 1, scope: 'machine', maxWaitSec: 600 })
    expect(JSON.parse(read(paths.root, 'web', 'e2e', 'class.json'))).toEqual({ name: 'e2e', capacity: 1, scope: 'web' })
    slots.dispose()
  })

  it('follows a settings change: a removed project class goes, a machine class stays while another project declares it', async () => {
    const slots = service()
    await slots.start()
    settings.set('p-web', [])
    await slots.projectChanged('p-web')
    expect(exists(paths.root, 'web', 'e2e', 'class.json')).toBe(false)
    expect(exists(paths.binDir, 'projects', 'web')).toBe(false)
    expect(JSON.parse(read(paths.root, 'machine', 'heavy', 'class.json')).capacity).toBe(1)
    settings.set('p-api', [])
    await slots.projectChanged('p-api')
    expect(exists(paths.root, 'machine', 'heavy', 'class.json')).toBe(false)
    slots.dispose()
  })
})

describe('agent environment', () => {
  it('injects PATH, the wrapper, the scope and the label for a project that declares classes', async () => {
    const slots = service()
    await slots.start()
    const env = slots.envFor(web.db, { PATH: '/usr/bin:/bin', KEEP: '1' }, { label: 'run 12' })
    expect(env).toEqual({
      KEEP: '1',
      PATH: [path.join(paths.binDir, 'projects', 'web'), paths.binDir, '/usr/bin', '/bin'].join(':'),
      SPECRAILS_SLOT: path.join(paths.binDir, 'sr-slot'),
      SPECRAILS_SLOT_SCOPE: 'web',
      SPECRAILS_SLOT_LABEL: 'Web shop · run 12',
    })
    // No class: nothing, unless the caller is a long-lived host.
    settings.set('p-api', [])
    const plain = { PATH: '/usr/bin' }
    expect(slots.envFor(api.db, plain)).toBe(plain)
    expect(slots.envForScope('api', plain, { always: true, label: 'missions' }).SPECRAILS_SLOT_LABEL).toBe('API · missions')
    expect(slots.envFor({ unknown: true }, plain)).toBe(plain)
    slots.dispose()
  })

  it('reaches every spawn path through resolveProjectAgentEnv and the Core host resolver', async () => {
    const slots = service()
    await slots.start()
    bindExecutionSlots(slots)
    const projectEnv = resolveProjectAgentEnv(web.db as never, { slotLabel: 'job 7', inherit: () => ({ PATH: '/usr/bin' }) })
    expect(projectEnv.SPECRAILS_SLOT_SCOPE).toBe('web')
    expect(projectEnv.SPECRAILS_SLOT_LABEL).toBe('Web shop · job 7')
    expect(String(projectEnv.PATH).split(':').slice(0, 2)).toEqual([path.join(paths.binDir, 'projects', 'web'), paths.binDir])
    expect(applyExecutionSlotEnvForScope('api', { PATH: '/bin' }, { always: true }).SPECRAILS_SLOT_SCOPE).toBe('api')
    bindExecutionSlots(null)
    expect(applyExecutionSlotEnv(web.db, { PATH: '/bin' })).toEqual({ PATH: '/bin' })
  })
})

describe('notes', () => {
  it('gives missions and Intent one line plus the persona line, and rail roles a self-contained line', async () => {
    const slots = service()
    await slots.start()
    expect(slots.turnContext('p-web')).toEqual({ note: 'Slots: heavy=any heavy command; e2e=suite-runner,"run e2e *"', persona: SLOT_PERSONA_LINE })
    expect(slots.roleNote(web.db)).toContain('sr-slot run <class> -- <command>')
    expect(slots.turnContext(null)).toBeNull()
    settings.set('p-api', [])
    expect(slots.turnContext('p-api')).toBeNull()
    slots.dispose()
  })
})

describe('projects loaded after start', () => {
  it('get their files once used, and the live state starts for their classes', async () => {
    const loaded: SlotProject[] = []
    const slots = service({ projects: () => loaded })
    await slots.start()
    expect(messages.at(-1)!.classes).toEqual([])
    loaded.push(web)
    expect(slots.turnContext('p-web')?.note).toContain('heavy')
    await Promise.resolve()
    expect(exists(paths.root, 'web', 'e2e', 'class.json')).toBe(true)
    expect(messages.at(-1)!.classes.map((entry) => entry.key)).toEqual(['machine/heavy', 'web/e2e'])
    slots.dispose()
  })
})

describe('live state and release', () => {
  it('reports holders and queues of the declared classes and broadcasts changes', async () => {
    const slots = service()
    await slots.start()
    const dir = path.join(paths.root, 'machine', 'heavy')
    fs.mkdirSync(path.join(dir, 'slot-0'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'slot-0', 'owner.json'), JSON.stringify({ pid: 4242, host: os.hostname(), since: 's', label: 'API · job 3', token: 'tt' }))
    const snapshot = slots.snapshot()
    expect(snapshot.classes.map((entry) => [entry.key, entry.projects])).toEqual([['machine/heavy', ['p-web', 'p-api']], ['web/e2e', ['p-web']]])
    expect(snapshot.classes[0]!.holders).toEqual([{ slot: 0, state: 'held', pid: 4242, host: os.hostname(), since: 's', label: 'API · job 3' }])
    expect(slots.snapshot('p-api').classes.map((entry) => entry.key)).toEqual(['machine/heavy'])

    const before = messages.length
    expect(await slots.release({ mode: 'force', key: 'machine/heavy', slot: 0, pid: 4242, confirmed: true })).toEqual({ mode: 'force', class: 'machine/heavy', slot: 0, pid: 4242, label: 'API · job 3', released: true })
    expect(exists(dir, 'slot-0')).toBe(false)
    expect(messages.length).toBe(before + 1)
    expect(messages.at(-1)!.classes[0]!.holders).toEqual([])
    slots.dispose()
  })

  it('needs the person\'s confirmation and leaves stale reclaiming to Core', async () => {
    const slots = service()
    await slots.start()
    await expect(slots.release({ mode: 'stale', confirmed: false })).rejects.toMatchObject({ code: 'confirmation_required' })
    expect(stale.releaseStale).not.toHaveBeenCalled()
    expect(await slots.release({ mode: 'stale', confirmed: true })).toEqual({ mode: 'stale', removed: [{ class: 'machine/heavy', kind: 'holder', slot: 0, pid: 9 }] })
    await expect(slots.release({ mode: 'force', key: 'machine/other', slot: 0, pid: 1, confirmed: true })).rejects.toMatchObject({ code: 'not_found' })
    await expect(slots.release({ mode: 'force', key: 'machine/heavy', slot: 0, pid: 1, confirmed: true })).rejects.toMatchObject({ code: 'not_found' })
    slots.dispose()
  })
})
