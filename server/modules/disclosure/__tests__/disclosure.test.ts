import fs from 'fs'
import os from 'os'
import path from 'path'
import express from 'express'
import request from 'supertest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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
import { newIntent, type SpecRecord } from '../../specs/domain/spec-record'
import type { SpecChain } from '../../specs/domain/spec-chain'
import { writeSpecChain, writeSpecRecord } from '../../specs/runtime/spec-record-store'

// ─── Fixtures: the three people the rule is written for ──────────────────────

const project = (over: Partial<ProjectUsage> = {}): ProjectUsage => ({ projectId: 'p1', specs: 0, chains: 0, rails: 0, ...over })

/** A newcomer: no projects, no missions at the first read; later one fresh repository. */
const NEW_USER: { install: { projects: number; missions: number }; usage: InstallUsage } = {
  install: { projects: 0, missions: 0 },
  usage: { projects: [project()], missions: 0 },
}
/** A newcomer who has written specs (or registered a repository that has them). */
const USER_WITH_SPECS: InstallUsage = { projects: [project({ specs: 3 }), project({ projectId: 'p2' })], missions: 2 }
/** An install that was in use before this rule shipped. */
const HEAVY_USER: { install: { projects: number; missions: number }; usage: InstallUsage } = {
  install: { projects: 4, missions: 37 },
  usage: { projects: [project({ specs: 120, chains: 4, rails: 6 })], missions: 37 },
}

function memoryDeps(install: { projects: number; missions: number }, usage: () => InstallUsage, store = new Map<string, string>()): DisclosureDeps & { store: Map<string, string> } {
  return {
    store,
    settings: { get: (key) => store.get(key), set: (key, value) => { store.set(key, value) } },
    usage: { install: () => install, usage },
  }
}

const totals = (over: Partial<UsageTotals> = {}): UsageTotals => ({ projects: 1, missions: 0, specs: 0, chains: 0, rails: 0, ...over })
const guided = (usage: UsageTotals, revealed: Parameters<typeof resolveDisclosure>[0]['revealed'] = []) =>
  resolveDisclosure({ level: 'auto', levelSource: 'default', baseline: 'new', revealed, hintsSeen: [], usage })

describe('visibility rules (pure)', () => {
  it('a new user starts as a chat: no board, specs or rails, whatever the missions', () => {
    const view = guided(totals({ missions: 12 }))
    expect(view.effective).toBe('guided')
    expect(view.concepts).toEqual({ board: false, specs: false, rails: false })
    expect(view.reasons).toEqual({ board: null, specs: null, rails: null })
  })

  it('a spec shows specs and the Board; rails wait for a Spec built alone', () => {
    const view = guided(totalsOf(USER_WITH_SPECS))
    expect(view.concepts).toEqual({ board: true, specs: true, rails: false })
    expect(view.reasons.board).toBe('usage')
  })

  it('each concept shows from its own usage, across projects', () => {
    expect(guided(totals({ rails: 1 })).concepts).toMatchObject({ rails: true, board: true })
    expect(guided(totals({ chains: 1 })).concepts).toMatchObject({ specs: true, rails: false, board: true })
    expect(guided(totals({ specs: 1 })).concepts).toMatchObject({ specs: true, rails: false })
  })

  it('a first use (opened, or offered by the agent) shows a concept with no usage yet', () => {
    const view = guided(totals(), ['rails'])
    expect(view.concepts).toMatchObject({ rails: true, specs: false, board: true })
    expect(view.reasons).toMatchObject({ rails: 'first-use', board: 'first-use' })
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
    expect(totalsOf({ projects: [project({ specs: 2, rails: -1 }), project({ specs: 1, rails: 4, chains: 1 })], missions: -3 })).toEqual({
      projects: 2, missions: 0, specs: 3, chains: 1, rails: 4,
    })
  })
})

