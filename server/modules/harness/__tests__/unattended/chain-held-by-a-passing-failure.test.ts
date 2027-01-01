// Between one Spec of a chain and the next, the disk is full for some minutes, or another git has the repository locked. The
// chain is held at once, and nothing else of it is built until the person launches it again.
import { unattended, type Unattended } from '../../__fixtures__/unattended'
import { afterEach, describe, expect, it } from 'vitest'
import { PERSON } from '../../../specs/domain/spec-history'
import { SpecRecordError } from '../../../specs/domain/spec-record'
import type { SpecChange } from '../../../specs/runtime/spec-records'
import type { ChainPorts } from '../../runtime/chain-build'
import { createChain, launchChainByPerson, loadChain } from '../../runtime/chain-service'

let app: Unattended
afterEach(async () => { await app.ends() })

/** A chain of two Specs, launched. While `trouble` says something, none of its Specs can be started. */
async function chainOfTwo(trouble: () => Error | null) {
  app = await unattended()
  const [first, second] = [app.rail('shop', { launch: false }), app.rail('shop', { launch: false })], { env } = app.projects.get('shop')!
  createChain(env, { name: 'Checkout', specs: [first, second] })
  launchChainByPerson(PERSON, env, 'K1')
  const chains: ChainPorts = {
    projects: () => [...app.projects.values()],
    start: async (project, _env, _chain, { id }) => { const error = trouble(); if (error) throw error; app.launch(project, id); return {} as SpecChange },
    changed: () => {}, moved: () => {}, now: () => new Date(),
  }
  await app.closesApp()
  await app.opensApp(chains)
  await app.goesBy({ minutes: 10 })
  return { first, second, env }
}

describe('the next Spec of a chain cannot be started', () => {
  it.each([
    ['another git has the repository locked', "fatal: Unable to create '/shop/.git/index.lock': File exists."],
    ['the disk is full', "ENOSPC: no space left on device, mkdir '/home/.specrails/projects/shop/worktrees'"],
  ])('for some minutes, because %s: it is tried again and the chain goes on', async (_, words) => {
    let trouble: Error | null = null
    const { second, env } = await chainOfTwo(() => trouble)
    trouble = new Error(words)
    await app.goesBy({ minutes: 15 })
    trouble = null
    await app.goesBy({ hours: 1 })
    expect([loadChain(env, 'K1').heldReason, app.record(second).state]).toEqual([undefined, 'delivered'])
  })

  it('until the person settles something: it is held with what to settle', async () => {
    let trouble: Error | null = null
    const { env } = await chainOfTwo(() => trouble)
    trouble = new SpecRecordError('no-repository', 'Spec #2 does not say which repositories it is built in: App, Api.')
    await app.goesBy({ minutes: 15 })
    expect(loadChain(env, 'K1')).toMatchObject({ state: 'held', heldReason: expect.stringContaining('does not say which repositories') })
  })
})
