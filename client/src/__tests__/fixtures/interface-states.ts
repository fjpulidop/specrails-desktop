import type { InterfaceState } from '../../lib/interface-level'

/**
 * The three people progressive disclosure is written for, as the server
 * answers `GET /api/interface` (server/modules/disclosure).
 */
const none = { board: false, specs: false, rails: false, intent: false, loops: false }
const all = { board: true, specs: true, rails: true, intent: true, loops: true }

/** A newcomer: a chat, nothing else yet, every hint still to show. */
export const NEW_USER: InterfaceState = {
  level: 'auto', levelSource: 'default', baseline: 'new', effective: 'guided', concepts: none, revealed: [], hintsSeen: [],
}

/** A newcomer with specs (written by the agent, or already in the repository). */
export const USER_WITH_SPECS: InterfaceState = {
  ...NEW_USER, concepts: { ...none, board: true, specs: true }, hintsSeen: ['mission'],
}

/** An install that was in use before the rule: everything, as before, and no hints. */
export const HEAVY_USER: InterfaceState = {
  level: 'auto', levelSource: 'default', baseline: 'existing', effective: 'full', concepts: all, revealed: [],
  hintsSeen: ['mission', 'intent', 'spec', 'rail', 'loop'],
}

/** The same newcomer after "Show everything". */
export const NEW_USER_FULL: InterfaceState = { ...NEW_USER, level: 'full', levelSource: 'app', effective: 'full', concepts: all }

export interface InterfaceServer {
  state: InterfaceState
  /** PATCH bodies, in order. */
  patches: Array<Record<string, unknown>>
  fetch: ReturnType<typeof makeFetch>
}

function makeFetch(server: { state: InterfaceState; patches: Array<Record<string, unknown>>; fail?: boolean }) {
  return async (url: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    if (!String(url).includes('/api/interface')) return new Response('{}', { status: 404, headers: { 'content-type': 'application/json' } })
    if (server.fail) return new Response(JSON.stringify({ error: 'down' }), { status: 500, headers: { 'content-type': 'application/json' } })
    if (init?.method === 'PATCH') {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>
      server.patches.push(body)
      const next = { ...server.state }
      if (body.level === 'full') Object.assign(next, NEW_USER_FULL, { hintsSeen: next.hintsSeen })
      if (Array.isArray(body.seeHints)) next.hintsSeen = [...new Set([...next.hintsSeen, ...body.seeHints])] as InterfaceState['hintsSeen']
      if (Array.isArray(body.hintsSeen)) next.hintsSeen = body.hintsSeen as InterfaceState['hintsSeen']
      if (Array.isArray(body.reveal)) {
        next.revealed = [...new Set([...next.revealed, ...body.reveal])] as InterfaceState['revealed']
        next.concepts = { ...next.concepts, ...Object.fromEntries((body.reveal as string[]).map((c) => [c, true])) }
      }
      server.state = next
    }
    return new Response(JSON.stringify(server.state), { status: 200, headers: { 'content-type': 'application/json' } })
  }
}

/** A fake of `/api/interface` with the server's add/replace semantics. */
export function interfaceServer(state: InterfaceState, opts: { fail?: boolean } = {}): InterfaceServer {
  const server = { state, patches: [] as Array<Record<string, unknown>>, fail: opts.fail }
  const fetch = makeFetch(server)
  return {
    get state() { return server.state },
    set state(next: InterfaceState) { server.state = next },
    patches: server.patches,
    fetch,
  }
}
