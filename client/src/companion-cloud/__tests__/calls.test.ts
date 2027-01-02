/** What the person does with the phone goes to the computer that has it, and the app is answered as if the two were connected directly. */
import { gzipSync } from 'zlib'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { documentName, type Json, type SpecDocument } from '../../../../server/modules/cloud-profiles/domain/contract'
import { registerProof, type SpecRecord } from '../../../../server/modules/specs/domain/spec-record'
import type { OrderOf } from '../../../../server/modules/cloud-profiles/domain/orders'
import { createAccount, type Account } from './account'
import { ATLAS, atlas, LAPTOP, LOGIN_MISSION, NOW, STUDIO } from './documents'
import { closeAll, letIn, openPhone, type Phone } from './phone'

afterEach(() => { closeAll(); vi.restoreAllMocks() })
const named = (local: string): string => documentName(ATLAS, local as never)
interface World { account: Account; phone: Phone; clock: { now: number }; write: (name: string, content: Json) => Promise<void> }
async function world({ calls = true as boolean, held = [] as string[] } = {}): Promise<World> {
  const all = structuredClone(atlas()), mission = all[named(`mission/${LOGIN_MISSION}`)] as unknown as { home: string }
  mission.home = STUDIO
  const account = await createAccount(), profile = await account.profile('Work', all), clock = { now: NOW }, phone = await openPhone(account, { now: () => clock.now })
  account.knows(['orders', 'pictures'])
  await letIn(account, phone)
  await account.write(profile, `computer/${STUDIO}`, { app: '4.3.0', accepts: [account.phone().id], projects: [ATLAS], ...(calls ? { calls: true } : {}) })
  for (const local of held) await account.turn(profile, named(local), STUDIO)
  await phone.door.refresh()
  phone.frames.length = 0; account.requests.length = 0
  return { account, phone, clock, write: (name, content) => account.write(profile, name, content) }
}
const packed = (answer: object): string => gzipSync(JSON.stringify(answer)).toString('base64')
const answered = new Set<string>()
/** The computer takes the one that waits and answers it. What it was asked. */
async function answers({ account, phone }: World, answer: object, before?: () => Promise<void>): Promise<OrderOf<'call'>> {
  const id = await vi.waitFor(() => { const mail = [...account.mail.values()].at(-1); if (!mail || answered.has(mail.id)) throw new Error('nothing was asked'); return mail.id })
  answered.add(id)
  const asked = await account.opened(id) as unknown as OrderOf<'call'>
  await before?.()
  await account.answer(id, { v: 1, state: 'done', answer: packed(answer) })
  await phone.door.refresh()
  return asked
}
const agree = { action: 'record', project: ATLAS, ref: '1', options: { op: 'agree', then: 'live', seen: 'v1', press: 'p' } }
const features = async (phone: Phone): Promise<Record<string, unknown>> => ((await phone.ask('GET', '/v1/capabilities')).json as { features: Record<string, unknown> }).features

describe('what can be done from the phone', () => {
  it('is what one that is connected directly does, once a computer says that it does it', async () => {
    const { phone } = await world(), { calls, mcp } = await features(phone) as { calls: boolean; mcp: Record<string, string[]> }
    expect(calls).toBe(true)
    expect(mcp.specrails_specs).toEqual(expect.arrayContaining(['list', 'record', 'create', 'delete']))
    expect(mcp.specrails_missions).toEqual(expect.arrayContaining(['get', 'create', 'send', 'archive']))
  })
  it('is only read with an earlier one', async () => {
    const { account, phone } = await world({ calls: false }), said = await features(phone)
    expect([said.calls, (said.mcp as Record<string, string[]>).specrails_missions]).toEqual([undefined, ['list', 'get', 'search', 'usage']])
    expect((await phone.tool('specs', agree)).status).toBe(409)
    expect(account.mail.size).toBe(0)
  })
  it('is told to the app when it changes', async () => {
    const { account, phone, write } = await world({ calls: false })
    await write(`computer/${STUDIO}`, { app: '4.3.0', accepts: [account.phone().id], projects: [ATLAS], calls: true })
    await phone.door.refresh()
    expect(phone.frames.map(({ type }) => type)).toContain('cloud.capabilities')
  })
})

