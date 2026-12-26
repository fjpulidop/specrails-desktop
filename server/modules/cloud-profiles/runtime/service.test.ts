import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GONE_AFTER_MS, type JsonObject } from '../domain/contract'
import * as atlas from '../__fixtures__/atlas'
import { build, chain, code, differences, roundOver, settle, spec, title } from '../__fixtures__/atlas'
import { startFakeCloud, type FakeCloud } from '../__fixtures__/fake-cloud'
import { letIn, MemoryProject, testComputer, type TestComputer } from '../__fixtures__/computers'

let server: FakeCloud, mac: TestComputer, pc: TestComputer
beforeEach(() => { server = startFakeCloud(); vi.spyOn(console, 'warn').mockImplementation(() => undefined); vi.spyOn(console, 'error').mockImplementation(() => undefined) })

const sameProjects = (a: MemoryProject, b: MemoryProject): void => { expect(differences(a, b).map(name => [name, a.documents.get(name), b.documents.get(name)])).toEqual([]) }
async function twoComputers(): Promise<atlas.Atlas> { const all = await atlas.twoComputers(server); ({ mac, pc } = all); return all }

describe('a project in the cloud', () => {
  it('is cloned on another computer with everything in it', async () => {
    const { onMac, onPc } = await twoComputers()
    expect(pc.clones).toEqual(['github.com/acme/atlas'])
    sameProjects(onMac, onPc)
    expect(pc.cloud.view()).toMatchObject({ session: 'in', profiles: [{ name: 'Personal', sync: { state: 'synced', pending: 0 } }], projects: [{ name: 'atlas', projectId: 'PC-atlas' }] })
    expect(JSON.stringify([...server.data.profiles.values()].map(profile => [profile.sealedName, [...profile.records.values()]]))).not.toMatch(/Sixteen|atlas|Personal/)
  })
  it('keeps both computers in step, and an unchanged one asks for nothing but news', async () => {
    const { onMac, onPc } = await twoComputers()
    onMac.edit(16, document => { document.record.title = 'Sixteen, better' })
    onPc.edit(16, document => { document.record.problem = 'Another problem' })
    onPc.edit(17, document => { (document.card.labels as string[]).push('later') })
    await settle(mac, pc)
    sameProjects(onMac, onPc)
    expect([title(onMac, 16), onMac.spec(16).record.problem, onMac.spec(17).card.labels]).toEqual(['Sixteen, better', 'Another problem', ['later']])
    server.requests.length = 0
    const writes = onMac.writes.length
    await mac.cloud.sync()
    expect(server.requests.filter(request => /changes|batch|claims/.test(request))).toEqual([])
    expect(onMac.writes).toHaveLength(writes)
  })
  it('tells what both changed at once and lets the person choose the other', async () => {
    const { onMac, onPc } = await twoComputers()
    onMac.edit(15, document => { document.card.priority = 'high' })
    onPc.edit(15, document => { document.card.priority = 'low' })
    await settle(mac, pc)
    sameProjects(onMac, onPc)
    expect(onMac.spec(15).card.priority).toBe('high')
    expect(mac.cloud.view().conflicts).toEqual([])
    const [conflict] = pc.cloud.view().conflicts
    expect(conflict).toMatchObject({ about: { kind: 'spec', key: '15', title: 'Fifteen' }, path: ['card', 'priority'], kept: 'high', other: 'low', inForce: 'cloud' })
    expect(pc.cloud.view().profiles[0]!.sync.state).toBe('attention')
    await pc.cloud.resolve(conflict!.id, 'other')
    await settle(pc, mac)
    expect([onMac.spec(15).card.priority, onPc.spec(15).card.priority, pc.cloud.view().conflicts]).toEqual(['low', 'low', []])
  })
  it('changes a criterion of a saved Spec only through an amendment', async () => {
    const { onMac, onPc } = await twoComputers()
    const criterion = (project: MemoryProject): JsonObject => (project.spec(15).record.criteria as JsonObject[])[0]!
    onMac.edit(15, document => { (document.record.criteria as JsonObject[])[0]!.text = 'As the Mac says' })
    onPc.edit(15, document => { (document.record.criteria as JsonObject[])[0]!.text = 'As the PC says' })
    await settle(mac, pc)
    const conflict = pc.cloud.view().conflicts.find(item => item.path.includes('C1'))!
    await pc.cloud.resolve(conflict.id, 'other')
    expect(pc.amended).toEqual([{ spec: 15, id: 'C1', change: 'text', text: 'As the PC says', kind: 'checkable' }])
    await settle(pc, mac)
    expect(criterion(onMac).text).toBe('As the PC says')
  })
  it('gives another number to what two computers created with the same one', async () => {
    const { onMac, onPc, pcProject } = await twoComputers()
    onMac.set('spec/18', spec(18, 'Made on the Mac', 'intent')); onMac.set('spec/19', spec(19, 'Also on the Mac', 'intent')); onMac.set('chain/K2', chain('K2', 'Of the Mac', [18]))
    onPc.set('spec/18', spec(18, 'Made on the PC')); onPc.set('chain/K2', chain('K2', 'Of the PC', [18, 15]))
    await mac.cloud.sync()
    expect(await code(pc.cloud.ownership(pcProject).claim({ spec: 18 }))).toBe('renumbered')
    await settle(mac, pc)
    sameProjects(onMac, onPc)
    expect([18, 19, 20].map(number => title(onMac, number))).toEqual(['Made on the Mac', 'Also on the Mac', 'Made on the PC'])
    expect(onMac.documents.get('chain/K3')).toMatchObject({ name: 'Of the PC', specs: [20, 15] })
    expect(pc.cloud.view().recent).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'renumbered', from: '18', to: '20' }), expect.objectContaining({ from: 'K2', to: 'K3' })]))
    expect(await code(pc.cloud.ownership(pcProject).claim({ spec: 20 }))).toBe('ok')
  })
  it('deletes on every computer, except what was changed meanwhile', async () => {
    const { onMac, onPc } = await twoComputers()
    onMac.set('spec/15', null); onMac.set('chain/K1', null)
    onPc.edit(15, document => { document.card.priority = 'high' })
    await settle(mac, pc)
    sameProjects(onMac, onPc)
    expect(onMac.documents.has('chain/K1')).toBe(false)
    expect(onMac.spec(15).card.priority).toBe('high')
    onPc.set('spec/15', null)
    await settle(pc, mac)
    expect([onMac.documents.has('spec/15'), onPc.documents.has('spec/15')]).toEqual([false, false])
    // Its number is never given to another one.
    onPc.set('spec/15', spec(15, 'Fifteen again'))
    await settle(pc, mac)
    expect(onMac.documents.has('spec/15') ? title(onMac, 15) : title(onMac, 18)).toBe('Fifteen again')
  })
  it('never takes a lost board for a deleted one', async () => {
    const { onMac, onPc } = await twoComputers()
    onMac.documents.clear(); onMac.boardRevision = 0
    await settle(mac, pc)
    expect(onPc.documents.size).toBe(5)
    expect(mac.cloud.view().profiles[0]!.sync).toMatchObject({ state: 'attention', problem: { code: 'local' } })
    expect((onPc.edit(16, document => { delete (document as Partial<typeof document>).record }), await settle(pc, mac), title(onPc, 16))).toBe('Sixteen')
  })
  it('can be left on one computer, or taken out of the cloud for all of them', async () => {
    const { onMac, onPc, cloudId } = await twoComputers()
    await pc.cloud.leave(cloudId)
    onPc.edit(16, document => { document.record.title = 'Only on the PC' })
    await settle(pc, mac)
    expect([title(onMac, 16), pc.cloud.view().projects[0]!.projectId]).toEqual(['Sixteen', null])
    onMac.edit(17, document => { document.record.title = 'Meanwhile on the Mac' })
    await mac.cloud.sync()
    await pc.cloud.open(cloudId, { projectId: 'PC-atlas' })
    await settle(pc, mac)
    sameProjects(onMac, onPc)
    // The same Specs, not two of each, and what was only on the PC is not lost.
    expect([onMac.documents.size, title(onPc, 16), title(onPc, 17), pc.cloud.view().conflicts.map(conflict => [conflict.about.key, conflict.path.join('/'), conflict.other]).sort()]).toEqual([5, 'Sixteen', 'Meanwhile on the Mac', [['16', 'record/title', 'Only on the PC'], ['17', 'record/title', 'Seventeen']]])
    await mac.cloud.remove(cloudId)
    await settle(mac, pc)
    expect([onMac.documents.size, onPc.documents.size, mac.cloud.view().projects, pc.cloud.view().projects]).toEqual([5, 5, [], []])
  })
  it('goes on with what this computer is building when a project it had left comes back', async () => {
    const { onMac, onPc, cloudId, pcProject } = await twoComputers()
    await pc.cloud.ownership(pcProject).claim({ spec: 16 }); onPc.checkouts.add('spec/16'); onPc.edit(16, document => { document.record.state = 'building' })
    await settle(pc, mac)
    await pc.cloud.leave(cloudId)
    onPc.edit(16, document => { document.record.problem = 'Written while apart' }); onMac.edit(16, document => { document.card.priority = 'high' })
    await settle(pc, mac)
    await pc.cloud.open(cloudId, { projectId: pcProject })
    await settle(pc, mac)
    sameProjects(onMac, onPc)
    expect([onMac.spec(16).record.state, onMac.spec(16).record.problem, pc.cloud.ownership(pcProject).builds({ spec: 16 }), mac.cloud.ownership('atlas').elsewhere({ spec: 16 })]).toEqual(['building', 'Written while apart', true, 'PC'])
    expect([...pc.cloud.view().conflicts, ...mac.cloud.view().conflicts].filter(conflict => conflict.path.includes('priority')).map(conflict => conflict.other)).toEqual(['high'])
  })
  it('stays on each computer when its profile is deleted', async () => {
    const { onMac, onPc, profile, pcProject } = await twoComputers()
    await mac.cloud.deleteProfile(profile)
    await settle(pc)
    expect([onMac.documents.size, onPc.documents.size, pc.cloud.view().projects, pc.cloud.ownership(pcProject).builds({ spec: 16 })]).toEqual([5, 5, [], true])
  })
  it('joins the project another computer already put there, and refuses when numbers under way collide', async () => {
    const { onMac, cloudId } = await twoComputers()
    const third = testComputer('Mini', server)
    await third.signIn()
    await letIn(mac, third)
    const own = third.addProject('atlas')
    own.set('spec/16', spec(16, 'Mine, under way', 'building')); own.checkouts.add('spec/16')
    const profile = third.cloud.view().profiles[0]!.id
    expect(await code(third.cloud.share('atlas', profile))).toBe('numbers_taken')
    expect([own.documents.size, third.cloud.view().projects[0]!.projectId]).toEqual([1, null])
    own.checkouts.clear(); own.set('spec/16', spec(16, 'Mine, saved'))
    expect(await third.cloud.share('atlas', profile)).toBe(cloudId)
    await settle(third, mac)
    sameProjects(onMac, own)
    expect([title(own, 16), title(own, 18)]).toEqual(['Sixteen', 'Mine, saved'])
    expect(await code(mac.cloud.share('atlas', profile))).toBe('already_shared')
    expect(await code(pc.cloud.open(cloudId, { path: '/x?remote=github.com/acme/other' }))).toBe('already_shared')
  })
})

