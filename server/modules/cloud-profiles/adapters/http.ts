/** `/api/cloud`: what a client can ask of cloud profiles (the table is in `domain/contract.ts`). */
import type { Request, Response, Router } from 'express'
import { callerOf, changeAuthor, type Caller } from '../../../caller'
import { SpecRecordError } from '../../specs/domain/spec-record'
import type { Buildable } from '../../specs/domain/spec-ownership'
import type { CloudErrorCode, CloudView, ToldToCome } from '../domain/contract'
import { kindOf, readAsk, type ScheduleAsk, type ScheduleSaid } from '../domain/schedule-there'
import { CloudError, MoreComes, refusalOf } from '../runtime/refusal'
import type { CloudProfiles } from '../runtime/service'

const DISABLED: CloudView = { enabled: false, session: 'out', account: null, computers: [], left: [], approvers: [], recovery: { exists: false }, untrusted: [], profiles: [], active: 'local', projects: [], opening: null, builds: [], orders: { ready: false, from: [], sent: [] }, conflicts: [], recent: [] }
/** Never 401: that is this app's own token, and the window would start over. */
const STATUS: Partial<Record<CloudErrorCode, number>> = { disabled: 404, not_found: 404, bad_request: 400, slow_down: 429, offline: 503, server: 502, clone_failed: 502 }

function answerFor(error: unknown): { status: number; body: { error: string; detail: string; details?: string[]; comes?: MoreComes['comes'] } } {
  const said = (code: CloudErrorCode, detail = '', details?: string[]): ReturnType<typeof answerFor> => ({ status: STATUS[code] ?? 409, body: { error: code, detail, ...(details ? { details } : {}), ...(error instanceof MoreComes ? { comes: error.comes } : {}) } })
  const refusal = refusalOf(error)
  if (refusal) return said(refusal.code, refusal.detail, refusal.details)
  // What is being built, and the criteria of a Spec, are refused in the same words as everywhere else.
  if (error instanceof SpecRecordError) return { status: 409, body: { error: error.code, detail: error.message, ...(error.details ? { details: error.details } : {}) } }
  console.error('[cloud-profiles] request failed:', error)
  // Nobody foresaw it: what it says is for the log, not for the person.
  return { status: 500, body: { error: 'server', detail: '' } }
}

export const textOf = (value: unknown, what: string): string => { if (typeof value !== 'string' || !value.trim()) throw new CloudError('bad_request', `${what} is required`); return value.trim() }
/**
 * Who may ask for each thing. Every route says it, so that none is there without somebody having decided it.
 * - `window`: the person by hand, in the window of this computer. `here`: or their own assistant on it, which asks them first.
 * - `person`: or from their paired phone, which has this computer do it. `anyone`: or the agent of a mission.
 *
 * An order of another computer or of a phone, and the app by itself, ask for nothing here.
 */
export type Who = 'window' | 'here' | 'person' | 'anyone'
const MAY: Record<Who, ReadonlyArray<Caller['kind']>> = { window: ['window'], here: ['window', 'mcp'], person: ['window', 'mcp', 'phone'], anyone: ['window', 'mcp', 'phone', 'agent'] }
const WHERE = 'in Settings > Profiles of Specrails'
const ONLY: Record<Who, string> = { window: `Only the person does this, by hand and at this computer, ${WHERE}.`, here: `Only the person does this, at a computer, ${WHERE}.`, person: `Only the person does this, ${WHERE}.`, anyone: 'What was asked for by another computer asks for nothing of this.' }

