// The window itself (its projects, its profile menu) while projects arrive by themselves or the connection comes back: the person stays where they are.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '../../../../test-utils'
import { DesktopProvider, useDesktop } from '../../../../hooks/useDesktop'
import { SharedWebSocketContext } from '../../../../hooks/useSharedWebSocket'
import { cloudStore } from '../../lib/cloud-store'
import type { CloudView, OpeningItem } from '../../lib/types'
import { cloudProject, cloudView, fakeCloud } from '../../lib/__tests__/cloud-fixtures'
import { ProfileMenu } from '../ProfileMenu'

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const row = (id: string) => ({ id, slug: id, name: id, path: `/code/${id}`, db_path: '', provider: 'claude' as const, added_at: '', last_seen_at: '' })
const inWork = (...here: string[]) => ['shop', 'notes'].map((id) => cloudProject(id, 'work', here.includes(id) ? `here-${id}` : null))
const opening = (shop: OpeningItem['state']): Pick<CloudView, 'opening'> => ({ opening: { profileId: 'work', folder: '/code', running: true, items: [{ id: 'shop', name: 'shop', state: shop, ...(shop === 'opened' ? { projectId: 'here-shop' } : {}) }, { id: 'notes', name: 'notes', state: 'waiting' }] } })
/** Longer than what a project takes to be in its profile, and than any other wait of the window. */
const LATER_MS = 10_000

beforeEach(() => { vi.useFakeTimers(); localStorage.clear() })
afterEach(() => { cleanup(); cloudStore.reset(); vi.unstubAllGlobals(); vi.useRealTimers(); localStorage.clear() })

/** A window with these projects, which are only on this computer, and what the cloud says of the rest. */
async function open(view: CloudView, first: 'answer' | 'message' = 'answer', ...ids: string[]) {
  let projects = ids.map(row)
  const handlers = new Map<string, (message: unknown) => void>(), at = { project: null as string | null }
  const server = fakeCloud(view, ({ method, path }) => method === 'GET' && path.endsWith('/api/projects') ? { body: { projects } } : undefined)
  const Where = () => { at.project = useDesktop().activeProjectId; return null }
  const connection = { registerHandler: (id: string, handler: (message: unknown) => void) => { handlers.set(id, handler) }, unregisterHandler: (id: string) => { handlers.delete(id) }, connectionStatus: 'connected' } as unknown as NonNullable<React.ContextType<typeof SharedWebSocketContext>>
  const says = (message: Record<string, unknown>) => act(async () => { for (const handler of [...handlers.values()]) handler(message) })
  const window = {
    server, at,
    /** What the server sends with every connection, and when a repository of any project changes. */
    list: (...ids: string[]) => { projects = ids.map(row); return says({ type: 'desktop.projects', projects }) },
    arrives: (id: string) => { projects = [...projects, row(id)]; return says({ type: 'desktop.project_added', project: row(id), quiet: true }) },
    cloud: (over: Partial<CloudView>) => act(async () => { server.view = { ...server.view, ...over }; cloudStore.apply(server.view) }),
    later: () => act(async () => { await vi.advanceTimersByTimeAsync(LATER_MS) }),
  }
  render(<SharedWebSocketContext.Provider value={connection}><DesktopProvider><ProfileMenu /><Where /></DesktopProvider></SharedWebSocketContext.Provider>)
  if (first === 'message') await window.list(...ids)
  await act(async () => { await vi.advanceTimersByTimeAsync(0) })
  return window
}

describe('the person stays where they are', () => {
  it('while the projects of the profile they chose arrive, until the first one is open', async () => {
    const window = await open(cloudView({ active: 'local', projects: inWork() }), 'message', 'mine')
    expect(window.at.project).toBe('mine')
    await window.cloud({ active: 'work' })
    expect(window.at.project).toBeNull()
    await window.cloud(opening('opening'))
    await window.arrives('here-shop')
    // Its settings have a branch of a repository: every window is told the projects again, before it is in its profile.
    await window.list('mine', 'here-shop')
    expect(window.at.project).toBeNull()
    await window.cloud({ projects: inWork('shop'), ...opening('opened') })
    expect(window.at.project).toBe('here-shop')
    await window.later()
    expect(window.server.calls).toEqual([])
  })

  it('also on a new computer, where the first project is not theirs to see until its Specs are here', async () => {
    const window = await open(cloudView({ active: 'work', projects: inWork(), ...opening('opening') }))
    await window.arrives('here-shop'); await window.list('here-shop'); await window.later()
    expect([window.at.project, window.server.calls]).toEqual([null, []])
    await window.cloud({ projects: inWork('shop'), ...opening('opened') })
    expect(window.at.project).toBe('here-shop')
  })

  it.each(['answer', 'message'] as const)('in a profile with nothing here, also when the connection comes back (first the %s)', async (first) => {
    const window = await open(cloudView({ active: 'work', projects: inWork() }), first, 'mine')
    for (let connection = 0; connection < 2; connection++) { await window.list('mine'); await window.later() }
    expect([window.at.project, window.server.calls]).toEqual([null, []])
  })

  it.each(['answer', 'message'] as const)('in the profile they chose, when it was left at Home (first the %s)', async (first) => {
    const window = await open(cloudView({ active: 'work', projects: inWork('notes') }), first, 'mine', 'here-notes')
    for (let connection = 0; connection < 2; connection++) { await window.list('mine', 'here-notes'); await window.later() }
    expect(window.at.project).not.toBe('mine')
    expect(window.server.calls).toEqual([])
  })
})
