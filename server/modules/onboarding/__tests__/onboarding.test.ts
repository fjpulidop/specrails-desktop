import fs from 'fs'
import os from 'os'
import path from 'path'
import express from 'express'
import request from 'supertest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  SAMPLE_LOCALES, SampleError, cheapestModel, chooseSamplePreset, firstFreeName, isStrictlyInside, normalizeSampleLocale,
  type PresetProviderCandidate, type SampleRecord,
} from '../domain'
import { completeSample, createSample, currentSample, removeSample, type SampleDeps } from '../application'
import { SAMPLE_CATALOG, TIC_TAC_TOE } from '../catalog'
import { createSampleFiles, createSampleGit, createSampleSpecs, createSampleState } from '../adapters/runtime'
import { registerOnboardingRoutes } from '../adapters/http'
import { commitsSeen } from '../../harness/runtime/intent-host'
import { buildableSpec } from '../../harness/runtime/start-build'
import { PERSON, SPECRAILS } from '../../specs/domain/spec-history'
import { isSmall } from '../../specs/domain/intent-card'
import { readSpecRecord } from '../../specs/runtime/spec-record-store'
import { changeSpec, type SpecRecordsEnv } from '../../specs/runtime/spec-records'
import { mutateStore, readStore, resolveTicketStoragePath, type Ticket } from '../../specs/runtime/ticket-store'

const claude = (over: Partial<PresetProviderCandidate> = {}): PresetProviderCandidate => ({
  id: 'claude', local: false, usable: true, authState: 'authenticated', defaultModel: 'sonnet',
  models: [{ value: 'sonnet', priceUsdPer1M: 12 }, { value: 'haiku', priceUsdPer1M: 6 }, { value: 'opus', priceUsdPer1M: 24 }, { value: 'fable', priceUsdPer1M: 60 }],
  ...over,
})
const codex = (over: Partial<PresetProviderCandidate> = {}): PresetProviderCandidate => ({
  id: 'codex', local: false, usable: true, authState: 'authenticated', defaultModel: 'gpt-6.1-sol',
  models: [{ value: 'gpt-5.6-sol', priceUsdPer1M: 35 }, { value: 'gpt-5.6-luna', priceUsdPer1M: 7 }],
  ...over,
})
const localEngine = (over: Partial<PresetProviderCandidate> = {}): PresetProviderCandidate => ({
  id: 'local-lan', local: true, usable: true, authState: 'unknown', defaultModel: 'qwen', models: [{ value: 'qwen3-coder', priceUsdPer1M: null }], ...over,
})

describe('sample provider preset', () => {
  it('suggests the cheapest model of a ready provider, and nothing about running a workflow', () => {
    const verdict = chooseSamplePreset([claude()])
    expect(verdict).toEqual({ ready: true, localPreset: null, preset: { provider: 'claude', model: 'haiku', local: false } })
  })

  it('picks the cheapest ready cloud provider and ignores unusable or signed-out ones', () => {
    expect(chooseSamplePreset([claude(), codex()])).toMatchObject({ preset: { provider: 'claude', model: 'haiku' } })
    expect(chooseSamplePreset([claude({ authState: 'unauthenticated' }), codex()])).toMatchObject({ preset: { provider: 'codex', model: 'gpt-5.6-luna' } })
    expect(chooseSamplePreset([claude({ usable: false }), codex()])).toMatchObject({ preset: { provider: 'codex' } })
  })

  it('falls back to the provider default when no model is priced', () => {
    expect(cheapestModel(claude({ models: [{ value: 'x', priceUsdPer1M: null }] }))).toBe('sonnet')
  })

  it('offers a configured local engine alongside or instead of the cloud preset', () => {
    const both = chooseSamplePreset([claude(), localEngine()])
    expect(both).toMatchObject({ ready: true, preset: { provider: 'claude' }, localPreset: { provider: 'local-lan', model: 'qwen3-coder', local: true } })
    const only = chooseSamplePreset([localEngine()])
    expect(only).toMatchObject({ ready: true, preset: { provider: 'local-lan', local: true }, localPreset: null })
  })

  it('reports not ready, with the reason, when nothing can run', () => {
    expect(chooseSamplePreset([])).toEqual({ ready: false, reason: 'no_provider', preset: null, localPreset: null })
    expect(chooseSamplePreset([claude({ usable: false })])).toMatchObject({ ready: false, reason: 'no_provider' })
    expect(chooseSamplePreset([claude({ authState: 'unauthenticated' })])).toMatchObject({ ready: false, reason: 'not_signed_in' })
  })
})

