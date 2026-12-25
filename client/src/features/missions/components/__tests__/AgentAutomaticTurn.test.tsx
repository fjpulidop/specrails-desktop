import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { AgentAutomaticTurn } from '../AgentAutomaticTurn'

describe('a turn Specrails sent by itself', () => {
  it.each([
    ['network:1', 'Automatic turn · Resumes after the outage'],
    ['rail:7:2', 'Automatic turn · The rail\'s supervisor'],
    ['intent:7:1734516000000', 'Automatic turn · News on the Intent'],
    ['session-renewal:m1', 'Automatic turn'],
  ])('says what it is about (%s)', (id, words) => {
    render(<AgentAutomaticTurn content="…" contextRefs={[{ kind: 'system-briefing', id } as never]} />)
    expect(screen.getByRole('button', { name: words })).toBeInTheDocument()
  })
})
