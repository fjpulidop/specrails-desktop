import { vi } from 'vitest'
import { CLOUD_OFF, cloudStore } from '../cloud-store'
import type { CloudProjectView, CloudView, ComputerView, MissionAsk, OrderRequest, OrderView, ProfileView } from '../types'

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

/** The other computer, with its letters compared here, that does what is asked from this one about the project `p1`. */
export const OFFICE: ComputerView = { id: 'office', name: 'Office', platform: 'darwin', state: 'approved', here: false, lastSeenAt: new Date().toISOString(), compared: true, there: { app: '5.0.0', accepts: true, projects: ['shop'] } }
export const askableView = (over: Partial<CloudView> = {}, office: Partial<ComputerView> = {}): CloudView => cloudView({
  computers: [cloudView().computers[0]!, { ...OFFICE, ...office }], projects: [cloudProject('shop', 'work', 'p1')], orders: { ready: true, from: [], sent: [] }, ...over,
})
export const orderView = (over: Partial<OrderView> = {}): OrderView => ({
  id: 'o1', direction: 'out', computer: { id: 'office', name: 'Office' }, kind: 'spec.stop', projectId: 'p1', item: 'spec/7', title: 'Export', at: new Date().toISOString(), expiresAt: new Date(Date.now() + 600_000).toISOString(), state: 'waiting', ...over,
})
/**
 * The routes of what is asked of another computer, over the view of the window: what is sent waits there until `settle` says how it
 * went, and the window is told as it is by `desktop.cloud`. `answer` is for a fake server that has routes of its own (`null`: not one of these).
 */
export function fakeOrders(view: CloudView) {
  const fake = {
    view, sent: [] as OrderRequest[], cancelled: [] as string[], refusal: null as { status: number; body: Record<string, unknown> } | null, asks: { asks: [] as MissionAsk[], last: 'm9' as string | null },
    /** Every order that this computer knows of, older than what the view has. */
    older: [] as OrderView[][],
    /** The ones that the view does not have any more, for whoever asks for one of them. */
    ended: [] as OrderView[],
    show(next: Partial<CloudView>): void { fake.view = { ...fake.view, ...next }; cloudStore.apply(fake.view) },
    settle(over: Partial<OrderView>, id = fake.view.orders.sent[0]!.id): void { fake.show({ orders: { ...fake.view.orders, sent: fake.view.orders.sent.map((order) => (order.id === id ? { ...order, ...over } : order)) } }) },
    answer({ method, path, body }: { method: string; path: string; body?: unknown }): { status?: number; body: Record<string, unknown> } | null {
      const [, at, query = ''] = /\/api\/cloud([^?]*)(?:\?(.*))?$/.exec(path) ?? [undefined, path.split('?')[0]!, path.split('?')[1]]
      const said = (more: object, status?: number) => ({ ...(status ? { status } : {}), body: { cloud: fake.view, ...more } })
      if (method === 'GET' && at === '/orders') { const page = Number(new URLSearchParams(query).get('before') ?? 0); return said({ orders: page ? fake.older[page - 1] : fake.view.orders.sent, next: fake.older[page] ? String(page + 1) : null }) }
      const one = method === 'GET' ? /^\/orders\/([^/]+)$/.exec(at)?.[1] : undefined
      if (one) return said({ order: [...fake.view.orders.sent, ...fake.ended].find(({ id }) => id === one) })
      if (method === 'GET' && at.endsWith('/asks')) return said(fake.asks)
      if (method === 'POST' && at === '/orders') {
        if (fake.refusal) return fake.refusal
        const request = body as OrderRequest, order = orderView({ id: `o${fake.sent.push(request)}`, computer: { id: request.to, name: 'Office' }, kind: request.kind, projectId: request.projectId, item: request.item })
        fake.view = { ...fake.view, orders: { ...fake.view.orders, sent: [order, ...fake.view.orders.sent] } }
        return said({ order })
      }
      const cancel = /^\/orders\/([^/]+)\/cancel$/.exec(at)?.[1]
      if (method !== 'POST' || !cancel) return null
      fake.cancelled.push(cancel)
      const sent = fake.view.orders.sent.map((order) => (order.id === cancel ? { ...order, state: 'cancelled' as const } : order))
      fake.view = { ...fake.view, orders: { ...fake.view.orders, sent } }
      return said({ order: sent.find(({ id }) => id === cancel) })
    },
  }
  cloudStore.reset()
  cloudStore.apply(view)
  return fake
}
