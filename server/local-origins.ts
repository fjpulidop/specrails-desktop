/**
 * Which pages may talk to the local API: the app's own, and no other one that is open on this computer. The API gives its
 * token to whoever asks for it from here, so a page of a project that is being developed, on a port of its own, is as
 * foreign as any page of the internet. Whoever is not a page (the CLI, an MCP client) sends no `Origin`.
 */
import type { NextFunction, Request, Response } from 'express'
import { API_VERSION_HEADER } from './api-version'
import { DEFAULT_DEV_CLIENT_PORT, parseDevPort } from './dev-ports'

/** The desktop shell, on macOS and Linux (`tauri:`) and on Windows. Its windows are all pages of its own. */
const SHELL = ['tauri://localhost', 'http://tauri.localhost', 'https://tauri.localhost']

/** The development client is another server: the port the development scripts give it, or its usual one when this server runs from its sources (`npm run dev`). The built app has none. */
export function developmentClientPort(env: Record<string, string | undefined>, fromSources: boolean): number | null {
  const port = parseDevPort(env.SPECRAILS_DEV_CLIENT_PORT, fromSources ? DEFAULT_DEV_CLIENT_PORT : 0)
  return port || null
}

export type AppOrigins = ReadonlySet<string>
/** Exact ones, with their port. `port`: the one this server listens on, where it also serves the built client. */
export function appOrigins(port: number, developmentClient: number | null): AppOrigins {
  const pages = (of: number): string[] => ['localhost', '127.0.0.1'].map(host => new URL(`http://${host}:${of}`).origin)
  return new Set([...SHELL, ...pages(port), ...(developmentClient === null ? [] : pages(developmentClient))])
}

/** For requests and for WebSockets. Without an `Origin` there is no page of somebody else that could read the answer: a browser says it then. */
export const isAppOrigin = (origins: AppOrigins, origin: string | undefined): boolean => origin === undefined || origins.has(origin)

/** Goes before everything that answers: a foreign page gets nothing, not even an answer to whether it may ask. */
export function onlyAppOrigins(origins: AppOrigins) {
  return (request: Request, response: Response, next: NextFunction): void => {
    const { origin } = request.headers
    if (!isAppOrigin(origins, origin)) { response.status(403).json({ error: 'Forbidden: cross-origin requests not allowed' }); return }
    // Which origins there are changes with the port: an answer is never kept for another one.
    response.vary('Origin')
    if (origin) {
      response.setHeader('Access-Control-Allow-Origin', origin)
      response.setHeader('Access-Control-Expose-Headers', API_VERSION_HEADER)
    }
    response.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS')
    response.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Desktop-Token')
    response.setHeader('Access-Control-Max-Age', '600')
    if (request.method === 'OPTIONS') { response.sendStatus(204); return }
    next()
  }
}

/** Nothing of the app shows this server inside another page, so no page can put it under the person's click. */
export function neverFramed(_request: Request, response: Response, next: NextFunction): void {
  response.setHeader('X-Frame-Options', 'DENY')
  response.setHeader('Content-Security-Policy', "frame-ancestors 'none'")
  next()
}

/** Except in part for the built client: it shows previews of files in frames of its own, which take after it, and WebKit then refuses them. `X-Frame-Options` stays, and is enough for every browser. */
export function withFramesOfItsOwn(_request: Request, response: Response, next: NextFunction): void {
  response.removeHeader('Content-Security-Policy')
  next()
}
