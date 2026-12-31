import { MoreComes } from '../../../../modules/cloud-profiles/runtime/refusal'
import type { CloudProfiles } from '../../../../modules/cloud-profiles/runtime/service'
import type { CloudErrorCode, CloudView, ComesWithMission, MissingView, MissionAsk, NoticeEnd, OpeningPlan, OrderRequest, OrderView } from '../../../../modules/cloud-profiles/domain/contract'
import type { MobileEventBus } from '../../../../mobile/mobile-event-bus'

/**
 * A stand-in for the cloud profiles service, given to the app's own router
 * (`createDesktopRouter`, `options.cloudProfiles`): the routes, their refusals and
 * their answers are the real ones, only the cloud behind them is a view that a test writes.
 */

/** Never written anywhere by the MCP but in the person's file. Not a real code. */
export const RECOVERY_CODE = 'ABCD EFGH JKMN PQRS TVWX YZ23 4567 89AB'
export const ANA = '11111111-1111-4111-8111-111111111111', BEA = '22222222-2222-4222-8222-222222222222', CID = '33333333-3333-4333-8333-333333333333'
export const WORK = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', HOME = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
export const SHOP = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', NOTES = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'

export const SEEN = '2026-12-21T09:30:12.000Z'

/** Signed in on the laptop, with the tower in the account; `shop-api` (p1) in Work, and Notes there but not opened here. */
export const signedInView = (over: Partial<CloudView> = {}): CloudView => ({
  enabled: true, session: 'in', account: { name: 'jdoe' },
  computers: [
    { id: ANA, name: 'Laptop', platform: 'darwin', state: 'approved', here: true, lastSeenAt: SEEN },
    { id: BEA, name: 'Tower', platform: 'linux', state: 'approved', here: false, lastSeenAt: SEEN },
  ],
  left: [], untrusted: [], approvers: [], recovery: { exists: false },
  profiles: [{ id: WORK, name: 'Work', sync: { state: 'synced', at: SEEN, pending: 0 } }],
  active: 'all',
  projects: [{ id: SHOP, profileId: WORK, name: 'Shop API', projectId: 'p1', remote: 'github.com/acme/shop-api' }, { id: NOTES, profileId: WORK, name: 'Notes', projectId: null, remote: 'github.com/acme/notes' }],
  opening: null, builds: [], orders: { ready: true, from: [], sent: [] }, conflicts: [], recent: [], ...over,
})
export const buildOnTower = (item: { spec: number } | { chain: string }): CloudView['builds'][number] => ({ projectId: 'p1', item, computer: { id: BEA, name: 'Tower', here: false, lastSeenAt: SEEN } })

/** The phone of the person, compared with this computer, that takes its notices. */
export const PHONE = '66666666-6666-4666-8666-666666666666'
export const withPocket = (over: Partial<CloudView['computers'][number]> = {}, view = signedInView()): CloudView => ({ ...view, computers: [...view.computers, { id: PHONE, name: 'Pocket', platform: 'android', state: 'approved', here: false, lastSeenAt: SEEN, phone: true, compared: true, notices: { on: true, sends: true }, ...over }] })

/** Signed in, with a tower that was compared with this computer, does what is asked from here and has `shop-api` open. */
export const askableView = (over: Partial<CloudView> = {}): CloudView => {
  const view = signedInView()
  return { ...view, computers: view.computers.map((item) => item.here ? item : { ...item, compared: true as const, compare: 'QRST-7788', there: { app: '5.0.0', accepts: true, projects: [SHOP] } }), ...over }
}
export const ORDER = '55555555-5555-4555-8555-555555555555'
export const orderView = (over: Partial<OrderView> = {}): OrderView => ({ id: ORDER, direction: 'out', computer: { id: BEA, name: 'Tower' }, kind: 'spec.stop', projectId: 'p1', item: 'spec/7', title: 'Export', at: SEEN, expiresAt: '2026-12-21T10:30:12.000Z', state: 'waiting', ...over })

export interface CloudStub {
  view: CloudView
  /** Every change asked of the service, in order. */
  calls: Array<[string, ...unknown[]]>
  /** What the next change is refused with. */
  refuse: Error | null
  /** What a change does to the view. */
  then: ((name: string) => void) | null
  /** What opening a whole profile would do. */
  plan: OpeningPlan['items']
  missing: MissingView
  /** What would come with a mission that is continued here. */
  comes: ComesWithMission[]
  /** What was asked between computers, and what a mission that another one has asks the person. */
  orders: OrderView[]
  asks: { asks: MissionAsk[]; last: string | null }
  /** How a notice that is tried goes. */
  noticeEnd: NoticeEnd
  /** Holds a clone until it is called. */
  cloning: Promise<void> | null
  service: CloudProfiles
  /** The view moved: what the app tells every client. */
  announce(bus: MobileEventBus, over: Partial<CloudView>): void
}

