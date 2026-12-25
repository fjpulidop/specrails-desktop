/**
 * What the server's own code answers in the page: the documentation, and the price of the work on
 * another model. By pattern, so that the app's own program does not include that code (it has its
 * own, `tsconfig.demo.json`), and read when somebody opens the screen that needs it.
 */
import type { InvocationRow } from '../../features/analytics/types/spending'
import type { Route } from './demo-server'
import { DemoRefusal } from './refusal'
import { spendingWorld } from './spending-world'

const guides = import.meta.glob<{ guide(path: string, query: URLSearchParams): Promise<{ status: number; json: unknown } | null> }>('../companion/guide.ts')
const prices = import.meta.glob<{ whatIf(rows: readonly InvocationRow[], projectId: string, query: URLSearchParams): unknown }>('../companion/what-if.ts')

export const serverCodeRoutes: Route[] = [
  ['GET', '/api/docs(/?.*)', async ([path], _body, query) => {
    const { guide } = await guides['../companion/guide.ts']!(), page = await guide(path || '/', query)
    if (page?.status !== 200) throw new DemoRefusal('doc_not_found', 'Doc not found', 404)
    return page.json
  }],
  ['GET', '/api/projects/([^/]+)/budget/what-if', async ([id], _body, query) => (await prices['../companion/what-if.ts']!()).whatIf(spendingWorld.rows(), id!, query)],
]
