import fs from 'fs'
import os from 'os'
import path from 'path'
import express from 'express'
import request from 'supertest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { initDb } from '../../../db/connection'
import { initDesktopDb, getDesktopSetting, setDesktopSetting } from '../../../desktop-db'
import type { DbInstance } from '../../../db'
import {
  CONCEPT_HINTS, DisclosureValidationError, applyDisclosurePatch, baselineFor, parseDisclosurePatch, resolveDisclosure, totalsOf,
  type InstallUsage, type ProjectUsage, type UsageTotals,
} from '../domain'
import { DISCLOSURE_KEYS, readDisclosure, updateDisclosure } from '../application'
import type { DisclosureDeps } from '../ports'
import { registerDisclosureRoutes } from '../adapters/http'
import { createRegistryUsageSource } from '../adapters/usage'

// ─── Fixtures: the three people the rule is written for ──────────────────────

const project = (over: Partial<ProjectUsage> = {}): ProjectUsage => ({ projectId: 'p1', specs: 0, rails: 0, intents: 0, jobs: 0, loopRuns: 0, ...over })

/** A newcomer: no projects, no missions at the first read; later one fresh repository. */
const NEW_USER: { install: { projects: number; missions: number }; usage: InstallUsage } = {
  install: { projects: 0, missions: 0 },
  usage: { projects: [project()], customLoops: 0 },
}
/** A newcomer who has written specs (or registered a repository that has them). */
const USER_WITH_SPECS: InstallUsage = { projects: [project({ specs: 3 }), project({ projectId: 'p2' })], customLoops: 0 }
/** An install that was in use before this rule shipped. */
const HEAVY_USER: { install: { projects: number; missions: number }; usage: InstallUsage } = {
  install: { projects: 4, missions: 37 },
  usage: { projects: [project({ specs: 120, rails: 6, jobs: 400, loopRuns: 380, intents: 22 })], customLoops: 3 },
}

function memoryDeps(install: { projects: number; missions: number }, usage: () => InstallUsage, store = new Map<string, string>()): DisclosureDeps & { store: Map<string, string> } {
  return {
    store,
    settings: { get: (key) => store.get(key), set: (key, value) => { store.set(key, value) } },
    usage: { install: () => install, usage },
  }
}

const totals = (over: Partial<UsageTotals> = {}): UsageTotals => ({ projects: 1, specs: 0, rails: 0, intents: 0, jobs: 0, loopRuns: 0, customLoops: 0, ...over })
const guided = (usage: UsageTotals, revealed: Parameters<typeof resolveDisclosure>[0]['revealed'] = []) =>
  resolveDisclosure({ level: 'auto', levelSource: 'default', baseline: 'new', revealed, hintsSeen: [], usage })

describe('visibility rules (pure)', () => {
  it('a new user starts as a chat: no board, specs, rails, Intent or loops', () => {
    const view = guided(totals())
    expect(view.effective).toBe('guided')
    expect(view.concepts).toEqual({ board: false, specs: false, rails: false, intent: false, loops: false })
    expect(view.reasons).toEqual({ board: null, specs: null, rails: null, intent: null, loops: null })
  })

  it('a spec shows specs and the Board; rails wait for a rail or a run', () => {
    const view = guided(totalsOf(USER_WITH_SPECS))
    expect(view.concepts).toEqual({ board: true, specs: true, rails: false, intent: false, loops: false })
    expect(view.reasons.board).toBe('usage')
  })

  it('each concept shows from its own usage, across projects', () => {
    expect(guided(totals({ rails: 1 })).concepts).toMatchObject({ rails: true, board: true })
    expect(guided(totals({ jobs: 1 })).concepts).toMatchObject({ rails: true, board: true })
    expect(guided(totals({ intents: 1 })).concepts).toMatchObject({ intent: true, board: false })
    expect(guided(totals({ customLoops: 1 })).concepts).toMatchObject({ loops: true, board: false })
    expect(guided(totals({ loopRuns: 2 })).concepts).toMatchObject({ loops: true })
  })

  it('a first use (opened, or offered by the agent) shows a concept with no usage yet', () => {
    const view = guided(totals(), ['loops', 'intent'])
    expect(view.concepts).toMatchObject({ loops: true, intent: true, board: false })
    expect(view.reasons).toMatchObject({ loops: 'first-use', intent: 'first-use' })
    expect(guided(totals(), ['board']).concepts.board).toBe(true)
    // Opening the specs pane shows the Board too: specs live there.
    expect(guided(totals(), ['specs']).reasons.board).toBe('first-use')
  })

  it('full shows everything, whatever the usage', () => {
    const view = resolveDisclosure({ level: 'full', levelSource: 'app', baseline: 'new', revealed: [], hintsSeen: [], usage: null })
    expect(view.effective).toBe('full')
    expect(Object.values(view.concepts).every(Boolean)).toBe(true)
  })

  it('an existing install resolves to full under auto', () => {
    const view = resolveDisclosure({ level: 'auto', levelSource: 'default', baseline: 'existing', revealed: [], hintsSeen: [], usage: null })
    expect(view.effective).toBe('full')
    expect(Object.values(view.concepts).every(Boolean)).toBe(true)
  })

  it('the baseline counts any project or mission as usage', () => {
    expect(baselineFor({ projects: 0, missions: 0 })).toBe('new')
    expect(baselineFor({ projects: 1, missions: 0 })).toBe('existing')
    expect(baselineFor({ projects: 0, missions: 2 })).toBe('existing')
  })

  it('totals never go negative and add across projects', () => {
    expect(totalsOf({ projects: [project({ specs: 2, jobs: -1 }), project({ specs: 1, jobs: 4 })], customLoops: -3 })).toEqual({
      projects: 2, specs: 3, rails: 0, intents: 0, jobs: 4, loopRuns: 0, customLoops: 0,
    })
  })
})