describe('domain helpers', () => {
  it('normalizes locales and finds the first free folder name', () => {
    expect(normalizeSampleLocale('pt-BR')).toBe('pt')
    expect(normalizeSampleLocale('xx')).toBe('en')
    expect(normalizeSampleLocale(undefined)).toBe('en')
    const taken = new Set(['a', 'a-2'])
    expect(firstFreeName('a', (c) => taken.has(c))).toBe('a-3')
    expect(firstFreeName('a', () => true, 3)).toBeNull()
    expect(isStrictlyInside('/home/u', '/home/u/x', '/')).toBe(true)
    expect(isStrictlyInside('/home/u', '/home/u', '/')).toBe(false)
    expect(isStrictlyInside('/home/u', '/home/user2/x', '/')).toBe(false)
  })

  it('says the same of its three specs in every language', () => {
    expect(TIC_TAC_TOE.specs).toHaveLength(3)
    const shape = (locale: (typeof SAMPLE_LOCALES)[number]) => TIC_TAC_TOE.specs.map(({ key, places }) => {
      const text = TIC_TAC_TOE.texts[locale][key]
      expect(text.places).toHaveLength(places.length)
      return [text.criteria.length, text.constraints.length, text.outOfScope.length]
    })
    for (const locale of SAMPLE_LOCALES) expect([locale, shape(locale)]).toEqual([locale, shape('en')])
    // What the game shows is in English, and every language quotes it as it is.
    for (const locale of SAMPLE_LOCALES) {
      const quoted = JSON.stringify(TIC_TAC_TOE.texts[locale])
      for (const shown of ['Restart', 'Player X to move', 'X 2 · O 0 · Draws 1']) expect([locale, quoted.includes(shown)]).toEqual([locale, true])
    }
  })
})

// ─── Application over the real adapters, in a temporary home ────────────────

let home: string
let registered: Map<string, { id: string; name: string; path: string }>
let settings: Map<string, string>
let deps: SampleDeps
/** What the open windows were told, in order. */
let told: string[]

/** Where the registered project keeps its specs: outside the repository, as every project does. */
const envOf = (projectId: string): SpecRecordsEnv => ({ projectHome: path.join(home, 'project-stores', projectId), ticketStorePath: path.join(home, 'project-stores', projectId, 'local-tickets.json') })
const cardsOf = (projectId: string): Ticket[] => Object.values(readStore(envOf(projectId).ticketStorePath).tickets)
/** What a card says of where it comes from, and what every one made in the app says. */
const origin = ({ metadata, source, created_by }: Ticket) => ({ metadata, source, created_by })
const MADE_HERE = { metadata: {}, source: 'hub', created_by: 'hub' }

function makeDeps(): SampleDeps {
  return {
    samples: SAMPLE_CATALOG,
    files: createSampleFiles(() => home),
    git: createSampleGit(),
    specs: createSampleSpecs({
      specsOf: (project) => envOf(project.id),
      commitsOf: (project, places) => commitsSeen(places, [{ id: 'primary', name: project.name, path: project.path, kind: 'git' }]),
      changed: (_project, _env, { ticket }) => { told.push(`spec ${ticket.id} ${ticket.status}`) },
    }),
    state: createSampleState({ get: (k) => settings.get(k), set: (k, v) => { settings.set(k, v) } }),
    projects: {
      register: ({ path: p, name }) => { const ref = { id: `p-${registered.size + 1}`, name, path: p }; registered.set(ref.id, ref); return ref },
      announce: (id) => { told.push(`project ${id} with ${cardsOf(id).filter((card) => card.status === 'todo').length} specs, ${settings.size ? 'recorded' : 'not recorded'}`) },
      unregister: (id) => { registered.delete(id) },
      isRegistered: (id) => registered.has(id),
      get: (id) => registered.get(id) ?? null,
    },
    now: () => new Date('2026-10-25T10:00:00Z'),
  }
}

