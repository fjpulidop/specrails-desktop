import { describe, expect, it, vi } from 'vitest'
import { CLOUD_OFF, createCloudStore } from '../cloud-store'
import { cloudProject, cloudView, profile } from './cloud-fixtures'

const answering = (...answers: Array<() => Response | Promise<Response>>) => {
  const fetchImpl = vi.fn(async () => (answers.shift() ?? (() => { throw new Error('not expected') }))())
  return { fetchImpl, store: createCloudStore(() => fetchImpl as unknown as typeof fetch) }
}
const json = (body: unknown, status = 200) => () => new Response(JSON.stringify(body), { status })

describe('what a window knows of the cloud', () => {
  it('asks once while it is switched off, and never again', async () => {
    for (const answer of [json({ cloud: { ...CLOUD_OFF } }), json({ error: 'not_found' }, 404)]) {
      const { store, fetchImpl } = answering(answer)
      const heard = vi.fn()
      store.subscribe(heard)
      await store.ready(); await store.ready(); await store.reconnected()
      expect(fetchImpl).toHaveBeenCalledTimes(1)
      expect(store.get()).toBe(CLOUD_OFF)
      expect(heard).not.toHaveBeenCalled()
    }
  })

  it('asks again when the connection is back if nothing answered, or if it is in use', async () => {
    const { store, fetchImpl } = answering(() => { throw new TypeError('Failed to fetch') }, json({ cloud: cloudView() }), json({ cloud: cloudView({ active: 'work' }) }))
    await store.ready()
    expect(store.get().enabled).toBe(false)
    await store.reconnected()
    expect(store.get().enabled).toBe(true)
    await store.reconnected()
    expect(store.get().active).toBe('work')
    expect(fetchImpl).toHaveBeenCalledTimes(3)
  })

  it('keeps a message that arrived while the first answer was on its way', async () => {
    let answer: (response: Response) => void = () => {}
    const { store } = answering(() => new Promise<Response>((resolve) => { answer = resolve }))
    const first = store.ready()
    store.apply(cloudView({ active: 'work' }))
    answer(json({ cloud: cloudView({ active: 'local' }) })())
    await first
    expect(store.get().active).toBe('work')
  })

  it('keeps the parts that say the same, and tells nobody when nothing is different', () => {
    const { store } = answering()
    const view = cloudView({ projects: [cloudProject('c-shop', 'work', 'shop')] })
    store.apply(view)
    const before = store.get(), heard = vi.fn()
    store.subscribe(heard)
    store.apply(structuredClone(view))
    expect(store.get()).toBe(before)
    expect(heard).not.toHaveBeenCalled()
    store.apply(structuredClone({ ...view, profiles: [profile('work', 'Work', { state: 'syncing' })] }))
    expect(heard).toHaveBeenCalledTimes(1)
    expect(store.get().profiles[0]!.sync.state).toBe('syncing')
    expect(store.get().projects).toBe(before.projects)
    store.apply({ enabled: false })
    expect(store.get()).toBe(CLOUD_OFF)
  })

  it('ignores what is not a view', () => {
    const { store } = answering()
    store.apply(cloudView())
    const before = store.get()
    for (const raw of [null, undefined, 'x', {}, { enabled: 'yes' }]) store.apply(raw)
    expect(store.get()).toBe(before)
  })
})
