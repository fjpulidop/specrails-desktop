import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '../../../../test-utils'

const openProjectSettings = vi.fn()
vi.mock('../../../../lib/app-settings-events', async (original) => ({ ...await original<object>(), openProjectSettings: (...where: unknown[]) => openProjectSettings(...where) }))

import type { Lack } from '../../lib/view'
import { LaunchCheck } from '../LaunchCheck'

const lack = (code: Lack['code'], more: Partial<Lack> = {}): Lack => ({ code, person: code !== 'fetch', since: '2026-12-23T18:00:00Z', ...more })
/** What each look finds, one after another; the last one stays. An error is one that could not be done. */
function computer(...found: Array<Lack[] | Error>): string[] {
  const asked: string[] = []
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    asked.push(String(input).replace(/^.*\/api\/schedule/, ''))
    const now = found.length > 1 ? found.shift()! : found[0]!
    if (now instanceof Error) throw now
    return new Response(JSON.stringify({ lacks: now }), { status: 200, headers: { 'content-type': 'application/json' } })
  }))
  return asked
}
const look = (more: Partial<Parameters<typeof LaunchCheck>[0]> = {}) => { const onLeave = vi.fn(); return { onLeave, ...render(<LaunchCheck projectId="shop" target={{ spec: 41 }} onLeave={onLeave} {...more} />) } }
afterEach(() => { vi.unstubAllGlobals(); openProjectSettings.mockReset() })

describe('what is missing for one that is launched by hand', () => {
  it('says first what the person can put right, and goes away when it is there', async () => {
    const asked = computer([lack('fetch', { repository: 'web' }), lack('push', { repository: 'web' })], [])
    look()
    expect(await screen.findByRole('status')).toHaveTextContent('You cannot push to web from this computer, so it could not be delivered.')
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }))
    await waitFor(() => expect(screen.queryByTestId('launch-check')).toBeNull())
    expect(asked).toEqual(['/look?projectId=shop&spec=41', '/look?projectId=shop&spec=41'])
  })

  it('says what it would start from when the latest could not be fetched', async () => {
    computer([lack('fetch', { repository: 'web' })])
    look()
    expect(await screen.findByRole('status')).toHaveTextContent('The latest of web could not be fetched. Launched now, it starts from what this computer has.')
  })

  it('gives way to the settings of its project, where its branch is chosen', async () => {
    computer([lack('base_branch', { repository: 'web', detail: 'develop' })])
    const { onLeave } = look()
    fireEvent.click(await screen.findByRole('button', { name: 'Open project settings' }))
    expect(onLeave).toHaveBeenCalledOnce()
    expect(openProjectSettings).toHaveBeenCalledWith('branch', undefined, 'shop')
  })

  it('looks again when another agent is chosen, and says nothing when nothing is missing or nobody could look', async () => {
    const asked = computer([lack('agent', { detail: 'Codex' })], [], new Error('no connection'))
    const { rerender } = look({ target: { chain: 'K1' }, agent: 'codex' })
    expect(await screen.findByRole('status')).toHaveTextContent('Its agent, Codex, is not installed on this computer.')
    rerender(<LaunchCheck projectId="shop" target={{ chain: 'K1' }} agent="claude" onLeave={vi.fn()} />)
    await waitFor(() => expect(screen.queryByTestId('launch-check')).toBeNull())
    rerender(<LaunchCheck projectId="shop" target={{ chain: 'K1' }} agent="codex" onLeave={vi.fn()} />)
    await waitFor(() => expect(asked).toEqual(['/look?projectId=shop&chain=K1&agent=codex', '/look?projectId=shop&chain=K1&agent=claude', '/look?projectId=shop&chain=K1&agent=codex']))
    expect(screen.queryByTestId('launch-check')).toBeNull()
  })
})