beforeEach(() => {
  home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sr-sample-')))
  registered = new Map()
  settings = new Map()
  told = []
  deps = makeDeps()
})
afterEach(() => { fs.rmSync(home, { recursive: true, force: true }) })

describe('createSample', () => {
  it('copies the repo, makes one git commit, registers the project and installs the localized specs in its store', async () => {
    const result = await createSample(deps, { sampleId: 'tic-tac-toe', locale: 'es' })
    expect(result.reused).toBe(false)
    expect(result.record.path).toBe(path.join(home, 'Specrails Samples', 'tic-tac-toe'))
    for (const file of Object.keys(TIC_TAC_TOE.files)) expect(fs.existsSync(path.join(result.record.path, file))).toBe(true)

    const { execFileSync } = await import('child_process')
    const git = (...args: string[]) => execFileSync('git', args, { cwd: result.record.path, encoding: 'utf8' }).trim()
    expect(git('rev-list', '--count', 'HEAD')).toBe('1')
    expect(git('branch', '--show-current')).toBe('main')
    expect(git('status', '--porcelain')).toBe('')

    const tickets = cardsOf(result.project.id)
    expect(tickets).toHaveLength(3)
    expect(tickets[0]).toMatchObject({ title: 'Añadir un botón para volver a empezar', short_summary: 'Permite empezar una partida nueva sin recargar la página.', priority: 'high', labels: ['sample', 'ui'] })
    expect(tickets.map(origin)).toEqual([MADE_HERE, MADE_HERE, MADE_HERE])
    expect(tickets.every((t) => t.status === 'todo')).toBe(true)
    // The board shows what changed last first: written at once, they stay in their own order.
    expect(new Set(tickets.map((t) => t.updated_at)).size).toBe(1)
    // A window reads the project as soon as it hears of it.
    expect(told.at(-1)).toBe('project p-1 with 3 specs, recorded')
    expect(result.record.specIds).toEqual(tickets.map((t) => t.id))

    expect(registered.get(result.project.id)?.path).toBe(result.record.path)
    expect(currentSample(deps)?.record.projectId).toBe(result.project.id)
    // Nothing of Specrails is written into the repository: the specs live in the project's store.
    expect(fs.existsSync(resolveTicketStoragePath(result.record.path))).toBe(false)
    expect(fs.existsSync(path.join(result.record.path, '.specrails'))).toBe(false)
  })

  it.each(SAMPLE_LOCALES)('its specs can be built as they are, and say what a well defined one does (%s)', async (locale) => {
    const { project, record } = await createSample(deps, { sampleId: 'tic-tac-toe', locale })
    const env = envOf(project.id)
    const specs = record.specIds.map((id) => buildableSpec(env, id))
    for (const [index, spec] of specs.entries()) {
      const { places } = TIC_TAC_TOE.specs[index]!
      expect(spec).toMatchObject({ state: 'saved', openQuestions: [], marks: [], decisions: [{ defining: true, otherwise: { text: expect.any(String) } }], found: { places, commands: ['npm test'], today: expect.any(String), commits: [{ repositoryId: 'primary', sha: expect.stringMatching(/^[0-9a-f]{40}$/) }] }, seeing: expect.stringContaining('index.html') })
      expect(spec.criteria.length).toBeGreaterThanOrEqual(3)
      for (const criterion of spec.criteria) expect(criterion).toMatchObject({ accepted: true, shown: expect.any(String) })
      for (const place of places) expect(fs.readFileSync(path.join(project.path, place.path), 'utf8')).toContain(place.symbol ?? 'board')
    }
    expect(specs.map(isSmall)).toEqual([true, true, false])
    expect(specs.flatMap((spec) => spec.criteria.filter((criterion) => criterion.kind === 'judgement').map((criterion) => `${spec.id}.${criterion.id}`))).toEqual(['2.C4'])
  })

  it('leaves a game whose own tests pass, and whose page needs no server', async () => {
    const { project } = await createSample(deps, { sampleId: 'tic-tac-toe', locale: 'en' })
    const { execFileSync } = await import('child_process')
    expect(JSON.parse(fs.readFileSync(path.join(project.path, 'package.json'), 'utf8')).scripts.test).toBe('node --test')
    const report = execFileSync(process.execPath, ['--test'], { cwd: project.path, encoding: 'utf8' })
    expect(report).toMatch(/pass 6\b/)
    expect(report).toMatch(/fail 0\b/)
    // A browser does not load modules from a file that is opened with a double click.
    expect(fs.readFileSync(path.join(project.path, 'index.html'), 'utf8')).not.toContain('type="module"')
  })

  it('is idempotent: a second run reuses the sample and writes nothing', async () => {
    const first = await createSample(deps, { sampleId: 'tic-tac-toe', locale: 'en' })
    const second = await createSample(deps, { sampleId: 'tic-tac-toe', locale: 'en' })
    expect(second.reused).toBe(true)
    expect(second.project.id).toBe(first.project.id)
    expect(registered.size).toBe(1)
    expect(fs.readdirSync(path.join(home, 'Specrails Samples'))).toEqual(['tic-tac-toe'])
  })

  it('does not overwrite an existing folder: a collision takes the next free name', async () => {
    const taken = path.join(home, 'Specrails Samples', 'tic-tac-toe')
    fs.mkdirSync(taken, { recursive: true })
    fs.writeFileSync(path.join(taken, 'mine.txt'), 'keep')
    const result = await createSample(deps, { sampleId: 'tic-tac-toe', locale: 'en' })
    expect(result.record.path).toBe(`${taken}-2`)
    expect(fs.readFileSync(path.join(taken, 'mine.txt'), 'utf8')).toBe('keep')
  })

  it('refuses an explicit path that exists, or that is outside the home folder', async () => {
    const existing = path.join(home, 'there')
    fs.mkdirSync(existing)
    await expect(createSample(deps, { sampleId: 'tic-tac-toe', locale: 'en', targetPath: existing })).rejects.toMatchObject({ code: 'path_exists', status: 409 })
    await expect(createSample(deps, { sampleId: 'tic-tac-toe', locale: 'en', targetPath: path.join(os.tmpdir(), 'elsewhere-sample') })).rejects.toMatchObject({ code: 'outside_home' })
    await expect(createSample(deps, { sampleId: 'tic-tac-toe', locale: 'en', parentDir: '/etc' })).rejects.toMatchObject({ code: 'outside_home' })
    expect(registered.size).toBe(0)
  })

  it('creates at a user-chosen path inside the home folder', async () => {
    const chosen = path.join(home, 'play', 'my-game')
    const result = await createSample(deps, { sampleId: 'tic-tac-toe', locale: 'en', targetPath: chosen })
    expect(result.record.path).toBe(chosen)
    expect(fs.existsSync(path.join(chosen, '.git'))).toBe(true)
  })

  it('rejects an unknown sample', async () => {
    await expect(createSample(deps, { sampleId: 'nope', locale: 'en' })).rejects.toMatchObject({ code: 'unknown_sample', status: 404 })
  })

  it('rolls everything back when git or registration fails', async () => {
    const failingGit = makeDeps()
    failingGit.git = { initWithCommit: vi.fn().mockRejectedValue(new Error('no git')) }
    await expect(createSample(failingGit, { sampleId: 'tic-tac-toe', locale: 'en' })).rejects.toMatchObject({ code: 'git_failed' })
    expect(fs.existsSync(path.join(home, 'Specrails Samples', 'tic-tac-toe'))).toBe(false)

    const failingRegister = makeDeps()
    failingRegister.projects = { ...failingRegister.projects, register: () => { throw new Error('db locked') } }
    await expect(createSample(failingRegister, { sampleId: 'tic-tac-toe', locale: 'en' })).rejects.toMatchObject({ code: 'register_failed' })
    expect(fs.existsSync(path.join(home, 'Specrails Samples', 'tic-tac-toe'))).toBe(false)
    expect(settings.get('onboarding.sample')).toBeUndefined()
  })

  it('forgets a record whose project was removed by hand and creates a fresh sample', async () => {
    const first = await createSample(deps, { sampleId: 'tic-tac-toe', locale: 'en' })
    registered.delete(first.project.id)
    expect(currentSample(deps)).toBeNull()
    const second = await createSample(deps, { sampleId: 'tic-tac-toe', locale: 'en' })
    expect(second.reused).toBe(false)
    expect(second.record.path).toBe(`${first.record.path}-2`)
  })
})