describe('who builds', () => {
  it('lets only one computer build a Spec, until it is closed', async () => {
    const { onMac, onPc, pcProject } = await twoComputers(), here = mac.cloud.ownership('atlas'), there = pc.cloud.ownership(pcProject)
    expect([here.builds({ spec: 15 }), here.elsewhere({ spec: 15 })]).toEqual([false, null])
    const answers = await Promise.all([code(here.claim({ spec: 15 })), code(there.claim({ spec: 15 }))])
    expect(answers.sort()).toEqual(['built-elsewhere', 'ok'])
    const [winner, loser, project] = here.builds({ spec: 15 }) ? [here, there, onMac] as const : [there, here, onPc] as const
    build(project, 15)
    await settle(mac, pc)
    expect([winner.builds({ spec: 15 }), loser.builds({ spec: 15 }), loser.elsewhere({ spec: 15 }), await code(loser.claim({ spec: 15 })), await code(winner.confirm({ spec: 15 })), await code(loser.confirm({ spec: 15 }))])
      .toEqual([true, false, winner === here ? 'Mac' : 'PC', 'built-elsewhere', 'ok', 'built-elsewhere'])
    expect(mac.cloud.view().builds).toMatchObject([{ projectId: 'atlas', item: { spec: 15 }, computer: { name: winner === here ? 'Mac' : 'PC', here: winner === here } }])
    project.edit(15, document => { document.record.state = 'closed' })
    await settle(mac, pc)
    sameProjects(onMac, onPc)
    expect([loser.elsewhere({ spec: 15 }), pc.cloud.view().builds]).toEqual([null, []])
  })
  it('gives the turn back when a start fails, and refuses without a connection', async () => {
    const { onPc, pcProject } = await twoComputers(), here = mac.cloud.ownership('atlas'), there = pc.cloud.ownership(pcProject)
    const turn = await here.claim({ spec: 15 })
    turn.abandon()
    await settle(mac, pc)
    expect([there.elsewhere({ spec: 15 }), await code(there.claim({ spec: 15 }))]).toEqual([null, 'ok'])
    build(onPc, 15)
    server.offline = true
    expect([await code(here.claim({ spec: 16 })), await code(there.confirm({ spec: 15 })), there.builds({ spec: 15 }), await code(there.claim({ spec: 15 }))]).toEqual(['cloud-offline', 'cloud-offline', true, 'ok'])
    onPc.edit(15, document => { document.record.title = 'Written on a train' })
    await pc.cloud.sync()
    expect(pc.cloud.view().profiles[0]!.sync).toMatchObject({ state: 'offline', pending: 1 })
    server.offline = false
    await settle(pc, mac)
    expect(title(mac.projects.get('atlas')!, 15)).toBe('Written on a train')
  })
  it('takes a chain as a whole, and not while one of its Specs is built elsewhere', async () => {
    const { onMac, onPc, pcProject } = await twoComputers(), here = mac.cloud.ownership('atlas'), there = pc.cloud.ownership(pcProject)
    await here.claim({ chain: 'K1' })
    build(onMac, 16); onMac.set('chain/K1', { ...onMac.documents.get('chain/K1') as JsonObject, state: 'running' })
    await settle(mac, pc)
    expect([there.elsewhere({ chain: 'K1' }), there.elsewhere({ spec: 16 }), there.elsewhere({ spec: 17 }), there.elsewhere({ spec: 15 }), await code(there.claim({ spec: 17 }))]).toEqual(['Mac', 'Mac', 'Mac', null, 'built-elsewhere'])
    await there.claim({ spec: 15 }); build(onPc, 15)
    onMac.set('chain/K2', chain('K2', 'Second', [15]))
    await settle(mac, pc)
    expect(await code(here.claim({ chain: 'K2' }))).toBe('built-elsewhere')
    await settle(mac, pc)
    expect(there.elsewhere({ chain: 'K2' })).toBe(null)
  })
  it('says that what another one delivered is delivered, and gives it to whoever goes on with it', async () => {
    const { onMac, onPc, pcProject } = await twoComputers(), here = mac.cloud.ownership('atlas'), there = pc.cloud.ownership(pcProject)
    await here.claim({ spec: 15 }); build(onMac, 15)
    await settle(mac, pc)
    const refused = async (): Promise<unknown> => there.confirm({ spec: 15 }).then(() => 'ok', ({ code: why, message, details }: { code: string; message: string; details: string[] }) => [why, message.split(':')[0], details])
    expect([there.isDelivered!({ spec: 15 }), await refused()]).toEqual([false, ['built-elsewhere', 'Spec #15 is being built on Mac', ['Mac']]])
    build(onMac, 15, 'delivered')
    await settle(mac, pc)
    expect([there.elsewhere({ spec: 15 }), there.isDelivered!({ spec: 15 }), await refused()]).toEqual(['Mac', true, ['delivered-elsewhere', 'Spec #15 was delivered from Mac', ['Mac']]])
    await pc.cloud.takeOver(pcProject, { spec: 15 })
    expect([onPc.spec(15).record.state, there.elsewhere({ spec: 15 }), await refused()]).toEqual(['delivered', null, 'ok'])
  })
  it('lets the person take over: the other computer stops and what it had not published stays there', async () => {
    const { onMac, onPc, pcProject } = await twoComputers(), here = mac.cloud.ownership('atlas'), there = pc.cloud.ownership(pcProject)
    await here.claim({ spec: 15 }); build(onMac, 15)
    await settle(mac, pc)
    server.offline = false
    onMac.edit(15, document => { document.record.problem = 'Not published' })
    await pc.cloud.takeOver(pcProject, { spec: 15 })
    expect([onPc.spec(15).record.state, there.builds({ spec: 15 }), await code(here.confirm({ spec: 15 }))]).toEqual(['stopped', true, 'built-elsewhere'])
    await settle(mac, pc)
    expect(mac.lost).toEqual([{ projectId: 'atlas', item: { spec: 15 }, computer: 'PC' }])
    expect(mac.cloud.view().recent[0]).toMatchObject({ code: 'taken', computer: 'PC' })
    sameProjects(onMac, onPc)
    expect([onMac.spec(15).record.problem, onMac.spec(15).record.state, there.builds({ spec: 15 })]).toEqual(['Problem Fifteen', 'stopped', true])
    // Again, from another window: it is already here.
    expect([await code(pc.cloud.takeOver(pcProject, { spec: 15 })), pc.took.length, await code(pc.cloud.takeOver(pcProject, { spec: 99 }))]).toEqual(['ok', 1, 'not_found'])
  })
  it('says what it finds when the person takes over: left free, or no longer in the cloud', async () => {
    const { onMac, cloudId, pcProject } = await twoComputers(), here = mac.cloud.ownership('atlas'), there = pc.cloud.ownership(pcProject)
    const { abandon } = await here.claim({ spec: 15 }); await settle(pc)
    expect(there.elsewhere({ spec: 15 })).toBe('Mac')
    abandon(); await mac.cloud.sync()
    expect([await code(pc.cloud.takeOver(pcProject, { spec: 15 })), there.elsewhere({ spec: 15 }), pc.took]).toEqual(['ok', null, []])
    await here.claim({ spec: 15 }); build(onMac, 15); await settle(mac, pc)
    server.failNext('broken', { path: /claims/ })
    expect([await code(pc.cloud.takeOver(pcProject, { spec: 15 })), there.elsewhere({ spec: 15 })]).toEqual(['cloud-not-ready', 'Mac'])
    build(onMac, 15, 'stopped'); onMac.set('spec/15', spec(15, 'Fifteen')); onMac.checkouts.clear(); await mac.cloud.sync()
    await mac.cloud.remove(cloudId)
    expect(await code(pc.cloud.takeOver(pcProject, { spec: 15 }))).toBe('not_found')
  })
  it('does not go on with a chain whose earlier work is on another computer', async () => {
    const { onMac, pcProject } = await twoComputers(), here = mac.cloud.ownership('atlas'), there = pc.cloud.ownership(pcProject)
    await here.claim({ chain: 'K1' }); build(onMac, 16, 'delivered')
    await settle(mac, pc)
    await pc.cloud.takeOver(pcProject, { chain: 'K1' })
    expect(await code(there.claim({ spec: 17 }))).toBe('earlier-work-elsewhere')
  })
  it('knows itself after signing out and in again', async () => {
    const { onMac, onPc } = await twoComputers()
    await mac.cloud.ownership('atlas').claim({ spec: 15 }); build(onMac, 15)
    await settle(mac, pc)
    await mac.cloud.signOut(false)
    expect([mac.cloud.view().session, mac.cloud.ownership('atlas').builds({ spec: 15 }), mac.cloud.ownership('atlas').elsewhere({ spec: 16 })]).toEqual(['out', true, null])
    onMac.edit(16, document => { document.record.title = 'While it was out' }); onPc.edit(16, document => { document.record.problem = 'Meanwhile' })
    await settle(pc)
    expect(await mac.signIn()).toBe('waiting')
    expect(mac.cloud.view().projects).toEqual([])
    await letIn(pc, mac)
    await settle(mac, pc)
    sameProjects(onMac, onPc)
    expect([title(onPc, 16), onMac.spec(16).record.problem, mac.cloud.ownership('atlas').builds({ spec: 15 }), pc.cloud.ownership('PC-atlas').elsewhere({ spec: 15 })]).toEqual(['While it was out', 'Meanwhile', true, 'Mac'])
  })
})

