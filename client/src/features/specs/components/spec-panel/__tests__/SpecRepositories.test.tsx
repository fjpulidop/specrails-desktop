import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '../../../../../test-utils'

vi.mock('../../../../../hooks/useSharedWebSocket', () => ({ useSharedWebSocket: () => ({ registerHandler: vi.fn(), unregisterHandler: vi.fn(), connectionStatus: 'connected' }) }))
const notifyError = vi.fn()
vi.mock('../../../../../lib/notify-error', () => ({ notifyError: (...args: unknown[]) => notifyError(...args) }))
// A project of three folders: the context one (no Git) and two repositories a Spec can be built in.
const repository = (id: string, name: string, kind: 'git' | 'folder', isPrimary = false) => ({ id, projectId: 'p1', name, path: `/work/${name}`, isPrimary, kind, integrationBranch: null, addedAt: '2026-12-01T00:00:00.000Z' })
const PROJECT = { id: 'p1', name: 'Work', slug: 'work', path: '/work', added_at: '2026-12-01T00:00:00.000Z',
  repositories: [repository('primary-p1', 'work', 'folder', true), repository('r-desktop', 'desktop', 'git'), repository('r-web', 'web', 'git')] }
vi.mock('../../../../../hooks/useDesktop', () => ({ useDesktop: () => ({ activeProjectId: 'p1', projects: [PROJECT] }) }))

import { specChainsStore } from '../../../lib/spec-chains-store'
import { specStandingStore } from '../../../lib/spec-standing-store'
import type { IntentStage, SpecRecord, SpecStanding } from '../../../lib/spec-record'
import { intentRecord, intentStanding } from '../../intent-card/__tests__/intent-fixtures'
import { SpecPanel } from '../SpecPanel'
import { fakeServer, specRecord, standingOf, type Call } from './spec-panel-fixtures'

beforeEach(() => { specStandingStore.reset(); specChainsStore.reset(); notifyError.mockReset() })

async function panel(initial: SpecStanding, answer?: (call: Call, now: { current: SpecStanding }) => { status?: number; body?: unknown } | undefined) {
  const now = { current: initial }
  const server = fakeServer(() => now.current, (call) => answer?.(call, now))
  render(<SpecPanel projectId="p1" specId={initial.record.id} conversationId="conv-1" />)
  await screen.findByTestId('spec-panel')
  return { ...server, now }
}
const standing = (over: Partial<SpecRecord> = {}, stage: IntentStage = 'ready'): SpecStanding => intentStanding(intentRecord(over), { stage })
const chips = (): Array<[string, boolean]> => within(screen.getByTestId('spec-repositories')).getAllByTestId('spec-repository').map((chip) => [chip.textContent ?? '', chip.getAttribute('aria-pressed') === 'true'])

describe('the repositories of a Spec, in a project with several', () => {
  it('are one more thing an Intent needs, and the person chooses them among the Git ones', async () => {
    const { calls, now } = await panel(standing({}, 'incomplete'), (call, current) => {
      if (call.path === '/tickets/7/record/repositories') current.current = standing({ repositoryIds: (call.body as { repositories: string[] }).repositories })
      return undefined
    })
    const build = screen.getByTestId('spec-intent-build')
    expect(build).toHaveAccessibleDescription('It does not say which repositories its work changes.')
    // The context folder holds no work of its own: it is not offered.
    expect(chips()).toEqual([['desktop', false], ['web', false]])
    expect(screen.getByTestId('spec-repositories-none')).toHaveTextContent('Not chosen yet: it cannot be built until it says which ones.')
    // The gesture takes them to it, and nothing is agreed to.
    fireEvent.click(build)
    expect(within(screen.getByTestId('spec-repositories')).getByText('desktop').closest('button')).toHaveFocus()
    fireEvent.click(within(screen.getByTestId('spec-repositories')).getByText('web'))
    await waitFor(() => expect(calls).toEqual([{ method: 'PUT', path: '/tickets/7/record/repositories', body: { repositories: ['r-web'] } }]))
    await waitFor(() => expect(chips()).toEqual([['desktop', false], ['web', true]]))
    expect(now.current.record.repositoryIds).toEqual(['r-web'])
    expect(build).not.toHaveAttribute('aria-disabled')
    expect(screen.queryByTestId('spec-repositories-none')).not.toBeInTheDocument()
  })

  it('are corrected on a saved Spec, keeping at least one, and only read once its work started', async () => {
    await panel(standingOf(specRecord({ repositoryIds: ['r-desktop'] })))
    expect(chips()).toEqual([['desktop', true], ['web', false]])
    // The last one stays: a Spec is built somewhere.
    expect(within(screen.getByTestId('spec-repositories')).getByText('desktop').closest('button')).toBeDisabled()
    specStandingStore.reset()
    await panel(standingOf(specRecord({ state: 'building', mode: 'alone', repositoryIds: ['r-desktop', 'r-web'] })))
    expect(screen.getAllByTestId('spec-repositories').at(-1)).toHaveTextContent('Repositoriesdesktop, web')
  })

  it('say which Spec to choose them on when a start is refused for want of them', async () => {
    await panel(standingOf(specRecord()), (call) => call.path === '/tickets/7/build/start'
      ? { status: 409, body: { error: 'no-repository', detail: 'Spec #7 does not say which repositories it is built in: desktop, web.', details: ['7'] } } : undefined)
    fireEvent.click(screen.getByTestId('spec-build-live'))
    await waitFor(() => expect(notifyError).toHaveBeenCalled())
    expect(notifyError.mock.calls[0]![0]).toBe('That could not be done')
    expect(notifyError.mock.calls[0]![1]).toMatchObject({ detail: '#7 does not say which repositories it is built in. Choose them on the Spec.' })
  })
})