describe('completeSample', () => {
  /** The sample as an older version left it: its cards, and no spec behind them. */
  async function olderSample(locale: 'en' | 'es' = 'es'): Promise<{ projectId: string; ids: number[]; projectPath: string }> {
    const { project, record } = await createSample(deps, { sampleId: 'tic-tac-toe', locale })
    const env = envOf(project.id)
    fs.rmSync(path.join(env.projectHome, 'specs'), { recursive: true, force: true })
    fs.rmSync(path.join(project.path, 'open-page.js'))
    mutateStore(SPECRAILS, env.ticketStorePath, (store) => {
      for (const id of record.specIds) Object.assign(store.tickets[String(id)]!, { title: `Old title ${id}`, description: 'Old text.', metadata: { effort_level: 'small', area: 'tic-tac-toe' }, created_by: 'specrails', source: 'manual', updated_at: store.tickets[String(id)]!.created_at })
    })
    for (const id of record.specIds) expect(() => buildableSpec(env, id)).toThrowError(/has to be saved/)
    return { projectId: project.id, ids: record.specIds, projectPath: project.path }
  }

  it('gives the specs of an older sample what they lack, in the language they were written in', async () => {
    const { projectId, ids } = await olderSample()
    told = []
    await completeSample(deps)
    expect(told).toEqual(ids.map((id) => `spec ${id} todo`))
    const specs = ids.map((id) => buildableSpec(envOf(projectId), id))
    expect(specs.map((spec) => spec.title)).toEqual(['Añadir un botón para volver a empezar', 'Resaltar la línea ganadora', 'Llevar la puntuación entre partidas'])
    expect(cardsOf(projectId)[0]).toMatchObject({ id: ids[0], title: specs[0]!.title, status: 'todo', priority: 'high' })
    expect(cardsOf(projectId).map(origin)).toEqual([MADE_HERE, MADE_HERE, MADE_HERE])
    // Only what is there: that sample has nothing that opens its page.
    expect(specs[0]!.found?.places.map((place) => place.path)).toEqual(['index.html', 'game.js', 'logic.js'])
    expect(specs[0]!.seeing).toBeUndefined()
  })

  it('touches nothing that somebody changed, built or deleted, nor a sample that is already complete', async () => {
    const { projectId, ids } = await olderSample('en')
    const env = envOf(projectId)
    mutateStore(SPECRAILS, env.ticketStorePath, (store) => {
      Object.assign(store.tickets[String(ids[0])]!, { description: 'My own words.', updated_at: '2026-10-26T10:00:00.000Z' })
      delete store.tickets[String(ids[1])]
    })
    await completeSample(deps)
    expect(readSpecRecord(env.projectHome, ids[0]!)).toBeUndefined()
    expect(cardsOf(projectId).map((card) => card.description)).toContain('My own words.')
    expect(readSpecRecord(env.projectHome, ids[1]!)).toBeUndefined()
    expect(readSpecRecord(env.projectHome, ids[2]!)?.state).toBe('saved')

    changeSpec(PERSON, env, ids[2]!, (spec) => ({ ...spec, title: 'Mine now' }))
    await completeSample(deps)
    expect(readSpecRecord(env.projectHome, ids[2]!)?.title).toBe('Mine now')
  })

  it('does nothing without a sample', async () => {
    await expect(completeSample(deps)).resolves.toBeUndefined()
  })
})

