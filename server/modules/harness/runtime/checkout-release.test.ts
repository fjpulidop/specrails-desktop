import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { acceptCriteria, applyReaderPass, discardSpec, saveSpec, startBuilding, stopBuilding } from '../../specs/domain/spec-record'
import { changeSpec } from '../../specs/runtime/spec-records'
import type { BuildEnv } from './build-service'
import { createChain } from './chain-service'
import { CHECKOUT_GRACE_MS, releaseFinishedCheckouts, releasableSpecs, type CheckoutReleasePorts } from './checkout-release'
import { presentIntent } from './intent-service'
import { readSpecWorkspace, writeSpecWorkspace } from './spec-workspace'
import { allAccepted } from '../../accepted-commands/__fixtures__/all-accepted'
import { PERSON } from '../../specs/domain/spec-history'
import { deletedForGood, purgeTrashedTicket, softDeleteTicket } from '../../specs/runtime/ticket-trash'

let root: string, env: BuildEnv
const DAY = CHECKOUT_GRACE_MS

function spec(title: string): number {
  const id = presentIntent(PERSON, env, {}, { title, problem: 'P', outcome: 'O', criteria: [{ text: 'C' }] }, 'person').record.id
  changeSpec(PERSON, env, id, (record, at) => saveSpec(applyReaderPass(acceptCriteria(record, undefined, at), [], text => text, at), at))
  return id
}
const discard = (id: number): void => { changeSpec(PERSON, env, id, (record, at) => discardSpec(record, at)) }
const build = (id: number): void => { changeSpec(PERSON, env, id, (record, at) => startBuilding(record, 'alone', at)) }
function checkout(id: number, where = `wt-${id}`): string {
  const at = path.join(root, where)
  writeSpecWorkspace(env.projectHome, id, { createdAt: new Date().toISOString(), repositories: [{ id: 'app', name: 'App', path: at, baseSha: 'a'.repeat(40), branch: `spec/${id}` }] })
  return at
}
function ports(over: Partial<CheckoutReleasePorts> = {}, after = DAY + 60_000): CheckoutReleasePorts & { log: ReturnType<typeof vi.fn> } {
  return {
    setAside: vi.fn(async (item, label) => `${item.branch}-set-aside-${label}`),
    leftovers: vi.fn(async () => []),
    stopProcesses: vi.fn(async () => undefined),
    remove: vi.fn(async () => undefined),
    now: () => new Date(Date.now() + after),
    deletedForGood: () => () => false,
    log: vi.fn(),
    ...over,
  } as CheckoutReleasePorts & { log: ReturnType<typeof vi.fn> }
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'checkout-release-'))
  fs.mkdirSync(path.join(root, 'project', '.specrails'), { recursive: true })
  env = { projectHome: path.join(root, 'home'), ticketStorePath: path.join(root, 'project', '.specrails', 'local-tickets.json'), projectChecks: () => ({ checks: [], setup: [] }), commands: allAccepted,
    verification: { verify: vi.fn(), baseline: vi.fn(), identify: vi.fn() } } as unknown as BuildEnv
})
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }) })