describe('patches', () => {
  it('parses strictly: unknown fields or values are refused', () => {
    expect(parseDisclosurePatch({ level: 'full' })).toEqual({ level: 'full' })
    expect(parseDisclosurePatch({ reveal: ['rails', 'board', 'rails'] })).toEqual({ reveal: ['board', 'rails'] })
    expect(() => parseDisclosurePatch({ level: 'expert' })).toThrow(DisclosureValidationError)
    expect(() => parseDisclosurePatch({ reveal: ['loops'] })).toThrow(/reveal must be a list/)
    expect(() => parseDisclosurePatch({ seeHints: ['intent'] })).toThrow(/seeHints/)
    expect(() => parseDisclosurePatch({ seeHints: 'spec' })).toThrow(/seeHints/)
    expect(() => parseDisclosurePatch({ theme: 'x' })).toThrow(/unknown field theme/)
    expect(() => parseDisclosurePatch(null)).toThrow(DisclosureValidationError)
  })

  it('replaces lists first, then adds', () => {
    const current = { level: null, revealed: ['board' as const], hintsSeen: ['mission' as const] }
    expect(applyDisclosurePatch(current, { reveal: ['rails'] })).toEqual({ level: null, revealed: ['board', 'rails'], hintsSeen: ['mission'] })
    expect(applyDisclosurePatch(current, { revealed: [], hintsSeen: [] })).toEqual({ level: null, revealed: [], hintsSeen: [] })
    expect(applyDisclosurePatch(current, { seeHints: ['spec'], level: 'full' })).toEqual({ level: 'full', revealed: ['board'], hintsSeen: ['mission', 'spec'] })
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
    expect(readDisclosure(deps).concepts).toEqual({ board: true, specs: true, rails: false })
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
    expect(readDisclosure(deps, { withUsage: true }).usage).toMatchObject({ specs: 120, chains: 4, rails: 6, missions: 37 })
  })

  it('setting full shows everything; back to auto restores the guided rule', () => {
    const deps = memoryDeps(NEW_USER.install, () => NEW_USER.usage)
    expect(updateDisclosure(deps, { level: 'full' })).toMatchObject({ level: 'full', levelSource: 'app', effective: 'full' })
    expect(deps.store.get(DISCLOSURE_KEYS.level)).toBe('full')
    expect(updateDisclosure(deps, { level: 'auto' })).toMatchObject({ level: 'auto', effective: 'guided' })
  })

  it('first-use flags and seen hints persist; [] shows every hint again', () => {
    const deps = memoryDeps(NEW_USER.install, () => NEW_USER.usage)
    expect(updateDisclosure(deps, { reveal: ['rails'], seeHints: ['mission'] })).toMatchObject({ revealed: ['rails'], hintsSeen: ['mission'], concepts: { rails: true } })
    expect(updateDisclosure(deps, { seeHints: ['mission', 'rail'] }).hintsSeen).toEqual(['mission', 'rail'])
    expect(updateDisclosure(deps, { hintsSeen: [] }).hintsSeen).toEqual([])
    expect(JSON.parse(deps.store.get(DISCLOSURE_KEYS.revealed)!)).toEqual(['rails'])
  })

  it('stored flags and hints of concepts that no longer exist are dropped', () => {
    const store = new Map([[DISCLOSURE_KEYS.baseline, 'new'], [DISCLOSURE_KEYS.revealed, '["loops","intent","specs"]'], [DISCLOSURE_KEYS.hintsSeen, '["loop","intent","rail"]']])
    const view = readDisclosure(memoryDeps(NEW_USER.install, () => NEW_USER.usage, store))
    expect(view).toMatchObject({ revealed: ['specs'], hintsSeen: ['rail'], concepts: { specs: true, board: true, rails: false } })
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

// ─── Real stores: the usage adapter and the routes ────────────────────────────

describe('registry usage source and routes', () => {
  let dir: string
  let desktopDb: DbInstance
  let ticketsPath: string
  let home: string

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'disclosure-'))
    desktopDb = initDesktopDb(path.join(dir, 'desktop.sqlite'))
    ticketsPath = path.join(dir, 'repo', '.specrails', 'local-tickets.json')
    home = path.join(dir, 'home')
  })
  afterEach(() => {
    desktopDb.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })

  function source() {
    return createRegistryUsageSource({ desktopDb, projects: () => [{ id: 'p1', ticketsPath, home }] })
  }

  it('counts Specs from the spec store, chains and rails from the project home, and missions', () => {
    expect(source().install()).toEqual({ projects: 0, missions: 0 })
    expect(source().usage()).toEqual({ projects: [{ projectId: 'p1', specs: 0, chains: 0, rails: 0 }], missions: 0 })

    fs.mkdirSync(path.dirname(ticketsPath), { recursive: true })
    fs.writeFileSync(ticketsPath, JSON.stringify({
      schema_version: '1.5', revision: 1, last_updated: '2026-12-12T00:00:00.000Z', next_id: 3,
      tickets: { 1: { id: 1, title: 'a', status: 'todo' }, 2: { id: 2, title: 'b', status: 'draft' } },
    }))
    const now = '2026-12-19T00:00:00.000Z'
    writeSpecRecord(home, { ...newIntent(1, now), mode: 'alone', state: 'building' } as SpecRecord)
    writeSpecRecord(home, { ...newIntent(2, now), mode: 'live', state: 'building' } as SpecRecord)
    writeSpecChain(home, { id: 'K1', name: 'Two', specs: [1, 2], state: 'draft', createdAt: now, updatedAt: now } as SpecChain)

    expect(source().usage()).toEqual({ projects: [{ projectId: 'p1', specs: 2, chains: 1, rails: 1 }], missions: 0 })
    // One that another computer has says nothing of what was done here.
    desktopDb.prepare("INSERT INTO agent_conversations (id, home_computer) VALUES ('here', NULL), ('there', 'another-computer')").run()
    expect(source().install()).toEqual({ projects: 0, missions: 1 })
  })

  it('an unreadable store counts as nothing', () => {
    fs.mkdirSync(path.dirname(ticketsPath), { recursive: true })
    fs.writeFileSync(ticketsPath, '{not json')
    expect(source().usage().projects[0]).toMatchObject({ specs: 0 })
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
    expect(first.body).toMatchObject({ level: 'auto', baseline: 'new', effective: 'guided', concepts: { board: false, rails: false } })
    expect(getDesktopSetting(desktopDb, DISCLOSURE_KEYS.baseline)).toBe('new')

    const bad = await request(app).patch('/api/interface').send({ level: 'everything' })
    expect(bad.status).toBe(400)
    expect(bad.body).toMatchObject({ error: 'validation_failed', field: 'level' })
    expect(broadcast).not.toHaveBeenCalled()

    const reveal = await request(app).patch('/api/interface').send({ reveal: ['board'], seeHints: ['mission'] })
    expect(reveal.body).toMatchObject({ concepts: { board: true, rails: false }, hintsSeen: ['mission'] })
    expect(broadcast).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'desktop.interface', state: expect.objectContaining({ revealed: ['board'] }) }))

    const full = await request(app).patch('/api/interface?usage=1').send({ level: 'full' })
    expect(full.body).toMatchObject({ level: 'full', effective: 'full', usage: { projects: 1, specs: 0 } })
    expect(getDesktopSetting(desktopDb, DISCLOSURE_KEYS.level)).toBe('full')
  })
})
