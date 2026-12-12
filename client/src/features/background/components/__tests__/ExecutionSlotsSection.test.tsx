import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { ExecutionSlotsSection } from '../ExecutionSlotsSection'
import type { SlotsSnapshot } from '../../lib/execution-slots-api'

afterEach(() => { cleanup(); vi.restoreAllMocks() })

const snapshot = (patch: Partial<SlotsSnapshot> = {}): SlotsSnapshot => ({
  available: true,
  classes: [
    {
      key: 'machine/heavy', scope: 'machine', name: 'heavy', capacity: 1, declared: true, projects: ['p1'],
      holders: [{ slot: 0, state: 'held', pid: 4242, host: 'h', since: '2026-12-12T10:00:00.000Z', label: 'Shop · run 12' }],
      queue: [
        { position: 1, state: 'waiting', pid: 5151, since: '2026-12-12T10:01:00.000Z', label: 'Shop · missions: suite-runner all' },
        { position: null, state: 'stale', pid: 6161, since: '2026-12-12T09:00:00.000Z' },
      ],
    },
    { key: 'shop-api/e2e', scope: 'shop-api', name: 'e2e', capacity: 2, declared: true, projects: ['p1'], holders: [], queue: [] },
  ],
  ...patch,
})

describe('ExecutionSlotsSection', () => {
  it('shows each class with who holds it and who waits in line', () => {
    render(<ExecutionSlotsSection snapshot={snapshot()} />)
    const heavy = screen.getByTestId('execution-slot-class-machine/heavy')
    expect(heavy.textContent).toContain('heavy · machine')
    expect(heavy.textContent).toContain('1/1 held')
    expect(heavy.textContent).toContain('1 waiting')
    expect(within(heavy).getByTestId('execution-slot-holder').textContent).toContain('Shop · run 12')
    expect(within(heavy).getAllByTestId('execution-slot-waiter')).toHaveLength(1)
    expect(within(heavy).getByTestId('execution-slot-waiter').textContent).toContain('Shop · missions: suite-runner all')
    expect(screen.getByTestId('execution-slot-class-shop-api/e2e').textContent).toContain('0/2 held')
    // A dead waiter's ticket offers the clean-up.
    expect(screen.getByTestId('execution-slots-clean')).toBeTruthy()
  })

  it('stays out of the way when nothing is declared or the Core has no slots', () => {
    const { container } = render(<ExecutionSlotsSection snapshot={snapshot({ classes: [] })} />)
    expect(container.innerHTML).toBe('')
    render(<ExecutionSlotsSection snapshot={snapshot({ available: false })} />)
    expect(screen.queryByTestId('execution-slots')).toBeNull()
    render(<ExecutionSlotsSection snapshot={null} />)
    expect(screen.queryByTestId('execution-slots')).toBeNull()
  })

  it('frees a held slot only after the person confirms, then refreshes', async () => {
    const fetchMock = vi.spyOn(global, 'fetch').mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } }))
    const changed = vi.fn()
    render(<ExecutionSlotsSection snapshot={snapshot()} onChanged={changed} />)
    fireEvent.click(screen.getByTestId('execution-slot-release'))
    expect(fetchMock).not.toHaveBeenCalled()
    expect(screen.getByTestId('execution-slot-confirm').textContent).toContain('Free slot 0 of heavy?')
    fireEvent.click(screen.getByTestId('execution-slot-release-yes'))
    await waitFor(() => expect(changed).toHaveBeenCalled())
    const [url, init] = fetchMock.mock.calls[0]!
    expect(String(url)).toContain('/api/execution-slots/release')
    expect(JSON.parse(String(init!.body))).toEqual({ mode: 'force', class: 'machine/heavy', slot: 0, pid: 4242, confirmed: true })
  })

  it('cleans up what finished processes left', async () => {
    const fetchMock = vi.spyOn(global, 'fetch').mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } }))
    render(<ExecutionSlotsSection snapshot={snapshot()} onChanged={vi.fn()} />)
    fireEvent.click(screen.getByTestId('execution-slots-clean'))
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(JSON.parse(String(fetchMock.mock.calls[0]![1]!.body))).toEqual({ mode: 'stale', confirmed: true })
  })
})
