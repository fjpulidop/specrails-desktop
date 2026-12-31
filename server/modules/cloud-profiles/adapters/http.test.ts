import { once } from 'node:events'
import type { ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import express from 'express'
import request from 'supertest'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CloudView, Json, JsonObject, OpeningPlan } from '../domain/contract'
import * as atlas from '../__fixtures__/atlas'
import { ALL_FEATURES, startFakeCloud, type FakeCloud } from '../__fixtures__/fake-cloud'
import { phone } from '../__fixtures__/phones'
import { letIn, testComputer, type TestComputer } from '../__fixtures__/computers'
import { callerMark } from '../../../caller'
import { OwnershipError } from '../../specs/domain/spec-ownership'
import { CloudError } from '../runtime/service'
import { cloudCallback, registerCloudRoutes } from './http'

let server: FakeCloud
beforeEach(() => { server = startFakeCloud(); vi.spyOn(console, 'warn').mockImplementation(() => undefined); vi.spyOn(console, 'error').mockImplementation(() => undefined) })

/** A computer reached only through its routes, as the window and MCP do. */
function app(name: string): { computer: TestComputer; web: express.Express; call(method: 'get' | 'post' | 'put' | 'patch' | 'delete', path: string, body?: object): Promise<{ status: number; body: Record<string, unknown> & { cloud: CloudView } }>; signIn(): Promise<string> } {
  const computer = testComputer(name, server), web = express(), router = express.Router()
  web.use(express.json())
  registerCloudRoutes(router, () => computer.cloud)
  web.get('/api/cloud/callback', cloudCallback(() => computer.cloud, () => 'es'))
  web.use('/api', router)
  const call: ReturnType<typeof app>['call'] = async (method, path, body) => { const { status, body: answer } = await request(web)[method](`/api/cloud${path}`).send(body); return { status, body: answer } }
  return {
    computer, web, call,
    async signIn() {
      const { body } = await call('post', '/sign-in')
      const back = server.signIn(String(body.url))
      return (await request(web).get('/api/cloud/callback').query(back)).text
    },
  }
}
const spec = (id: number): Json => ({ uid: '', card: { id, title: `Spec ${id}`, created_at: `2026-12-01T10:00:00.${String(id).padStart(3, '0')}Z`, priority: null, status: 'draft' } })