describe('patches', () => {
  it('parses strictly: unknown fields or values are refused', () => {
    expect(parseDisclosurePatch({ level: 'full' })).toEqual({ level: 'full' })
    expect(parseDisclosurePatch({ reveal: ['loops', 'board', 'loops'] })).toEqual({ reveal: ['board', 'loops'] })
    expect(() => parseDisclosurePatch({ level: 'expert' })).toThrow(DisclosureValidationError)
    expect(() => parseDisclosurePatch({ reveal: ['plugins'] })).toThrow(/reveal must be a list/)
    expect(() => parseDisclosurePatch({ seeHints: 'intent' })).toThrow(/seeHints/)
    expect(() => parseDisclosurePatch({ theme: 'x' })).toThrow(/unknown field theme/)
    expect(() => parseDisclosurePatch(null)).toThrow(DisclosureValidationError)
  })

  it('replaces lists first, then adds', () => {
    const current = { level: null, revealed: ['board' as const], hintsSeen: ['mission' as const] }
    expect(applyDisclosurePatch(current, { reveal: ['loops'] })).toEqual({ level: null, revealed: ['board', 'loops'], hintsSeen: ['mission'] })
    expect(applyDisclosurePatch(current, { revealed: [], hintsSeen: [] })).toEqual({ level: null, revealed: [], hintsSeen: [] })
    expect(applyDisclosurePatch(current, { seeHints: ['intent'], level: 'full' })).toEqual({ level: 'full', revealed: ['board'], hintsSeen: ['mission', 'intent'] })
  })
})

describe('use cases', () => {
  it('new user: the first read writes the baseline once; later projects do not flip it', () => {
    const install = { ...NEW_USER.install }
    const deps = memoryDeps(install, () => NEW_USER.usage)
    const first = readDisclosure(deps)
    expect(first).toMatchObject({ level: 'auto', levelSource: 'default', baseline: 'new', effective: 'guided', hintsSeen: [] })
    expect(first.concepts.board).toBe(false)
    expect(deps.store.get(DISCLOSURE_KEYS.baseline)).toBe('new')
    install.projects = 3
    install.missions = 10
    expect(readDisclosure(deps).baseline).toBe('new')
  })

  it('user with specs: the Board and specs show, nothing else', () => {
    const deps = memoryDeps({ projects: 0, missions: 0 }, () => USER_WITH_SPECS)
    expect(readDisclosure(deps).concepts).toEqual({ board: true, specs: true, rails: false, intent: false, loops: false })
  })

  it('existing heavy user: full, without reading usage, and every hint counts as seen', () => {
    const usage = vi.fn(() => HEAVY_USER.usage)
    const deps = memoryDeps(HEAVY_USER.install, usage)
    const view = readDisclosure(deps)
    expect(view).toMatchObject({ level: 'auto', baseline: 'existing', effective: 'full', usage: null })
    expect(Object.values(view.concepts).every(Boolean)).toBe(true)
    expect(view.hintsSeen).toEqual([...CONCEPT_HINTS])
    expect(usage).not.toHaveBeenCalled()
    // Asked for (MCP, Settings): the usage is read and reported, the level stays full.
    expect(readDisclosure(deps, { withUsage: true }).usage).toMatchObject({ specs: 120, customLoops: 3 })
  })

  it('setting full shows everything; back to auto restores the guided rule', () => {
    const deps = memoryDeps(NEW_USER.install, () => NEW_USER.usage)
    expect(updateDisclosure(deps, { level: 'full' })).toMatchObject({ level: 'full', levelSource: 'app', effective: 'full' })
    expect(deps.store.get(DISCLOSURE_KEYS.level)).toBe('full')
    expect(updateDisclosure(deps, { level: 'auto' })).toMatchObject({ level: 'auto', effective: 'guided' })
  })

  it('first-use flags and seen hints persist; [] shows every hint again', () => {
    const deps = memoryDeps(NEW_USER.install, () => NEW_USER.usage)
    expect(updateDisclosure(deps, { reveal: ['loops'], seeHints: ['mission'] })).toMatchObject({ revealed: ['loops'], hintsSeen: ['mission'], concepts: { loops: true } })
    expect(updateDisclosure(deps, { seeHints: ['mission', 'intent'] }).hintsSeen).toEqual(['mission', 'intent'])
    expect(updateDisclosure(deps, { hintsSeen: [] }).hintsSeen).toEqual([])
    expect(JSON.parse(deps.store.get(DISCLOSURE_KEYS.revealed)!)).toEqual(['loops'])
  })

  it('never hides on a failed usage read', () => {
    const deps = memoryDeps(NEW_USER.install, () => { throw new Error('locked') })
    const view = readDisclosure(deps)
    expect(view.level).toBe('auto')
    expect(view.effective).toBe('full')
    expect(Object.values(view.concepts).every(Boolean)).toBe(true)
  })

  it('never hides what a stored existing baseline or unreadable list says', () => {
    const store = new Map([[DISCLOSURE_KEYS.baseline, 'existing'], [DISCLOSURE_KEYS.revealed, '{not json'], [DISCLOSURE_KEYS.level, 'weird']])
    const view = readDisclosure(memoryDeps({ projects: 0, missions: 0 }, () => NEW_USER.usage, store))
    expect(view).toMatchObject({ level: 'auto', baseline: 'existing', effective: 'full', revealed: [] })
  })
})

