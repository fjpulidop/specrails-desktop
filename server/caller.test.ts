import { afterEach, describe, expect, it, vi } from 'vitest'
import express from 'express'
import fs from 'fs'
import type { AddressInfo } from 'net'
import path from 'path'
import { CALLER_HEADER, callerMark, callerOf, changeAuthor, refuseWrongCaller, WrongCallerMark, type Caller, type MarkedCaller } from './caller'
import { requireAuth, loadOrGenerateToken } from './auth'
import { createInternalApi } from './internal-api'
import { apiCall, type McpToolContext } from './mcp/tools/types'
import { phoneSession } from './mcp/phone-session'

vi.mock('./util/secure-token-file', () => ({ readPrivateTextFile: () => 'x'.repeat(64), writePrivateTextFile: () => {} }))

const headers = (mark?: string) => ({ headers: mark === undefined ? {} : { [CALLER_HEADER]: mark } })
const markOf = (caller: Parameters<typeof callerMark>[0]): string => callerMark(caller)[CALLER_HEADER]!

const closing: Array<() => void> = []
afterEach(() => { for (const close of closing.splice(0)) close(); vi.restoreAllMocks() })

/** The app's own door: the token, then the mark, then a route that says who called it. */
async function app(): Promise<{ port: number; seen: Caller[] }> {
  const seen: Caller[] = [], server = express()
  server.use('/api', requireAuth)
  server.use('/api', refuseWrongCaller)
  server.all('/api/who', (req, res) => { seen.push(callerOf(req)); res.json({ ok: true }) })
  const listening = server.listen(0, '127.0.0.1')
  await new Promise(resolve => listening.once('listening', resolve))
  closing.push(() => { listening.close(); listening.closeAllConnections() })
  return { port: (listening.address() as AddressInfo).port, seen }
}

describe('who makes a call', () => {
  it('is the window when nothing says otherwise', () => {
    expect(callerOf(headers())).toEqual({ kind: 'window' })
  })

  it('is what the mark says, for every kind of caller', () => {
    for (const caller of [{ kind: 'app' }, { kind: 'mcp' }, { kind: 'agent', mission: 'm1' }, { kind: 'agent', mission: null }, { kind: 'phone', device: 'd1' }, { kind: 'order', device: 'k1' }, { kind: 'schedule' }, { kind: 'schedule', item: 'r1' }] as const) expect(callerOf(headers(markOf(caller)))).toEqual(caller)
  })

  it('is never guessed from a mark that is not ours', () => {
    const [told, signature] = markOf({ kind: 'mcp' }).split('.') as [string, string]
    const other = Buffer.from(JSON.stringify({ kind: 'window' })).toString('base64url')
    const wrong = ['', '.', told, `${told}.`, `.${signature}`, `${other}.${signature}`, `${told}.${signature}.x`, `${told}.${signature.slice(0, -1)}`, `${told}.${signature}, ${told}.${signature}`, 'window', '{"kind":"window"}']
    for (const mark of wrong) expect(() => callerOf(headers(mark)), mark).toThrow(WrongCallerMark)
    expect(() => callerOf({ headers: { [CALLER_HEADER]: [markOf({ kind: 'mcp' })] } as never })).toThrow(WrongCallerMark)
  })

  it('cannot be marked by another process: each one signs with a key of its own', async () => {
    const mark = markOf({ kind: 'mcp' })
    vi.resetModules()
    const another = await import('./caller')
    expect(another.callerOf(headers(another.callerMark({ kind: 'mcp' })[CALLER_HEADER]))).toEqual({ kind: 'mcp' })
    expect(() => another.callerOf(headers(mark))).toThrow()
  })

  it('leaves nothing of the key in the environment that agents and commands inherit', () => {
    const mark = markOf({ kind: 'agent', mission: 'm1' })
    expect(JSON.stringify(process.env)).not.toContain(mark.split('.')[1])
    // The module gives out the mark of a call and nothing that would let anybody make another one.
    const source = fs.readFileSync(path.join(__dirname, 'caller.ts'), 'utf8')
    expect(source).not.toMatch(/process\.env|console\.|export const key|writeFile/)
  })
})

