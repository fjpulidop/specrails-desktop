import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { RunOnDeviceDialog } from '../RunOnDeviceDialog'

const openDeviceWindow = vi.fn(async () => {})
vi.mock('../../../missions/lib/device-windows', () => ({ openDeviceWindow: (...args: unknown[]) => openDeviceWindow(...(args as [])) }))

const OPTIONS = {
  ready: true, hostTasks: true,
  checkout: { branch: 'main', platforms: ['ios', 'android'], recommended: 'android' },
  remembered: null,
  deliveries: [],
  branches: ['main', 'feat/login'],
  devices: [{ id: 'avd:tapflow-phone', name: 'tapflow-phone', platform: 'android', booted: false }],
}

type Route = (url: string, init?: RequestInit) => Response | undefined
let routes: Route[] = []
const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  for (const route of routes) { const res = route(url, init); if (res) return res }
  return new Response('{}', { status: 404 })
})
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

beforeEach(() => { routes = []; openDeviceWindow.mockClear(); fetchMock.mockClear(); vi.stubGlobal('fetch', fetchMock) })
afterEach(() => { vi.unstubAllGlobals() })

const renderDialog = () => render(<RunOnDeviceDialog projects={[{ id: 'p1', name: 'Shop' }]} initialProjectId="p1" onClose={() => {}} />)
const startBody = () => JSON.parse(String(fetchMock.mock.calls.find(([url]) => String(url).endsWith('/mobile-test/start'))?.[1]?.body))

