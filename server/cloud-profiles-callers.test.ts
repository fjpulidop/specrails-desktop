/** Who may ask for each thing of `/api/cloud`. It walks over all the routes that the app has there, so that a new one is not in it until somebody has decided on it here too. */
import fs from 'fs'
import path from 'path'
import express from 'express'
import request from 'supertest'
import { describe, expect, it, vi } from 'vitest'
import { callerMark, type Caller } from './caller'
import { initDesktopDb } from './desktop-db'
import { createDesktopRouter } from './desktop-router'
import type { CloudProfiles } from './modules/cloud-profiles/runtime/service'
import type { ProjectRegistry } from './project-registry'

const CALLERS: Caller[] = [{ kind: 'window' }, { kind: 'mcp' }, { kind: 'phone', device: 'p-1' }, { kind: 'agent', mission: 'm-1' }, { kind: 'order', device: 'c-1' }, { kind: 'app' }]
/** The person at this computer, by hand. Or their assistant on it. Or from their paired phone. Or the agent of a mission. */
const WINDOW = 'window', HERE = 'window mcp', PERSON = 'window mcp phone', ANYONE = 'window mcp phone agent'
const DECIDED: Record<string, string> = {
  'GET /cloud': ANYONE,
  'POST /cloud/sync': ANYONE,
  'PUT /cloud/active': ANYONE,
  // Who this computer is in the account.
  'POST /cloud/sign-in': HERE,
  'POST /cloud/sign-out': HERE,
  // Who gets the keys of the profiles, who loses them, and what is believed without them.
  'POST /cloud/approvers/:id/confirm': HERE,
  'POST /cloud/computers/:id/approve': HERE,
  'POST /cloud/computers/:id/compare': HERE,
  'DELETE /cloud/computers/:id': HERE,
  'POST /cloud/keys': HERE,
  'POST /cloud/profiles/:id/keys': HERE,
  'POST /cloud/profiles/:id/go-on': HERE,
  'POST /cloud/profiles/:id/write-over': HERE,
  'POST /cloud/recovery': HERE,
  'POST /cloud/recovery/kept': HERE,
  'POST /cloud/recovery/use': HERE,
  // Gone for every computer.
  'DELETE /cloud/account': HERE,
  'DELETE /cloud/profiles/:id': HERE,
  'DELETE /cloud/projects/:id': HERE,
  // Whom this computer obeys, and what is asked of another one from it.
  'PUT /cloud/computers/:id/orders': WINDOW,
  'POST /cloud/orders': HERE,
  'POST /cloud/orders/:id/cancel': HERE,
  'POST /cloud/missions/start': HERE,
  'POST /cloud/missions/:id/send-to': HERE,
  'GET /cloud/orders': ANYONE,
  'GET /cloud/orders/:id': ANYONE,
  'GET /cloud/missions/:id/asks': ANYONE,
  // Which phones hear from this computer while their app is closed.
  'PUT /cloud/computers/:id/notices': HERE,
  'POST /cloud/computers/:id/notices/test': HERE,
  // What leaves this computer, comes to it or stops being kept in step, and what the person chooses.
  'POST /cloud/projects': PERSON,
  'POST /cloud/projects/:id/open': PERSON,
  'POST /cloud/projects/:id/leave': PERSON,
  'POST /cloud/profiles/:id/open': PERSON,
  'POST /cloud/profiles/:id/open/plan': PERSON,
  'POST /cloud/conflicts/:id': PERSON,
  'POST /cloud/missions/:id/continue': PERSON,
  'GET /cloud/missions/:id/continue': ANYONE,
  // Its tool asks the person first.
  'POST /cloud/takeover': ANYONE,
  'POST /cloud/profiles': ANYONE,
  'PATCH /cloud/profiles/:id': ANYONE,
  'PATCH /cloud/computers/:id': ANYONE,
  'POST /cloud/profiles/:id/open/close': ANYONE,
  'GET /cloud/profiles/:id/missing': ANYONE,
}

/** The routes of the whole app, over a service that only says that it was asked for something. */
function app() {
  const touched = vi.fn(), service: unknown = new Proxy({}, { get: (_target, name) => name === 'view' ? () => ({}) : name === 'orders' || name === 'notices' ? service : (...input: unknown[]) => { touched(name, ...input); return {} } })
  const registry = { desktopDb: initDesktopDb(':memory:'), listContexts: () => [], getContext: () => undefined } as unknown as ProjectRegistry
  const router = createDesktopRouter(registry, vi.fn(), undefined, { cloudProfiles: () => service as CloudProfiles })
  const layers = router.stack as unknown as Array<{ route?: { path: string | string[]; methods: Record<string, boolean> } }>
  const routes = layers.flatMap(({ route }) => route ? [route.path].flat().flatMap(at => Object.keys(route.methods).map(method => ({ method: method.toUpperCase(), at }))) : []).filter(({ at }) => /^\/cloud(?:\/|$)/.test(at))
  return { web: express().use(express.json()).use('/api', router), routes, touched }
}
/** What every route takes: whether it is taken is not looked at here. */
const BODY = { account: 'x', active: 'x', letters: 'x', name: 'x', code: 'x', folder: 'x', projectId: 'x', profileId: 'x', destination: 'x', keep: 'other', item: { spec: 1 }, accept: true, send: true, to: 'x', kind: 'x', text: 'x' }

describe('who may ask for each thing of the cloud', () => {
  const { web, routes, touched } = app()
  it('is decided for every route there is', () => {
    expect(routes.map(({ method, at }) => `${method} ${at}`).sort()).toEqual(Object.keys(DECIDED).sort())
  })
  it.each(routes)('$method $at', async ({ method, at }) => {
    for (const caller of CALLERS) {
      touched.mockClear()
      const may = (DECIDED[`${method} ${at}`] ?? '').split(' ').includes(caller.kind)
      const { status, body } = await request(web)[method.toLowerCase() as 'post'](`/api${at.replaceAll(':id', 'x')}`).set(caller.kind === 'window' ? {} : callerMark(caller)).send(BODY)
      if (may) expect(status, caller.kind).not.toBe(403)
      else expect([status, body, touched.mock.calls], caller.kind).toEqual([403, { error: 'person-only', detail: expect.any(String) }, []])
    }
  })
  it('and says where it is done to who may not', async () => {
    const said = async (caller: Exclude<Caller, { kind: 'window' }>): Promise<unknown> => (await request(web).delete('/api/cloud/computers/x').set(callerMark(caller))).body.detail
    for (const caller of [{ kind: 'phone', device: 'p-1' }, { kind: 'agent', mission: null }] as const) expect(await said(caller)).toBe('Only the person does this, at a computer, in Settings > Profiles of Specrails.')
  })
  // The one the browser comes back to after signing in carries nothing of this app: what makes it good is its `state`.
  it('has no other door than the one that the browser comes back to', () => {
    const files = (fs.readdirSync(__dirname, { recursive: true }) as string[]).filter(file => file.endsWith('.ts') && !/\.test\.ts$|__fixtures__|node_modules/.test(file))
    const doors = files.flatMap(file => [...fs.readFileSync(path.join(__dirname, file), 'utf8').matchAll(/\.(?:get|post|put|patch|delete|all|use|route)\(\s*['"`]((?:\/api)?\/cloud\b[^'"`]*)/g)].map(([, at]) => `${file} ${at}`))
    expect(doors).toEqual(['index.ts /api/cloud/callback'])
  })
})
