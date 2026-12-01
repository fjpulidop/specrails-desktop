import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { toast } from 'sonner'
import { ProjectMobileGradlePropertiesSection, insideRepository } from '../MobileGradlePropertiesSection'

const desktop = vi.hoisted(() => ({ activeProjectId: 'proj-1' }))
let native = false
const pick = vi.fn(async (..._args: unknown[]): Promise<string | null> => '/repo/config/dev.properties')
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('../../../../hooks/useDesktop', () => ({ useDesktop: () => ({ activeProjectId: desktop.activeProjectId }) }))
vi.mock('../../../../lib/api', () => ({ getApiBase: () => `/api/projects/${desktop.activeProjectId}` }))
vi.mock('../../../../lib/tauri-shell', () => ({ isTauri: () => native }))
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: (...args: unknown[]) => pick(...args) }))

const jsonRes = (body: unknown, ok = true, status = 200) => ({ ok, status, json: async () => body }) as Response
let info: unknown
let stored: unknown
let patchOk = true
const patches: unknown[] = []
beforeEach(() => {
  vi.clearAllMocks()
  native = false; patchOk = true; patches.length = 0
  info = { gradleApp: true, flavor: 'store', automatic: 'properties/store.properties', root: '/repo' }
  stored = { mode: 'auto' }
  global.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.endsWith('/mobile-test/gradle-properties')) return jsonRes(info)
    if (url.endsWith('/settings') && (init?.method ?? 'GET') === 'GET') return jsonRes({ mobileGradleProperties: stored })
    if (url.endsWith('/settings')) { patches.push(JSON.parse(String(init?.body))); return patchOk ? jsonRes({ ok: true }) : jsonRes({ error: 'mobileGradleProperties.file must be a path inside the repository' }, false, 400) }
    return jsonRes({})
  }) as unknown as typeof fetch
})

describe('ProjectMobileGradlePropertiesSection', () => {
  it('[spec:mobile-device-testing/gradle-properties-setting] is shown for a Gradle Android project with what automatic finds', async () => {
    render(<ProjectMobileGradlePropertiesSection />)
    expect(await screen.findByTestId('gradle-properties-section')).toBeInTheDocument()
    expect(screen.getByTestId('gradle-properties-mode-auto')).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByTestId('gradle-properties-automatic')).toHaveTextContent('Builds of store now get properties/store.properties.')
  })

  it('[spec:mobile-device-testing/gradle-properties-setting] is not shown for a project without a Gradle Android app', async () => {
    info = { gradleApp: false, flavor: null, automatic: null, root: '/repo' }
    const { container } = render(<ProjectMobileGradlePropertiesSection />)
    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(2))
    await Promise.resolve()
    expect(container).toBeEmptyDOMElement()
  })

  it('says when automatic finds nothing, and saves none at once', async () => {
    info = { gradleApp: true, flavor: null, automatic: null, root: '/repo' }
    render(<ProjectMobileGradlePropertiesSection />)
    expect(await screen.findByTestId('gradle-properties-automatic')).toHaveTextContent('nothing is passed')
    fireEvent.click(screen.getByTestId('gradle-properties-mode-none'))
    await waitFor(() => expect(patches).toEqual([{ mobileGradleProperties: { mode: 'none' } }]))
    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    expect(screen.getByTestId('gradle-properties-mode-none')).toHaveAttribute('aria-checked', 'true')
  })

  it('[spec:mobile-device-testing/gradle-properties-setting] saves a named file only once it is named, picked with the file panel in the desktop app', async () => {
    native = true
    render(<ProjectMobileGradlePropertiesSection />)
    fireEvent.click(await screen.findByTestId('gradle-properties-mode-file'))
    expect(patches).toEqual([])
    expect(screen.getByTestId('gradle-properties-save')).toBeDisabled()
    fireEvent.click(screen.getByTestId('gradle-properties-browse'))
    await waitFor(() => expect(screen.getByTestId('gradle-properties-file')).toHaveValue('config/dev.properties'))
    // A file outside the repository is refused here, before the server.
    pick.mockResolvedValueOnce('/elsewhere/x.properties')
    fireEvent.click(screen.getByTestId('gradle-properties-browse'))
    expect(await screen.findByRole('alert')).toHaveTextContent('outside this project')
    expect(screen.getByTestId('gradle-properties-file')).toHaveValue('config/dev.properties')
    fireEvent.click(screen.getByTestId('gradle-properties-save'))
    await waitFor(() => expect(patches).toEqual([{ mobileGradleProperties: { mode: 'file', file: 'config/dev.properties' } }]))
    await waitFor(() => expect(screen.getByTestId('gradle-properties-save')).toBeDisabled())
  })

  it('loads a stored file, has no browse button outside the desktop app, and goes back on a refused save', async () => {
    stored = { mode: 'file', file: 'properties/store.properties' }
    patchOk = false
    render(<ProjectMobileGradlePropertiesSection />)
    await waitFor(() => expect(screen.getByTestId('gradle-properties-file')).toHaveValue('properties/store.properties'))
    expect(screen.queryByTestId('gradle-properties-browse')).toBeNull()
    fireEvent.click(screen.getByTestId('gradle-properties-mode-auto'))
    await waitFor(() => expect(patches).toHaveLength(1))
    await waitFor(() => expect(screen.getByTestId('gradle-properties-mode-file')).toHaveAttribute('aria-checked', 'true'))
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('turns a picked path into one inside the repository', () => {
    expect(insideRepository('/repo', '/repo/properties/a.properties')).toBe('properties/a.properties')
    expect(insideRepository('/repo/', '/repo/a.properties')).toBe('a.properties')
    expect(insideRepository('/repo', '/repository/a.properties')).toBeNull()
  })
})