describe('removeSample', () => {
  it('unregisters but keeps the folder by default', async () => {
    const { record } = await createSample(deps, { sampleId: 'tic-tac-toe', locale: 'en' })
    expect(removeSample(deps, { deleteFolder: false })).toEqual({ removedProject: true, deletedFolder: false })
    expect(registered.size).toBe(0)
    expect(fs.existsSync(record.path)).toBe(true)
    expect(currentSample(deps)).toBeNull()
  })

  it('deletes the folder only when asked', async () => {
    const { record } = await createSample(deps, { sampleId: 'tic-tac-toe', locale: 'en' })
    expect(removeSample(deps, { deleteFolder: true })).toEqual({ removedProject: true, deletedFolder: true })
    expect(fs.existsSync(record.path)).toBe(false)
    expect(fs.existsSync(path.join(home, 'Specrails Samples'))).toBe(true)
  })

  it('never deletes a folder that is not a git repository or is outside the home folder', async () => {
    const { record } = await createSample(deps, { sampleId: 'tic-tac-toe', locale: 'en' })
    fs.rmSync(path.join(record.path, '.git'), { recursive: true, force: true })
    expect(() => removeSample(deps, { deleteFolder: true })).toThrowError(SampleError)
    expect(fs.existsSync(record.path)).toBe(true)
    expect(registered.size).toBe(1)

    const tampered: SampleRecord = { ...record, path: os.tmpdir() }
    settings.set('onboarding.sample', JSON.stringify(tampered))
    expect(() => removeSample(deps, { deleteFolder: true })).toThrowError(/home folder/)
    expect(fs.existsSync(os.tmpdir())).toBe(true)
  })

  it('answers not found when there is no sample', () => {
    expect(() => removeSample(deps, { deleteFolder: false })).toThrowError(/no sample/)
  })
})