/** One route of `/api/cloud`: what it answers has the new view, and what it refuses the same words as everywhere. */
export function cloudRoute(router: Router, service: () => CloudProfiles | null) {
  /** `unheard`: what is done with a refusal that nobody is left to hear, as the window that asked was closed meanwhile. */
  return (method: 'get' | 'post' | 'put' | 'patch' | 'delete', path: string, who: Who, work: (cloud: CloudProfiles, body: Record<string, unknown>, id: string, request: Request) => Promise<object | void> | object | void, unheard?: (cloud: CloudProfiles, id: string, refusal: { error: string; detail: string }) => void): void => {
    router[method](`/cloud${path}`, async (request: Request, response: Response) => {
      if (!MAY[who].includes(callerOf(request).kind)) { response.status(403).json({ error: 'person-only', detail: ONLY[who] }); return }
      const cloud = service()
      // Switched off, the view says so.
      if (!cloud && !path) { response.json({ cloud: DISABLED }); return }
      if (!cloud) { response.status(404).json({ error: 'disabled', detail: '' }); return }
      try {
        const said: unknown = method === 'get' ? request.query : request.body
        const extra = await work(cloud, said && typeof said === 'object' && !Array.isArray(said) ? said as Record<string, unknown> : {}, String(request.params.id ?? ''), request)
        response.json({ ...extra, cloud: cloud.view() })
      } catch (error) {
        const { status, body } = answerFor(error)
        if (response.destroyed) unheard?.(cloud, String(request.params.id ?? ''), body)
        response.status(status).json(body)
      }
    })
  }
}

/** The schedule of another computer. A refusal of its route comes as it is there; one of Cloud, or that nobody answered, as one more of them: with its `code`. */
export async function scheduleOf(cloud: Pick<CloudProfiles, 'scheduleThere'>, to: string, ask: ScheduleAsk): Promise<ScheduleSaid> {
  try {
    const said = await cloud.scheduleThere(to, ask)
    return 'no' in said ? { status: 409, answer: { code: said.no, error: said.why ?? said.no } } : said
  } catch (error) { const { status, body } = answerFor(error); return { status, answer: { ...body, code: body.error } } }
}

