import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEquipment } from './cloud-profiles-equipment'
import { initDb, updateProjectSettings, type DbInstance } from './db'
import { projectHomeDir } from './install-config-path'
import { writeSpecChain } from './modules/specs/runtime/spec-record-store'
import { refreshProjectEnv } from './project-env'
import type { DetectionSnapshot } from './provider-detection'
import type { SetupPrerequisitesStatus } from './setup-prerequisites'

vi.mock('./path-resolver', async original => ({ ...await original<typeof import('./path-resolver')>(), readEnvFromLoginShell: vi.fn(async (names: string[]) => ({ status: 'ok', values: Object.fromEntries(names.filter(name => name === 'FROM_SHELL').map(name => [name, 'secret-of-the-shell'])), shell: '/bin/zsh', exitCode: 0 })) }))

let home: string, db: DbInstance
beforeEach(() => { home = fs.mkdtempSync(path.join(os.tmpdir(), 'cloud-equipment-')); vi.stubEnv('SPECRAILS_REGISTRY_HOME', home); db = initDb(':memory:') })
afterEach(() => { vi.unstubAllEnvs(); db.close(); fs.rmSync(home, { recursive: true, force: true }) })
const registry = { getContext: (id: string) => id === 'shop' ? { db, project: { id, slug: 'shop', provider: 'claude', providers: ['claude', 'gemini'] } } : undefined } as unknown as Parameters<typeof createEquipment>[0]

const fine = { installed: true, executable: true, meetsMinimum: true }
const tool = (key: string, seen: object = {}, required = false) => ({ key, kind: 'tool', label: key.toUpperCase(), required, ...fine, ...seen })
const prerequisites = (...items: object[]) => vi.fn(async () => ({ prerequisites: items } as unknown as SetupPrerequisitesStatus))
const provider = (id: string, seen: object = {}) => [id, { id, displayName: id.toUpperCase(), ...fine, authState: 'authenticated', ...seen }]
const detection = (...items: Array<ReturnType<typeof provider>>) => vi.fn(async () => ({ providers: Object.fromEntries(items), detected: [], at: 0 } as unknown as DetectionSnapshot))

describe('what this computer has', () => {
  it('programs: the ones that are needed and the one that delivers, with what is wrong with each', async () => {
    const seen = prerequisites(tool('node', { meetsMinimum: false }, true), tool('git', { installed: false, meetsMinimum: false, installUrl: 'https://git-scm.com/downloads' }, true), tool('npx', { installed: false }), tool('gh', { authenticated: false, installUrl: 'https://cli.github.com' }), { ...tool('claude', { installed: false }), kind: 'provider' })
    expect(await createEquipment(registry, seen).tools(true)).toEqual([{ id: 'node', name: 'NODE', why: 'too_old' }, { id: 'git', name: 'GIT', why: 'not_installed', url: 'https://git-scm.com/downloads' }, { id: 'gh', name: 'GH', why: 'signed_out' }])
    expect(seen).toHaveBeenCalledWith({ refresh: true })
    expect(await createEquipment(registry, prerequisites(tool('git', {}, true), tool('gh', { authenticated: true }))).tools(false)).toEqual([])
  })
  it('agents: only the ones its projects are set to use, in the project, in its sub-agents and in its chains', async () => {
    const seen = detection(provider('claude', { authState: 'unauthenticated' }), provider('codex', { installed: false, executable: false }), provider('gemini', { installed: false }), provider('kimi', { meetsMinimum: false }), provider('off', { installed: false, vetoed: true }))
    const equipment = createEquipment(registry, prerequisites(), seen)
    expect(await equipment.providers(['shop', 'gone'], false)).toEqual([{ id: 'claude', name: 'CLAUDE', why: 'signed_out' }])
    updateProjectSettings(db, { subagentRuntime: { provider: 'codex', model: 'any', effort: null } })
    const chain = (id: string, state: 'draft' | 'done', engine: string) => writeSpecChain(projectHomeDir('shop'), { id, name: id, specs: [1], state, engine: { provider: engine }, createdAt: '2026-12-22T10:00:00.000Z', updatedAt: '2026-12-22T10:00:00.000Z' })
    chain('K1', 'draft', 'kimi'); chain('K2', 'done', 'gemini'); chain('K3', 'draft', 'off'); chain('K4', 'draft', 'from-the-future')
    expect(await equipment.providers(['shop'], true)).toEqual([{ id: 'claude', name: 'CLAUDE', why: 'signed_out' }, { id: 'codex', name: 'CODEX', why: 'not_installed' }, { id: 'kimi', name: 'KIMI', why: 'too_old' }])
    expect(seen).toHaveBeenLastCalledWith({ refresh: true })
    seen.mockClear()
    expect(await equipment.providers([], true)).toEqual([])
    expect(seen).not.toHaveBeenCalled()
  })
  it('variables: their names and never their values', async () => {
    vi.stubEnv('FROM_APP', 'secret-of-the-app')
    updateProjectSettings(db, { worktreeEnvPassthrough: ['FROM_APP', 'FROM_SHELL', 'NOWHERE'] })
    const answer = await createEquipment(registry).variables('shop', ['CHECK_TOKEN', 'FROM_SHELL', 'FROM_APP'], false)
    expect(answer).toEqual({ names: ['NOWHERE'], ofChecks: ['CHECK_TOKEN'], sure: true })
    expect(JSON.stringify(answer)).not.toContain('secret')
    expect(await createEquipment(registry).variables('gone', ['CHECK_TOKEN'], false)).toEqual({ names: [], ofChecks: ['CHECK_TOKEN'], sure: false })
  })
  it('says when the variables could not be looked for', async () => {
    const { readEnvFromLoginShell } = await import('./path-resolver')
    vi.mocked(readEnvFromLoginShell).mockResolvedValueOnce({ status: 'timeout', values: {}, shell: '/bin/zsh', exitCode: null } as never)
    updateProjectSettings(db, { worktreeEnvPassthrough: ['NOWHERE'] })
    await refreshProjectEnv(db)
    expect(await createEquipment(registry).variables('shop', [], false)).toEqual({ names: [], ofChecks: [], sure: false })
    expect(await createEquipment(registry).variables('shop', [], true)).toEqual({ names: ['NOWHERE'], ofChecks: [], sure: true })
  })
})