describe('when something fails', () => {
  it('ends the same whichever request loses its answer, does not arrive or is asked for too soon', async () => {
    for (const when of ['before', 'after', 'slow'] as const) {
      for (let step = 0; step < 14; step++) {
        server = startFakeCloud()
        const { onMac, onPc } = await twoComputers()
        onMac.edit(16, document => { document.record.title = 'From the Mac' }); onMac.set('spec/18', spec(18, 'New on the Mac'))
        onPc.edit(16, document => { document.record.problem = 'From the PC' }); onPc.set('spec/18', spec(18, 'New on the PC'))
        let left = step
        const real = server.fetch
        server.fetch = real
        const count = server.requests.length
        const stop = vi.spyOn(server.requests, 'push').mockImplementation((...names: string[]) => { if (left-- === 0) server.failNext(when, { times: 1 }); return Array.prototype.push.apply(server.requests, names) })
        await mac.cloud.sync().catch(() => undefined); pc.restart(); await pc.cloud.sync().catch(() => undefined)
        stop.mockRestore()
        if (when === 'slow') { mac.clock += 31_000; pc.clock += 31_000 } else mac.restart()
        await settle(mac, pc)
        sameProjects(onMac, onPc)
        expect([when, step, server.requests.length > count, [18, 19].map(number => title(onMac, number)).sort(), title(onMac, 16), onMac.spec(16).record.problem]).toEqual([when, step, true, ['New on the Mac', 'New on the PC'], 'From the Mac', 'From the PC'])
      }
    }
  }, 60_000)
  it('goes on where it was after being closed in the middle of writing, and still tells what collided', async () => {
    for (let step = 0; step < 6; step++) {
      server = startFakeCloud()
      const { onMac, onPc } = await twoComputers()
      for (const number of [15, 16, 17]) { onMac.edit(number, document => { document.card.priority = 'high'; document.record.title = `Mac ${number}` }); onPc.edit(number, document => { document.card.priority = 'low' }) }
      onMac.set('spec/18', spec(18, 'New on the Mac')); onPc.set('spec/18', spec(18, 'New on the PC'))
      await mac.cloud.sync()
      onPc.crashAtWrite = step
      await pc.cloud.sync()
      onPc.crashAtWrite = null
      pc.restart()
      await settle(pc, mac)
      sameProjects(onMac, onPc)
      expect([step, pc.cloud.view().conflicts.map(conflict => [conflict.about.key, conflict.other]).sort(), [18, 19].map(number => title(onPc, number))]).toEqual([step, [['15', 'low'], ['16', 'low'], ['17', 'low']], ['New on the Mac', 'New on the PC']])
    }
  }, 60_000)
  it('loses nothing when the server goes back to an earlier copy', async () => {
    const { onMac, onPc } = await twoComputers()
    const backup = structuredClone(server.data)
    onMac.edit(16, document => { document.record.title = 'After the copy' }); onMac.set('spec/18', spec(18, 'New after the copy'))
    await settle(mac, pc)
    onPc.edit(17, document => { document.record.title = 'Also after' })
    await settle(pc, mac)
    await mac.cloud.ownership('atlas').claim({ spec: 15 }); onMac.checkouts.add('spec/15'); onMac.edit(15, document => { document.record.state = 'building' })
    await settle(mac, pc)
    Object.assign(server.data, structuredClone(backup))
    onPc.edit(17, document => { document.card.priority = 'high' })
    await settle(mac, pc)
    sameProjects(onMac, onPc)
    expect([title(onMac, 16), title(onMac, 17), title(onMac, 18), onMac.spec(17).card.priority, pc.cloud.ownership('PC-atlas').elsewhere({ spec: 15 }), pc.cloud.view().profiles[0]!.sync.pending]).toEqual(['After the copy', 'Also after', 'New after the copy', 'high', 'Mac', 0])
  })
  it('reads and does not write a profile of a newer Specrails', async () => {
    const { onMac, onPc, profile } = await twoComputers()
    server.data.profiles.get(profile)!.format = 3
    onPc.edit(16, document => { document.record.title = 'From an older one' })
    await settle(pc)
    expect(pc.cloud.view().profiles[0]!.sync).toMatchObject({ state: 'attention', problem: { code: 'format' } })
    expect([title(onMac, 16), title(onPc, 16)]).toEqual(['Sixteen', 'From an older one'])
    expect(await code(pc.cloud.ownership('PC-atlas').claim({ spec: 16 }))).toBe('cloud-not-ready')
  })
  it('goes on with the rest when one document is too large', async () => {
    const { onMac, onPc } = await twoComputers()
    onMac.edit(15, document => { document.record.problem = 'x'.repeat(3 * 1024 * 1024) }); onMac.edit(16, document => { document.record.title = 'Small' })
    await settle(mac, pc)
    expect([title(onPc, 16), mac.cloud.view().profiles[0]!.sync.problem?.code, await code(mac.cloud.ownership('atlas').claim({ spec: 16 }))]).toEqual(['Small', 'too_large', 'ok'])
  })
  it('sends many documents in several batches', async () => {
    const { onMac, onPc } = await twoComputers()
    for (let number = 20; number < 270; number++) onMac.set(`spec/${number}`, spec(number, `Number ${number}`))
    await settle(mac, pc)
    sameProjects(onMac, onPc)
    expect(onPc.documents.size).toBe(255)
  })
})

describe('settings of the app', () => {
  it('follow the person, and on a new computer the ones they already had win', async () => {
    mac = testComputer('Mac', server); pc = testComputer('PC', server)
    mac.preferences = { ui_language: 'es', ui_theme: 'galaxy' }; pc.preferences = { ui_language: 'en', summary_language: 'en' }
    await mac.signIn(); await mac.cloud.createProfile('Personal'); await mac.cloud.sync()
    await pc.signIn(); await letIn(mac, pc); await settle(pc, mac)
    expect([pc.preferences, mac.preferences]).toEqual([{ ui_language: 'es', ui_theme: 'galaxy', summary_language: 'en' }, { ui_language: 'es', ui_theme: 'galaxy', summary_language: 'en' }])
    pc.preferences = { ...pc.preferences, ui_theme: 'graphite' }
    await settle(pc, mac)
    expect(mac.preferences.ui_theme).toBe('graphite')
  })
})

const nextDay = (computer: TestComputer): void => { computer.clock += 24 * 3_600_000 }
const sync = (computer: TestComputer, index = 0) => computer.cloud.view().profiles[index]!.sync
const removedFromHere = (computer: TestComputer, projectId: string): void => { computer.db.prepare('DELETE FROM projects WHERE id = ?').run(projectId); computer.projects.delete(projectId); computer.cloud.projectGone(projectId) }

describe('the same action, asked again while it is under way', () => {
  it('puts a project in the cloud once', async () => {
    const { profile } = await twoComputers()
    mac.addProject('beta').set('spec/1', spec(1, 'One'))
    const [one, other] = await Promise.all([mac.cloud.share('beta', profile), mac.cloud.share('beta', profile)])
    expect([one === other, mac.cloud.view().projects.filter(project => project.projectId === 'beta')]).toEqual([true, [expect.objectContaining({ id: one })]])
    expect(await code(mac.cloud.share('beta', profile))).toBe('already_shared')
  })
  it('clones once, and opens one project only', async () => {
    const { cloudId } = await twoComputers(), third = testComputer('Mini', server)
    await third.signIn(); await letIn(mac, third)
    expect(await Promise.all([third.cloud.open(cloudId, { destination: '/Mini/a' }), third.cloud.open(cloudId, { destination: '/Mini/a' })])).toEqual(['Mini-atlas', 'Mini-atlas'])
    expect(third.clones).toHaveLength(1)
    await third.cloud.leave(cloudId)
    for (const name of ['one', 'two']) third.addProject(name, 'github.com/acme/atlas')
    expect(await Promise.all(['one', 'one', 'two'].map(projectId => code(third.cloud.open(cloudId, { projectId }))))).toEqual(['ok', 'ok', 'already_shared'])
    expect(third.cloud.view().projects.map(project => project.projectId)).toEqual(['one'])
  })
  it('says which of its other repositories could not be cloned, once, and opens it all the same', async () => {
    const { profile } = await twoComputers(), beta = mac.addProject('beta')
    const repositories = [{ id: 'main', name: 'beta', remote: 'github.com/acme/beta', primary: true }, ...['api', 'web', 'docs'].map(name => ({ id: name, name, remote: name === 'docs' ? null : `github.com/acme/${name}`, primary: false }))]
    beta.read = known => new Map([...MemoryProject.prototype.read.call(beta, known), ['meta', known('meta') ?? { name: 'beta', repositories }]])
    const id = await mac.cloud.share('beta', profile)
    await settle(mac, pc)
    pc.unreadable = ['github.com/acme/web']
    const projectId = await pc.cloud.open(id, { destination: '/PC/beta' })
    expect(pc.clones.slice(-3)).toEqual(['github.com/acme/beta', 'github.com/acme/api', 'github.com/acme/web'])
    // One that is on no server cannot be cloned either.
    expect(pc.cloud.view().recent).toEqual([expect.objectContaining({ code: 'not_cloned', projectId, names: ['web', 'docs'] })])
    await settle(pc, mac)
    expect([pc.cloud.view().recent.length, mac.cloud.view().recent, pc.cloud.view().projects.find(project => project.id === id)?.projectId]).toEqual([1, [], projectId])
  })
  it('is another one when it says something else: it waits, and never answers for what was not done', async () => {
    const { profile, cloudId } = await twoComputers(), third = testComputer('Mini', server)
    const work = await mac.cloud.createProfile('Work')
    mac.addProject('beta')
    expect(await Promise.all([code(mac.cloud.share('beta', profile)), code(mac.cloud.share('beta', work))])).toEqual(['ok', 'already_shared'])
    expect(mac.cloud.view().projects.find(({ projectId }) => projectId === 'beta')!.profileId).toBe(profile)
    await third.signIn(); await letIn(mac, third)
    third.addProject('other', 'github.com/acme/other')
    // The first one cannot be; the second is not dragged with it.
    expect(await Promise.all([code(third.cloud.open(cloudId, { projectId: 'other' })), code(third.cloud.open(cloudId, { destination: '/Mini/a' }))])).toEqual(['other_repository', 'ok'])
  })
  it('does not let two actions give one project to two in the cloud', async () => {
    const { profile, cloudId } = await twoComputers(), third = testComputer('Mini', server)
    await third.signIn(); await letIn(mac, third); await mac.cloud.createProfile('Work'); await settle(mac, third)
    third.addProject('one', 'github.com/acme/atlas')
    const second = third.cloud.view().profiles.find(({ id }) => id !== profile)!.id
    expect((await Promise.all([code(third.cloud.open(cloudId, { projectId: 'one' })), code(third.cloud.share('one', second))])).sort()).toEqual(['already_shared', 'ok'])
    expect(third.cloud.view().projects.filter(project => project.projectId === 'one')).toHaveLength(1)
  })
})