export function registerCloudRoutes(router: Router, service: () => CloudProfiles | null): void {
  const route = cloudRoute(router, service), text = textOf

  route('get', '', 'anyone', () => undefined)
  route('post', '/sync', 'anyone', cloud => cloud.sync())
  route('put', '/active', 'anyone', (cloud, body) => cloud.setActive(text(body.active, 'active')))
  route('post', '/sign-in', 'here', cloud => cloud.signIn())
  route('post', '/sign-out', 'here', (cloud, body) => cloud.signOut(body.force === true))
  route('delete', '/account', 'here', (cloud, body) => cloud.deleteAccount(text(body.account, 'account'), told(body.without)))
  route('post', '/approvers/:id/confirm', 'here', (cloud, body, id) => cloud.confirmApprover(id, text(body.letters, 'letters')))
  route('post', '/computers/:id/compare', 'here', (cloud, body, id) => cloud.compare(id, text(body.letters, 'letters')))
  route('post', '/computers/:id/approve', 'here', (cloud, body, id) => cloud.approve(id, text(body.letters, 'letters')))
  route('patch', '/computers/:id', 'anyone', (cloud, body, id) => cloud.renameComputer(id, text(body.name, 'name')))
  route('delete', '/computers/:id', 'here', (cloud, _body, id) => cloud.removeComputer(id))
  // What this computer tells a phone of the account while its app is closed. A phone switches it on for itself, in its own app.
  route('put', '/computers/:id/notices', 'here', (cloud, { send }, id) => {
    if (typeof send !== 'boolean') throw new CloudError('bad_request', 'send is true or false')
    cloud.notices.send(id, send)
  })
  route('post', '/computers/:id/notices/test', 'here', (cloud, _body, id) => cloud.notices.test(id))
  route('post', '/keys', 'here', cloud => cloud.changeKeys())
  route('post', '/recovery', 'here', async cloud => ({ code: await cloud.createRecovery() }))
  route('post', '/recovery/kept', 'here', (cloud, body) => cloud.recoveryKept(text(body.code, 'code')))
  route('post', '/recovery/use', 'here', (cloud, body) => cloud.useRecovery(text(body.code, 'code')))
  route('post', '/profiles', 'anyone', async (cloud, body) => ({ id: await cloud.createProfile(text(body.name, 'name')) }))
  route('patch', '/profiles/:id', 'anyone', (cloud, body, id) => cloud.renameProfile(id, text(body.name, 'name')))
  route('delete', '/profiles/:id', 'here', (cloud, _body, id) => cloud.deleteProfile(id))
  route('post', '/profiles/:id/keys', 'here', (cloud, _body, id) => cloud.changeKeys(id))
  route('post', '/profiles/:id/go-on', 'here', (cloud, _body, id) => cloud.goOnWithout(id))
  route('post', '/profiles/:id/write-over', 'here', (cloud, _body, id) => cloud.writeOver(id))
  route('post', '/profiles/:id/open', 'person', (cloud, body, id) => cloud.openProfile(id, text(body.folder, 'folder')))
  route('post', '/profiles/:id/open/plan', 'person', async (cloud, body, id) => ({ plan: await cloud.planOpening(id, text(body.folder, 'folder')) }))
  route('post', '/profiles/:id/open/close', 'anyone', (cloud, _body, id) => cloud.closeOpening(id))
  route('get', '/profiles/:id/missing', 'anyone', async (cloud, query, id) => ({ missing: await cloud.missing(id, query.again === '1') }))
  route('post', '/projects', 'person', async (cloud, body) => ({ id: await cloud.share(text(body.projectId, 'projectId'), text(body.profileId, 'profileId')) }))
  route('post', '/projects/:id/open', 'person', async (cloud, body, id) => ({
    projectId: await cloud.open(id, body.projectId !== undefined ? { projectId: text(body.projectId, 'projectId') } : body.path !== undefined ? { path: text(body.path, 'path') } : { destination: text(body.destination, 'projectId, path or destination') }),
  }), (cloud, id, { error, detail }) => cloud.notOpened(id, error as CloudErrorCode, detail))
  route('post', '/projects/:id/leave', 'person', (cloud, _body, id) => cloud.leave(id))
  route('delete', '/projects/:id', 'here', (cloud, _body, id) => cloud.remove(id))
  route('post', '/conflicts/:id', 'person', (cloud, body, id, request) => {
    if (body.keep !== 'in-force' && body.keep !== 'other') throw new CloudError('bad_request', 'keep is in-force or other')
    return cloud.resolve(id, body.keep, changeAuthor(request))
  })
  route('post', '/takeover', 'anyone', (cloud, body) => cloud.takeOver(text(body.projectId, 'projectId'), buildable(body.item)))
  route('get', '/missions/:id/continue', 'anyone', (cloud, _query, id) => ({ comes: cloud.comesWithMission(id) }))
  // The work goes to another computer, and what it spends counts there: it is the person who sends it.
  const maybe = (body: Record<string, unknown>, ...names: string[]): Record<string, string> => Object.fromEntries(names.flatMap(name => body[name] === undefined || body[name] === null ? [] : [[name, text(body[name], name)]]))
  route('post', '/missions/start', 'here', (cloud, body) => cloud.startThere({ to: text(body.to, 'to'), projectId: text(body.projectId, 'projectId'), text: text(body.text, 'text'), ...maybe(body, 'provider', 'model', 'effort') }))
  route('post', '/missions/:id/send-to', 'here', (cloud, body, id) => cloud.sendThere(id, { to: text(body.to, 'to'), projectId: text(body.projectId, 'projectId'), ...maybe(body, 'confirm') }))
  // The schedule of another computer, as its own window asks it. Whoever may change the one here may change that one.
  router.all(/^\/cloud\/computers\/([^/]+)\/schedule(\/.*)?$/, async (request: Request, response: Response) => {
    const [to, path = ''] = [request.params[0], request.params[1]] as [string, string | undefined], cloud = service()
    const ask = readAsk({ method: request.method, path: path === '/' ? '' : path, query: request.query, ...(isBody(request.body) ? { body: request.body } : {}) })
    if (!ask) { response.status(404).json({ code: 'invalid', error: 'The schedule is not asked for that.' }); return }
    if (!MAY[kindOf(ask) === 'read' ? 'anyone' : 'person'].includes(callerOf(request).kind)) { response.status(403).json({ error: 'person-only', detail: 'Only the person decides this.' }); return }
    if (!cloud) { response.status(404).json({ error: 'disabled', detail: '' }); return }
    const { status, answer, view } = await scheduleOf(cloud, to, ask)
    response.status(status).json(status >= 400 ? answer : { answer, ...(view === undefined ? {} : { view }) })
  })
  route('post', '/missions/:id/continue', 'person', (cloud, body, id) => cloud.continueMission(id, toldToCome(body.told)))
}
const isBody = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length > 0
/** Whoever says nothing told the person nothing: what would be lost is then refused. */
function told(value: unknown): string[] {
  if (value === undefined) return []
  if (!Array.isArray(value) || !value.every(name => typeof name === 'string')) throw new CloudError('bad_request', 'without is a list of names')
  return value
}
const isSpec = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0
const isChain = (value: unknown): value is string => typeof value === 'string' && /^K[1-9]\d*$/.test(value)
function buildable(value: unknown): Buildable {
  const { spec, chain } = (value ?? {}) as { spec?: unknown; chain?: unknown }
  if (isSpec(spec)) return { spec }
  if (isChain(chain)) return { chain }
  throw new CloudError('bad_request', 'item is { spec: number } or { chain: "K1" }')
}
/** Whoever says nothing of it told the person nothing: what would come is then refused, and not taken in silence. */
function toldToCome(value: unknown): ToldToCome[] {
  if (value === undefined) return []
  const told = Array.isArray(value) ? value.map(one => (one ?? {}) as { spec?: unknown; chain?: unknown }) : null
  if (!told?.every(({ spec, chain }) => isSpec(spec) && (chain === undefined || isChain(chain)))) throw new CloudError('bad_request', 'told is [{ spec: number, chain?: "K1" }]')
  return told as ToldToCome[]
}

