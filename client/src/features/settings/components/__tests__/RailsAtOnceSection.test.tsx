import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '../../../../test-utils'

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

import { RailsAtOnceSection } from '../RailsAtOnceSection'

let saved: unknown[]
function respond(railCapacity: number, ok = true) {
  saved = []
  global.fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method !== 'PUT') return { ok: true, json: async () => ({ railCapacity }) } as Response
    saved.push(JSON.parse(String(init.body)))
    return { ok, status: ok ? 200 : 500, json: async () => ({ ok }) } as Response
  }) as typeof fetch
}
async function choose(places: string) {
  fireEvent.keyDown(screen.getByRole('combobox', { name: 'Rails at once' }), { key: 'ArrowDown' })
  expect((await screen.findAllByRole('option')).map((option) => option.textContent)).toEqual(['1', '2', '3', '4'])
  fireEvent.click(screen.getByRole('option', { name: places }))
}

beforeEach(() => vi.clearAllMocks())

describe('Rails at once', () => {
  it('shows how many Specs may work alone at the same time and saves another number', async () => {
    respond(2)
    render(<RailsAtOnceSection />)
    const control = screen.getByRole('combobox', { name: 'Rails at once' })
    expect(control).toBeDisabled()
    await waitFor(() => expect(control).toHaveTextContent('2'))
    expect(screen.getByText('How many Specs work alone at the same time. The others wait for a place.')).toBeInTheDocument()
    await choose('3')
    await waitFor(() => expect(saved).toEqual([{ railCapacity: 3 }]))
    expect(control).toHaveTextContent('3')
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('goes back to the number that holds when saving fails, and offers to try again', async () => {
    respond(2, false)
    render(<RailsAtOnceSection />)
    const control = screen.getByRole('combobox', { name: 'Rails at once' })
    await waitFor(() => expect(control).toHaveTextContent('2'))
    await choose('4')
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Failed to save', expect.objectContaining({ action: expect.objectContaining({ label: 'Retry' }) })))
    expect(control).toHaveTextContent('2')
  })
})
