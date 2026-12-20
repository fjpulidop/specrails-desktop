import { describe, expect, it } from 'vitest'
import { CANONICAL_STATUSES, appState, statusFromChain, statusFromSpec, statusFromSpecState, statusFromWord } from './status-map'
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
    expect(statusFromSpecState('building', 'paused-quota')).toBe('blocked')
    expect(statusFromSpecState('building', 'paused-network')).toBe('blocked')
    expect(statusFromSpecState('building', 'paused-limit')).toBe('blocked')
    expect(statusFromSpecState('stopped')).toBe('needs_you')
    expect(statusFromSpecState('delivered')).toBe('delivered')
    expect(statusFromSpecState('delivered', 'watching-ci')).toBe('waiting')
    expect(statusFromSpecState('closed')).toBe('integrated')
    expect(statusFromSpecState('discarded')).toBe('discarded')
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