/**
 * Where the browser comes back after signing in with GitHub. It carries no token of this app: what makes it
 * good is the `state` this computer gave when it opened the browser, which nobody else knows.
 */
export function cloudCallback(service: () => CloudProfiles | null, language: () => string) {
  return async (request: Request, response: Response): Promise<void> => {
    const cloud = service(), one = (value: unknown): { [key: string]: string } | undefined => typeof value === 'string' ? { value } : undefined
    const answer = { code: one(request.query.code)?.value, state: one(request.query.state)?.value, error: one(request.query.error)?.value }
    let result: 'in' | 'waiting' | 'failed' = 'failed'
    if (cloud) { try { result = await cloud.signedIn(answer) } catch { /* the window says why */ } }
    const words = PAGE[language()] ?? PAGE.en!
    response.status(result === 'failed' ? 400 : 200)
      .set({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'" })
      .send(`<!doctype html><html lang="${PAGE[language()] ? language() : 'en'}"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Specrails</title><style>:root{color-scheme:light dark}body{font:16px/1.5 system-ui,sans-serif;display:grid;place-content:center;min-height:90vh;margin:0;padding:24px;text-align:center}h1{font-size:20px;margin:0 0 4px}p{margin:0;opacity:.7}</style><main><h1>${words[result]}</h1><p>${words.back}</p></main></html>`)
  }
}
const PAGE: Record<string, Record<'in' | 'waiting' | 'failed' | 'back', string>> = {
  en: { in: 'You are signed in', waiting: 'Almost there: let this computer in from another one', failed: 'Signing in did not work', back: 'You can close this page and go back to Specrails.' },
  es: { in: 'Has entrado', waiting: 'Casi está: dale acceso a este ordenador desde otro', failed: 'No se ha podido entrar', back: 'Puedes cerrar esta página y volver a Specrails.' },
  fr: { in: 'Vous êtes connecté', waiting: 'Presque fini : autorisez cet ordinateur depuis un autre', failed: 'La connexion a échoué', back: 'Vous pouvez fermer cette page et revenir à Specrails.' },
  de: { in: 'Du bist angemeldet', waiting: 'Fast geschafft: Lass diesen Computer von einem anderen aus herein', failed: 'Die Anmeldung hat nicht geklappt', back: 'Du kannst diese Seite schließen und zu Specrails zurückkehren.' },
  pt: { in: 'Sessão iniciada', waiting: 'Quase lá: deixe entrar este computador a partir de outro', failed: 'Não foi possível iniciar sessão', back: 'Pode fechar esta página e voltar ao Specrails.' },
  it: { in: 'Accesso effettuato', waiting: 'Ci siamo quasi: autorizza questo computer da un altro', failed: 'Accesso non riuscito', back: 'Puoi chiudere questa pagina e tornare a Specrails.' },
  zh: { in: '已登录', waiting: '就差一步：请在另一台电脑上允许这台电脑', failed: '登录未成功', back: '你可以关闭此页面并返回 Specrails。' },
  ja: { in: 'サインインしました', waiting: 'あと少しです。別のコンピューターからこのコンピューターを許可してください', failed: 'サインインできませんでした', back: 'このページを閉じて Specrails に戻ってください。' },
}
