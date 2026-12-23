import { describe, expect, it } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { AgentToolCallList, AgentToolCallRow, AgentToolDiff, AgentTurnToolsSummary, DIFF_COLLAPSED_LINES } from '../AgentToolCalls'
import { toolCallFileEdits } from '../../lib/tool-activity'
import { MissionVirtualTranscript } from '../MissionVirtualTranscript'

const at = '2026-12-12T10:00:00.000Z'

describe('tool call rows', () => {
  it('shows name, short arguments, status and duration, and expands to the whole input and output', () => {
    render(<AgentToolCallRow live={false} call={{ id: 't1', tool: 'Bash', input: '{"command":"npm test"}', output: '12 passed\nall good', at, doneAt: '2026-12-12T10:00:02.500Z' }} />)
    const row = screen.getByTestId('agent-tool-row')
    expect(row).toHaveAttribute('data-tool-status', 'done')
    const toggle = within(row).getByRole('button', { expanded: false })
    expect(toggle).toHaveTextContent('Bash')
    expect(toggle).toHaveTextContent('npm test')
    expect(toggle).toHaveTextContent('2.5s')
    expect(within(row).getByRole('img', { name: 'Done' })).toBeInTheDocument()
    // The first line of the result, terminal style, while folded.
    expect(row).toHaveTextContent('12 passed')
    expect(screen.queryByTestId('agent-tool-row-detail')).not.toBeInTheDocument()
    fireEvent.click(toggle)
    const detail = screen.getByTestId('agent-tool-row-detail')
    expect(detail).toHaveTextContent('"command": "npm test"')
    expect(detail).toHaveTextContent('all good')
  })

  it('marks a failed call and a running one', () => {
    const { rerender } = render(<AgentToolCallRow live call={{ id: 't1', tool: 'mcp__specrails__specrails_runs', input: '{"action":"launch","ref":"rail:shop/1"}', at }} />)
    expect(screen.getByTestId('agent-tool-row')).toHaveAttribute('data-tool-status', 'running')
    expect(screen.getByText('specrails_runs')).toBeInTheDocument()
    expect(screen.getByText('MCP')).toBeInTheDocument()
    expect(screen.getByText('launch rail:shop/1')).toBeInTheDocument()
    rerender(<AgentToolCallRow live call={{ id: 't1', tool: 'Bash', input: '{"command":"exit 1"}', output: 'exit code 1', isError: true, at }} />)
    expect(screen.getByTestId('agent-tool-row')).toHaveAttribute('data-tool-status', 'error')
    expect(screen.getByRole('img', { name: 'Failed' })).toBeInTheDocument()
  })

  it('shows a file edit as an inline diff', () => {
    render(<AgentToolCallRow live={false} call={{ id: 'e', tool: 'Edit', output: 'ok', detail: JSON.stringify({ file_path: '/repo/src/limits.ts', old_string: 'const max = 10', new_string: 'const max = 20' }) }} />)
    const diff = screen.getByTestId('agent-tool-diff')
    expect(diff).toHaveAccessibleName('Changes to /repo/src/limits.ts')
    expect(diff).toHaveTextContent('limits.ts')
    expect(diff).toHaveTextContent('TypeScript')
    expect(diff).toHaveTextContent('+1')
    expect(diff).toHaveTextContent('−1')
    expect(diff.querySelectorAll('mark')).toHaveLength(2)
    expect(within(diff).getByText('Removed:', { exact: false })).toHaveClass('sr-only')
  })

  it('folds a long diff past the line budget', () => {
    const content = Array.from({ length: 30 }, (_, i) => `line ${i}`).join('\n')
    const [edit] = toolCallFileEdits({ tool: 'Write', detail: JSON.stringify({ file_path: 'big.txt', content }) })
    render(<AgentToolDiff edit={edit} />)
    const diff = screen.getByTestId('agent-tool-diff')
    expect(within(diff).getByText('line 0')).toBeInTheDocument()
    expect(within(diff).queryByText('line 29')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: `Show ${30 - DIFF_COLLAPSED_LINES} more lines` }))
    expect(within(diff).getByText('line 29')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Show less' }))
    expect(within(diff).queryByText('line 29')).not.toBeInTheDocument()
  })

  it('folds older live calls and summarises a settled turn in one line', () => {
    const calls = Array.from({ length: 11 }, (_, i) => ({ id: `t${i}`, tool: 'Read', input: JSON.stringify({ file_path: `f${i}.ts` }), output: 'x', at, doneAt: '2026-12-12T10:00:01.000Z' }))
    const { unmount } = render(<AgentToolCallList calls={calls} live />)
    expect(screen.getAllByTestId('agent-tool-row')).toHaveLength(8)
    fireEvent.click(screen.getByRole('button', { name: '3 earlier tool calls' }))
    expect(screen.getAllByTestId('agent-tool-row')).toHaveLength(11)
    unmount()

    const settled = [...calls.slice(0, 2), { id: 'e', tool: 'Edit', output: 'boom', isError: true, detail: JSON.stringify({ file_path: 'a.ts', old_string: 'a', new_string: 'b' }) }]
    render(<AgentTurnToolsSummary calls={settled} />)
    const line = screen.getByRole('button', { expanded: false })
    expect(line).toHaveTextContent('Used 3 tools · edited 1 file')
    expect(line).toHaveTextContent('+1 −1')
    expect(line).toHaveTextContent('1 failed')
    expect(line).toHaveTextContent('1.0s')
    expect(screen.queryByTestId('agent-tool-row')).not.toBeInTheDocument()
    fireEvent.click(line)
    expect(screen.getAllByTestId('agent-tool-row')).toHaveLength(3)
  })
})

