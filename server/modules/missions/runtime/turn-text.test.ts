import { describe, expect, it } from 'vitest'
import { afterToolCall } from './turn-text'

describe('text that follows a tool call', () => {
  it('opens a paragraph of its own', () => {
    expect(afterToolCall('Checking it.', '**Cause:**')).toBe('\n\n**Cause:**')
  })
  it('adds only the breaks that are missing', () => {
    expect(afterToolCall('Checking it.\n', 'Cause')).toBe('\nCause')
    expect(afterToolCall('Checking it.', '\nCause')).toBe('\n\nCause')
    expect(afterToolCall('Checking it.\n\n', 'Cause')).toBe('Cause')
  })
  it('leaves the first words of a turn alone', () => {
    expect(afterToolCall('', 'Cause')).toBe('Cause')
    expect(afterToolCall('\n', 'Cause')).toBe('Cause')
  })
})