describe('at the door of the app', () => {
  const call = (port: number, extra: Record<string, string> = {}) => fetch(`http://127.0.0.1:${port}/api/who`, { headers: { Authorization: `Bearer ${loadOrGenerateToken()}`, ...extra } })

  it('refuses a wrong mark, saying nothing of what was sent, and lets the window through', async () => {
    const { port, seen } = await app()
    const logged = [vi.spyOn(console, 'log'), vi.spyOn(console, 'warn'), vi.spyOn(console, 'error')]
    const refused = await call(port, { [CALLER_HEADER]: 'made.up' })
    expect(refused.status).toBe(403)
    const said = await refused.text()
    expect(JSON.parse(said).error).toBe('wrong_caller')
    expect(said).not.toContain('made.up')
    expect(seen).toEqual([])
    expect((await call(port)).status).toBe(200)
    expect(seen).toEqual([{ kind: 'window' }])
    for (const spy of logged) expect(spy).not.toHaveBeenCalled()
  })

  it('does not take a mark for the token', async () => {
    const { port, seen } = await app()
    expect((await fetch(`http://127.0.0.1:${port}/api/who`, { headers: callerMark({ kind: 'app' }) })).status).toBe(401)
    expect(seen).toEqual([])
  })

  it('knows the agent of a mission, a phone, an MCP client and the app itself by the calls they make', async () => {
    const { port, seen } = await app()
    const ctx = (more: Partial<McpToolContext>) => ({ desktopPort: port, ...more }) as McpToolContext
    await apiCall(ctx({ firstPartyAgent: true, originConversationId: 'm1' }), 'GET', '/who')
    // The agent stays the agent also when it speaks through the session of a phone or of a client.
    await apiCall(ctx({ firstPartyAgent: true, originConversationId: 'm2', sessionState: phoneSession('d1') }), 'POST', '/who', {})
    await apiCall(ctx({ sessionState: phoneSession('d1') }), 'GET', '/who')
    await apiCall(ctx({ sessionState: { activeProjectId: null } }), 'GET', '/who')
    await createInternalApi({ port, caller: { kind: 'app' } }).call('GET', '/who')
    expect(seen).toEqual([{ kind: 'agent', mission: 'm1' }, { kind: 'agent', mission: 'm2' }, { kind: 'phone', device: 'd1' }, { kind: 'mcp' }, { kind: 'app' }])
  })

  it('stands in the app right after the token, before any route', () => {
    const source = fs.readFileSync(path.join(__dirname, 'index.ts'), 'utf8')
    expect(source).toContain("app.use('/api', requireAuth)\napp.use('/api', refuseWrongCaller)\n")
    // A page of another origin cannot send the mark either.
    const origins = fs.readFileSync(path.join(__dirname, 'local-origins.ts'), 'utf8')
    expect(origins.match(/Access-Control-Allow-Headers', '([^']*)'/)![1]!.toLowerCase()).not.toContain(CALLER_HEADER)
  })

  it('nobody inside the app calls its own routes with the token and without saying for whom', () => {
    const files = (fs.readdirSync(__dirname, { recursive: true }) as string[]).filter(file => file.endsWith('.ts') && !/\.test\.ts$|__fixtures__|node_modules/.test(file))
    const bare = files.filter(file => /Bearer \$\{(?:loadOrGenerateToken|token)\(\)\}/.test(fs.readFileSync(path.join(__dirname, file), 'utf8')))
    expect(bare).toEqual(['internal-api.ts'])
  })
})

describe('who a change is of', () => {
  it.each([
    [undefined, { actor: 'person', via: 'app' }], [{ kind: 'app' }, { actor: 'specrails', via: 'app' }], [{ kind: 'agent', mission: 'conv-1' }, { actor: 'agent', via: 'app' }],
    [{ kind: 'mcp' }, { actor: 'person', via: 'mcp' }], [{ kind: 'phone', device: 'p' }, { actor: 'person', via: 'companion' }], [{ kind: 'order', device: 'm' }, { actor: 'person', via: 'order' }],
    [{ kind: 'schedule' }, { actor: 'person', via: 'schedule' }], [{ kind: 'schedule', item: 'r1' }, { actor: 'person', via: 'schedule', ref: 'r1' }],
  ] satisfies Array<[MarkedCaller | undefined, unknown]>)('of %j', (caller, author) => {
    expect(changeAuthor({ headers: caller ? callerMark(caller) : {} })).toEqual(author)
  })
})