describe('putting a project in the cloud', () => {
  it('is done once it is written down: the rounds take what did not get there, with what is under way', async () => {
    const { profile } = await twoComputers(), beta = mac.addProject('beta')
    // Its pull request is open: this computer goes on watching it, whether its checkout is still there or not.
    beta.set('spec/1', spec(1, 'One', 'delivered'))
    server.failNext('before', { path: /acquire/ })
    expect(await code(mac.cloud.share('beta', profile))).toBe('ok')
    expect(sync(mac).state).toBe('offline')
    await settle(mac, pc)
    expect([sync(mac), mac.cloud.ownership('beta').builds({ spec: 1 }), pc.cloud.view().projects.some(({ name }) => name === 'beta')]).toEqual([expect.objectContaining({ state: 'synced', pending: 0 }), true, true])
  })
  it('changes nothing when its profile cannot be brought first', async () => {
    const { profile } = await twoComputers()
    mac.addProject('beta')
    server.offline = true
    expect(await code(mac.cloud.share('beta', profile))).toMatch(/cannot be reached/)
    server.offline = false; server.data.profiles.get(profile)!.format = 3; mac.projects.get('atlas')!.edit(15, document => { document.record.title = 'Not published' })
    await expect(mac.cloud.share('beta', profile)).rejects.toMatchObject({ code: 'refused', detail: 'format' })
    expect(mac.cloud.view().projects.map(project => project.projectId)).toEqual(['atlas'])
  })
  it('does not depend on what is wrong with another project', async () => {
    const { onMac, onPc, profile } = await twoComputers()
    mac.addProject('beta')
    onMac.edit(15, document => { document.record.problem = 'x'.repeat(3 * 1024 * 1024) })
    await mac.cloud.sync()
    expect([sync(mac).problem, await code(mac.cloud.share('beta', profile))]).toEqual([{ code: 'too_large', detail: 'atlas #15' }, 'ok'])
    // Nor does opening it, or putting there the copy of another computer, with a project whose files cannot be used.
    const id = mac.cloud.view().projects.find(({ projectId }) => projectId === 'beta')!.id
    onPc.documents.clear(); onPc.boardRevision = 0
    await pc.cloud.sync()
    expect([sync(pc).problem, await code(pc.cloud.open(id, { destination: '/PC/beta' }))]).toEqual([{ code: 'local', detail: 'atlas: its board went back to an earlier copy' }, 'ok'])
    await pc.cloud.leave(id); pc.addProject('beta')
    expect([sync(pc).problem?.code, await pc.cloud.share('beta', profile), onPc.documents.size]).toEqual(['local', id, 0])
  })
  it('is never put together with another project of the same repository', async () => {
    const { profile } = await twoComputers(), remote = 'github.com/acme/all', named = (computer: TestComputer): Array<[string, string | null]> => computer.cloud.view().projects.filter(({ name }) => name !== 'atlas').map(({ name, projectId }) => [name, projectId])
    mac.addProject('ops', remote).set('spec/1', spec(1, 'Of ops')); await mac.cloud.share('ops', profile)
    await settle(mac, pc)
    const web = pc.addProject('web', remote); web.set('spec/1', spec(1, 'Of the web'))
    await pc.cloud.share('web', profile); await settle(pc, mac)
    expect([named(pc).sort(), [...web.documents.keys()], title(web, 1)]).toEqual([[['ops', null], ['web', 'web']], ['spec/1'], 'Of the web'])
    // The same one, by its name, whatever else there is of that repository.
    pc.addProject('ops', remote).set('spec/2', spec(2, 'Of the ops of the PC')); await pc.cloud.share('ops', profile); await settle(pc, mac)
    expect([named(pc).sort(), title(mac.projects.get('ops')!, 2), title(pc.projects.get('ops')!, 1)]).toEqual([[['ops', 'ops'], ['web', 'web']], 'Of the ops of the PC', 'Of ops'])
  })
  it('is two when two computers put two projects of a repository there at the same moment', async () => {
    const { profile } = await twoComputers(), remote = 'github.com/acme/all'
    mac.addProject('ops', remote); pc.addProject('web', remote)
    const [ops, web] = await Promise.all([mac.cloud.share('ops', profile), pc.cloud.share('web', profile)])
    await settle(mac, pc)
    expect([ops === web, mac.cloud.view().projects.map(({ name }) => name).sort()]).toEqual([false, ['atlas', 'ops', 'web']])
  })
  it('is one project when two computers do it at the same moment, and another one after taking it out', async () => {
    const { profile } = await twoComputers(), one = spec(1, 'One')
    const [onMac, onPc] = [mac, pc].map(computer => { const project = computer.addProject('beta'); project.set('spec/1', one); return project }) as [MemoryProject, MemoryProject]
    onPc.set('spec/2', spec(2, 'Only on the PC'))
    const [first, second] = await Promise.all([mac.cloud.share('beta', profile), pc.cloud.share('beta', profile)])
    await settle(mac, pc)
    expect([first === second, mac.cloud.view().projects.filter(({ name }) => name === 'beta').length]).toEqual([true, 1])
    sameProjects(onMac, onPc)
    await mac.cloud.remove(first); await settle(mac, pc)
    const again = await mac.cloud.share('beta', profile)
    await settle(mac, pc)
    expect([again === first, [...onMac.documents.keys()], pc.cloud.view().projects.filter(({ name }) => name === 'beta')]).toEqual([false, ['spec/1', 'spec/2'], [expect.objectContaining({ id: again, projectId: null })]])
  })
})

describe('what another computer took out of the cloud meanwhile', () => {
  it('cannot be opened, and no folder is touched', async () => {
    const { cloudId } = await twoComputers(), third = testComputer('Mini', server)
    await third.signIn(); await letIn(mac, third)
    await mac.cloud.remove(cloudId)
    expect([await code(third.cloud.open(cloudId, { path: '/Mini/x?remote=github.com/acme/atlas' })), third.projects.size]).toEqual(['not_found', 0])
  })
  it('is already left, and already removed', async () => {
    const { cloudId, pcProject } = await twoComputers()
    await mac.cloud.remove(cloudId)
    expect([await code(pc.cloud.leave(cloudId)), await code(pc.cloud.leave(cloudId)), await code(mac.cloud.remove(cloudId)), pc.cloud.view().projects]).toEqual(['ok', 'ok', 'ok', []])
    expect(pc.cloud.view().recent).toEqual([expect.objectContaining({ code: 'removed', projectId: pcProject, computer: 'Mac' })])
  })
  it('is told when it goes with its whole profile, and not where the person deleted it', async () => {
    const { profile, pcProject } = await twoComputers()
    server.failNext('after', { path: /^DELETE/ })
    expect(await code(mac.cloud.deleteProfile(profile))).toMatch(/cannot be reached/)
    await settle(mac, pc)
    expect([mac.cloud.view().recent, pc.cloud.view().recent]).toEqual([[], [expect.objectContaining({ code: 'removed', projectId: pcProject, computer: '' })]])
  })
})

describe('taking out of the cloud', () => {
  it('is done once it is written down, whatever became of the answer', async () => {
    const { onMac, cloudId } = await twoComputers()
    server.failNext('after', { path: /POST .*\/changes/ })
    expect(await code(mac.cloud.remove(cloudId))).toBe('ok')
    await settle(mac, pc)
    expect([mac.cloud.view().projects, pc.cloud.view().projects, onMac.documents.size]).toEqual([[], [], 5])
  })
  it('waits while another computer is building in it, the project or its profile', async () => {
    const { onPc, profile, cloudId, pcProject } = await twoComputers()
    await pc.cloud.ownership(pcProject).claim({ spec: 15 }); build(onPc, 15); await pc.cloud.sync()
    expect([await code(mac.cloud.remove(cloudId)), await code(mac.cloud.deleteProfile(profile))]).toEqual(['built-elsewhere', 'built-elsewhere'])
    await expect(mac.cloud.deleteProfile(profile)).rejects.toMatchObject({ details: ['PC'] })
    expect(await code(pc.cloud.deleteProfile(profile))).toBe('ok')
    expect(await code(pc.cloud.deleteProfile(profile))).toBe('not_found')
  })
  it('a folder without a remote is not the project of the cloud that has one', async () => {
    const { cloudId } = await twoComputers(), third = testComputer('Mini', server)
    await third.signIn(); await letIn(mac, third)
    third.addProject('recipes', null)
    for (const from of [{ projectId: 'recipes' }, { path: '/Mini/elsewhere' }]) await expect(third.cloud.open(cloudId, from)).rejects.toMatchObject({ code: 'other_repository', detail: 'github.com/acme/atlas' })
  })
})

