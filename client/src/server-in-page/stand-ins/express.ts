/** The gateway's routers, called in the page: a request goes to the first handler whose method and path match. */
interface Reply { status: number; json: unknown }
interface Response { status(code: number): Response; json(body: unknown): void }
type Handler = (request: Record<string, unknown>, response: Response, next: () => void) => unknown
interface Route { method: string; pattern: RegExp; names: string[]; handler: Handler }

export class PageRouter {
  private routes: Route[] = []
  private on(method: string, path: string, handlers: Handler[], prefix = false): void {
    const names: string[] = [], source = path.replace(/:([A-Za-z]+)/g, (_match, name: string) => { names.push(name); return '([^/]+)' })
    for (const handler of handlers) this.routes.push({ method, names, handler, pattern: new RegExp(`^${source}${prefix ? '(?:/|$)' : '/?$'}`) })
  }
  get(path: string, ...handlers: Handler[]): void { this.on('GET', path, handlers) }
  post(path: string, ...handlers: Handler[]): void { this.on('POST', path, handlers) }
  use(path: string, ...handlers: Handler[]): void { this.on('*', path, handlers, true) }
  /** The answer to one request, or null when no route takes it. */
  async answer(method: string, path: string, request: Record<string, unknown>): Promise<Reply | null> {
    for (const route of this.routes) {
      const match = route.method === '*' || route.method === method ? route.pattern.exec(path) : null
      if (!match) continue
      const params = Object.fromEntries(route.names.map((name, at) => [name, decodeURIComponent(match[at + 1]!)]))
      const reply = await new Promise<Reply | null>((resolve, reject) => {
        let status = 200
        const response: Response = { status(code) { status = code; return response }, json(body) { resolve({ status, json: body }) } }
        Promise.resolve(route.handler({ ...request, method, params }, response, () => resolve(null))).catch(reject)
      })
      if (reply) return reply
    }
    return null
  }
}
export const Router = (): PageRouter => new PageRouter()
export default Object.assign(() => new PageRouter(), { Router })
