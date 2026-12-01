import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MobileLockedDeviceHelp } from '../MobileLockedDeviceHelp'
import { parseRunLockedDevice, type RunLockedDevice } from '../../lib/mobile-signing'

const DEVICE: RunLockedDevice = { id: 'avd:Pixel_9', name: 'Pixel 9', platform: 'android', sessionId: 'S1', buildId: 7 }

const calls: Array<{ url: string; body: Record<string, unknown> }> = []
let answer: () => Response
beforeEach(() => {
  calls.length = 0
  answer = () => new Response(JSON.stringify({ runId: 'r2' }), { status: 202 })
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => { calls.push({ url: String(url), body: JSON.parse(String(init?.body ?? '{}')) }); return answer() }))
})
afterEach(() => { vi.unstubAllGlobals() })

describe('MobileLockedDeviceHelp', () => {
  it('[spec:mobile-device-testing/locked-android-device] says the device is locked and opens it on a press', () => {
    const onOpen = vi.fn()
    render(<MobileLockedDeviceHelp projectId="p1" runId="r1" device={DEVICE} onOpen={onOpen} />)
    const help = screen.getByTestId('mobile-locked-device')
    expect(help).toHaveTextContent('Pixel 9 is locked')
    expect(help).toHaveTextContent('Open it, unlock it, then run again.')
    expect(onOpen).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('mobile-locked-device-open'))
    expect(onOpen).toHaveBeenCalledWith(DEVICE)
    expect(calls).toHaveLength(0)
  })

  it('[spec:mobile-device-testing/locked-android-device] runs again once, and shows a refusal', async () => {
    const onRestarted = vi.fn()
    const { unmount } = render(<MobileLockedDeviceHelp projectId="p1" runId="r1" device={DEVICE} onOpen={() => {}} onRestarted={onRestarted} />)
    const again = screen.getByTestId('mobile-locked-device-again')
    fireEvent.click(again); fireEvent.click(again)
    await waitFor(() => expect(onRestarted).toHaveBeenCalledWith('r2'))
    expect(calls).toHaveLength(1)
    expect(calls[0]!.url).toMatch(/\/mobile-test\/runs\/r1\/again$/)
    expect(screen.getByTestId('mobile-locked-device')).toHaveAttribute('data-state', 'restarted')
    unmount()
    answer = () => new Response(JSON.stringify({ error: 'This run is still going.' }), { status: 409 })
    const refused = render(<MobileLockedDeviceHelp projectId="p1" runId="r1" device={DEVICE} onOpen={() => {}} />)
    fireEvent.click(screen.getByTestId('mobile-locked-device-again'))
    expect(await screen.findByRole('alert')).toHaveTextContent('This run is still going.')
    refused.unmount()
    const restart = vi.fn(async () => 'r9')
    render(<MobileLockedDeviceHelp projectId="p1" runId="r1" device={DEVICE} onOpen={() => {}} restart={restart} />)
    fireEvent.click(screen.getByTestId('mobile-locked-device-again'))
    await waitFor(() => expect(restart).toHaveBeenCalled())
  })

  it('reads the locked device of a run, or nothing', () => {
    expect(parseRunLockedDevice({ ...DEVICE, extra: 1 })).toEqual(DEVICE)
    expect(parseRunLockedDevice({ id: 'x', name: 'n', sessionId: 's' })).toBeNull()
    expect(parseRunLockedDevice(null)).toBeNull()
  })
})