describe('a conflict', () => {
  /** The Mac's stands on both. */
  async function collided(change: (project: MemoryProject, says: string) => void = (project, says) => project.edit(15, document => { document.record.problem = says })) {
    const all = await twoComputers()
    change(all.onMac, 'As the Mac says'); change(all.onPc, 'As the PC says')
    await settle(mac, pc)
    return { ...all, conflict: pc.cloud.view().conflicts[0]! }
  }
  const criterionOf = (project: MemoryProject, id = 'C1') => (project.spec(15).record.criteria as JsonObject[]).find(item => item.id === id)

  it('shows what is in force now, and choosing the other twice does it once', async () => {
    const { onMac, onPc, conflict } = await collided((project, says) => project.edit(15, document => { (document.record.criteria as JsonObject[])[0]!.text = says }))
    onMac.edit(15, document => { (document.record.criteria as JsonObject[])[0]!.text = 'Written later' }); await settle(mac, pc)
    expect(pc.cloud.view().conflicts).toEqual([expect.objectContaining({ kept: 'Written later', other: 'As the PC says', inForce: 'cloud', canChoose: true })])
    expect(await Promise.all([code(pc.cloud.resolve(conflict.id, 'other')), code(pc.cloud.resolve(conflict.id, 'other')), code(pc.cloud.resolve('never', 'other'))])).toEqual(['ok', 'ok', 'ok'])
    expect([pc.amended.length, criterionOf(onPc)?.text, pc.cloud.view().conflicts]).toEqual([1, 'As the PC says', []])
  })
  it('that arrives while the person chooses another one is not taken for it', async () => {
    const { onMac, onPc, conflict } = await collided()
    onMac.edit(15, document => { document.record.problem = 'The Mac again' }); await mac.cloud.sync()
    onPc.edit(15, document => { document.record.problem = 'The PC again' })
    let choice: Promise<void> | undefined
    pc.before = request => { if (request.endsWith('/changes')) choice ??= pc.cloud.resolve(conflict.id, 'other') }
    await pc.cloud.sync(); await choice
    expect([onPc.spec(15).record.problem, pc.cloud.view().conflicts.map(({ other }) => other)]).toEqual(['As the PC says', ['The PC again']])
  })
  it('whose place is gone can only be read and closed', async () => {
    const { onMac, onPc, conflict } = await collided()
    onMac.set('spec/15', null); await settle(mac, pc)
    expect(pc.cloud.view().conflicts[0]).toMatchObject({ other: 'As the PC says', kept: null, canChoose: false })
    expect([await code(pc.cloud.resolve(conflict.id, 'other')), onPc.documents.has('spec/15'), pc.cloud.view().conflicts.length]).toEqual(['cannot_choose', false, 1])
    await pc.cloud.resolve(conflict.id, 'in-force')
    expect(pc.cloud.view().conflicts).toEqual([])
  })
  it('of the state of a Spec says what the other side had, and does not move it', async () => {
    const { onMac, onPc, cloudId, pcProject } = await twoComputers()
    await pc.cloud.leave(cloudId)
    const deliver = (project: MemoryProject, prUrl: string): void => { build(project, 15, 'delivered'); project.edit(15, document => { document.record.delivery = { prUrl, commits: [], deliveredAt: '2026-12-02T00:00:00.000Z' } }) }
    await mac.cloud.ownership('atlas').claim({ spec: 15 }); deliver(onMac, 'https://example.test/1'); deliver(onPc, 'https://example.test/2'); await settle(mac)
    await pc.cloud.open(cloudId, { projectId: pcProject }); await settle(pc, mac)
    const [conflict] = pc.cloud.view().conflicts
    // Both delivered it: what is told is the two pull requests, not the state.
    expect(conflict).toMatchObject({ path: ['record', 'delivery'], kept: { prUrl: 'https://example.test/1' }, other: { prUrl: 'https://example.test/2' }, together: { state: 'delivered' }, canChoose: false })
    expect([await code(pc.cloud.resolve(conflict!.id, 'other')), await code(pc.cloud.resolve(conflict!.id, 'in-force')), pc.cloud.view().conflicts]).toEqual(['delivered-elsewhere', 'ok', []])
  })
  it('is over when what gave way is in force after all', async () => {
    const { onMac, onPc, conflict } = await collided()
    onMac.edit(15, document => { document.record.problem = 'As the PC says' }); await settle(mac, pc)
    expect([onPc.spec(15).record.problem, pc.cloud.view().conflicts, await code(pc.cloud.resolve(conflict.id, 'other'))]).toEqual(['As the PC says', [], 'ok'])
    // Changed again later, it does not come back.
    onMac.edit(15, document => { document.record.problem = 'Another day' }); await settle(mac, pc)
    expect(pc.cloud.view().conflicts).toEqual([])
  })
  it('waits while another computer builds that Spec', async () => {
    const { onMac, onPc, conflict } = await collided()
    await mac.cloud.ownership('atlas').claim({ spec: 15 }); build(onMac, 15); await settle(mac, pc)
    expect([await code(pc.cloud.resolve(conflict.id, 'other')), pc.cloud.view().conflicts.length]).toEqual(['built-elsewhere', 1])
    onMac.checkouts.clear(); onMac.edit(15, document => { document.record.state = 'closed' }); await settle(mac, pc)
    expect(await code(pc.cloud.resolve(conflict.id, 'other'))).toBe('ok'); await settle(pc, mac)
    expect([onMac.spec(15).record.problem, onPc.spec(15).record.state]).toEqual(['As the PC says', 'closed'])
  })
  it('stays, and says why, when the app does not take the amendment', async () => {
    const { onMac, conflict } = await collided((project, says) => project.edit(15, document => { (document.record.criteria as JsonObject[])[0]!.text = says }))
    onMac.edit(15, document => { document.record.state = 'closed' }); await settle(mac, pc)
    await expect(pc.cloud.resolve(conflict.id, 'other')).rejects.toMatchObject({ code: 'invalid-state', message: 'This Spec is closed.' })
    expect(pc.cloud.view().conflicts).toHaveLength(1)
  })
  it('of a criterion that only one side retired brings it back as a new one', async () => {
    const { onMac, onPc } = await twoComputers()
    onMac.edit(15, document => { Object.assign((document.record.criteria as JsonObject[])[0]!, { retiredBy: 'A1' }); document.record.amendments = [{ id: 'A1', change: 'retired', criterionId: 'C1', reason: 'R', at: '2026-12-02T00:00:00.000Z', by: 'person', state: 'applied' }] })
    onPc.edit(15, document => { (document.record.criteria as JsonObject[])[0]!.text = 'As the PC says' })
    await settle(mac, pc)
    for (const conflict of pc.cloud.view().conflicts) expect(await code(pc.cloud.resolve(conflict.id, 'other'))).toBe('ok')
    await settle(pc, mac)
    sameProjects(onMac, onPc)
    expect(onMac.spec(15).record.criteria).toEqual(expect.arrayContaining([expect.objectContaining({ text: 'As the PC says' })]))
  })
  it('of a project that is only here now is still the person\'s to settle', async () => {
    const { onMac, onPc, cloudId, pcProject, conflict } = await collided()
    await mac.cloud.remove(cloudId); await settle(mac, pc)
    expect([pc.cloud.view().projects, pc.cloud.view().conflicts, sync(pc).state]).toEqual([[], [expect.objectContaining({ id: conflict.id, projectId: pcProject, about: { kind: 'spec', key: '15', title: 'Fifteen' }, canChoose: true })], 'synced'])
    await pc.cloud.resolve(conflict.id, 'other'); await settle(pc, mac)
    expect([onPc.spec(15).record.problem, onMac.spec(15).record.problem]).toEqual(['As the PC says', 'As the Mac says'])
  })
  it('of the settings of a project is chosen in them, and goes with a project removed from the app', async () => {
    const { onMac, onPc, pcProject } = await twoComputers()
    onMac.set('settings', { budgets: { day: 7 } }); onPc.set('settings', { budgets: { day: 9 } }); await settle(mac, pc)
    const [conflict] = pc.cloud.view().conflicts
    expect([conflict, sync(pc).state]).toEqual([expect.objectContaining({ about: { kind: 'settings' }, path: ['budgets', 'day'], kept: 7, other: 9, canChoose: true }), 'attention'])
    await pc.cloud.resolve(conflict!.id, 'other'); await settle(pc, mac)
    expect([onMac.documents.get('settings'), sync(pc).state]).toEqual([{ budgets: { day: 9 } }, 'synced'])
    onMac.set('settings', { budgets: { day: 1 } }); onPc.set('settings', { budgets: { day: 2 } }); await settle(mac, pc)
    expect(pc.cloud.view().conflicts).toHaveLength(1)
    removedFromHere(pc, pcProject)
    expect(pc.cloud.view().conflicts).toEqual([])
  })
})

