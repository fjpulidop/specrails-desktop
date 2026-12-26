import { beforeEach, describe, expect, it, vi } from 'vitest'
import { specChainsStore } from '../spec-chains-store'
import { chainNeedsPerson, chainOfSpec, chainRunState, type SpecChain } from '../spec-record'
import { chainOf, member } from '../../components/spec-chain/__tests__/chain-fixtures'

let held: SpecChain[]
let reads: number
let release: (() => void) | null
const json = (body: unknown): Response => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })

beforeEach(() => {
  specChainsStore.reset(); held = [chainOf()]; reads = 0; release = null
  vi.stubGlobal('fetch', vi.fn(async () => { reads += 1; const snapshot = held; if (release !== null || reads === 0) await new Promise<void>((resolve) => { release = resolve }); return json({ chains: snapshot }) }))
})

describe('the chains of a project, as every surface holds them', () => {
  it('loads once per project on first use and tells whoever listens', async () => {
    const heard = vi.fn()
    specChainsStore.subscribe('p1', heard)
    expect(specChainsStore.read('p1')).toEqual([])
    await Promise.all([specChainsStore.ensure('p1'), specChainsStore.ensure('p1')])
    expect(reads).toBe(1)
    expect(specChainsStore.read('p1').map((chain) => chain.id)).toEqual(['K1'])
    expect(heard).toHaveBeenCalledTimes(1)
    await specChainsStore.ensure('p1')
    expect(reads).toBe(1)
    expect(specChainsStore.read(null)).toEqual([])
    expect(specChainsStore.any('p1')).toBe(true)
    expect(specChainsStore.any('p2')).toBe(false)
  })

  it('takes a chain that changed, a new one and one that was dissolved, once the project is loaded', async () => {
    // Before the project is loaded a frame says nothing the first read will not say.
    specChainsStore.apply('p1', 'K1', chainOf({ name: 'Too early' }))
    expect(specChainsStore.read('p1')).toEqual([])
    await specChainsStore.ensure('p1')
    specChainsStore.apply('p1', 'K1', chainOf({ name: 'Renamed' }))
    specChainsStore.apply('p1', 'K2', chainOf({ id: 'K2', name: 'Milestone 2' }))
    expect(specChainsStore.read('p1').map((chain) => [chain.id, chain.name])).toEqual([['K1', 'Renamed'], ['K2', 'Milestone 2']])
    specChainsStore.apply('p1', 'K1', null)
    expect(specChainsStore.read('p1').map((chain) => chain.id)).toEqual(['K2'])
  })

  it('reads once more, not once each, when many Specs change while a read is running', async () => {
    await specChainsStore.ensure('p1')
    release = () => undefined
    void specChainsStore.reload('p1')
    const asked = Array.from({ length: 5 }, () => specChainsStore.reload('p1'))
    held = [chainOf({ name: 'After the burst' })]
    const first = release as () => void
    release = null
    first()
    // Whoever asked waits for the read that has what changed.
    await Promise.all(asked)
    expect([specChainsStore.read('p1')[0]!.name, reads]).toEqual(['After the burst', 3])
  })

  it('does not keep an older read over a change that arrived while it was under way', async () => {
    await specChainsStore.ensure('p1')
    release = () => undefined
    // This read left with the chain as it was.
    const running = specChainsStore.reload('p1')
    held = [chainOf({ name: 'Ended' })]
    specChainsStore.apply('p1', 'K1', held[0]!)
    const first = release as () => void
    release = null
    first()
    await running
    await vi.waitFor(() => expect([reads, specChainsStore.read('p1')[0]!.name]).toEqual([3, 'Ended']))
  })

  it('reads an answer that is not a list as no chains, and keeps what it had when a read fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({})))
    await specChainsStore.ensure('p1')
    expect(specChainsStore.read('p1')).toEqual([])
    specChainsStore.apply('p1', 'K1', chainOf())
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline') }))
    await specChainsStore.reload('p1')
    expect(specChainsStore.read('p1').map((chain) => chain.id)).toEqual(['K1'])
  })
})

describe('what a chain says in the app\'s own words', () => {
  it('maps where it stands to a state, and knows when it waits for the person', () => {
    expect((['plan', 'ready', 'working', 'asks', 'checks', 'stopped', 'held', 'done'] as const).map(chainRunState)).toEqual(['queued', 'queued', 'working', 'needs-input', 'working', 'blocked', 'paused', 'done'])
    expect(chainNeedsPerson({ standing: 'stopped' })).toBe(true)
    expect(chainNeedsPerson({ standing: 'asks' })).toBe(true)
    expect(chainNeedsPerson({ standing: 'held', heldReason: 'The checkout could not be cut.' })).toBe(true)
    // Held by the person: they know.
    expect(chainNeedsPerson({ standing: 'held' })).toBe(false)
    expect(chainNeedsPerson({ standing: 'working' })).toBe(false)
  })

  it('finds the chain a Spec is in, with its place', () => {
    const chains = [chainOf(), chainOf({ id: 'K2', name: 'Milestone 2', members: [member(21, 'saved')] })]
    expect(chainOfSpec(chains, 12)).toMatchObject({ chain: { id: 'K1' }, position: 2, member: { id: 12 } })
    expect(chainOfSpec(chains, 21)).toMatchObject({ chain: { id: 'K2' }, position: 1 })
    expect(chainOfSpec(chains, 99)).toBeUndefined()
  })
})
