import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MobileInstallConflictHelp } from '../MobileInstallConflictHelp'
import { parseRunInstallConflict, type RunInstallConflict } from '../../lib/mobile-signing'

const CONFLICT: RunInstallConflict = { kind: 'duplicate-permission', package: 'com.example.shop.beta', device: 'Pixel 9', permission: 'com.example.shop.PAYMENT_BROADCAST_PERMISSION' }

const calls: Array<{ url: string; body: Record<string, unknown> }> = []
let answer: () => Response
beforeEach(() => {
  calls.length = 0
  answer = () => new Response(JSON.stringify({ runId: 'r2' }), { status: 202 })
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => { calls.push({ url: String(url), body: JSON.parse(String(init?.body ?? '{}')) }); return answer() }))
})
afterEach(() => { vi.unstubAllGlobals() })

describe('MobileInstallConflictHelp', () => {
  it('[spec:mobile-device-testing/installed-app-in-the-way] names the app in the way and what removing it costs, and removes nothing by itself', () => {
    render(<MobileInstallConflictHelp projectId="p1" runId="r1" conflict={CONFLICT} />)
    const help = screen.getByTestId('mobile-install-conflict')
    expect(help).toHaveTextContent('An app on Pixel 9 is in the way')
    expect(help).toHaveTextContent('com.example.shop.beta is already on the device and owns the permission com.example.shop.PAYMENT_BROADCAST_PERMISSION')
    expect(help).toHaveTextContent('its data on that device is lost')
    expect(calls).toHaveLength(0)
  })

  it('[spec:mobile-device-testing/installed-app-in-the-way] runs again with that package to uninstall, once', async () => {
    const onRestarted = vi.fn()
    render(<MobileInstallConflictHelp projectId="p1" runId="r1" conflict={CONFLICT} onRestarted={onRestarted} />)
    const button = screen.getByTestId('mobile-install-conflict-uninstall')
    fireEvent.click(button); fireEvent.click(button)
    await waitFor(() => expect(onRestarted).toHaveBeenCalledWith('r2'))
    expect(calls).toHaveLength(1)
    expect(calls[0]!.url).toMatch(/\/mobile-test\/runs\/r1\/again$/)
    expect(calls[0]!.body).toEqual({ uninstall: 'com.example.shop.beta' })
    expect(screen.getByTestId('mobile-install-conflict')).toHaveAttribute('data-state', 'restarted')
  })

  it('shows the refusal and lets the person try again; a signature mismatch has its own text; a custom restart is used', async () => {
    answer = () => new Response(JSON.stringify({ error: 'This run did not stop on that app.' }), { status: 409 })
    const { unmount } = render(<MobileInstallConflictHelp projectId="p1" runId="r1" conflict={{ ...CONFLICT, kind: 'signature', permission: null }} />)
    expect(screen.getByTestId('mobile-install-conflict')).toHaveTextContent('signed with another key')
    fireEvent.click(screen.getByTestId('mobile-install-conflict-uninstall'))
    expect(await screen.findByRole('alert')).toHaveTextContent('This run did not stop on that app.')
    expect(screen.getByTestId('mobile-install-conflict-uninstall')).not.toBeDisabled()
    unmount()
    const restart = vi.fn(async () => 'r9')
    render(<MobileInstallConflictHelp projectId="p1" runId="r1" conflict={CONFLICT} restart={restart} />)
    fireEvent.click(screen.getByTestId('mobile-install-conflict-uninstall'))
    await waitFor(() => expect(restart).toHaveBeenCalledWith({ uninstall: 'com.example.shop.beta' }))
  })

  it('reads the conflict of a run, or nothing', () => {
    expect(parseRunInstallConflict({ ...CONFLICT, extra: 1 })).toEqual(CONFLICT)
    expect(parseRunInstallConflict({ package: 'com.x.app', device: 'D', kind: 'signature' })).toEqual({ kind: 'signature', package: 'com.x.app', device: 'D', permission: null })
    expect(parseRunInstallConflict(null)).toBeNull()
    expect(parseRunInstallConflict({ package: 1 })).toBeNull()
  })
})
