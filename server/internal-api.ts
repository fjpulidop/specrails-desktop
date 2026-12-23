// Loopback client for the app's OWN REST API, authenticated with the master
// token held server-side. Precedent: the MCP domain tools (`apiCall`), which
// reuse every router's validation instead of re-implementing it. The milestone
// launch chain uses it to launch chunks through the ordinary rails launch
// route — the single authority for its ~15 guards — so a chunk launch behaves
// byte-identically to a dashboard launch and every 4xx becomes a typed reason.
// Every call says who it is for (server/caller.ts): a route must never take it for the window.

import { loadOrGenerateToken } from './auth'
import { callerMark, type MarkedCaller } from './caller'

type InternalApiMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

interface InternalApiResponse {
  ok: boolean
  status: number
  /** Parsed JSON body (or the raw text when not JSON; null when empty). */
  body: unknown
}

export interface InternalApi {
  /** `path` is appended after `/api` (e.g. `/projects/<id>/rails`). Never throws on 4xx/5xx. */
  call(method: InternalApiMethod, path: string, body?: unknown): Promise<InternalApiResponse>
}

interface InternalApiDeps {
  port: number
  caller: MarkedCaller
  fetchImpl?: typeof fetch
  token?: () => string
}

/** What a call of the app to itself carries: the master token and who it is for. */
export const internalHeaders = (caller: MarkedCaller, token: () => string = loadOrGenerateToken): Record<string, string> => ({ Authorization: `Bearer ${token()}`, ...callerMark(caller) })

export function createInternalApi(deps: InternalApiDeps): InternalApi {
  const fetchImpl = deps.fetchImpl ?? fetch
  return {
    async call(method, path, body) {
      const res = await fetchImpl(`http://127.0.0.1:${deps.port}/api${path}`, {
        method,
        headers: {
          ...internalHeaders(deps.caller, deps.token),
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      })
      const text = await res.text()
      let data: unknown
      try {
        data = text ? JSON.parse(text) : null
      } catch {
        data = text
      }
      return { ok: res.ok, status: res.status, body: data }
    },
  }
}