describe('what is scheduled', () => {
  it('is asked of the computer that is chosen, and is about the projects by the names that they have here', async () => {
    const all = await world(), asked = all.phone.tool('specs', { action: 'schedule', on: STUDIO, refs: ['spec:atlas/1'], options: { op: 'add', at: 'tonight' } })
    const { args } = await answers(all, { status: 200, json: { v: 2, ok: true, data: { lists: [{ rows: [{ ref: `spec:${ATLAS}/1`, project: { id: ATLAS } }] }] } } })
    expect(args).toEqual({ action: 'schedule', lang: 'en', refs: [`spec:${ATLAS}/1`], options: { op: 'add', at: 'tonight' } })
    expect((await asked).json).toMatchObject({ data: { lists: [{ rows: [{ ref: 'spec:atlas/1', project: { id: ATLAS } }] }] } })
  })
  it('is not asked of a computer that does not do what this phone asks', async () => {
    const { phone } = await world()
    expect((await phone.tool('specs', { action: 'schedule', on: LAPTOP, options: { view: 'mobile' } })).status).toBe(409)
  })
})

describe('building an Intent from the phone', () => {
  it('asks the computer to do it, and what the app reads next is how it is there', async () => {
    const all = await world(), { phone, write } = all, asking = phone.tool('specs', agree), spec = structuredClone(atlas())[named('spec/1')] as unknown as SpecDocument
    const after = { v: 2, ok: true, data: { record: { id: 1, state: 'intent' }, kept: { then: 'live', why: 'reading' } } }
    const asked = await answers(all, { status: 200, json: { v: 2, ok: true, summary: 'Agreed' }, after }, () => write(named('spec/1'), { ...spec, card: { ...(spec as unknown as { card: object }).card, title: 'Dark theme, agreed' } } as unknown as Json))
    expect(asked).toMatchObject({ kind: 'call', item: 'spec/1', tool: 'specrails_specs', args: { ...agree, lang: 'en' }, project: ATLAS, slug: expect.any(String) })
    expect(asked.expiresAt - asked.at).toBe(75_000)
    expect(await asking).toEqual({ status: 200, json: { v: 2, ok: true, summary: 'Agreed' } })
    // It was read before the app was answered.
    expect(JSON.stringify((await phone.tool('specs', { action: 'get', project: ATLAS, ref: '1' })).json)).toContain('Dark theme, agreed')
    expect((await phone.tool('specs', { action: 'record', project: ATLAS, ref: '1', options: { op: 'state' } })).json).toEqual(after)
    // Neither is it among what was asked, nor is it told as one of those.
    expect([(await phone.ask('GET', '/v1/orders')).json, phone.frames.filter(({ type }) => type === 'cloud.order')]).toEqual([{ orders: [] }, []])
  })
  it('forgets how it stood once the copy says another thing of it', async () => {
    const all = await world(), { phone, write } = all, asking = phone.tool('specs', agree)
    await answers(all, { status: 200, json: { v: 2, ok: true }, after: { v: 2, ok: true, data: { mark: 'then' } } })
    await asking
    await write(named('spec/1'), structuredClone(atlas())[named('spec/1')]!)
    await phone.door.refresh()
    expect(JSON.stringify((await phone.tool('specs', { action: 'record', project: ATLAS, ref: '1', options: { op: 'state' } })).json)).not.toContain('"mark"')
  })
  it('says no in the words of the computer', async () => {
    const all = await world(), asking = all.phone.tool('specs', agree)
    await answers(all, { status: 200, json: { v: 2, ok: false, error: { code: 'conflict', backendCode: 'changed-since' } } })
    expect((await asking).json).toMatchObject({ ok: false, error: { backendCode: 'changed-since' } })
  })
  it('is told that nobody is there without a connection, and nothing is left for later', async () => {
    const { account, phone } = await world()
    account.down(true)
    await phone.door.refresh()
    expect(await phone.tool('specs', agree)).toEqual({ status: 0, json: { error: 'offline' } })
    account.down(false)
    await phone.door.refresh()
    expect(account.mail.size).toBe(0)
  })
  it('is refused by the computer when it is not for this phone any more', async () => {
    const all = await world(), asking = all.phone.tool('specs', agree)
    const { id } = await vi.waitFor(() => { const mail = [...all.account.mail.values()].at(-1); if (!mail) throw new Error('not yet'); return mail })
    await all.account.answer(id, { v: 1, state: 'refused', code: 'not_accepted' })
    await all.phone.door.refresh()
    expect(await asking).toEqual({ status: 409, json: { error: 'not_accepted' } })
  })
})

