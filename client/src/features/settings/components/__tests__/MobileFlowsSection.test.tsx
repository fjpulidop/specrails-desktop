import { afterEach, describe, expect, it, vi } from 'vitest'
import userEvent from '@testing-library/user-event'
import { render, screen, waitFor } from '../../../../test-utils'
import { MobileFlowsSection } from '../MobileFlowsSection'

afterEach(() => { vi.unstubAllGlobals() })

describe('MobileFlowsSection', () => {
  it('[spec:mobile-flows/outside-intent-setting] is off by default and saves a change', async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => new Response(JSON.stringify(init?.method === 'PUT' ? { ok: true } : {}), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    render(<MobileFlowsSection />)
    const toggle = await screen.findByRole('switch', { name: 'Allow app flows outside Explore' })
    expect(toggle).not.toBeChecked()
    expect(screen.getByText(/uncommitted on the branch the project has checked out/)).toBeInTheDocument()
    await userEvent.click(toggle)
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/api/settings'), expect.objectContaining({ method: 'PUT', body: JSON.stringify({ mobileFlowsOutsideIntent: true }) })))
    expect(toggle).toBeChecked()
  })
})
