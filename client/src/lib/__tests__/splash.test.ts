import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n, { setLanguage } from '../i18n'
import { explainWait } from '../splash'

const said = (): string | null => document.querySelector('#specrails-splash p')?.textContent ?? null
const never = new Promise<boolean>(() => undefined)

describe('the splash, while the server does not answer', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    localStorage.clear()
    localStorage.setItem('specrails-desktop:ui-language', 'en') // Somebody who used an earlier version.
    document.body.innerHTML = '<div id="specrails-splash" role="status"><svg></svg></div>'
  })
  afterEach(async () => {
    vi.useRealTimers()
    document.body.innerHTML = ''
    await setLanguage('en')
  })

  it('says almost at once, in the language of the person, what a version does the first time it opens', async () => {
    for (const language of ['en', 'es'] as const) {
      document.querySelector('#specrails-splash p')?.remove()
      await setLanguage(language)
      explainWait(never)
      expect(said()).toBeNull()
      vi.advanceTimersByTime(1000)
      expect(said()).toBe(i18n.t('common:starting.title', { lng: language }) + i18n.t('common:starting.body', { lng: language }))
      expect(said()).toContain('Specrails')
    }
  })

  it('says nothing when it answers soon, and from then on only if it takes long', async () => {
    explainWait(Promise.resolve(true))
    await vi.advanceTimersByTimeAsync(10_000)
    expect(said()).toBeNull()

    explainWait(never)
    vi.advanceTimersByTime(3000)
    expect(said()).toBeNull()
    vi.advanceTimersByTime(2000)
    expect(said()).toContain('Getting your missions and projects ready')
  })

  it('does not speak of an update to somebody who has just installed it', async () => {
    localStorage.clear()
    explainWait(never)
    vi.advanceTimersByTime(3000)
    expect(said()).toBeNull()
  })

  it('is still the first time when the server did not get to answer', async () => {
    explainWait(Promise.resolve(false))
    await vi.advanceTimersByTimeAsync(100)
    explainWait(never)
    vi.advanceTimersByTime(1000)
    expect(said()).toContain('You do not have to do anything')
  })
})