describe('what a computer has', () => {
  it('is not only to be read when that one does what is asked from here', async () => {
    const hold = async (phone: Phone): Promise<unknown> => ((await phone.tool('specs', { action: 'record', project: ATLAS, ref: '4', options: { op: 'state' } })).json as { state?: { hold?: unknown } }).state?.hold
    expect(await hold((await world({ held: ['spec/4'] })).phone)).toMatchObject({ kind: 'elsewhere', acts: true })
    expect(await hold((await world({ held: ['spec/4'], calls: false })).phone)).not.toHaveProperty('acts')
  })
  it('is told as its computer has it, which knows more than the copy: at once what there is, and that when it comes', async () => {
    const all = await world({ held: ['spec/4'] }), { account, phone, clock } = all
    const look = async (): Promise<Json> => (await phone.tool('specs', { action: 'record', project: ATLAS, ref: '4', options: { op: 'state' } })).json as Json
    expect(await look()).not.toHaveProperty('data.last')
    const there = { status: 200, json: { v: 2, ok: true, summary: '', data: { record: { id: 4, state: 'stopped' }, last: 'verified' } } }
    expect((await answers(all, there)).args).toMatchObject({ options: { op: 'state' } })
    await vi.waitFor(() => { expect(phone.frames.map(({ type }) => type)).toContain('spec_record_updated') })
    expect(await look()).toHaveProperty('data.last', 'verified')
    // It is of what the copy has: nothing more is asked, however long it is looked at.
    const asked = account.mail.size
    clock.now += 10 * 60_000
    await look()
    expect(account.mail.size).toBe(asked)
  })
  it('is told as its computer had it while it goes on being built, with the step and the proofs that it has by now', async () => {
    const all = await world({ held: ['spec/2'] }), { account, phone, clock, write } = all, before = structuredClone(atlas())[named('spec/2')] as unknown as SpecDocument, record = before.record as unknown as SpecRecord
    const proves = (of: SpecRecord, criterionId: string): SpecRecord => registerProof(of, { criterionId, kind: 'evidence', artifact: `${criterionId}.png` }, new Date(clock.now).toISOString())
    interface Said { record: { proofs: Array<{ criterionId: string }> }; summary: { criteria: { proven: number } }; usage: { step: { number: number } }; last?: string }
    const look = async (): Promise<Said> => ((await phone.tool('specs', { action: 'record', project: ATLAS, ref: '2', options: { op: 'state' } })).json as unknown as { data: Said }).data
    const goesOn = async (number: number, now: SpecRecord): Promise<void> => {
      await write(named('spec/2'), { ...before, record: now, progress: { ...before.progress, [STUDIO]: { ...before.progress![STUDIO]!, step: { number, of: 5, text: 'Write the page' } } } } as unknown as Json)
      await phone.door.refresh()
    }
    await look()
    const one = proves(record, 'C1')
    await answers(all, { status: 200, json: { v: 2, ok: true, summary: '', data: { record: one, summary: { id: 2, criteria: { total: 2, proven: 1 } }, usage: { step: { number: 2, of: 5, text: 'Write the mail' } }, last: 'verified' } } })
    await vi.waitFor(async () => { expect(await look()).toMatchObject({ last: 'verified', usage: { step: { number: 2 } } }) })
    const asked = account.mail.size
    clock.now += 5_000
    // What comes now is from before the proof that the computer spoke of: that does not go back.
    await goesOn(3, record)
    expect(await look()).toMatchObject({ last: 'verified', record: { proofs: [{ criterionId: 'C1' }] }, summary: { criteria: { proven: 1 } }, usage: { step: { number: 3 } } })
    await goesOn(4, proves(one, 'C2'))
    expect(await look()).toMatchObject({ last: 'verified', record: { title: 'Password reset', proofs: [{ criterionId: 'C1' }, { criterionId: 'C2' }] }, summary: { id: 2, criteria: { total: 2, proven: 2 } }, usage: { step: { number: 4 } } })
    expect(account.mail.size).toBe(asked)
  })
  it('says on the board where it is, and not that it is only read', async () => {
    const held = async (phone: Phone): Promise<string | undefined> => ((await phone.tool('specs', { action: 'record', project: ATLAS, options: { op: 'summaries' } })).json as { data: { records: { id: number; hold?: { reason: string } }[] } }).data.records.find(({ id }) => id === 4)?.hold?.reason
    expect(await held((await world({ held: ['spec/4'] })).phone)).toBe('It is on Studio.')
    expect(await held((await world({ held: ['spec/4'], calls: false })).phone)).toContain('only be read')
  })
  it('is asked of that one alone, wherever else it could be', async () => {
    const all = await world({ held: ['spec/4'] }), { account, phone, write } = all
    await phone.door.confirm(LAPTOP, await account.between(LAPTOP))
    account.seen(NOW)
    await write(`computer/${LAPTOP}`, { app: '4.3.0', accepts: [account.phone().id], projects: [ATLAS], calls: true })
    await phone.door.refresh()
    const asking = phone.tool('specs', { action: 'record', project: ATLAS, ref: '4', options: { op: 'merge' } })
    await answers(all, { status: 200, json: { v: 2, ok: true } })
    await asking
    expect([...account.mail.values()].map(({ to }) => to)).toEqual([STUDIO])
  })
  it('gets a new mission, and what is done to the ones it has', async () => {
    const all = await world(), create = all.phone.tool('missions', { action: 'create', project: ATLAS, provider: 'claude' })
    expect((await answers(all, { status: 200, json: { v: 2, ok: true, data: { ref: 'mission:x' } } })).item).toBe('project')
    expect((await create).json).toMatchObject({ data: { ref: 'mission:x' } })
  })
  it('gets the files of a new mission, and what it is about, without the copy having it', async () => {
    const all = await world(), { phone, account } = all, NEW = '5b0f3c1e-6c1f-4f0b-9f5e-2f8a4d1c7e90', mission = `mission:${NEW}`
    const create = phone.tool('missions', { action: 'create', project: ATLAS, provider: 'claude', on: STUDIO })
    await answers(all, { status: 200, json: { v: 2, ok: true, data: { ref: mission } } })
    await create
    const attach = phone.tool('missions', { action: 'attach', ref: mission, options: { file: 'a.png', base64: Buffer.from('a picture').toString('base64') } })
    expect((await answers(all, { status: 200, json: { v: 2, ok: true } })).item).toBe(`mission/${NEW}`)
    expect((await attach).status).toBe(200)
    expect(new Set([...account.mail.values()].map(({ to }) => to))).toEqual(new Set([STUDIO]))
    // Of one that nobody began here nothing is known.
    expect((await phone.tool('missions', { action: 'send', ref: 'mission:00000000-0000-4000-8000-000000000000', message: 'Go on' })).status).toBe(409)
  })
  it('is asked for something as soon as the person is about to, when nobody has for a while', async () => {
    const all = await world(), { phone, account, clock } = all, wake = (body: object = { project: ATLAS, to: STUDIO }): Promise<unknown> => phone.ask('POST', '/v1/orders/wake', body)
    expect(await wake()).toMatchObject({ status: 200 })
    expect((await answers(all, { status: 200, json: { v: 2, ok: true } }))).toMatchObject({ tool: 'specrails_specs', args: { action: 'record', options: { op: 'chains' } } })
    // It is attentive for a while. Nor is anything asked of one that is not there, or of a project that is not.
    await wake(); await wake({ project: 'other', to: STUDIO }); await wake({ project: ATLAS, to: LAPTOP }); await wake({})
    expect(account.mail.size).toBe(1)
    clock.now += 100_000
    await wake()
    await vi.waitFor(() => expect(account.mail.size).toBe(2))
    clock.now += 20 * 60_000
    await wake()
    expect(account.mail.size).toBe(2)
  })
  it('is the one that the person chose, for a new mission, for its models and to go on with one that another has', async () => {
    const all = await world(), { account, phone, write } = all
    await phone.door.confirm(LAPTOP, await account.between(LAPTOP))
    await write(`computer/${LAPTOP}`, { app: '4.3.0', accepts: [account.phone().id], projects: [ATLAS] })
    await phone.door.refresh()
    const places = async (): Promise<unknown> => ((await phone.ask('GET', `/v1/orders/places?project=${ATLAS}`)).json as { places: Array<{ id: string; app: string | null }> }).places.map(({ id, app }) => [id, app])
    // One that does not do what a phone asks cannot be chosen.
    expect(await places()).toEqual([[STUDIO, '4.3.0'], [LAPTOP, null]])
    expect((await phone.tool('missions', { action: 'create', project: ATLAS, provider: 'claude', on: LAPTOP })).status).toBe(409)
    await write(`computer/${LAPTOP}`, { app: '4.3.0', accepts: [account.phone().id], projects: [ATLAS], calls: true })
    await phone.door.refresh()
    const move = { action: 'profiles', project: ATLAS, ref: `mission:${LOGIN_MISSION}`, options: { op: 'continue_mission' } }
    for (const [tool, args] of [['missions', { action: 'create', project: ATLAS, provider: 'claude' }], ['providers', { action: 'models', provider: 'claude' }], ['projects', move]] as const) {
      const asking = phone.tool(tool, { ...args, on: LAPTOP }), asked = await answers(all, { status: 200, json: { v: 2, ok: true } })
      expect([(await asking).status, asked.item, asked.args]).toEqual([200, 'project', { ...args, lang: 'en' }])
    }
    expect([...account.mail.values()].map(({ to }) => to)).toEqual([LAPTOP, LAPTOP, LAPTOP])
    // What it said of its models is known by now. And nobody goes on with a mission without having been chosen, nor asks for more of the profiles.
    expect((await phone.tool('providers', { action: 'models', provider: 'claude', on: LAPTOP })).status).toBe(200)
    expect([(await phone.tool('projects', move)).status, (await phone.tool('projects', { ...move, options: { op: 'sync' }, on: LAPTOP })).status]).toEqual([409, 409])
    expect(account.mail.size).toBe(3)
  })
  it('gets the file of a call apart, for it does not fit in one', async () => {
    const all = await world(), content = Buffer.from('a picture').toString('base64')
    const asking = all.phone.tool('missions', { action: 'attach', ref: `mission:${LOGIN_MISSION}`, options: { file: 'a.png', base64: content } }), { args, picture, item } = await answers(all, { status: 200, json: { v: 2, ok: true } })
    await asking
    expect([args, item, typeof picture]).toEqual([{ action: 'attach', ref: `mission:${LOGIN_MISSION}`, options: { file: 'a.png' }, lang: 'en' }, `mission/${LOGIN_MISSION}`, 'string'])
  })
})
