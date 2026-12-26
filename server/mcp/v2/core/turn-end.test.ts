import { describe, expect, it } from 'vitest'
import { translator } from './lang'
import { turnEndWords } from './turn-end'

describe('why a turn ended', () => {
  const t = translator('en')
  it('names the provider as the app does, and one it has no name for by its id', () => {
    expect(['claude', 'opencode', 'ollama', undefined].map(provider => turnEndWords(t, { code: 'not_installed', provider })))
      .toEqual(['Claude is not installed', 'OpenCode is not installed', 'ollama is not installed', 'AI is not installed'])
  })
  it('says no more than that it failed when it does not know how', () => {
    expect([{ code: 'crash' }, {}].map(end => turnEndWords(t, end))).toEqual(['The agent turn failed', 'The agent turn failed'])
  })
})