describe('what is shown', () => {
  /** What the server answers, before asking it. The connection is taken when a computer starts. */
  let answer: ((request: string) => Response | null) | null
  beforeEach(() => { answer = null; const real = server.fetch; server.fetch = (async (input: string, init?: RequestInit) => answer?.(`${init?.method ?? 'GET'} ${new URL(input).pathname}`) ?? real(input, init)) as typeof fetch })

  it('is never in step when the server could not attend to it', async () => {
    const { onPc } = await twoComputers()
    onPc.edit(15, document => { document.record.title = 'Not published' })
    answer = () => Response.json({ error: 'database_unavailable' }, { status: 503 })
    await settle(pc)
    expect(sync(pc)).toMatchObject({ state: 'offline', pending: 1 })
    answer = request => /changes/.test(request) ? Response.json({ error: 'internal' }, { status: 500 }) : null
    await settle(pc)
    expect(sync(pc)).toMatchObject({ state: 'attention', pending: 1, problem: { code: 'server', detail: 'internal' } })
    answer = null; await settle(pc)
    expect(sync(pc)).toEqual({ state: 'synced', pending: 0, at: expect.any(String) })
  })
  it('is of each profile: one that fails leaves the others in step', async () => {
    const { profile } = await twoComputers(), second = await mac.cloud.createProfile('Work'), beta = mac.addProject('beta')
    beta.set('spec/1', spec(1, 'One'))
    const id = await mac.cloud.share('beta', second); await settle(mac, pc)
    const there = pc.projects.get(await pc.cloud.open(id, { destination: '/PC/beta' }))!
    answer = request => request.includes(`${profile}/changes`) ? new Response('<html>', { status: 502 }) : null
    mac.projects.get('atlas')!.edit(15, document => { document.record.title = 'Later' }); beta.edit(1, document => { document.record.title = 'New' })
    await settle(mac, pc)
    expect([title(there, 1), [sync(mac), sync(mac, 1)].map(({ state, pending }) => [state, pending])]).toEqual(['New', [['offline', 1], ['synced', 0]]])
  })
  it('says that something is on its way as soon as it changes here', async () => {
    const { onPc } = await twoComputers()
    onPc.edit(15, document => { document.record.title = 'Just now' }); pc.cloud.changed()
    expect(sync(pc).state).toBe('syncing')
  })
  it('is not told again when nothing changed, and a window that fails breaks nothing', async () => {
    await twoComputers()
    mac.shown.length = 0
    for (let minute = 0; minute < 10; minute++) { server.pass(61_000); mac.clock += 61_000; await mac.cloud.sync() }
    expect(mac.shown).toEqual([])
    const push = vi.spyOn(mac.shown, 'push').mockImplementation(() => { throw new Error('a window failed') })
    expect(await Promise.all([code(mac.cloud.createProfile('Told late')), code(mac.cloud.sync()), code(mac.cloud.sync())])).toEqual(['ok', 'ok', 'ok'])
    push.mockRestore(); await mac.cloud.sync()
    expect(mac.shown.at(-1)?.profiles.map(({ name }) => name)).toEqual(['Personal', 'Told late'])
  })
  it('says that another computer is still there often enough for nobody to take it for gone, and no more', async () => {
    await twoComputers()
    const seen = (): number => Date.parse(mac.shown.at(-1)!.computers.find(({ name }) => name === 'PC')!.lastSeenAt!)
    await settle(pc, mac); mac.shown.length = 0
    let longest = 0
    for (let minute = 0; minute < 30; minute++) {
      server.pass(60_000); mac.clock += 60_000; pc.clock += 60_000
      await pc.cloud.sync(); await mac.cloud.sync()
      if (mac.shown.length) longest = Math.max(longest, Date.now() + mac.clock - seen())
    }
    expect(longest).toBeGreaterThan(0)
    expect(longest).toBeLessThan(GONE_AFTER_MS)
    expect(mac.shown.length).toBeGreaterThanOrEqual(5)
    expect(mac.shown.length).toBeLessThanOrEqual(7)
  })
  it('is never of another person\'s account', async () => {
    const { onMac } = await twoComputers()
    onMac.edit(15, document => { document.record.problem = 'Of the first account' })
    server.invited.add('eva')
    await mac.cloud.signOut(false); mac.shown.length = 0
    await mac.signIn('eva')
    expect(mac.shown.some(view => view.account?.name === 'eva' && view.session === 'in')).toBe(true)
    expect(JSON.stringify(mac.shown.filter(view => view.account?.name === 'eva'))).not.toMatch(/atlas|Personal/)
    expect([mac.cloud.ownership('atlas').builds({ spec: 16 }), onMac.documents.size]).toEqual([true, 5])
  })
  it('tells of more things that happened than fit in a screen', async () => {
    const { onMac, onPc } = await twoComputers()
    for (let number = 20; number < 45; number++) { onMac.set(`spec/${number}`, spec(number, `Mac ${number}`)); onPc.set(`spec/${number}`, spec(number, `PC ${number}`)) }
    await settle(mac, pc)
    expect(new Set(pc.cloud.view().recent.map(notice => notice.code === 'renumbered' && notice.from)).size).toBe(25)
  })
  it('says which computer is not what it was, and one nobody vouched for only when it lasts', async () => {
    const { profile } = await twoComputers()
    expect(mac.cloud.view().untrusted).toEqual([])
    const listed = [...server.data.devices.values()].find(({ name }) => name === 'PC')!
    // The server lets one in by itself, and changes the key of another.
    server.data.devices.set('00000000-0000-4000-8000-000000000001', { ...listed, id: '00000000-0000-4000-8000-000000000001', name: 'Stranger', token: null })
    listed.publicKey = `AAAA${listed.publicKey.slice(4)}`
    await settle(mac)
    expect(mac.cloud.view().untrusted).toEqual([{ id: listed.id, name: 'PC', why: 'other_key' }])
    nextDay(mac); await settle(mac)
    expect(mac.cloud.view().untrusted.map(({ name, why }) => [name, why]).sort()).toEqual([['PC', 'other_key'], ['Stranger', 'unknown']])
    expect(server.data.profiles.get(profile)!.envelopes.has('00000000-0000-4000-8000-000000000001')).toBe(false)
  })
})

