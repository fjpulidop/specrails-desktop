import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cloudStore } from '../../lib/cloud-store'
import type { CloudView } from '../../lib/types'
import { cloudProject, cloudView, fakeCloud, profile } from '../../lib/__tests__/cloud-fixtures'

const desktop = vi.hoisted(() => ({ value: { projects: [] as Array<{ id: string; name: string }>, activeProjectId: null as string | null, setActiveProjectId: vi.fn(), isLoading: false } }))
vi.mock('../../../../hooks/useDesktop', () => ({ useDesktop: () => desktop.value }))
import { useProjectFollowsProfile, useShownProjects } from '../useShownProjects'

const cloud = (over: Partial<CloudView>) => cloudView({ profiles: [profile('work', 'Work'), profile('empty', 'Empty')], projects: [cloudProject('c-shop', 'work', 'shop')], ...over })
const now = (over: Partial<typeof desktop.value>) => { desktop.value = { ...desktop.value, ...over } }
const ALL = [{ id: 'blog', name: 'Blog' }, { id: 'shop', name: 'Shop' }]
afterEach(() => { cleanup(); cloudStore.reset(); vi.unstubAllGlobals(); desktop.value = { projects: [], activeProjectId: null, setActiveProjectId: vi.fn(), isLoading: false } })

describe('useShownProjects', () => {
  it('is the app’s own list while it is switched off', () => {
    now({ projects: ALL })
    const { result } = renderHook(useShownProjects)
    expect(result.current.projects).toBe(ALL)
    expect(result.current.hidden.size).toBe(0)
  })
  it('is not worked out again by a message that says nothing of the projects', () => {
    now({ projects: ALL })
    fakeCloud(cloud({ active: 'work' }))
    const drawn = vi.fn()
    const { result } = renderHook(() => { drawn(); return useShownProjects() })
    const before = result.current
    act(() => cloudStore.apply(structuredClone(cloud({ active: 'work', profiles: [profile('work', 'Work', { state: 'syncing', pending: 2 }), profile('empty', 'Empty')], computers: [] }))))
    expect(drawn).toHaveBeenCalledTimes(1)
    act(() => cloudStore.apply(cloud({ active: 'local' })))
    expect(result.current).not.toBe(before)
    expect(result.current.projects.map(({ id }) => id)).toEqual(['blog'])
  })
})

describe('the open project and the chosen profile', () => {
  function follow(view: CloudView, active: string | null) {
    now({ projects: ALL, activeProjectId: active })
    const server = fakeCloud(view)
    const hook = renderHook(useProjectFollowsProfile)
    return { server, ...hook, choose: (next: CloudView) => { act(() => cloudStore.apply(next)) }, open: (id: string | null) => { now({ activeProjectId: id }); hook.rerender() } }
  }
  it('does nothing while it is switched off', () => {
    now({ projects: ALL, activeProjectId: 'shop' })
    renderHook(useProjectFollowsProfile)
    expect(desktop.value.setActiveProjectId).not.toHaveBeenCalled()
  })
  it('choosing a profile opens its first project when the open one is not in it', () => {
    const view = follow(cloud({ active: 'local' }), 'blog')
    expect(desktop.value.setActiveProjectId).not.toHaveBeenCalled()
    view.choose(cloud({ active: 'work' }))
    expect(desktop.value.setActiveProjectId).toHaveBeenCalledWith('shop')
    expect(view.server.calls).toEqual([])
  })
  it('an empty profile leaves none open, and the next one opens its first', () => {
    const view = follow(cloud({ active: 'work' }), 'shop')
    view.choose(cloud({ active: 'empty' }))
    expect(desktop.value.setActiveProjectId).toHaveBeenLastCalledWith(null)
    view.open(null)
    view.choose(cloud({ active: 'local' }))
    expect(desktop.value.setActiveProjectId).toHaveBeenLastCalledWith('blog')
  })
  it('leaves Home alone', () => {
    const view = follow(cloud({ active: 'local' }), 'blog')
    view.open(null)
    view.choose(cloud({ active: 'work' }))
    expect(desktop.value.setActiveProjectId).not.toHaveBeenCalled()
  })
  it('a start with none open opens one of the profile, or says that there is none before the app looks for one', () => {
    follow(cloud({ active: 'work' }), null)
    expect(desktop.value.setActiveProjectId.mock.calls).toEqual([['shop']])
    desktop.value.setActiveProjectId.mockClear()
    follow(cloud({ active: 'empty' }), null)
    expect(desktop.value.setActiveProjectId.mock.calls).toEqual([[null]])
  })
  it('with all of them shown, a start is of the app', () => {
    follow(cloud({ active: 'all' }), null)
    expect(desktop.value.setActiveProjectId).not.toHaveBeenCalled()
  })
  it('the profile follows a project opened from somewhere else, or moved to one', async () => {
    const view = follow(cloud({ active: 'local' }), 'blog')
    view.open('shop')
    await waitFor(() => expect(view.server.calls).toEqual([{ method: 'PUT', path: '/active', body: { active: 'work' } }]))
    view.choose(cloud({ active: 'work' }))
    expect(desktop.value.setActiveProjectId).not.toHaveBeenCalled()
    // Asked once, also when an answer had come that changed nothing.
    expect(view.server.calls).toHaveLength(1)
  })
  it('signing in again brings back the profile that was shown, which nobody has chosen now: it follows the open project', async () => {
    const work = cloud({ active: 'work' }), out = cloudView({ session: 'out', account: null, computers: [], profiles: [] })
    const view = follow(work, 'shop')
    view.choose(out)
    view.open('blog')
    view.choose(work)
    expect(desktop.value.setActiveProjectId).not.toHaveBeenCalled()
    await waitFor(() => expect(view.server.calls).toEqual([{ method: 'PUT', path: '/active', body: { active: 'local' } }]))
    // Choosing it afterwards is choosing it.
    view.choose(cloud({ active: 'local' }))
    view.choose(work)
    expect(desktop.value.setActiveProjectId).toHaveBeenCalledWith('shop')
  })
  it('signing in again with a project of that profile still open changes nothing', () => {
    const view = follow(cloud({ active: 'work' }), 'shop')
    view.choose(cloudView({ session: 'out', account: null, computers: [], profiles: [] }))
    view.choose(cloud({ active: 'work' }))
    expect(desktop.value.setActiveProjectId).not.toHaveBeenCalled()
    expect(view.server.calls).toEqual([])
  })
  it('one that is being opened from the cloud does not take the list to Local and back', () => {
    vi.useFakeTimers()
    try {
      const inCloud = (projectId: string | null) => cloud({ active: 'work', projects: [cloudProject('c-shop', 'work', 'shop'), cloudProject('c-api', 'work', projectId)] })
      const view = follow(inCloud(null), 'shop')
      // It appears on this computer, open, a moment before it is in its profile.
      now({ projects: [...ALL, { id: 'api', name: 'Api' }] })
      view.open('api')
      act(() => { vi.advanceTimersByTime(2_000) })
      view.choose(inCloud('api'))
      act(() => { vi.advanceTimersByTime(60_000) })
      expect(view.server.calls).toEqual([])
      // Any other local project does take it there.
      view.choose(inCloud(null))
      view.open('blog')
      act(() => { vi.advanceTimersByTime(60_000) })
      expect(view.server.calls).toEqual([{ method: 'PUT', path: '/active', body: { active: 'local' } }])
    } finally { vi.useRealTimers() }
  })
})
