/** The door in a page of its own, with an account at the other side: what the tests of the whole do. */
import { vi } from 'vitest'
import type { Reply } from '../answers'
import { openDoor, type Door, type State } from '../door'
import type { OfferPeer } from '../live-peer'
import type { Around } from '../looks'
import { COMPANION_PAGE } from '../../../../server/modules/cloud-profiles/domain/notice-box'
import { createAccount, SERVER, type Account } from './account'
import type { FakeBrowser } from './browser'
import { NOW, STUDIO } from './documents'
import { createIndexedDb } from './indexed-db'

export const REDIRECT = 'https://companion.example/'
export const later = (): Promise<void> => new Promise(resolve => setImmediate(resolve))

export interface Phone { door: Door; states: State[]; frames: Array<Record<string, unknown>>; state: () => State; ask: (method: string, path: string, body?: unknown) => Promise<Reply>; tool: (tool: string, args: Record<string, unknown>) => Promise<Reply>; around: { hidden: boolean; heard: (what: 'used' | 'online') => void } }
const opened: Door[] = []
/** They go on looking by themselves until they are closed, in the middle of whatever comes after. */
export const closeAll = (): void => { for (const door of opened.splice(0)) door.close() }
/** Another one over the same `db`, and the same `browser`, is another tab of it. With a `browser`, the page is Companion's own and has its worker. */
export async function openPhone(account: Account, { db = createIndexedDb(), now = () => NOW, language = 'en', browser, offer = null }: { db?: ReturnType<typeof createIndexedDb>; now?: () => number; language?: string; browser?: FakeBrowser; offer?: OfferPeer | null } = {}): Promise<Phone & { db: typeof db }> {
  const states: State[] = [], frames: Array<Record<string, unknown>> = [], around = { hidden: false, heard: (_what: 'used' | 'online'): void => undefined }, page: Around = { isHidden: () => around.hidden, listen: heard => { around.heard = heard; return () => { around.heard = () => undefined } } }
  const door = await openDoor({
    server: SERVER, redirectUri: browser ? COMPANION_PAGE : REDIRECT, ...(browser ? { worker: 'notices-worker.js' } : {}), device: { name: 'iPhone', platform: 'ios-web' }, language, onState: state => { states.push(JSON.parse(state) as State) }, onFrame: frame => { frames.push(JSON.parse(frame) as Record<string, unknown>) },
  }, { factory: db.factory, fetch: account.fetch, around: page, now, offer, ...(browser ? { browser: browser.browser } : {}) })
  opened.push(door)
  let asked = 0
  const ask: Phone['ask'] = async (method, path, body) => {
    const id = `r${asked++}`
    door.send(JSON.stringify({ type: 'rpc', id, method, path, body }))
    const reply = await vi.waitFor(() => { const found = frames.find(frame => frame.id === id); if (!found) throw new Error(`no answer to ${path}`); return found }, { timeout: 5_000, interval: 2 })
    return { status: reply.status as number, json: reply.json }
  }
  return { door, states, frames, around, db, state: () => JSON.parse(door.state()) as State, ask, tool: (tool, args) => ask('POST', `/v1/mcp/specrails_${tool}`, args) }
}
/** Signed in, let in by a computer whose letters were compared, and with everything read. */
export async function letIn(account: Account, phone: Phone, by = STUDIO): Promise<void> {
  if (await phone.door.finishSignIn(account.signedIn(await phone.door.beginSignIn())) !== 'done') throw new Error('it could not sign in')
  await phone.door.refresh()
  await account.letIn(by)
  if (await phone.door.confirm(by, await account.entering(by)) !== 'done') throw new Error('the letters are not the same')
  await phone.door.refresh()
}
export async function readingPhone(documents: Parameters<Account['profile']>[1], options: Parameters<typeof openPhone>[1] & { page?: number } = {}) {
  const account = await createAccount(options.page ? { page: options.page } : {}), profile = await account.profile('Work', documents), phone = await openPhone(account, options)
  await letIn(account, phone)
  return { account, profile, phone }
}