describe('by itself', () => {
  /** What it asks for in so many seconds. They only go by between rounds, and each a little late, as they do. */
  async function requestsIn(computer: TestComputer, seconds: number): Promise<number> {
    server.requests.length = 0
    for (let second = 0; second < seconds; second++) { computer.clock += 1; await vi.advanceTimersByTimeAsync(1000); await roundOver() }
    return server.requests.length
  }
  async function started(computer: TestComputer): Promise<void> { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] }); computer.cloud.start(); await roundOver(); await requestsIn(computer, 20) }
  afterEach(() => { vi.useRealTimers() })

  it('asks once where its profiles are, each time, also when it looks at everything', async () => {
    await twoComputers()
    await started(mac)
    await requestsIn(mac, 60)
    const asked = server.requests.reduce<Record<string, number>>((all, request) => ({ ...all, [request]: (all[request] ?? 0) + 1 }), {})
    expect(asked).toEqual({ 'GET /v1/profiles': 6, 'GET /v1/me': 1, 'GET /v1/devices': 1, 'GET /v1/envelopes/missing': 1 })
    await mac.cloud.stop()
  })
  it('asks for little: also with a profile it cannot open, or one it can only read', async () => {
    const { profile } = await twoComputers(), second = await mac.cloud.createProfile('Work')
    server.data.profiles.get(second)!.envelopes.delete([...server.data.devices.values()].find(({ name }) => name === 'PC')!.id)
    server.data.profiles.get(profile)!.format = 3; pc.projects.get('PC-atlas')!.edit(15, document => { document.record.title = 'Not published' })
    await started(pc)
    // A light one every ten seconds, and a whole look every minute.
    expect(await requestsIn(pc, 120)).toBeLessThanOrEqual(12 + 2 * 8)
    expect(pc.cloud.view().profiles.map(({ name, sync: { problem } }) => [name, problem?.code])).toEqual([['Personal', 'format'], [null, 'no_key']])
    await pc.cloud.stop()
  })
  it('looks often while somebody waits to be let in, but not for ever, and whatever its clock does', async () => {
    await twoComputers()
    await started(mac)
    mac.clock -= 24 * 3_600_000
    const third = testComputer('Mini', server); await third.signIn()
    await requestsIn(mac, 60)
    expect(mac.cloud.view().computers.map(({ name }) => name)).toContain('Mini')
    const often = await requestsIn(mac, 60)
    await requestsIn(mac, 10 * 60)
    // Everything every three seconds; then a light one every ten, and everything every minute.
    expect([often, await requestsIn(mac, 60)]).toEqual([20 * 4, 6 + 3])
    await mac.cloud.stop()
  })
  it('does not make who opens a window wait for the round of when nobody looked', async () => {
    const { onMac, onPc } = await twoComputers()
    pc.watched = false
    await started(pc)
    onMac.edit(15, document => { document.record.title = 'While nobody looked' })
    await mac.cloud.sync()
    await requestsIn(pc, 15)
    expect(onPc.spec(15)?.record.title).toBe('Fifteen')
    pc.watched = true; pc.cloud.looked()
    await requestsIn(pc, 1)
    expect(onPc.spec(15)?.record.title).toBe('While nobody looked')
    // Many windows, or one that comes and goes, ask for nothing more.
    const usual = await requestsIn(pc, 60)
    for (let times = 0; times < 5; times++) pc.cloud.looked()
    expect(await requestsIn(pc, 60)).toBeLessThanOrEqual(usual)
    await pc.cloud.stop()
  })
  describe('with a server that fails', () => {
    const FIVE_MINUTES = 300
    /** An agent that is working: something of its Spec changes every four seconds. */
    async function requestsWhileWorking(computer: TestComputer, seconds: number): Promise<number> {
      let asked = 0
      for (let second = 0; second < seconds; second += 4) {
        onMac.edit(15, document => { document.record.title = `Step ${second}` }); computer.cloud.ownership('atlas').publish()
        asked += await requestsIn(computer, 4)
      }
      return asked
    }
    let onMac: MemoryProject, onPc: MemoryProject
    const sync = (computer: TestComputer): string => { const { state, pending } = computer.cloud.view().profiles[0]!.sync; return `${state} ${pending}` }
    beforeEach(async () => { ({ onMac, onPc } = await twoComputers()); await started(mac) })
    afterEach(async () => { vi.mocked(Math.random).mockRestore?.(); await mac.cloud.stop() })

    it.each([
      // Usually, 45 in five minutes, and 315 with an agent working.
      ['everything', /./, 12, 12], ['which profiles there are', /profiles$/, 35, 35], ['which computers there are', /devices$/, 40, 40],
      ['what is in a profile', /changes/, 45, 45 + 45 + 15], ['what is written', /^POST .*changes/, 45, 45 + 45 + 45],
    ].flatMap(row => [[0, ...row], [0.999, ...row]] as Array<[number, string, RegExp, number, number]>))('asks for less, never for more (%s), while it fails with %s, and gets in step by itself after', async (chance, _, path, looking, working) => {
      vi.spyOn(Math, 'random').mockReturnValue(chance)
      server.failNext('broken', { times: 10_000, path })
      expect(await requestsIn(mac, FIVE_MINUTES)).toBeLessThanOrEqual(looking)
      expect(await requestsWhileWorking(mac, FIVE_MINUTES)).toBeLessThanOrEqual(working)
      server.mend()
      await requestsIn(mac, 75)
      expect(sync(mac)).toBe('synced 0')
      expect(await requestsIn(mac, 60)).toBe(6 + 3)
      await pc.cloud.sync()
      expect(title(onPc, 15)).toBe('Step 296')
    })
    it('asks again when it was going to after a failure on its own, and not for everything', async () => {
      // The ones before, that were attended after, do not count.
      for (let time = 0; time < 3; time++) {
        server.failNext('broken', { path: /profiles$/ })
        expect(await requestsIn(mac, 10)).toBe(1)
        expect(sync(mac)).toBe('offline 0')
        await requestsIn(mac, 10)
        expect(server.requests[0]).toBe('GET /v1/profiles')
        expect(sync(mac)).toBe('synced 0')
        await requestsIn(mac, 40)
      }
    })
    it('goes on counting what changes here while it is left alone', async () => {
      server.offline = true
      await requestsIn(mac, 60)
      vi.spyOn(Math, 'random').mockReturnValue(0.99); mac.cloud.looked(); await requestsIn(mac, 1)
      onMac.edit(15, document => { document.record.title = 'Meanwhile' }); mac.cloud.ownership('atlas').publish()
      expect(await requestsIn(mac, 10)).toBe(0)
      expect(sync(mac)).toBe('offline 1')
    })
    it('does not make anybody who asks for something wait', async () => {
      vi.spyOn(Math, 'random').mockReturnValue(0.99)
      const asks: Array<() => unknown> = [() => mac.cloud.sync(), () => mac.cloud.looked(), () => mac.cloud.renameProfile(server.data.profiles.keys().next().value!, 'Mine')]
      for (const ask of asks) {
        server.offline = true
        await requestsIn(mac, 150)
        server.offline = false
        // Left alone, until somebody comes.
        expect(sync(mac)).toBe('offline 0')
        await ask(); await requestsIn(mac, 1)
        expect(sync(mac)).toBe('synced 0')
      }
    })
    it('is not left alone for a network that this computer does not have', async () => {
      server.offline = 'no network'
      expect(await requestsIn(mac, FIVE_MINUTES)).toBe(30)
      server.offline = false
      await requestsIn(mac, 10)
      expect(sync(mac)).toBe('synced 0')
    })
    it('asks again for who asked while a round was failing', async () => {
      vi.spyOn(Math, 'random').mockReturnValue(0.99)
      server.offline = true
      await requestsIn(mac, 150)
      let fail = (): void => undefined
      const failing = new Promise<void>(resolve => { fail = resolve })
      const asking = new Promise<void>(asks => { mac.before = () => { asks(); return failing } }), first = mac.cloud.sync()
      await asking
      const second = mac.cloud.sync()
      fail(); await first
      server.offline = false
      await second
      expect(sync(mac)).toBe('synced 0')
      mac.before = null
    })
    it('attends to who opens a window while a round is failing, or while only a profile is left alone', async () => {
      vi.spyOn(Math, 'random').mockReturnValue(0.99)
      server.offline = true
      await requestsIn(mac, 150)
      let fail = (): void => undefined
      const failing = new Promise<void>(resolve => { fail = resolve })
      const asking = new Promise<void>(asks => { mac.before = () => { asks(); return failing } })
      for (let second = 0; second < 90; second++) { mac.clock += 1; await vi.advanceTimersByTimeAsync(1000) }
      await asking
      mac.cloud.looked()
      // It comes back while that one waits for an answer that it will not have.
      mac.before = null; server.offline = false; server.failNext('before')
      fail(); await roundOver()
      expect(sync(mac)).toBe('synced 0')

      server.failNext('broken', { times: 10_000, path: /changes/ })
      await requestsWhileWorking(mac, 152)
      server.mend()
      expect(sync(mac)).toMatch(/^attention/)
      mac.cloud.looked()
      await requestsIn(mac, 1)
      expect(sync(mac)).toBe('synced 0')
    })
    it('says that a profile is in step when what the person does brings it there, and forgets that it failed', async () => {
      vi.spyOn(Math, 'random').mockReturnValue(0.99)
      const profile = server.data.profiles.keys().next().value!
      server.failNext('before', { times: 10_000, path: /changes/ })
      await requestsWhileWorking(mac, 200)
      server.mend()
      expect(sync(mac)).toBe('offline 1')
      mac.addProject('shop').set('spec/1', spec(1, 'One')); await mac.cloud.share('shop', profile)
      await requestsIn(mac, 11)
      expect(sync(mac)).toBe('synced 0')
      await requestsIn(mac, 600)
      // One failure, long after.
      server.failNext('broken', { path: /changes/ })
      onMac.edit(15, document => { document.record.title = 'Long after' }); mac.cloud.ownership('atlas').publish()
      await requestsIn(mac, 1)
      expect(sync(mac)).toMatch(/^attention/)
      await requestsIn(mac, 11)
      expect(sync(mac)).toBe('synced 0')
    })
    it.each([
      ['signing out', 'a long failure', 15], ['signing out', 'a failure on its own', 3], ['leaving a project', 'a long failure', 15], ['leaving a project', 'a failure on its own', 3],
    ])('publishes what is here before %s, after %s', async (action, failure, seconds) => {
      vi.spyOn(Math, 'random').mockReturnValue(0.99)
      if (failure === 'a long failure') { server.offline = true; await requestsIn(mac, 150); server.offline = false }
      else { server.failNext('broken', { path: /profiles$/ }); await requestsIn(mac, 10) }
      onMac.edit(15, document => { document.record.title = 'The last one' })
      await requestsIn(mac, seconds)
      expect(sync(mac)).toMatch(/^offline/)
      if (action === 'signing out') await mac.cloud.signOut(false); else await mac.cloud.leave(mac.cloud.view().projects[0]!.id)
      await pc.cloud.sync()
      expect(title(onPc, 15)).toBe('The last one')
    })
    it.each([
      ['does not answer when it is asked which profiles there are', 'before', /profiles$/], ['fails when it is asked which profiles there are', 'broken', /profiles$/], ['fails with what is in a profile', 'broken', /changes/],
    ] as const)('publishes what has just changed here before signing out, although the server %s, once', async (_, how, path) => {
      onMac.edit(15, document => { document.record.title = 'The last one' })
      server.failNext(how, { path })
      await mac.cloud.signOut(false)
      expect(mac.cloud.view().session).toBe('out')
      await pc.cloud.sync()
      expect(title(onPc, 15)).toBe('The last one')
    })
    it('asks for nothing when a window is opened while Specrails closes', async () => {
      server.offline = true
      await requestsIn(mac, 60)
      let fail = (): void => undefined
      const failing = new Promise<void>(resolve => { fail = resolve })
      const asking = new Promise<void>(asks => { mac.before = () => { asks(); return failing } })
      for (let second = 0; second < 90; second++) { mac.clock += 1; await vi.advanceTimersByTimeAsync(1000) }
      await asking
      const stopped = mac.cloud.stop()
      await vi.advanceTimersByTimeAsync(5_000); await stopped
      let more = 0
      mac.before = () => { more++ }
      mac.cloud.looked()
      // The one that was waiting has no answer either.
      fail(); await vi.advanceTimersByTimeAsync(120_000)
      expect(more).toBe(0)
    })
    it('does not hold what failed with the account of somebody against the one of another person', async () => {
      server.failNext('broken', { times: 10_000, path: /changes/ })
      await requestsWhileWorking(mac, 60)
      await mac.cloud.signOut(true)
      server.mend(); server.invited.add('eva')
      await mac.signIn('eva'); await requestsIn(mac, 60)
      const asked = await requestsIn(mac, 60)
      server.requests.length = 0
      for (let second = 0; second < 60; second++) { if (second % 5 === 0) mac.cloud.looked(); mac.clock += 1; await vi.advanceTimersByTimeAsync(1000); await roundOver() }
      expect(server.requests.length).toBe(asked)
    })
    it('takes what is here before signing out, as soon as it can', async () => {
      vi.spyOn(Math, 'random').mockReturnValue(0.99)
      server.failNext('broken', { times: 10_000, path: /changes/ })
      await requestsWhileWorking(mac, 120)
      server.mend()
      onMac.edit(15, document => { document.record.title = 'The last one' })
      await mac.cloud.signOut(false)
      await pc.cloud.sync()
      expect(title(onPc, 15)).toBe('The last one')
    })
    it('leaves alone only the profile that it fails with', async () => {
      const second = await mac.cloud.createProfile('Work'), first = [...server.data.profiles.keys()].find(id => id !== second)!
      const other = mac.addProject('shop'); other.set('spec/1', spec(1, 'One')); await mac.cloud.share('shop', second)
      await requestsIn(mac, 20)
      server.failNext('broken', { times: 10_000, path: new RegExp(`${first}/changes`) })
      await requestsWhileWorking(mac, 120)
      other.edit(1, document => { document.record.title = 'Of the other' }); mac.cloud.ownership('shop').publish()
      await requestsIn(mac, 2)
      expect(mac.cloud.view().profiles.map(({ name, sync: { pending } }) => [name, pending])).toEqual([['Personal', 1], ['Work', 0]])
    })
  })
  describe('with a server that asks to be left alone', () => {
    const sync = (computer: TestComputer) => computer.cloud.view().profiles[0]!.sync, MINUTE = 60
    let onMac: MemoryProject, onPc: MemoryProject
    beforeEach(async () => { ({ onMac, onPc } = await twoComputers()); await started(mac); await requestsIn(mac, 60) })
    afterEach(async () => { await mac.cloud.stop() })

    it.each([['which profiles there are', /profiles$/], ['who it is', /me$/], ['who has no keys', /missing$/], ['what is in a profile', /GET .*changes/], ['what is written', /POST .*changes/]])('asks for nothing until then, says nothing of it and gets in step by itself (%s)', async (_, path) => {
      const told = vi.mocked(console.error).mock.calls.length
      onPc.edit(16, document => { document.record.title = 'From the PC' }); await pc.cloud.sync(); server.requests.length = 0
      server.failNext('slow', { path, retryInMs: 5 * MINUTE * 1000 })
      const refused = (): boolean => path.test(server.requests.at(-1) ?? '')
      for (let second = 0; second < 70 && !refused(); second++) { onMac.edit(15, document => { document.record.title = `Step ${second}` }); mac.cloud.ownership('atlas').publish(); await requestsIn(mac, 1) }
      expect(refused()).toBe(true)
      onMac.edit(15, document => { document.record.title = 'The last one' }); mac.cloud.ownership('atlas').publish()
      expect(await requestsIn(mac, 4 * MINUTE + 50)).toBe(0)
      expect([mac.cloud.view().session, sync(mac)]).toEqual(['in', { state: 'syncing', pending: 1, at: expect.any(String) }])
      expect(vi.mocked(console.error).mock.calls).toHaveLength(told)
      server.mend(); await requestsIn(mac, 75); await pc.cloud.sync()
      expect([sync(mac).state, title(onPc, 15), title(onMac, 16)]).toEqual(['synced', 'The last one', 'From the PC'])
      expect(await requestsIn(mac, 60)).toBe(6 + 3)
    })
    it('tells the person when it is they who ask, and asks no sooner for that', async () => {
      server.failNext('slow', { retryInMs: 2 * MINUTE * 1000 })
      const refused = { name: 'CloudRefusal', code: 'slow_down' }
      await expect(mac.cloud.sync()).rejects.toMatchObject(refused)
      server.requests.length = 0
      for (const work of [mac.cloud.sync(), mac.cloud.createProfile('Work'), mac.cloud.renameComputer(mac.session.deviceId()!, 'Other'), mac.cloud.signOut(false)]) await expect(work).rejects.toMatchObject(refused)
      expect(await code(mac.cloud.ownership('atlas').claim({ spec: 15 }))).toBe('cloud-slow-down')
      mac.cloud.looked()
      expect([server.requests, await requestsIn(mac, MINUTE), mac.cloud.view().session]).toEqual([[], 0, 'in'])
      await requestsIn(mac, 75)
      expect([await code(mac.cloud.ownership('atlas').claim({ spec: 15 })), await code(mac.cloud.createProfile('Work')), await code(mac.cloud.sync())]).toEqual(['ok', 'ok', 'ok'])
    })
    it('goes on in an hour, although it says a year', async () => {
      server.failNext('slow', { retryInMs: 365 * 24 * 3_600_000 })
      await requestsIn(mac, 15)
      mac.clock += 3_500
      expect(await requestsIn(mac, 60)).toBe(0)
      mac.clock += 3_600_000
      await requestsIn(mac, 75)
      expect(sync(mac).state).toBe('synced')
    })
  })
  it('stops when it is told to, and waits for what it was doing', async () => {
    const { onMac, onPc } = await twoComputers(), failures: unknown[] = [], note = (error: unknown): void => { failures.push(error) }
    const turn = (): Promise<void> => new Promise(resolve => setImmediate(resolve))
    // What it waits for is the round: here its limit never comes.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    process.on('unhandledRejection', note)
    onMac.edit(15, document => { document.record.title = 'Last' })
    let answer = (): void => undefined, over = false
    const answered = new Promise<void>(resolve => { answer = resolve }), sending = new Promise<void>(sent => { mac.before = request => { if (/^POST .*changes$/.test(request)) { sent(); return answered } } })
    mac.cloud.start(); await sending
    const stopping = mac.cloud.stop().then(() => { over = true })
    await turn()
    expect(over).toBe(false)
    answer(); await stopping
    expect(vi.getTimerCount()).toBe(0)
    mac.db.close()
    await pc.cloud.sync()
    expect(title(onPc, 15)).toBe('Last')
    // Closed at once, in the middle.
    onPc.edit(16, document => { document.record.title = 'Cut' }); pc.cloud.start()
    const cut = pc.cloud.stop(); pc.db.close(); await cut
    // What nobody caught is told when the turn ends.
    await turn()
    process.off('unhandledRejection', note)
    expect(failures).toEqual([])
  })
  it('stops too when the server never answers', async () => {
    await twoComputers()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    mac.before = () => new Promise(() => undefined)
    mac.cloud.start()
    const stopping = mac.cloud.stop()
    await vi.advanceTimersByTimeAsync(3_000)
    await stopping
  })
})

