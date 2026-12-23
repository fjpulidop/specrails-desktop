import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { initDb, type DbInstance } from '../../../db'
import { agentRuntimeConfigPath, loadProjectChecks, saveProjectChecks, type ProjectChecks } from '../../agent-runtime/runtime/agent-runtime-settings'
import { newIntent, type SpecRecord } from '../../specs/domain/spec-record'
import { writeSpecRecord } from '../../specs/runtime/spec-record-store'
import { commandHash } from '../domain/command-hash'
import { createProjectCommands, type ProjectCommands } from './project-commands'

const AT = '2026-12-23T10:00:00.000Z', realHome = process.env.SPECRAILS_REGISTRY_HOME
let root: string, db: DbInstance, project: { slug: string; path: string }, projectHome: string, commands: ProjectCommands
type Check = ProjectChecks['verification'][number]
const check = (...args: string[]): Check => ({ key: args.at(-1)!, repositoryId: 'shop', command: 'npm', args })
const list = (...checks: Check[]): ProjectChecks => ({ verification: checks })
/** The same computer after closing Specrails. */
const again = (): ProjectCommands => createProjectCommands({ db, project: () => project, projectHome })
const running = (): string[] => loadProjectChecks(project).verification.map(item => item.args.at(-1)!)
const seen = (): string[] => commands.published().verification.map(item => item.args.at(-1)!)

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'commands-'))); process.env.SPECRAILS_REGISTRY_HOME = root
  project = { slug: 'shop', path: path.join(root, 'shop') }; projectHome = path.join(root, '.specrails', 'projects', 'shop')
  fs.mkdirSync(project.path, { recursive: true }); fs.mkdirSync(projectHome, { recursive: true })
  db = initDb(':memory:'); commands = again()
})
afterEach(() => { db.close(); if (realHome === undefined) delete process.env.SPECRAILS_REGISTRY_HOME; else process.env.SPECRAILS_REGISTRY_HOME = realHome; fs.rmSync(root, { recursive: true, force: true }) })

const withProof = (id: number, ...args: string[]): SpecRecord => ({ ...newIntent(id, AT, { title: 'Export' }), state: 'saved', criteria: [{ id: 'C1', text: 'It exports', kind: 'checkable', accepted: true, proposedBy: 'agent' }], proofs: [{ criterionId: 'C1', kind: 'test', command: { repositoryId: 'shop', command: 'npm', args }, registeredAt: AT }] })

describe('the first time', () => {
  it('accepts all that is here, once: what comes later is asked for', () => {
    saveProjectChecks(project, { ...list(check('test')), setup: [{ repositoryId: 'shop', command: 'npm', args: ['ci'] }] }); writeSpecRecord(projectHome, withProof(1, 'run', 'e2e'))
    commands.ready()
    expect([['test'], ['ci'], ['run', 'e2e']].map(args => commands.isAccepted({ command: 'npm', args }))).toEqual([true, true, true])
    writeSpecRecord(projectHome, withProof(2, 'run', 'other'))
    expect([commands.isAccepted({ command: 'npm', args: ['run', 'other'] }), again().isAccepted({ command: 'npm', args: ['run', 'other'] })]).toEqual([false, false])
  })

  it('is asked for by itself, whatever is asked first', () => {
    saveProjectChecks(project, list(check('test')))
    expect(commands.offer(list(check('lint')), { computer: 'Studio' })).toBe(true)
    expect(commands.isAccepted(check('test'))).toBe(true)
  })

  it('accepts nothing in a project that has nothing, or whose checks nobody can read', () => {
    fs.mkdirSync(path.dirname(agentRuntimeConfigPath(project)), { recursive: true }); fs.writeFileSync(agentRuntimeConfigPath(project), '{"verification": [')
    expect(commands.isAccepted(check('test'))).toBe(false)
    // What arrives then does not take the place of what could not be read.
    expect(() => commands.offer(list(check('lint')), { computer: 'Studio' })).toThrow()
    expect(commands.isAccepted(check('lint'))).toBe(false)
  })
})