export function createCloudStub(CloudError: new (code: CloudErrorCode, detail?: string, details?: string[]) => Error, view = signedInView()): CloudStub {
  const change = <T>(name: string, answer: T) => async (...args: unknown[]): Promise<T> => {
    stub.calls.push([name, ...args])
    if (name === 'open' && (args[1] as { destination?: string }).destination && stub.cloning) await stub.cloning
    const refused = stub.refuse
    stub.refuse = null
    if (refused) {
      // It was brought up to date before it refused: from now on what comes is known, and who has that chain.
      if (refused instanceof MoreComes) {
        stub.comes = [...refused.comes]
        const { builds } = stub.view, chains = refused.comes.flatMap(({ spec, chain }) => builds.filter(({ item }) => chain && 'spec' in item && item.spec === spec).map((build) => ({ ...build, item: { chain: chain!.id } })))
        stub.view = { ...stub.view, builds: [...builds, ...chains] }
      }
      throw refused
    }
    stub.then?.(name)
    return answer
  }
  const sameLetters = (name: string, find: (id: string) => string | undefined) => async (id: string, letters: string): Promise<void> => {
    stub.calls.push([name, id, letters])
    if (letters !== find(id)) throw new CloudError('letters_differ')
    stub.then?.(name)
  }
  const stub: CloudStub = {
    view, calls: [], refuse: null, then: null, cloning: null, plan: [{ id: NOTES, name: 'Notes', how: 'clone' }], missing: { tools: [], providers: [], projects: [] }, comes: [], orders: [], asks: { asks: [], last: null }, noticeEnd: 'taken',
    announce(bus, over) { stub.view = { ...stub.view, ...over }; bus.publish({ type: 'desktop.cloud', cloud: stub.view, timestamp: SEEN }) },
    service: {
      view: () => stub.view,
      sync: change('sync', undefined), setActive: change('setActive', undefined), signIn: change('signIn', { url: 'https://cloud.example.test/authorize?state=abc' }),
      signOut: change('signOut', undefined), deleteAccount: change('deleteAccount', undefined),
      confirmApprover: sameLetters('confirmApprover', (id) => stub.view.approvers.find((item) => item.id === id)?.letters),
      approve: sameLetters('approve', (id) => stub.view.computers.find((item) => item.id === id)?.letters),
      compare: sameLetters('compare', (id) => stub.view.computers.find((item) => item.id === id)?.compare),
      renameComputer: change('renameComputer', undefined), removeComputer: change('removeComputer', undefined),
      changeKeys: change('changeKeys', undefined), goOnWithout: change('goOnWithout', undefined), writeOver: change('writeOver', undefined),
      createRecovery: change('createRecovery', RECOVERY_CODE), recoveryKept: change('recoveryKept', undefined), useRecovery: change('useRecovery', undefined),
      createProfile: change('createProfile', HOME), renameProfile: change('renameProfile', undefined), deleteProfile: change('deleteProfile', undefined),
      planOpening: async (_profileId: string, folder: string): Promise<OpeningPlan> => {
        const refused = stub.refuse
        stub.refuse = null
        if (refused) throw refused
        return { folder, items: stub.plan }
      },
      // The ones of the real service answer at once.
      openProfile: (...args: unknown[]) => { stub.calls.push(['openProfile', ...args]); stub.then?.('openProfile') },
      closeOpening: (...args: unknown[]) => { stub.calls.push(['closeOpening', ...args]); stub.then?.('closeOpening') },
      missing: async (...args: unknown[]) => { stub.calls.push(['missing', ...args]); return stub.missing },
      share: change('share', SHOP), open: change('open', 'p2'), leave: change('leave', undefined), remove: change('remove', undefined),
      resolve: change('resolve', undefined), takeOver: change('takeOver', undefined), continueMission: change('continueMission', undefined), comesWithMission: () => stub.comes,
      startThere: change('startThere', { order: orderView({ state: 'done' }), mission: 'new-one' }), sendThere: change('sendThere', { order: orderView({ state: 'done' }) }),
      orders: {
        send: async (request: OrderRequest) => { await change('order', undefined)(request); const order = orderView({ kind: request.kind, item: request.item }); stub.orders = [order, ...stub.orders]; return order },
        cancel: async (id: string) => { await change('cancelOrder', undefined)(id); return { ...stub.orders.find((item) => item.id === id)!, state: 'cancelled' } },
        one: (id: string) => { const order = stub.orders.find((item) => item.id === id); if (!order) throw new CloudError('not_found'); return order },
        page: (before?: string) => ({ orders: before ? [] : stub.orders, next: before ? null : 'next-page' }), asksOf: () => stub.asks,
      },
      notices: {
        send: (...args: unknown[]) => { stub.calls.push(['sendNotices', ...args]) },
        test: async (id: string) => { await change('testNotice', undefined)(id); return { how: stub.noticeEnd } },
      },
    } as unknown as CloudProfiles,
  }
  return stub
}