describe('HTTP routes', () => {
  function app(providers: PresetProviderCandidate[] | Error) {
    const server = express()
    server.use(express.json())
    const router = express.Router()
    registerOnboardingRoutes(router, {
      ...deps,
      providers: async () => { if (providers instanceof Error) throw providers; return providers },
    })
    server.use('/api', router)
    return server
  }

  it('GET reports the catalog, the default folder and a ready provider preset', async () => {
    const res = await request(app([claude()])).get('/api/onboarding/sample')
    expect(res.status).toBe(200)
    expect(res.body.catalog).toEqual([{ id: 'tic-tac-toe', name: 'tic-tac-toe', specCount: 3 }])
    expect(res.body.sample).toBeNull()
    expect(res.body.defaultParentDir).toBe(path.join(home, 'Specrails Samples'))
    expect(res.body.launch).toEqual({ ready: true, localPreset: null, preset: { provider: 'claude', model: 'haiku', local: false } })
  })

  it('GET falls back to "not ready" when no provider works or detection fails', async () => {
    const none = await request(app([])).get('/api/onboarding/sample')
    expect(none.body.launch).toMatchObject({ ready: false, reason: 'no_provider', preset: null })
    const broken = await request(app(new Error('probe crashed'))).get('/api/onboarding/sample')
    expect(broken.status).toBe(200)
    expect(broken.body.launch.ready).toBe(false)
  })

  it('POST creates (201), then reuses (200); DELETE removes', async () => {
    const server = app([claude()])
    const created = await request(server).post('/api/onboarding/sample').send({ locale: 'de' })
    expect(created.status).toBe(201)
    expect(created.body).toMatchObject({ reused: false, project: { name: 'tic-tac-toe' }, sample: { sampleId: 'tic-tac-toe' } })
    expect(created.body.sample.specIds).toHaveLength(3)

    const again = await request(server).post('/api/onboarding/sample').send({})
    expect(again.status).toBe(200)
    expect(again.body.reused).toBe(true)

    const status = await request(server).get('/api/onboarding/sample')
    expect(status.body.sample.projectId).toBe(created.body.project.id)

    const removed = await request(server).delete('/api/onboarding/sample?deleteFolder=1')
    expect(removed.body).toEqual({ ok: true, removedProject: true, deletedFolder: true })
    expect(fs.existsSync(created.body.sample.path)).toBe(false)
    expect((await request(server).delete('/api/onboarding/sample')).status).toBe(404)
  })

  it('POST maps domain errors to their status', async () => {
    const res = await request(app([claude()])).post('/api/onboarding/sample').send({ path: '/etc/sample' })
    expect(res.status).toBe(400)
    expect(res.body.error).toBe('outside_home')
    const unknown = await request(app([claude()])).post('/api/onboarding/sample').send({ sampleId: 'zzz' })
    expect(unknown.status).toBe(404)
  })
})