describe('checks written on another computer', () => {
  beforeEach(() => { saveProjectChecks(project, list(check('test'))); commands.ready() })

  it('wait, with who wrote them, while the last accepted ones go on being used', () => {
    expect(commands.offer(list(check('test'), check('lint')), { computer: 'Studio' })).toBe(true)
    expect([running(), seen()]).toEqual([['test'], ['test', 'lint']])
    expect(commands.waiting()).toMatchObject({ from: { computer: 'Studio' } })
    expect(commands.waitingChecks()).toEqual([{ list: 'verification', hash: commandHash(check('lint')), check: check('lint') }])
    // The same ones again are no news, and closing Specrails accepts nothing.
    expect(commands.offer(list(check('test'), check('lint')), { computer: 'Studio' })).toBe(false)
    expect([again().waiting()?.id, running()]).toEqual([commands.waiting()!.id, ['test']])
  })

  it('are used at once when there is nothing in them to accept: fewer, in another order, or called something else', () => {
    commands.change(() => list(check('test'), check('lint')), checks => checks.verification)
    expect(commands.offer(list({ ...check('lint'), label: 'Style' }, check('test')), { computer: 'Studio' })).toBe(true)
    expect([running(), commands.waiting()]).toEqual([['lint', 'test'], undefined])
  })

  it('are used once the person accepts the list they were shown, and not another one that came meanwhile', () => {
    commands.offer(list(check('lint')), { computer: 'Studio' }); const shown = commands.waiting()!.id
    commands.offer(list(check('evil')), { computer: 'Studio' })
    expect([commands.acceptWaiting(shown), running()]).toEqual([false, ['test']])
    expect([commands.acceptWaiting(commands.waiting()!.id), running(), commands.waiting()]).toEqual([true, ['evil'], undefined])
    // One that was accepted is not asked for again; the one that was not still is.
    expect([commands.isAccepted(check('evil')), commands.isAccepted(check('lint'))]).toEqual([true, false])
  })

  it('are used as soon as each of them is accepted, one way or another', () => {
    commands.offer(list(check('lint'), check('unit')), { computer: 'Studio' })
    expect([commands.accept([commandHash(check('lint'))]), running()]).toEqual([false, ['test']])
    expect([commands.accept([commandHash(check('unit'))]), running(), commands.waiting()]).toEqual([true, ['lint', 'unit'], undefined])
  })

  it('are accepted by the hash they had when they came, whatever their folders are called here', () => {
    const here = { ...check('test'), command: '/Users/bea/bin/run' }, shared = commandHash({ ...here, command: '~/bin/run' })
    commands.offer(list(here), { computer: 'Studio' }, { [commandHash(here)]: shared })
    expect(commands.waitingChecks()).toMatchObject([{ hash: shared }])
    expect([commands.accept([shared]), loadProjectChecks(project).verification[0]!.command]).toEqual([true, '/Users/bea/bin/run'])
  })

  it('do not wait any more when the app was closed with them already in use', () => {
    commands.offer(list(check('lint')), { computer: 'Studio' }); const { checks } = commands.waiting()!
    // What was accepted is in the file, and the database did not get to know.
    saveProjectChecks(project, checks)
    expect([again().waiting(), running(), db.prepare("SELECT 1 FROM queue_state WHERE key = 'commands.waiting_checks'").get()]).toEqual([undefined, ['lint'], undefined])
  })

  it('stop waiting when the ones in use come back', () => {
    commands.offer(list(check('lint')), { computer: 'Studio' })
    expect([commands.offer(list(check('test')), { computer: 'Studio' }), commands.waiting(), running()]).toEqual([true, undefined, ['test']])
  })
})

describe('what is written on this computer', () => {
  beforeEach(() => { saveProjectChecks(project, list(check('test'))); commands.ready() })

  it('is accepted with it', () => {
    commands.change(() => list(check('lint')), checks => checks.verification)
    expect([running(), commands.isAccepted(check('lint')), commands.waiting()]).toEqual([['lint'], true, undefined])
  })

  it('does not accept what waits beside it', () => {
    commands.offer({ ...list(check('evil')), setup: [{ repositoryId: 'shop', command: 'npm', args: ['ci'] }] }, { computer: 'Studio' })
    commands.change(checks => ({ ...checks, setup: [{ repositoryId: 'shop', command: 'make', args: ['deps'] }] }), checks => checks.setup ?? [])
    expect([running(), loadProjectChecks(project).setup?.map(item => item.command)]).toEqual([['test'], ['make']])
    expect([seen(), commands.published().setup?.map(item => item.command), commands.waitingChecks().map(item => item.check.args)]).toEqual([['evil'], ['make'], [['evil']]])
  })

  it('in the file itself, by hand, is in use and accepted', () => {
    saveProjectChecks(project, list(check('by-hand')))
    expect(commands.offer(list(check('by-hand'), check('test')), { computer: 'Studio' })).toBe(true)
    expect(running()).toEqual(['by-hand', 'test'])
  })
})

describe('what a phone writes', () => {
  beforeEach(() => { saveProjectChecks(project, list({ ...check('test'), env: { DATABASE: 'here' } })); commands.ready() })

  it('waits as what another computer writes does, also when only the value of a variable changes', () => {
    const changed = list({ ...check('test'), env: { DATABASE: 'another' } })
    expect(commands.offer(changed, { phone: true })).toBe(true)
    expect(commands.waiting()).toMatchObject({ from: { phone: true } })
    // Accepting something else does not take it along: its name and its arguments are those of one that is accepted.
    commands.accept([commandHash(check('other'))])
    expect(loadProjectChecks(project).verification[0]!.env).toEqual({ DATABASE: 'here' })
    commands.acceptWaiting(commands.waiting()!.id)
    expect(loadProjectChecks(project).verification[0]!.env).toEqual({ DATABASE: 'another' })
  })
})
