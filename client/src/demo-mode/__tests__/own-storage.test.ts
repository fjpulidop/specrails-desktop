import { describe, expect, it } from 'vitest'
import { keepOwnStorage } from '../own-storage'

/** A page framed beside others of the same site: they share the browser's storage. */
function framed(shared: Storage): Window {
  const page = {} as { localStorage: Storage; sessionStorage: Storage }
  for (const name of ['localStorage', 'sessionStorage'] as const) Object.defineProperty(page, name, { configurable: true, get: () => shared })
  return page as unknown as Window
}

describe('the storage of a demo', () => {
  it('is its own: two demos of a page do not see each other, and the browser keeps nothing', () => {
    const shared = window.localStorage
    shared.clear()
    const [one, other] = [framed(shared), framed(shared)]
    keepOwnStorage(one)
    keepOwnStorage(other)
    one.localStorage.setItem('specrails-desktop:uiMode', 'mission')
    other.localStorage.setItem('specrails-desktop:uiMode', 'kanban')
    expect(one.localStorage.getItem('specrails-desktop:uiMode')).toBe('mission')
    expect(one.sessionStorage.getItem('specrails-desktop:uiMode')).toBeNull()
    expect(shared.length).toBe(0)
  })

  it('behaves as the browser\'s does', () => {
    const page = framed(window.localStorage)
    keepOwnStorage(page)
    const { localStorage: storage } = page
    storage.setItem('a', 1 as unknown as string)
    storage.setItem('b', 'two')
    expect(Object.keys(storage)).toEqual(['a', 'b'])
    expect([storage.length, storage.key(0), storage.key(5), storage.getItem('a')]).toEqual([2, 'a', null, '1'])
    expect((storage as unknown as Record<string, string>).b).toBe('two')
    storage.removeItem('a')
    expect(storage.length).toBe(1)
    storage.clear()
    expect(Object.keys(storage)).toEqual([])
  })
})
