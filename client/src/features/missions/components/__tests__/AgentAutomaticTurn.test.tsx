import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { AgentAutomaticTurn } from '../AgentAutomaticTurn'

describe('a turn Specrails sent by itself', () => {
  it.each([
    ['network:1', 'Specrails · Resumes after the outage'],
    ['rail:p1:7:continue:2::', 'Specrails · The rail\'s supervisor'],
    ['rail:p1:7:ci:2:c0ffee:', 'Specrails · The checks failed'],
    ['spec-delivery:p1:7:1734516000000', 'Specrails · How the delivery ended'],
    ['intent:7:1734516000000', 'Specrails · News on the Intent'],
    ['session-renewal:m1', 'Specrails · Goes on in a fresh session'],
    ['one-of-a-newer-version:7', 'Specrails wrote to the agent'],
  ])('says what it is about (%s)', (id, words) => {
    render(<AgentAutomaticTurn content="…" contextRefs={[{ kind: 'system-briefing', id } as never]} />)
    expect(screen.getByRole('button', { name: words })).toBeInTheDocument()
  })
})