describe('RunOnDeviceDialog', () => {
  it('[spec:mobile-device-testing/run-from-loops] runs the checkout on the recommended platform, follows the run and opens the device', async () => {
    let state = 'running'
    routes.push((url) => (url.endsWith('/api/projects/p1/mobile-test/options') ? json(OPTIONS) : undefined))
    routes.push((url, init) => (url.endsWith('/mobile-test/start') && init?.method === 'POST' ? json({ runId: 'r1' }, 202) : undefined))
    routes.push((url) => (url.endsWith('/mobile-test/runs/r1') ? json(state === 'running'
      ? { runId: 'r1', state, devices: [] }
      : { runId: 'r1', state, summary: 'Android on tapflow-phone', devices: [{ platform: 'android', name: 'tapflow-phone', id: 'avd:tapflow-phone', sessionId: 's1', buildId: 6 }] }) : undefined))
    renderDialog()
    const dialog = await screen.findByTestId('run-on-device-dialog')
    await waitFor(() => expect(within(dialog).getByTestId('run-on-device-platform-android')).toHaveAttribute('aria-pressed', 'true'))
    fireEvent.click(within(dialog).getByTestId('run-on-device-submit'))
    await waitFor(() => expect(startBody()).toEqual({ target: { kind: 'checkout' }, platforms: ['android'], devices: {} }))
    expect(await within(dialog).findByTestId('run-on-device-progress')).toHaveAttribute('data-state', 'running')
    state = 'launched'
    const open = await within(dialog).findByTestId('run-on-device-open', {}, { timeout: 4_000 })
    expect(within(dialog).getByText('Running: Android on tapflow-phone')).toBeInTheDocument()
    fireEvent.click(open)
    await waitFor(() => expect(openDeviceWindow).toHaveBeenCalledWith({ deviceId: 'avd:tapflow-phone', sessionId: 's1', buildId: 6, platform: 'android', name: 'tapflow-phone' }))
  })

  it('runs a branch on both platforms, and explains a refusal without leaving the form', async () => {
    routes.push((url) => (url.endsWith('/mobile-test/options') ? json(OPTIONS) : undefined))
    routes.push((url) => (url.endsWith('/mobile-test/start') ? json({ error: 'There is no branch', code: 'branch_not_found' }, 404) : undefined))
    renderDialog()
    const dialog = await screen.findByTestId('run-on-device-dialog')
    fireEvent.click(await within(dialog).findByTestId('run-on-device-target-branch'))
    fireEvent.click(within(dialog).getByTestId('run-on-device-platform-both'))
    fireEvent.click(within(dialog).getByTestId('run-on-device-submit'))
    expect(await within(dialog).findByTestId('run-on-device-error')).toHaveTextContent('That branch does not exist in this project.')
    expect(startBody()).toEqual({ target: { kind: 'branch', branch: 'main' }, platforms: ['ios', 'android'], devices: {} })
    expect(within(dialog).queryByTestId('run-on-device-progress')).not.toBeInTheDocument()
  })

  it('[spec:mobile-device-testing/core-could-not-be-loaded] says that Core could not be loaded, with the reason, instead of asking for an update', async () => {
    routes.push((url) => (url.endsWith('/mobile-test/options') ? json({ ...OPTIONS, hostTasks: false, coreError: 'Core framework 6.12.3 is installed, but its runtime package is unavailable.' }) : undefined))
    renderDialog()
    const dialog = await screen.findByTestId('run-on-device-dialog')
    const error = await within(dialog).findByTestId('run-on-device-error')
    expect(error).toHaveTextContent('Specrails could not load its Core: Core framework 6.12.3 is installed, but its runtime package is unavailable. Updating Core does not fix this.')
    expect(error).not.toHaveTextContent('Update Core.')
    expect(within(dialog).getByTestId('run-on-device-submit')).toBeDisabled()
  })

  it('asks for a Core update when Core loads without host tasks', async () => {
    routes.push((url) => (url.endsWith('/mobile-test/options') ? json({ ...OPTIONS, hostTasks: false, coreError: null }) : undefined))
    renderDialog()
    const dialog = await screen.findByTestId('run-on-device-dialog')
    expect(await within(dialog).findByTestId('run-on-device-error')).toHaveTextContent('Test in Mobile Device needs a Specrails Core that runs host tasks. Update Core.')
  })

  it('[spec:android-signing-diagnosis/temporary-signing-key] on a signing failure, starts the same code again with the temporary key when the person picks it', async () => {
    const signing = { config: 'debug', file: 'keystore.properties', exists: false, keys: [{ role: 'storeFile', name: 'signing.store.file' }], readsEnv: false, doc: null, keystoreMissing: false, temporary: true }
    const starts: unknown[] = []
    routes.push((url) => (url.endsWith('/mobile-test/options') ? json(OPTIONS) : undefined))
    routes.push((url, init) => { if (!url.endsWith('/mobile-test/start')) return undefined; starts.push(JSON.parse(String(init?.body))); return json({ runId: `r${starts.length}` }, 202) })
    routes.push((url) => (url.endsWith('/mobile-test/runs/r1') ? json({ runId: 'r1', state: 'failed', detail: 'gradlew failed: keystore', devices: [], signing }) : undefined))
    routes.push((url) => (url.endsWith('/mobile-test/runs/r2') ? json({ runId: 'r2', state: 'running', devices: [] }) : undefined))
    renderDialog()
    const dialog = await screen.findByTestId('run-on-device-dialog')
    fireEvent.click(await within(dialog).findByTestId('run-on-device-target-branch'))
    await waitFor(() => expect(within(dialog).getByTestId('run-on-device-submit')).not.toBeDisabled())
    fireEvent.click(within(dialog).getByTestId('run-on-device-submit'))
    fireEvent.click(await within(dialog).findByTestId('mobile-signing-temporary', {}, { timeout: 4_000 }))
    await waitFor(() => expect(starts).toHaveLength(2))
    // The branch is started again by its name (its run's temporary folder is gone), signed temporarily.
    expect(starts[1]).toEqual({ ...(starts[0] as object), temporarySigning: true })
    expect((starts[0] as { target: unknown }).target).toEqual({ kind: 'branch', branch: 'main' })
    await waitFor(() => expect(within(dialog).getByTestId('run-on-device-progress')).toHaveAttribute('data-state', 'running'))
  })

  it('does not start while Tapflow is off or missing', async () => {
    routes.push((url) => (url.endsWith('/mobile-test/options') ? json({ ...OPTIONS, devices: null }) : undefined))
    renderDialog()
    const dialog = await screen.findByTestId('run-on-device-dialog')
    expect(await within(dialog).findByTestId('run-on-device-error')).toHaveTextContent(/Tapflow is off/)
    expect(within(dialog).getByTestId('run-on-device-submit')).toBeDisabled()
  })
})
