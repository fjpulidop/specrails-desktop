import { describe, it, expect } from 'vitest'
import { render, screen, fireEvent } from '../../../../test-utils'
import { AgentSessionHandoffLine, parseSessionHandoffRow } from '../AgentSessionHandoffLine'

const row = JSON.stringify({ kind: 'session-handoff', handoff: '## Next step\nAPI\n\n## Handoff note\n- Use SQLite', source: 'note', surface: 'intent', reason: 'step-boundary', fromSession: 'flow:f1', contextPercent: 72.4, at: '2026-12-12T10:00:00.000Z', dedupeKey: 'session-handoff:flow:f1' })

describe('AgentSessionHandoffLine', () => {
  it('parses only session-handoff rows', () => {
    expect(parseSessionHandoffRow(row)).toMatchObject({ kind: 'session-handoff', reason: 'step-boundary', contextPercent: 72 })
    expect(parseSessionHandoffRow(JSON.stringify({ kind: 'session-summary', summary: 'x' }))).toBeNull()
    expect(parseSessionHandoffRow(JSON.stringify({ kind: 'session-handoff', handoff: '  ' }))).toBeNull()
    expect(parseSessionHandoffRow('not json')).toBeNull()
  })

  it('is one quiet line that expands to the handoff', () => {
    render(<AgentSessionHandoffLine row={parseSessionHandoffRow(row)!} />)
    expect(screen.getByTestId('agent-session-handoff-line')).toHaveTextContent('Continued in a fresh session')
    expect(screen.queryByTestId('agent-session-handoff-detail')).toBeNull()
    fireEvent.click(screen.getByTestId('agent-session-handoff-line'))
    expect(screen.getByTestId('agent-session-handoff-detail')).toHaveTextContent('72% full')
    expect(screen.getByTestId('agent-session-handoff-detail')).toHaveTextContent('Use SQLite')
  })
})
