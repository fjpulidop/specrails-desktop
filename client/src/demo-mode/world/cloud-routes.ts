/**
 * `/api/cloud` in the demo: the table of the server (`server/modules/cloud-profiles/adapters/http.ts` and `orders-http.ts`). Every
 * answer brings the whole view, and what is not well asked for is refused in the same words. A scene without a cloud has it switched off.
 */
import type { Buildable } from '../../../../server/modules/specs/domain/spec-ownership'
import type { OrderRequest } from '../../features/cloud-profiles/lib/types'
import { cloudOrders } from './cloud-orders'
import { cloudWorld } from './cloud-world'
import { DemoRefusal } from './refusal'

type Body = Record<string, unknown>
type Handler = (params: string[], body: Body, query: URLSearchParams) => unknown | Promise<unknown>

const badly = (detail: string): DemoRefusal => new DemoRefusal('bad_request', detail, 400)
function text(value: unknown, what: string): string {
  if (typeof value !== 'string' || !value.trim()) throw badly(`${what} is required`)
  return value.trim()
}
function yesOrNo(value: unknown, what: string): boolean {
  if (typeof value !== 'boolean') throw badly(`${what} is true or false`)
  return value
}
const isSpec = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0
const isChain = (value: unknown): value is string => typeof value === 'string' && /^K[1-9]\d*$/.test(value)
function buildable(value: unknown): Buildable {
  const { spec, chain } = (value ?? {}) as { spec?: unknown; chain?: unknown }
  if (isSpec(spec)) return { spec }
  if (isChain(chain)) return { chain }
  throw badly('item is { spec: number } or { chain: "K1" }')
}
function told(value: unknown): Array<{ spec: number; chain?: string }> {
  const all = value === undefined ? [] : Array.isArray(value) ? value.map(one => (one ?? {}) as { spec?: unknown; chain?: unknown }) : null
  if (!all?.every(({ spec, chain }) => isSpec(spec) && (chain === undefined || isChain(chain)))) throw badly('told is [{ spec: number, chain?: "K1" }]')
  return all as Array<{ spec: number; chain?: string }>
}
/** What an order may carry besides what it is about. */
const CARRIES = ['seen', 'engine', 'change', 'accept', 'acceptFindings', 'text', 'card', 'answer'] as const
const asked = (body: Body): OrderRequest => ({
  to: text(body.to, 'to'), projectId: text(body.projectId, 'projectId'), kind: text(body.kind, 'kind'), item: text(body.item, 'item'),
  ...Object.fromEntries(CARRIES.flatMap(name => body[name] === undefined ? [] : [[name, body[name]]])),
}) as OrderRequest

const routes: Array<[method: string, path: string, handler: Handler]> = [
  ['POST', '/sync', () => cloudWorld.sync()],
  ['PUT', '/active', (_params, body) => cloudWorld.setActive(text(body.active, 'active'))],
  // Nobody signs in to a demo, and there is nothing to delete behind it.
  ['POST', '/sign-in', () => { throw cloudWorld.ownWords('account') }],
  ['POST', '/sign-out', () => { throw cloudWorld.ownWords('account') }],
  ['DELETE', '/account', () => { throw cloudWorld.ownWords('account') }],
  ['POST', '/recovery(?:/(?:kept|use))?', () => { throw cloudWorld.ownWords('code') }],

  ['PATCH', '/computers/([^/]+)', ([id], body) => cloudWorld.renameComputer(id!, text(body.name, 'name'))],
  ['DELETE', '/computers/([^/]+)', ([id]) => cloudWorld.removeComputer(id!)],
  ['POST', '/computers/([^/]+)/compare', ([id], body) => cloudWorld.compare(id!, text(body.letters, 'letters'))],
  ['PUT', '/computers/([^/]+)/orders', ([id], body) => cloudWorld.acceptOrders(id!, yesOrNo(body.accept, 'accept'))],
  ['PUT', '/computers/([^/]+)/notices', ([id], body) => cloudWorld.sendNotices(id!, yesOrNo(body.send, 'send'))],
  ['POST', '/computers/([^/]+)/notices/test', ([id]) => cloudWorld.testNotice(id!)],
  ['POST', '/keys', () => cloudWorld.changeKeys()],

  ['POST', '/profiles', (_params, body) => cloudWorld.createProfile(text(body.name, 'name'))],
  ['PATCH', '/profiles/([^/]+)', ([id], body) => cloudWorld.renameProfile(id!, text(body.name, 'name'))],
  ['DELETE', '/profiles/([^/]+)', ([id]) => cloudWorld.deleteProfile(id!)],
  ['POST', '/profiles/([^/]+)/open', ([id], body) => cloudWorld.openProfile(id!, text(body.folder, 'folder'))],
  ['POST', '/profiles/([^/]+)/open/plan', ([id], body) => cloudWorld.planOpening(id!, text(body.folder, 'folder'))],
  ['POST', '/profiles/([^/]+)/open/close', ([id]) => cloudWorld.closeOpening(id!)],
  ['GET', '/profiles/([^/]+)/missing', ([id]) => cloudWorld.missing(id!)],
  ['POST', '/projects', (_params, body) => cloudWorld.share(text(body.projectId, 'projectId'), text(body.profileId, 'profileId'))],
  ['POST', '/projects/([^/]+)/open', ([id], { projectId, path, destination }) =>
    cloudWorld.open(id!, projectId !== undefined ? { projectId: text(projectId, 'projectId') } : path !== undefined ? { path: text(path, 'path') } : { destination: text(destination, 'projectId, path or destination') })],
  ['POST', '/projects/([^/]+)/leave', ([id]) => cloudWorld.leave(id!)],
  ['DELETE', '/projects/([^/]+)', ([id]) => cloudWorld.remove(id!)],

  ['POST', '/takeover', (_params, body) => cloudWorld.takeOver(text(body.projectId, 'projectId'), buildable(body.item))],
  ['GET', '/missions/([^/]+)/continue', ([id]) => cloudWorld.comesWith(id!)],
  ['POST', '/missions/([^/]+)/continue', ([id], body) => cloudWorld.continueMission(id!, told(body.told))],
  ['GET', '/missions/([^/]+)/asks', ([id]) => cloudOrders.asks(id!)],
  ['GET', '/orders', (_params, _body, query) => cloudOrders.page(query.get('before'), query.has('size') ? Number(query.get('size')) : undefined)],
  ['POST', '/orders', async (_params, body) => ({ order: await cloudOrders.send(asked(body)) })],
  ['GET', '/orders/([^/]+)', ([id]) => ({ order: cloudOrders.one(id!) })],
  ['POST', '/orders/([^/]+)/cancel', ([id]) => ({ order: cloudOrders.cancel(id!) })],
]

export const cloudRoutes: typeof routes = [
  ['GET', '/api/cloud', () => ({ cloud: cloudWorld.isOn() ? cloudWorld.view() : { enabled: false } })],
  ...routes.map(([method, path, handler]): typeof routes[number] => [method, `/api/cloud${path}`, async (params, body, query) => {
    if (!cloudWorld.isOn()) throw new DemoRefusal('disabled', '', 404)
    return { ...(await handler(params, body, query) as object | undefined), cloud: cloudWorld.view() }
  }]),
]
