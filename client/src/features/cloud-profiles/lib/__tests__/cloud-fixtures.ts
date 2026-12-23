import { vi } from 'vitest'
import { CLOUD_OFF, cloudStore } from '../cloud-store'
import type { CloudProjectView, CloudView, ProfileView } from '../types'

export const profile = (id: string, name: string | null, sync: Partial<ProfileView['sync']> = {}): ProfileView => ({ id, name, sync: { state: 'synced', at: null, pending: 0, ...sync } })
export const cloudProject = (id: string, profileId: string, projectId: string | null, over: Partial<CloudProjectView> = {}): CloudProjectView => ({ id, profileId, projectId, name: id, remote: `github.com/acme/${id}`, ...over })
/** Signed in, on "This Mac", with the profile Work. */
export const cloudView = (over: Partial<CloudView> = {}): CloudView => ({
  ...CLOUD_OFF, enabled: true, session: 'in', account: { name: 'ana' }, profiles: [profile('work', 'Work')],
  computers: [{ id: 'here', name: 'This Mac', platform: 'darwin', state: 'approved', here: true, lastSeenAt: '2026-12-22T10:00:00Z' }, { id: 'office', name: 'Office', platform: 'darwin', state: 'approved', here: false, lastSeenAt: '2026-12-22T09:00:00Z' }],
  ...over,
})

interface Asked { method: string; path: string; body: unknown }
/** The routes under /api/cloud. `answer` says what one of them does; otherwise it answers the view as it is. */
export function fakeCloud(view: CloudView, answer: (asked: Asked) => { status?: number; body: Record<string, unknown> } | undefined = () => undefined) {
  const calls: Asked[] = []
  const server = { view, calls }
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const asked = { method: init.method ?? 'GET', path: String(url).replace(/^.*\/api\/cloud/, ''), body: init.body ? JSON.parse(String(init.body)) as unknown : undefined }
    if (asked.method !== 'GET') calls.push(asked)
    const said = answer(asked)
    // Nothing comes with a mission, unless `answer` says what.
    const usual = asked.method === 'GET' && /^\/missions\/[^/]+\/continue$/.test(asked.path) ? { comes: [] } : {}
    return new Response(JSON.stringify({ cloud: server.view, ...said?.body ?? usual }), { status: said?.status ?? 200, headers: { 'Content-Type': 'application/json' } })
  }))
  cloudStore.reset()
  cloudStore.apply(view)
  return server
}
