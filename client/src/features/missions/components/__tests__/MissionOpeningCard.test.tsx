import { describe, expect, it } from 'vitest'
import { render, screen } from '../../../../test-utils'
import { MissionOpeningCard, isMissionOpening } from '../MissionOpeningCard'

describe('MissionOpeningCard', () => {
  it('[spec:mission-workspace-plan] welcomes the person and feels alive while it waits', () => {
    render(<MissionOpeningCard waiting />)
    expect(screen.getByRole('heading', { name: "What's your mission today?" })).toBeInTheDocument()
    expect(screen.getByTestId('mission-opening-status')).toHaveTextContent('Listening')
    expect(screen.getByRole('list', { name: 'What happens next' }).querySelectorAll('li')).toHaveLength(3)
    expect(screen.getByTestId('mission-opening-prompt')).toHaveTextContent('Write your idea below')
    expect(screen.getByTestId('builder-halo')).toBeInTheDocument()
  })

  it('settles once the person replied', () => {
    render(<MissionOpeningCard waiting={false} />)
    expect(screen.getByTestId('mission-opening-status')).toHaveTextContent('Mission started')
    expect(screen.queryByTestId('mission-opening-prompt')).toBeNull()
    expect(screen.queryByTestId('builder-halo')).toBeNull()
  })

  it('recognises only the app-written invitation', () => {
    const opening = [{ kind: 'mission-opening', id: 'workspace', label: '', token: '' }]
    expect(isMissionOpening({ role: 'assistant', context_refs: opening })).toBe(true)
    expect(isMissionOpening({ role: 'assistant', context_refs: [] })).toBe(false)
    expect(isMissionOpening({ role: 'assistant' })).toBe(false)
    expect(isMissionOpening({ role: 'user', context_refs: opening })).toBe(false)
  })
})