describe('signed out', () => {
  it('leaves alone what another computer was building, until the person starts it here', async () => {
    const { onMac, onPc, pcProject } = await twoComputers(), here = mac.cloud.ownership('atlas'), there = pc.cloud.ownership(pcProject)
    await there.claim({ spec: 15 }); build(onPc, 15); await here.claim({ spec: 16 }); build(onMac, 16); await settle(pc, mac)
    await mac.cloud.signOut(false)
    expect([here.builds({ spec: 15 }), here.elsewhere({ spec: 15 }), here.builds({ spec: 16 }), here.builds({ spec: 17 })]).toEqual([false, null, true, true])
    expect(await code(here.claim({ spec: 15 }))).toBe('ok'); build(onMac, 15)
    expect(here.builds({ spec: 15 })).toBe(true)
    await mac.signIn(); await letIn(pc, mac); await settle(mac, pc)
    // Two built it: the one that has its turn goes on, and the other is told.
    expect([here.elsewhere({ spec: 15 }), here.builds({ spec: 16 }), mac.lost]).toEqual(['PC', true, [{ projectId: 'atlas', item: { spec: 15 }, computer: 'PC' }]])
  })
  it('a copy of another computer\'s files is not that computer: what that one builds is not taken from it', async () => {
    const { onMac, pcProject } = await twoComputers()
    await mac.cloud.ownership('atlas').claim({ spec: 15 }); build(onMac, 15); await settle(mac, pc)
    // From here on the Mac's files are those of a new computer (`identity-file.ts`), and the Mac is somewhere else, building.
    const original = structuredClone(mac.identity.read()!)
    mac.identity.write(null); mac.identity.copies = () => [original]; mac.restart()
    expect(mac.cloud.ownership('atlas').builds({ spec: 15 })).toBe(false)
    await mac.signIn(); await letIn(pc, mac); await settle(mac, pc)
    expect([mac.cloud.view().session, mac.cloud.ownership('atlas').elsewhere({ spec: 15 }), pc.cloud.ownership(pcProject).elsewhere({ spec: 15 })]).toEqual(['in', 'Mac', 'Mac'])
    expect([...server.data.profiles.values()][0]!.claims.size && [...[...server.data.profiles.values()][0]!.claims.values()].filter(({ device }) => device === original.device.id)).toHaveLength(1)
  })
})

describe('what the person is told of this computer', () => {
  it('shows its profiles with the answer that lets it in', async () => {
    mac = testComputer('Mac', server); pc = testComputer('PC', server)
    await mac.signIn(); await mac.cloud.createProfile('Personal')
    const recovery = await mac.cloud.createRecovery()
    await pc.signIn()
    // The person may have the code, and says so.
    expect(pc.cloud.view()).toMatchObject({ session: 'waiting', recovery: { exists: true }, profiles: [] })
    await pc.cloud.useRecovery(recovery)
    expect(pc.cloud.view()).toMatchObject({ session: 'in', profiles: [{ name: 'Personal' }] })
  })
  it('shows the first profile on a computer with nothing of its own, until the person chooses', async () => {
    const { profile } = await twoComputers(), third = testComputer('Mini', server), active = (): string => third.cloud.view().active
    await third.signIn()
    expect(active()).toBe('local')
    await letIn(mac, third)
    expect(active()).toBe(profile)
    // Something only of this computer, and no choice made: that is what is there to see.
    third.addProject('own')
    expect(active()).toBe('local')
    third.cloud.setActive('all')
    expect(active()).toBe('all')
    // The one that puts its projects in: what it had was its own.
    expect(mac.cloud.view().active).toBe(profile)
  })
  it('refuses to show a profile for the reason there is', async () => {
    const { profile } = await twoComputers(), third = testComputer('Mini', server), choose = (computer: TestComputer, active: string): Promise<string> => code((async () => computer.cloud.setActive(active))())
    expect(await choose(third, profile)).toBe('signed_out')
    await third.signIn()
    expect([await choose(third, profile), await choose(third, 'all'), await choose(mac, 'gone'), await choose(mac, profile)]).toEqual(['waiting', 'ok', 'not_found', 'ok'])
  })
  it('says that it is out when the person signed out before, and not that something put it out', async () => {
    const { profile, pcProject } = await twoComputers(), here = mac.cloud.ownership('atlas')
    await here.claim({ spec: 15 }); build(mac.projects.get('atlas')!, 15); await settle(mac, pc)
    const [out, taken, deleted] = await Promise.all([code(pc.cloud.signOut(false)), code(pc.cloud.takeOver(pcProject, { spec: 15 })), code(pc.cloud.deleteProfile(profile))])
    expect([out, taken]).toEqual(['ok', 'signed_out'])
    // On a slow computer it sees first that the other one is building in the profile.
    expect(['signed_out', 'built-elsewhere']).toContain(deleted)
    expect([pc.cloud.view().session, pc.cloud.view().signInError]).toEqual(['out', undefined])
  })
  it('takes for removed a project that went with its profile', async () => {
    const { profile, cloudId } = await twoComputers()
    await mac.cloud.deleteProfile(profile)
    expect([await code(pc.cloud.remove(cloudId)), await code(pc.cloud.remove(cloudId))]).toEqual(['ok', 'ok'])
    await pc.cloud.sync()
    expect(pc.cloud.view()).toMatchObject({ profiles: [], projects: [] })
  })
  it('tells what the server could not do from what it did not want', async () => {
    const { profile } = await twoComputers()
    mac.addProject('beta')
    mac.projects.get('atlas')!.edit(15, document => { document.record.title = 'Not published' })
    server.failNext('broken', { path: /^POST .*changes/ })
    expect(await code(mac.cloud.share('beta', profile))).toBe('server')
    expect([mac.cloud.view().projects.map(({ projectId }) => projectId), await code(mac.cloud.share('beta', profile))]).toEqual([['atlas'], 'ok'])
  })
})
