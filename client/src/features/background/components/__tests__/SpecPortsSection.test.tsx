import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import { SpecPortsSection } from '../SpecPortsSection'
import type { SpecPortsSnapshot } from '../../lib/spec-ports-api'

afterEach(cleanup)

const spec = { projectId: 'p1', projectName: 'Web app', specId: 7, branch: 'spec/7-x' }
const snapshot = (patch: Partial<SpecPortsSnapshot> = {}): SpecPortsSnapshot => ({
  supported: true,
  scannedAt: 1,
  leases: [],
  ports: [
    { port: 30100, host: '*', pid: 10, command: 'node', cwd: '/w', confidence: 'cwd', squatting: false, worktreePath: '/w', assigned: { start: 30100, end: 30109 }, spec },
    { port: 30101, host: '*', pid: 11, command: 'python', cwd: '/tmp', confidence: 'none', squatting: true, worktreePath: '/w', assigned: { start: 30100, end: 30109 }, spec },
    { port: 30110, host: '*', pid: 12, command: 'vite', cwd: '/v', confidence: 'command', squatting: false, worktreePath: '/v', assigned: { start: 30110, end: 30119 }, spec: null },
  ],
  ...patch,
})

describe('SpecPortsSection', () => {
  it("lists each port with its Spec, process and how it was attributed, flagging a squatter", () => {
    render(<SpecPortsSection snapshot={snapshot()} />)
    const rows = screen.getAllByTestId('spec-port')
    expect(rows).toHaveLength(3)
    expect(within(rows[0]).getByText(':30100')).toBeTruthy()
    expect(rows[0].textContent).toContain('Spec #7 · Web app')
    expect(rows[0].textContent).toContain('folder')
    expect(within(rows[1]).getByLabelText("Another process is listening inside this checkout’s assigned ports")).toBeTruthy()
    expect(rows[1].textContent).toContain('taken by another process')
    // A checkout no Spec names any more still shows its port.
    expect(rows[2].textContent).toContain('Spec checkout')
  })

  it('stays out of the way when no checkout serves a port, and says when ports cannot be read', () => {
    const { container } = render(<SpecPortsSection snapshot={snapshot({ ports: [] })} />)
    expect(container.innerHTML).toBe('')
    render(<SpecPortsSection snapshot={snapshot({ ports: [], supported: false })} />)
    expect(screen.getByText("Listening ports can’t be read on this system.")).toBeTruthy()
  })
})