describe('a call held for the person', () => {
  it('counts apart from the failures, in the summary and in its row', () => {
    render(<AgentTurnToolsSummary calls={[{ id: 'h', tool: 'mcp__specrails__specrails_system', output: '{"ok":false,"error":{"code":"confirmation_required"}}', isError: true }]} />)
    const line = screen.getByRole('button', { expanded: false })
    expect(line).toHaveTextContent('1 asked for your OK')
    expect(line).not.toHaveTextContent('failed')
    fireEvent.click(line)
    expect(screen.getByTestId('agent-tool-row')).toHaveAttribute('data-tool-status', 'asked')
    expect(screen.getByLabelText('Asked for your OK')).toBeInTheDocument()
  })
})

describe('virtualised transcript', () => {
  it('mounts only the rows near the viewport of a 5 000-row mission, newest first', () => {
    const scroll = document.createElement('div')
    document.body.appendChild(scroll)
    const ref = { current: scroll }
    const pinned = { current: true }
    render(<MissionVirtualTranscript count={5000} rowKey={(index) => `m${index}`} renderRow={(index) => <p>row {index}</p>} scrollRef={ref} pinnedRef={pinned} />, { container: scroll })
    const list = screen.getByTestId('mission-virtual-transcript')
    const mounted = list.querySelectorAll('[data-index]')
    expect(mounted.length).toBeGreaterThan(0)
    expect(mounted.length).toBeLessThan(40)
    expect(screen.getByText('row 4999')).toBeInTheDocument()
    expect(screen.queryByText('row 0')).not.toBeInTheDocument()
    scroll.remove()
  })

  it('gives a row that renders nothing no room', () => {
    const scroll = document.createElement('div')
    document.body.appendChild(scroll)
    render(<MissionVirtualTranscript count={3} rowKey={(index) => `m${index}`} renderRow={(index) => (index === 1 ? null : <p>row {index}</p>)} scrollRef={{ current: scroll }} pinnedRef={{ current: true }} />, { container: scroll })
    const rows = [...screen.getByTestId('mission-virtual-transcript').querySelectorAll<HTMLElement>('[data-index]')]
    expect(rows.map((row) => row.className.includes('pb-5'))).toEqual([true, false, true])
    scroll.remove()
  })
})