describe('/api/cloud', () => {
  it('says that it is switched off, and offers nothing', async () => {
    const web = express(), router = express.Router()
    registerCloudRoutes(router, () => null)
    web.use('/api', router)
    expect((await request(web).get('/api/cloud')).body.cloud).toMatchObject({ enabled: false, session: 'out', profiles: [] })
    expect(await request(web).post('/api/cloud/sync')).toMatchObject({ status: 404, body: { error: 'disabled' } })
  })
  it('opens a whole profile without anybody waiting, and says what is missing', async () => {
    const mac = app('Mac'), pc = app('PC')
    await mac.signIn()
    const { body: { id: profile } } = await mac.call('post', '/profiles', { name: 'Work' })
    for (const [name, remote] of [['shop', undefined], ['notes', 'git.example.com/team/notes']] as const) { mac.computer.addProject(name, remote).set('spec/1', spec(1)); await mac.call('post', '/projects', { projectId: name, profileId: profile }) }
    await pc.signIn(); await letIn(mac.computer, pc.computer); await pc.call('post', '/sync')
    const at = `/profiles/${String(profile)}`, hows = (plan: unknown) => Object.fromEntries((plan as OpeningPlan).items.map(({ name, how }) => [name, how]))
    expect(await pc.call('post', `${at}/open`, {})).toMatchObject({ status: 400, body: { error: 'bad_request' } })
    expect(await pc.call('post', `${at}/open`, { folder: 'code' })).toMatchObject({ status: 409, body: { error: 'folder', detail: 'Choose a folder by its whole path.' } })
    expect(await pc.call('post', '/profiles/gone/open', { folder: '/PC/code' })).toMatchObject({ status: 404, body: { error: 'not_found' } })
    const planned = await pc.call('post', `${at}/open/plan`, { folder: '/PC/code' })
    expect([hows(planned.body.plan), planned.body.cloud.opening]).toEqual([{ shop: 'clone', notes: 'manual' }, null])
    expect(await pc.call('post', `${at}/open`, { folder: '/PC/code' })).toMatchObject({ status: 200, body: { cloud: { opening: { profileId: profile, folder: '/PC/code', running: true } } } })
    await vi.waitFor(async () => expect((await pc.call('get', '')).body.cloud.opening!.running).toBe(false))
    pc.computer.projects.get('PC-shop')!.withoutValue = ['STRIPE_KEY']
    expect((await pc.call('get', `${at}/missing?again=1`)).body.missing).toEqual({ tools: [], providers: [], projects: [{ projectId: 'PC-shop', name: 'PC-shop', variables: ['STRIPE_KEY'], ofChecks: ['STRIPE_KEY'], repositories: [] }] })
    expect((await pc.call('post', `${at}/open/close`)).body.cloud.opening).toBeNull()
  })
  it('takes two computers from signing in to working on the same project', async () => {
    const mac = app('Mac'), pc = app('PC')
    mac.computer.addProject('atlas').set('spec/1', spec(1))
    expect(await mac.signIn()).toContain('Has entrado')
    const { body: { id: profile } } = await mac.call('post', '/profiles', { name: ' Personal ' })
    const shared = await mac.call('post', '/projects', { projectId: 'atlas', profileId: profile })
    expect(shared).toMatchObject({ status: 200, body: { cloud: { profiles: [{ name: 'Personal' }], projects: [{ projectId: 'atlas' }] } } })
    expect(await pc.signIn()).toContain('Casi está')
    await mac.call('post', '/sync')
    const [newcomer] = (await mac.call('get', '')).body.cloud.computers.filter(computer => computer.state === 'pending')
    const [approver] = (await pc.call('get', '')).body.cloud.approvers
    expect(newcomer!.letters).toBe(approver!.letters)
    // Read aloud and typed: the case and the dashes do not matter, the letters do.
    expect(await pc.call('post', `/approvers/${approver!.id}/confirm`, { letters: 'AAAA-BBBB-CCCC-DDDD' })).toMatchObject({ status: 409, body: { error: 'letters_differ' } })
    expect((await pc.call('post', `/approvers/${approver!.id}/confirm`, { letters: newcomer!.letters!.toLowerCase().replaceAll('-', ' ') })).status).toBe(200)
    expect((await mac.call('post', `/computers/${newcomer!.id}/approve`, { letters: approver!.letters })).status).toBe(200)
    expect((await pc.call('post', '/sync')).body.cloud).toMatchObject({ session: 'in', projects: [{ name: 'atlas', projectId: null }] })
    const opened = await pc.call('post', `/projects/${shared.body.id}/open`, { destination: '/PC/atlas' })
    expect(opened).toMatchObject({ status: 200, body: { projectId: 'PC-atlas' } })
    expect(pc.computer.projects.get('PC-atlas')!.documents.get('spec/1')).toMatchObject({ card: { title: 'Spec 1' } })
    // A conflict, an owner, and the way out of the cloud.
    mac.computer.projects.get('atlas')!.edit(1, document => { document.card.priority = 'high' }); pc.computer.projects.get('PC-atlas')!.edit(1, document => { document.card.priority = 'low' })
    await mac.call('post', '/sync')
    const { body: { cloud: { conflicts: [conflict] } } } = await pc.call('post', '/sync')
    expect(await pc.call('post', `/conflicts/${conflict!.id}`, { keep: 'both' })).toMatchObject({ status: 400, body: { error: 'bad_request' } })
    expect((await pc.call('post', `/conflicts/${conflict!.id}`, { keep: 'other' })).body.cloud.conflicts).toEqual([])
    expect(await pc.call('post', '/takeover', { projectId: 'PC-atlas', item: { spec: 'one' } })).toMatchObject({ status: 400 })
    // Nobody has it, so it can go on here; one that does not exist cannot.
    expect((await pc.call('post', '/takeover', { projectId: 'PC-atlas', item: { spec: 1 } })).status).toBe(200)
    expect(await pc.call('post', '/takeover', { projectId: 'PC-atlas', item: { spec: 2 } })).toMatchObject({ status: 404, body: { error: 'not_found' } })
    expect((await pc.call('put', '/active', { active: profile })).body.cloud.active).toBe(profile)
    expect((await pc.call('put', '/active', { active: 'another' })).status).toBe(404)
    expect((await pc.call('post', `/projects/${shared.body.id}/leave`)).body.cloud.projects).toMatchObject([{ projectId: null }])
    expect((await mac.call('delete', `/projects/${shared.body.id}`)).body.cloud.projects).toEqual([])
    expect((await mac.call('patch', `/profiles/${profile}`, { name: 'Work' })).body.cloud.profiles).toMatchObject([{ name: 'Work' }])
    expect((await mac.call('delete', `/profiles/${profile}`)).body.cloud.profiles).toEqual([])
    expect((await mac.call('delete', `/computers/${newcomer!.id}`)).body.cloud.computers).toHaveLength(1)
  })
  it('gives the recovery code until it is kept, and lets a computer in with it', async () => {
    const mac = app('Mac'), pc = app('PC')
    await mac.signIn()
    await mac.call('post', '/profiles', { name: 'Personal' })
    const { body } = await mac.call('post', '/recovery')
    expect(body).toMatchObject({ code: expect.stringMatching(/^([0-9A-Z]{4}-){7}[0-9A-Z]{4}$/), cloud: { recovery: { exists: false } } })
    expect(JSON.stringify(body.cloud)).not.toContain(body.code)
    // Whoever asked was gone before the answer.
    expect((await mac.call('post', '/recovery')).body.code).toBe(body.code)
    expect(await mac.call('post', '/recovery/kept')).toMatchObject({ status: 400, body: { error: 'bad_request' } })
    expect((await mac.call('post', '/recovery/kept', { code: body.code })).body).toEqual({ cloud: expect.objectContaining({ recovery: { exists: true } }) })
    await pc.signIn()
    expect(await pc.call('post', '/recovery/use', { code: 'AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA' })).toMatchObject({ status: 409, body: { error: 'wrong_recovery_code' } })
    expect((await pc.call('post', '/recovery/use', { code: body.code })).body.cloud).toMatchObject({ session: 'in', profiles: [{ name: 'Personal' }] })
  })
  it('says that a good recovery code is damaged on the server, and that a computer that is out is out', async () => {
    const mac = app('Mac'), pc = app('PC')
    await mac.signIn(); await mac.call('post', '/profiles', { name: 'Personal' })
    const { body: { code } } = await mac.call('post', '/recovery')
    await pc.signIn()
    const [recovery] = server.data.recovery.values()
    recovery!.sealedKey = Buffer.alloc(80).toString('base64')
    expect(await pc.call('post', '/recovery/use', { code })).toMatchObject({ status: 409, body: { error: 'recovery_damaged' } })
    const [approver] = (await pc.call('get', '')).body.cloud.approvers, id = pc.computer.identity.read()!.device.id
    await mac.call('post', '/sync'); await mac.call('delete', `/computers/${id}`); await pc.call('post', '/sync')
    // Not that the letters differ: that is for when somebody may be in the middle.
    for (const [path, body] of [[`/approvers/${approver!.id}/confirm`, { letters: approver!.letters }], ['/recovery/use', { code }], ['/active', { active: 'x' }], ['/profiles', { name: 'Work' }]] as const)
      expect(await pc.call(path === '/active' ? 'put' : 'post', path, body), path).toMatchObject({ status: 409, body: { error: 'signed_out' } })
  })
  it('changes the keys and takes the ways out of a profile that waits, only for the person at this computer', async () => {
    server = startFakeCloud({ features: [...ALL_FEATURES] })
    const mac = app('Mac'), pc = app('PC')
    await mac.signIn()
    const { body: { id: profile } } = await mac.call('post', '/profiles', { name: 'Personal' })
    await pc.signIn(); await letIn(mac.computer, pc.computer); await pc.call('post', '/sync')
    const at = `/profiles/${String(profile)}`, keys = () => server.data.profiles.get(String(profile))!.keyVersion, mobile = await phone(server)
    await mac.call('post', '/sync')
    const waiting = (await mac.call('get', '')).body.cloud.computers.find(({ id }) => id === mobile.id)!
    // Neither from a phone, nor for an order of another computer, an agent or the app by itself.
    for (const caller of [{ kind: 'phone', device: 'd' }, { kind: 'order', device: 'd' }, { kind: 'agent', mission: null }, { kind: 'app' }] as const) for (const path of ['/keys', `${at}/keys`, `${at}/go-on`, `${at}/write-over`, `/computers/${mobile.id}/approve`, `/computers/${pc.computer.identity.read()!.device.id}/compare`])
      expect((await request(mac.web).post(`/api/cloud${path}`).set(callerMark(caller)).send({ letters: waiting.letters })), `${caller.kind} ${path}`).toMatchObject({ status: 403, body: { error: 'person-only' } })
    expect([keys(), server.data.devices.get(mobile.id)!.state]).toEqual([1, 'pending'])

    expect((await mac.call('get', '')).body.cloud.keys).toEqual({ kept: [], without: [], stops: [] })
    expect((await mac.call('post', '/keys')).status).toBe(200)
    expect((await mac.call('post', `${at}/keys`)).status).toBe(200)
    expect(keys()).toBe(3)
    expect((await request(mac.web).post(`/api/cloud/computers/${mobile.id}/approve`).set(callerMark({ kind: 'mcp' })).send({ letters: waiting.letters })).body.cloud.computers).toContainEqual(expect.objectContaining({ id: mobile.id, phone: true, state: 'approved' }))
    expect(await mac.call('post', `${at}/go-on`)).toMatchObject({ status: 200, body: { cloud: { profiles: [{ sync: { state: 'synced' } }] } } })
    expect((await mac.call('post', `${at}/write-over`)).status).toBe(200)
    for (const path of ['keys', 'go-on', 'write-over']) expect(await mac.call('post', `/profiles/gone/${path}`)).toMatchObject({ status: 404, body: { error: 'not_found' } })
    expect((await mac.call('delete', `/computers/${mobile.id}`)).status).toBe(200)
    expect(keys()).toBe(4)
  })
  it('switches the notices to a phone and tries them, only for the person at this computer, and says why when it cannot', async () => {
    server = startFakeCloud({ features: [...ALL_FEATURES] })
    const mac = app('Mac'), pc = app('PC'), idOf = ({ computer }: ReturnType<typeof app>): string => computer.identity.read()!.device.id
    await mac.signIn(); await mac.call('post', '/profiles', { name: 'Personal' })
    await pc.signIn(); await letIn(mac.computer, pc.computer)
    const mobile = await phone(server), other = await phone(server, 'Other')
    const later = async (): Promise<void> => { server.pass(61_000); mac.computer.clock += 61_000; await mac.call('post', '/sync') }
    const row = async () => (await mac.call('get', '')).body.cloud.computers.find(({ id }) => id === mobile.id)!
    await mobile.letters(idOf(mac)); await later()
    expect((await row()).notices).toBeUndefined()
    await mac.call('post', `/computers/${mobile.id}/approve`, { letters: (await row()).letters })
    const at = `/computers/${mobile.id}/notices`
    expect((await row()).notices).toEqual({ on: false, sends: true })
    expect(await mac.call('post', `${at}/test`)).toMatchObject({ status: 409, body: { error: 'notices_off' } })
    await mobile.leave([idOf(mac)]); await later()
    expect((await row()).notices).toEqual({ on: true, sends: true })
    expect(await mac.call('post', `${at}/test`)).toMatchObject({ status: 200, body: { how: 'taken', cloud: { computers: expect.arrayContaining([expect.objectContaining({ id: mobile.id, notices: { on: true, sends: true, last: { at: expect.any(String), how: 'taken', test: true } } })]) } } })
    // The person's own MCP client may ask for one too, and not for one after another.
    const tries = () => request(mac.web).post(`/api/cloud${at}/test`).set(callerMark({ kind: 'mcp' }))
    expect(await tries()).toMatchObject({ status: 429, body: { error: 'slow_down' } })
    mac.computer.clock += 10_000
    expect((await tries()).body.how).toBe('taken')
    expect(mac.computer.pushed).toHaveLength(2)

    // Neither from a phone, nor for an order of another computer, an agent or the app by itself.
    for (const caller of [{ kind: 'phone', device: 'd' }, { kind: 'order', device: 'd' }, { kind: 'agent', mission: null }, { kind: 'app' }] as const) for (const [method, path] of [['put', at], ['post', `${at}/test`]] as const)
      expect((await request(mac.web)[method](`/api/cloud${path}`).set(callerMark(caller)).send({ send: false })), `${caller.kind} ${path}`).toMatchObject({ status: 403, body: { error: 'person-only' } })
    expect([(await row()).notices!.sends, mac.computer.pushed.length]).toEqual([true, 2])

    for (const send of [undefined, 'yes', 1]) expect(await mac.call('put', at, { send })).toMatchObject({ status: 400, body: { error: 'bad_request' } })
    expect((await mac.call('put', at, { send: false })).body.cloud.computers).toContainEqual(expect.objectContaining({ id: mobile.id, notices: expect.objectContaining({ on: true, sends: false }) }))
    expect(await mac.call('post', `${at}/test`)).toMatchObject({ status: 409, body: { error: 'notices_off' } })
    // Another computer is no phone, one that is not there is not, and one that nobody compared here is told nothing.
    for (const id of [idOf(pc), 'gone']) expect([(await mac.call('put', `/computers/${id}/notices`, { send: true })).status, (await mac.call('post', `/computers/${id}/notices/test`)).body.error], id).toEqual([404, 'not_found'])
    await later()
    expect([(await mac.call('put', `/computers/${other.id}/notices`, { send: true })).body.error, (await mac.call('post', `/computers/${other.id}/notices/test`)).body.error]).toEqual(['not_compared', 'not_compared'])
  })
  it('says that this cloud does not change keys', async () => {
    const mac = app('Mac')
    await mac.signIn(); await mac.call('post', '/profiles', { name: 'Personal' })
    expect((await mac.call('get', '')).body.cloud.keys).toBeUndefined()
    expect(await mac.call('post', '/keys')).toMatchObject({ status: 409, body: { error: 'keys_unsupported' } })
  })
  it('explains what cannot be done in a word, and never with the 401 of this app', async () => {
    const mac = app('Mac')
    expect(await mac.call('post', '/profiles', { name: 'Personal' })).toMatchObject({ status: 409, body: { error: 'signed_out' } })
    await mac.signIn()
    expect(await mac.call('post', '/profiles', { name: '  ' })).toMatchObject({ status: 400, body: { error: 'bad_request' } })
    expect(await mac.call('post', '/projects/none/open', { path: '/x' })).toMatchObject({ status: 404, body: { error: 'not_found' } })
    server.offline = true
    expect(await mac.call('post', '/profiles', { name: 'Personal' })).toMatchObject({ status: 503, body: { error: 'offline' } })
  })
  it('keeps for its log what nobody foresaw, and says what the server could not do', async () => {
    const mac = app('Mac'), pc = app('PC')
    mac.computer.addProject('atlas').set('spec/1', spec(1))
    await mac.signIn()
    const { body: { id: profile } } = await mac.call('post', '/profiles', { name: 'Personal' }), { body: { id: project } } = await mac.call('post', '/projects', { projectId: 'atlas', profileId: profile })
    await pc.signIn(); await letIn(mac.computer, pc.computer)
    vi.spyOn(mac.computer.cloud, 'share').mockRejectedValue(new Error('SQLITE_BUSY at /Users/somebody/private'))
    expect(await mac.call('post', '/projects', { projectId: 'atlas', profileId: profile })).toEqual({ status: 500, body: { error: 'server', detail: '' } })
    await pc.call('post', `/projects/${project}/open`, { destination: '/PC/atlas' })
    server.offline = true
    expect(await pc.call('post', '/takeover', { projectId: 'PC-atlas', item: { spec: 1 } })).toMatchObject({ status: 409, body: { error: 'cloud-offline' } })
  })
  it('goes on with a mission of another computer, and says which one has it when it cannot', async () => {
    const mac = app('Mac'), pc = app('PC'), mission = '11111111-1111-4111-8111-111111111111', goOn = () => pc.call('post', `/missions/${mission}/continue`)
    mac.computer.addProject('atlas').said.add(mission, 'Hello')
    await mac.signIn()
    const { body: { id: profile } } = await mac.call('post', '/profiles', { name: 'Personal' }), { body: { id: project } } = await mac.call('post', '/projects', { projectId: 'atlas', profileId: profile })
    await pc.signIn(); await letIn(mac.computer, pc.computer)
    expect(await goOn()).toMatchObject({ status: 404, body: { error: 'not_found' } })
    await pc.call('post', `/projects/${project}/open`, { destination: '/PC/atlas' }); await pc.call('post', '/sync')
    server.offline = true
    expect(await goOn()).toMatchObject({ status: 503, body: { error: 'offline' } })
    server.offline = false
    vi.spyOn(pc.computer.cloud, 'continueMission').mockRejectedValueOnce(new CloudError('mission-elsewhere', 'Tower has just gone on with this mission.', ['Tower'])).mockRejectedValueOnce(new OwnershipError('built-elsewhere', 'Tower is building it.', ['Tower']))
    // The words and the computer that the window reads.
    expect(await goOn()).toMatchObject({ status: 409, body: { error: 'mission-elsewhere', details: ['Tower'] } })
    expect(await goOn()).toMatchObject({ status: 409, body: { error: 'built-elsewhere', details: ['Tower'] } })
    expect(await goOn()).toMatchObject({ status: 200, body: { cloud: { session: 'in' } } })
    expect(pc.computer.missionNews).toEqual([`taken ${mission}`])
  })
  it('says what would come with a mission before anybody goes on with it, also without a connection', async () => {
    const mac = app('Mac'), pc = app('PC'), mission = '11111111-1111-4111-8111-111111111111', asked = () => pc.call('get', `/missions/${mission}/continue`), onMac = mac.computer.addProject('atlas')
    onMac.said.add(mission, 'Hello')
    onMac.set('spec/1', { ...atlas.spec(1, 'Checkout') as JsonObject, mission })
    expect(await asked()).toMatchObject({ status: 409, body: { error: 'signed_out' } })
    await mac.signIn()
    const { body: { id: profile } } = await mac.call('post', '/profiles', { name: 'Personal' }), { body: { id: project } } = await mac.call('post', '/projects', { projectId: 'atlas', profileId: profile })
    await pc.signIn(); await letIn(mac.computer, pc.computer)
    expect(await asked()).toMatchObject({ status: 404, body: { error: 'not_found' } })
    await pc.call('post', `/projects/${project}/open`, { destination: '/PC/atlas' }); await pc.call('post', '/sync')
    expect(await asked()).toMatchObject({ status: 200, body: { comes: [], cloud: { session: 'in' } } })
    await mac.computer.cloud.ownership('atlas').claim({ spec: 1 }); atlas.build(onMac, 1)
    await mac.call('post', '/sync'); await pc.call('post', '/sync')
    server.offline = true
    expect(await asked()).toMatchObject({ status: 200, body: { comes: [{ spec: 1, title: 'Checkout' }] } })
    // Who does not say what the person was told, as a window from before, told them nothing.
    server.offline = false
    const goOn = (body?: object) => pc.call('post', `/missions/${mission}/continue`, body)
    expect(await goOn()).toMatchObject({ status: 409, body: { error: 'more_comes', details: ['Mac'], comes: [{ spec: 1, title: 'Checkout' }] } })
    for (const told of ['1', [1], [{ spec: '1' }], [{ spec: 1, chain: 'one' }]]) expect(await goOn({ told })).toMatchObject({ status: 400, body: { error: 'bad_request' } })
    expect(mac.computer.lost).toEqual([])
    expect(await goOn({ told: [{ spec: 1 }] })).toMatchObject({ status: 200, body: { cloud: { session: 'in' } } })
    expect(pc.computer.missionNews).toEqual([`taken ${mission}`])
    // A Spec alone, when all its chain comes with it: the same refusal, until the chain is asked for.
    onMac.set('spec/2', atlas.spec(2, 'Cart')); onMac.set('chain/K1', atlas.chain('K1', 'First steps', [2]))
    await mac.call('post', '/sync'); await mac.computer.cloud.ownership('atlas').claim({ spec: 2 }); atlas.build(onMac, 2); await mac.call('post', '/sync')
    const take = (item: object) => pc.call('post', '/takeover', { projectId: 'PC-atlas', item })
    expect(await take({ spec: 2 })).toMatchObject({ status: 409, body: { error: 'more_comes', details: ['Mac'], comes: [{ spec: 2, title: 'Cart', chain: { id: 'K1', name: 'First steps' } }] } })
    expect(await take({ chain: 'K1' })).toMatchObject({ status: 200, body: { cloud: { session: 'in' } } })
  })
  it('keeps as a notice the failure of a clone that nobody waits for any more, and only then', async () => {
    const mac = app('Mac'), pc = app('PC')
    mac.computer.addProject('atlas')
    await mac.signIn()
    const { body: { id: profile } } = await mac.call('post', '/profiles', { name: 'Personal' }), { body: { id: project } } = await mac.call('post', '/projects', { projectId: 'atlas', profileId: profile })
    await pc.signIn(); await letIn(mac.computer, pc.computer)
    const fail: Array<() => void> = [], path = `/projects/${project}/open`, body = { destination: '/PC/atlas' }
    vi.spyOn(pc.computer.cloud, 'open').mockImplementation(() => new Promise((_, reject) => { fail.push(() => reject(new CloudError('clone_failed', 'fatal: no access'))) }))
    const recent = async () => (await pc.call('get', '')).body.cloud.recent
    // Whoever hears it tells it.
    const heard = pc.call('post', path, body)
    await vi.waitFor(() => expect(fail).toHaveLength(1)); fail[0]!()
    expect([await heard, await recent()]).toMatchObject([{ status: 502, body: { error: 'clone_failed' } }, []])
    // Its window is closed before it fails, twice: what is told is the last one.
    const listening = pc.web.listen(0, '127.0.0.1')
    await once(listening, 'listening')
    try {
      for (const time of [1, 2]) {
        const window = new AbortController(), arrives = once(listening, 'request') as Promise<[unknown, ServerResponse]>, asked = fetch(`http://127.0.0.1:${(listening.address() as AddressInfo).port}/api/cloud${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: window.signal }).catch(() => null)
        await vi.waitFor(() => expect(fail).toHaveLength(time + 1))
        const [, answer] = await arrives, closed = once(answer, 'close')
        window.abort(); await asked; await closed
        const told = pc.computer.shown.length
        fail[time]!()
        await vi.waitFor(() => expect(pc.computer.shown.length).toBeGreaterThan(told))
        expect(await recent()).toEqual([{ code: 'not_opened', at: expect.any(String), projectId: '', name: 'atlas', why: 'clone_failed', detail: 'fatal: no access' }])
      }
    } finally { listening.close() }
  })
  it('says who is building what cannot be deleted, and what a conflict that can only be read is', async () => {
    const mac = app('Mac'), pc = app('PC')
    mac.computer.addProject('atlas').set('spec/1', spec(1))
    await mac.signIn()
    const { body: { id: profile } } = await mac.call('post', '/profiles', { name: 'Personal' }), { body: { id: project } } = await mac.call('post', '/projects', { projectId: 'atlas', profileId: profile })
    await pc.signIn(); await letIn(mac.computer, pc.computer)
    await pc.call('post', `/projects/${project}/open`, { destination: '/PC/atlas' })
    const { abandon } = await pc.computer.cloud.ownership('PC-atlas').claim({ spec: 1 })
    expect(await mac.call('delete', `/profiles/${profile}`)).toMatchObject({ status: 409, body: { error: 'built-elsewhere', details: ['PC'] } })
    abandon(); await pc.call('post', '/sync')
    mac.computer.projects.get('atlas')!.edit(1, document => { document.card.title = 'Here' }); pc.computer.projects.get('PC-atlas')!.edit(1, document => { document.card.title = 'There' })
    await pc.call('post', '/sync')
    const { body: { cloud: { conflicts: [conflict] } } } = await mac.call('post', '/sync'), path = `/conflicts/${conflict!.id}`
    expect(conflict).toMatchObject({ kept: 'There', other: 'Here', canChoose: true })
    // Its place is gone.
    pc.computer.projects.get('PC-atlas')!.set('spec/1', null); await pc.call('post', '/sync')
    expect((await mac.call('post', '/sync')).body.cloud.conflicts).toMatchObject([{ kept: null, other: 'Here', canChoose: false }])
    expect(await mac.call('post', path, { keep: 'other' })).toMatchObject({ status: 409, body: { error: 'cannot_choose' } })
    expect(await mac.call('post', path, { keep: 'in-force' })).toMatchObject({ status: 200, body: { cloud: { conflicts: [] } } })
    // Pressed twice, or closed from the phone.
    expect((await mac.call('post', path, { keep: 'in-force' })).status).toBe(200)
  })
})

describe('deleting the account', () => {
  it('needs the name of the person and what they know that this computer does not have', async () => {
    server = startFakeCloud({ features: [...ALL_FEATURES] })
    const mac = app('Mac'), pc = app('PC')
    await mac.signIn(); const { body: { id: profile } } = await mac.call('post', '/profiles', { name: 'Personal' })
    await pc.signIn(); await letIn(mac.computer, pc.computer); await pc.call('post', '/sync')
    pc.computer.addProject('atlas').set('spec/1', spec(1)); await pc.call('post', '/projects', { projectId: 'atlas', profileId: profile })
    expect((await mac.call('get', '')).body.cloud.account).toEqual({ name: 'ana', canDelete: true })
    for (const body of [undefined, {}, { account: 5 }, { account: 'ana', without: 'atlas' }, { account: 'ana', without: [5] }]) expect(await mac.call('delete', '/account', body)).toMatchObject({ status: 400, body: { error: 'bad_request' } })
    expect(await mac.call('delete', '/account', { account: 'eva' })).toMatchObject({ status: 409, body: { error: 'name_differs' } })
    expect(await mac.call('delete', '/account', { account: 'ana' })).toMatchObject({ status: 409, body: { error: 'not_all_here', details: ['atlas'] } })
    server.failNext('slow', { path: /account/ })
    expect(await mac.call('delete', '/account', { account: 'ana', without: ['atlas'] })).toMatchObject({ status: 429, body: { error: 'slow_down' } })
    mac.computer.clock += 31_000
    expect(await mac.call('delete', '/account', { account: 'ana', without: ['atlas'] })).toMatchObject({ status: 200, body: { cloud: { session: 'out', account: null, profiles: [], projects: [] } } })
    expect(server.data.accounts.size).toBe(0)
    expect((await pc.call('post', '/sync')).body.cloud).toMatchObject({ session: 'out', signInError: 'signed_out' })
    expect(await mac.call('delete', '/account', { account: 'ana' })).toMatchObject({ status: 409, body: { error: 'signed_out' } })
  })
})

describe('the page after signing in', () => {
  it('changes nothing with an answer that was not asked for, and runs nothing', async () => {
    const mac = app('Mac'), web = express()
    web.get('/api/cloud/callback', cloudCallback(() => mac.computer.cloud, () => 'xx'))
    const page = await request(web).get('/api/cloud/callback').query({ code: '<script>', state: ['a', 'b'], error: '<img>' })
    expect([page.status, page.headers['content-security-policy'], page.headers['cache-control'], page.headers['referrer-policy']]).toEqual([400, "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'", 'no-store', 'no-referrer'])
    expect(page.text).toContain('lang="en"')
    expect(page.text).not.toMatch(/<script|<img/)
    expect(mac.computer.cloud.view().signInError).toBeUndefined()
  })
  it('is the same with the feature switched off', async () => {
    const web = express()
    web.get('/api/cloud/callback', cloudCallback(() => null, () => 'es'))
    expect((await request(web).get('/api/cloud/callback')).status).toBe(400)
  })
})
