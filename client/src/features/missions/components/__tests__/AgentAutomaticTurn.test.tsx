import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { AgentAutomaticTurn } from '../AgentAutomaticTurn'

describe('a turn Specrails sent by itself', () => {
  it.each([
    ['network:1', 'Automatic turn · Resumes after the outage'],
    ['rail:p1:7:continue:2::', 'Automatic turn · The rail\'s supervisor'],
    ['rail:p1:7:ci:2:c0ffee:', 'Automatic turn · The checks failed'],
    ['spec-delivery:p1:7:1734516000000', 'Automatic turn · How the delivery ended'],
    ['intent:7:1734516000000', 'Automatic turn · News on the Intent'],
    ['session-renewal:m1', 'Automatic turn · Goes on in a fresh session'],
    ['one-of-a-newer-version:7', 'Automatic turn'],
  ])('says what it is about (%s)', (id, words) => {
    render(<AgentAutomaticTurn content="…" contextRefs={[{ kind: 'system-briefing', id } as never]} />)
    expect(screen.getByRole('button', { name: words })).toBeInTheDocument()
  })
})