describe('the checkouts of Specs that are over', () => {
  it('go a day after the Spec ended: what nobody committed is set aside first, the branch stays, and the Spec says so', async () => {
    const id = spec('Export'); const at = checkout(id); discard(id)
    const p = ports()
    expect(await releaseFinishedCheckouts(env.projectHome, p)).toEqual([{ specId: id, paths: [at], setAside: [`spec/${id}-set-aside-spec-${id}`] }])
    expect(p.stopProcesses).toHaveBeenCalledWith(id, [at])
    expect((p.setAside as ReturnType<typeof vi.fn>).mock.invocationCallOrder[0]).toBeLessThan((p.remove as ReturnType<typeof vi.fn>).mock.invocationCallOrder[0]!)
    expect(p.remove).toHaveBeenCalledWith(expect.objectContaining({ path: at, branch: `spec/${id}` }))
    expect(readSpecWorkspace(env.projectHome, id)).toMatchObject({ released: { setAside: [`spec/${id}-set-aside-spec-${id}`] }, repositories: [{ path: at, branch: `spec/${id}` }] })
    // Once gone, it is not tried again.
    expect(await releaseFinishedCheckouts(env.projectHome, p)).toEqual([])
    expect(p.remove).toHaveBeenCalledTimes(1)
  })

  it('stay within the day, while another Spec works in them, and while their chain goes on', async () => {
    const recent = spec('Recent'); checkout(recent); discard(recent)
    expect(releasableSpecs(env.projectHome, new Date(Date.now() + 60_000)).map(item => item.record.id)).toEqual([])
    const shared = spec('Shared'); checkout(shared, 'wt-shared'); discard(shared)
    const working = spec('Working'); checkout(working, 'wt-shared'); build(working)
    const first = spec('First of a chain'), next = spec('Next of a chain')
    createChain(env, { name: 'Milestone', specs: [first, next] })
    checkout(first, 'wt-chain'); discard(first)
    const later = new Date(Date.now() + DAY + 60_000)
    expect(releasableSpecs(env.projectHome, later).map(item => item.record.id)).toEqual([recent])
    // The chain is over once each of its Specs is: its checkout goes then.
    discard(next)
    expect(releasableSpecs(env.projectHome, later).map(item => item.record.id)).toEqual([recent, first])
  })

  it('go when the card was deleted for good, and not while it can still be restored; its chain is not kept by it either', async () => {
    const stopped = spec('Stopped'); checkout(stopped); build(stopped)
    changeSpec(PERSON, env, stopped, (record, at) => stopBuilding(record, { rule: 'person', reason: 'Enough.' }, at))
    const first = spec('First of a chain'), next = spec('Next of a chain')
    createChain(env, { name: 'Milestone', specs: [first, next] })
    checkout(first, 'wt-chain'); discard(first)
    const later = new Date(Date.now() + DAY + 60_000), going = (): number[] => releasableSpecs(env.projectHome, later, DAY, deletedForGood(env.ticketStorePath)).map(item => item.record.id)
    for (const id of [stopped, next]) softDeleteTicket(PERSON, env.ticketStorePath, id)
    expect(going()).toEqual([])
    for (const id of [stopped, next]) purgeTrashedTicket(env.ticketStorePath, id)
    expect(going()).toEqual([stopped, first])
    // The board of a project that cannot be read now says nothing of what was deleted.
    fs.renameSync(env.ticketStorePath, `${env.ticketStorePath}.away`)
    expect(going()).toEqual([])
  })

  it('a checkout shared by Specs of a chain goes once, when all of them have been over long enough, and each is marked', async () => {
    const first = spec('First'), second = spec('Second')
    createChain(env, { name: 'Milestone', specs: [first, second] })
    const at = checkout(first, 'wt-chain'); checkout(second, 'wt-chain'); discard(first); discard(second)
    const p = ports({ setAside: vi.fn(async () => undefined) })
    expect(await releaseFinishedCheckouts(env.projectHome, p)).toEqual([{ specId: first, paths: [at], setAside: [] }, { specId: second, paths: [at], setAside: [] }])
    expect(p.remove).toHaveBeenCalledTimes(1)
    expect(readSpecWorkspace(env.projectHome, second)?.released).toBeDefined()
  })

  it('a checkout that still holds what could not be set aside stays, and is tried again next time; a failure never throws', async () => {
    const id = spec('Export'); checkout(id); discard(id)
    const held = ports({ leftovers: vi.fn(async () => ['notes.txt']) })
    expect(await releaseFinishedCheckouts(env.projectHome, held)).toEqual([])
    expect(held.remove).not.toHaveBeenCalled()
    expect(held.log.mock.calls[0]![0]).toContain('notes.txt')
    expect(readSpecWorkspace(env.projectHome, id)?.released).toBeUndefined()
    const broken = ports({ remove: vi.fn(async () => { throw new Error('busy') }) })
    expect(await releaseFinishedCheckouts(env.projectHome, broken)).toEqual([])
    expect(broken.log.mock.calls[0]![0]).toContain('busy')
    expect(await releaseFinishedCheckouts(env.projectHome, ports())).toHaveLength(1)
  })
})
