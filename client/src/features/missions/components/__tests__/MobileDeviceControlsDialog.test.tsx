import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '../../../../test-utils'
import { MobileDeviceControlsDialog } from '../MobileDeviceControlsDialog'

const posted: unknown[] = []
const devices = [
  { platform: 'ios', name: 'iPhone 17', actions: { location: null, location_route: null, location_clear: null, open_url: null, push: null, appearance: null, biometric_match: null, biometric_enroll: null, network: 'Use "Take device offline" in the device window.' }, permissions: ['location', 'photos'] },
  { platform: 'android', name: 'Pixel 8', actions: { location: null, location_route: null, location_clear: 'Keeps its last location.', open_url: null, push: 'Android push comes from Firebase Cloud Messaging.', appearance: null, biometric_match: null, biometric_enroll: 'Enroll a fingerprint in Settings first.', network: null }, permissions: ['location', 'camera'] },
]
beforeEach(() => {
  posted.length = 0
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>
      posted.push(body)
      return body.action === 'open_url'
        ? new Response(JSON.stringify({ error: 'open_url failed: Activity not started', code: 'device_error' }), { status: 409 })
        : new Response(JSON.stringify({ ok: true, summary: 'Location set to 40.4168, -3.7038' }), { status: 200 })
    }
    return new Response(JSON.stringify({ devices }), { status: 200 })
  }))
})
afterEach(() => vi.unstubAllGlobals())

describe('[spec:mobile-device-controls/device-controls-ui] device controls dialog', () => {
  it('acts on the chosen device and says what happened', async () => {
    render(<MobileDeviceControlsDialog projectId="p1" runId="r1" onClose={() => {}} />)
    fireEvent.click(await screen.findByTestId('device-controls-place-madrid'))
    await waitFor(() => expect(screen.getByTestId('device-controls-result')).toHaveTextContent('Location set to 40.4168, -3.7038'))
    expect(posted[0]).toEqual({ action: 'location', latitude: 40.4168, longitude: -3.7038, platform: 'ios' })
    // iOS: offline is the device window's; the reason shows instead of the buttons.
    expect(screen.queryByTestId('device-controls-offline')).toBeNull()
    expect(screen.getByText(/Take device offline/)).toBeInTheDocument()
  })

  it('shows what the other platform cannot do, and a failure in its words', async () => {
    render(<MobileDeviceControlsDialog projectId="p1" runId="r1" onClose={() => {}} />)
    fireEvent.click(await screen.findByTestId('device-controls-platform-android'))
    expect(screen.getByText(/Firebase Cloud Messaging/)).toBeInTheDocument()
    expect(screen.queryByTestId('device-controls-push')).toBeNull()
    expect(screen.getByTestId('device-controls-offline')).toBeInTheDocument()
    fireEvent.change(screen.getByTestId('device-controls-url'), { target: { value: 'shop://cart' } })
    fireEvent.click(screen.getByTestId('device-controls-open-url'))
    await waitFor(() => expect(screen.getByTestId('device-controls-result')).toHaveAttribute('data-ok', 'false'))
    expect(screen.getByTestId('device-controls-result')).toHaveTextContent('Activity not started')
    expect(posted.at(-1)).toEqual({ action: 'open_url', url: 'shop://cart', platform: 'android' })
  })
})
