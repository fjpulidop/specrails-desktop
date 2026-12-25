// A chain at night: starting its next Spec takes long, its second Spec waits for the engine, and the app is closed in between.
import { unattended, WORDS, type Unattended } from '../../__fixtures__/unattended'
import { afterEach, describe, expect, it } from 'vitest'
import { PERSON } from '../../../specs/domain/spec-history'
import type { SpecChange } from '../../../specs/runtime/spec-records'
import type { ChainPorts } from '../../runtime/chain-build'
import { chainViews, createChain, launchChainByPerson } from '../../runtime/chain-service'

let app: Unattended
afterEach(async () => { await app.ends() })

/** Two Specs in a chain, launched. `takes`: how long it takes to start one of them, in minutes. */
async function chain(takes: () => number): Promise<{ specs: number[]; chains: ChainPorts }> {
  app = await unattended({ places: 2, projects: ['shop', 'blog'] })
  const specs = [app.rail('shop', { launch: false }), app.rail('shop', { launch: false })], { env } = app.projects.get('shop')!
  createChain(env, { name: 'Checkout', specs })
  launchChainByPerson(PERSON, env, 'K1')
  const chains: ChainPorts = {
    projects: () => [...app.projects.values()],
    start: async (name, _env, _chain, { id }) => { const minutes = takes(); if (minutes) await new Promise(resolve => { setTimeout(resolve, minutes * 60_000) }); app.launch(name, id); return {} as SpecChange },
    changed: () => {}, moved: () => {}, now: () => new Date(),
  }
  await app.closesApp()
  await app.opensApp(chains)
  return { specs, chains }
}

describe('a chain at night', () => {
  it('whose next Spec takes ten minutes to start leaves the others alone', async () => {
    let minutes = 0
    await chain(() => minutes)
    await app.goesBy({ minutes: 10 })
    // The remote does not answer while the second one is cut, and a Spec of another project ends its turns meanwhile.
    minutes = 10
    const other = app.rail('blog')
    app.engine.answers = turn => app.turnsOf(turn.spec, 'blog').some(item => item === turn) ? { kind: 'works', minutes: 2, delivers: app.turnsOf(other, 'blog').length >= 20 } : { kind: 'works', minutes: 20, delivers: true }
    await app.goesBy({ hours: 1 })
    const at = app.turnsOf(other, 'blog').map(turn => Date.parse(turn.at) / 60_000)
    expect(Math.max(...at.slice(1).map((minute, index) => minute - at[index]!))).toBeLessThanOrEqual(4)
  })

  it('whose second Spec waits for its engine goes on when it is back, also through a restart', async () => {
    const { specs, chains } = await chain(() => 0)
    let isDown = false
    app.engine.answers = () => isDown ? { kind: 'fails', ...WORDS.signedOut } : { kind: 'works', minutes: 20, delivers: true }
    await app.goesBy({ minutes: 15 })
    isDown = true
    await app.goesBy({ hours: 1 })
    await app.closesApp(); await app.opensApp(chains)
    await app.goesBy({ hours: 1 })
    isDown = false
    await app.goesBy({ hours: 1, minutes: 30 })
    expect(specs.map(id => app.standing(id))).toEqual(['delivered', 'delivered'])
  })

  it('says of its Spec that waits the same as Rails', async () => {
    const { specs: [first] } = await chain(() => 0)
    await app.goesBy({ minutes: 5 })
    app.network = 'down'
    await app.goesBy({ minutes: 20 })
    const { standing, wait } = app.row(first!), members = chainViews(app.projects.get('shop')!.env)[0]!.members
    expect(members.find(({ id }) => id === first)).toMatchObject({ standing, wait })
    expect([standing, wait]).toEqual(['paused-network', { since: expect.any(String), next: expect.any(String), said: expect.any(String) }])
    // The one behind it waits for its turn, and for nothing else.
    expect(members.filter(({ wait }) => wait)).toHaveLength(1)
  })

  it('says it while it is tried again too, however long the engine takes to say nothing', async () => {
    const { specs: [first] } = await chain(() => 0)
    app.engine.answers = () => ({ kind: 'fails', ...WORDS.silent })
    const seen = new Set<string>()
    let tries = 0
    for (let minute = 0; minute < 40; minute++) {
      await app.goesBy({ minutes: 1 })
      const { standing, wait, workingSince } = app.row(first!), member = chainViews(app.projects.get('shop')!.env)[0]!.members[0]!
      expect(member.standing).toBe(standing)
      expect(member.wait).toEqual(wait)
      if (workingSince && app.engine.turns.length > 1) { tries++; seen.add(standing) }
    }
    expect([tries > 0, [...seen]]).toEqual([true, ['paused-provider']])
  })
})