// ─── Real databases: the usage adapter and the routes ─────────────────────────

describe('registry usage source and routes', () => {
  let dir: string
  let desktopDb: DbInstance
  let projectDb: DbInstance
  let projectPath: string

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'disclosure-'))
    desktopDb = initDesktopDb(path.join(dir, 'desktop.sqlite'))
    projectDb = initDb(path.join(dir, 'project.sqlite'))
    projectPath = path.join(dir, 'repo')
    fs.mkdirSync(projectPath)
  })
  afterEach(() => {
    desktopDb.close()
    projectDb.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })

  function source() {
    return createRegistryUsageSource({ desktopDb, contexts: () => [{ project: { id: 'p1', path: projectPath }, db: projectDb }] })
  }

  it('counts specs from the spec store, rails, Intents, runs and the person\'s own loops', () => {
    expect(source().install()).toEqual({ projects: 0, missions: 0 })
    expect(source().usage()).toEqual({ projects: [{ projectId: 'p1', specs: 0, rails: 0, intents: 0, jobs: 0, loopRuns: 0 }], customLoops: 0 })

    fs.mkdirSync(path.join(projectPath, '.specrails'))
    fs.writeFileSync(path.join(projectPath, '.specrails', 'local-tickets.json'), JSON.stringify({
      schema_version: '1.5', revision: 1, last_updated: '2026-12-12T00:00:00.000Z', next_id: 3,
      tickets: { 1: { id: 1, title: 'a', status: 'todo' }, 2: { id: 2, title: 'b', status: 'draft' } },
    }))
    projectDb.prepare('INSERT INTO rails (rail_index, ticket_id, position, mode) VALUES (1, 1, 0, ?)').run('implement')
    desktopDb.prepare("INSERT INTO loops (id, name, status, graph) VALUES ('mine', 'Mine', 'draft', '{}')").run()
    desktopDb.prepare("INSERT INTO loops (id, name, status, graph, builtin_id) VALUES ('factory:implement', 'Implement', 'published', '{}', 'implement')").run()

    expect(source().usage()).toEqual({ projects: [{ projectId: 'p1', specs: 2, rails: 1, intents: 0, jobs: 0, loopRuns: 0 }], customLoops: 1 })
  })

  it('serves GET/PATCH /api/interface, validates and broadcasts', async () => {
    const broadcast = vi.fn()
    const app = express()
    app.use(express.json())
    const router = express.Router()
    registerDisclosureRoutes(router, {
      settings: { get: (key) => getDesktopSetting(desktopDb, key), set: (key, value) => setDesktopSetting(desktopDb, key, value) },
      usage: source(),
      broadcast,
    })
    app.use('/api', router)

    const first = await request(app).get('/api/interface')
    expect(first.status).toBe(200)
    expect(first.body).toMatchObject({ level: 'auto', baseline: 'new', effective: 'guided', concepts: { board: false, loops: false } })
    expect(getDesktopSetting(desktopDb, DISCLOSURE_KEYS.baseline)).toBe('new')

    const bad = await request(app).patch('/api/interface').send({ level: 'everything' })
    expect(bad.status).toBe(400)
    expect(bad.body).toMatchObject({ error: 'validation_failed', field: 'level' })
    expect(broadcast).not.toHaveBeenCalled()

    const reveal = await request(app).patch('/api/interface').send({ reveal: ['board'], seeHints: ['mission'] })
    expect(reveal.body).toMatchObject({ concepts: { board: true, loops: false }, hintsSeen: ['mission'] })
    expect(broadcast).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'desktop.interface', state: expect.objectContaining({ revealed: ['board'] }) }))

    const full = await request(app).patch('/api/interface?usage=1').send({ level: 'full' })
    expect(full.body).toMatchObject({ level: 'full', effective: 'full', usage: { projects: 1, specs: 0 } })
    expect(getDesktopSetting(desktopDb, DISCLOSURE_KEYS.level)).toBe('full')
  })
})
