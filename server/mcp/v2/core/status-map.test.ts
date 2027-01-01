import { describe, expect, it } from 'vitest'
import { CANONICAL_STATUSES, appState, statusFromChain, statusFromRail, statusFromSpec, statusFromSpecState, statusFromWord } from './status-map'
import { t } from './lang'

describe('status vocabulary', () => {
  it('maps every canonical status to one of the app\'s nine run states with a label in every language', () => {
    const app = new Set(['queued', 'working', 'needs-input', 'review', 'paused', 'blocked', 'failed', 'done', 'stopped'])
    for (const status of CANONICAL_STATUSES) {
      expect(app.has(appState(status)), status).toBe(true)
      expect(t('en', `core.status.${status}`)).not.toBe(`core.status.${status}`)
      expect(t('es', `core.status.${status}`)).not.toBe(`core.status.${status}`)
    }
    expect(t('es', 'core.status.running')).toBe('En curso')
  })

  it('maps a Spec by its state and, while it is built, by its rail standing', () => {
    expect(statusFromSpecState('intent')).toBe('waiting')
    expect(statusFromSpecState('saved')).toBe('queued')
    expect(statusFromSpecState('building')).toBe('running')
    expect(statusFromSpecState('building', 'queued')).toBe('queued')
    // At rest it goes on by itself once what it waits for is back; nobody but the person signs in.
    for (const reason of ['quota', 'network', 'provider', 'engine', 'limit']) expect(statusFromSpecState('building', `paused-${reason}`), reason).toBe('blocked')
    expect(statusFromSpecState('building', 'paused-signin')).toBe('needs_you')
    expect(statusFromSpecState('stopped')).toBe('needs_you')
    expect(statusFromSpecState('delivered')).toBe('delivered')
    expect(statusFromSpecState('delivered', 'watching-ci')).toBe('waiting')
    expect(statusFromSpecState('closed')).toBe('integrated')
    expect(statusFromSpecState('discarded')).toBe('discarded')
  })

  it('maps a rail by its standing alone, as the Spec that is on it', () => {
    expect(['stopped', 'working', 'delivering', 'queued', 'paused-quota', 'paused-signin', 'paused-hour', 'watching-ci', 'delivered'].map(statusFromRail)).toEqual(['needs_you', 'running', 'running', 'queued', 'blocked', 'needs_you', 'needs_you', 'waiting', 'delivered'])
  })

  it('maps chains and cards', () => {
    expect(statusFromChain('plan')).toBe('waiting')
    expect(statusFromChain('working')).toBe('running')
    expect(statusFromChain('stopped')).toBe('needs_you')
    expect(statusFromChain('held')).toBe('paused')
    expect(statusFromChain('held', true)).toBe('needs_you')
    expect(statusFromChain('done')).toBe('succeeded')
    expect(statusFromSpec('in_progress')).toBe('running')
    expect(statusFromSpec('draft')).toBe('waiting')
    expect(statusFromWord('stuck')).toBe('blocked')
  })

  it('reads other domain words and tolerates unknown ones', () => {
    expect(statusFromWord('Streaming')).toBe('running')
    expect(statusFromWord('needs-input')).toBe('needs_you')
    expect(statusFromWord('something new')).toBe('waiting')
  })
})
