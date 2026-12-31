/**
 * The code of the demo's repositories: a small web shop's admin, the one the Specs of its scenes
 * talk about. Every repository holds the same few files under its own name, and nothing in them
 * changes: what an agent writes stays in the branch of its Spec, and here only its trace is seen.
 */
import { buildWorld } from './build-world'
import type { Route } from './demo-server'
import { notInTheDemo } from './not-in-the-demo'
import { projectWorld } from './project-world'
import { specWorld } from './spec-world'

const FILES: Record<string, (repository: string) => string> = {
  'README.md': name => `# ${name}

The administration of the shop: customers, orders and what each of them pays.

## Work on it

\`\`\`sh
npm ci
npm run dev
\`\`\`

\`npm test\` runs the tests and \`npm run typecheck\` the types. Both have to pass before a change goes in.
`,
  'package.json': name => `${JSON.stringify({ name, private: true, type: 'module', scripts: { dev: 'vite', build: 'vite build', test: 'vitest run', typecheck: 'tsc --noEmit' }, dependencies: { react: '^19.0.0', 'react-dom': '^19.0.0' } }, null, 2)}
`,
  'src/App.tsx': () => `import { Customers } from './pages/Customers'
import { OrderList } from './pages/OrderList'
import { usePath } from './hooks/usePath'

export function App() {
  const path = usePath()
  return path.startsWith('/orders') ? <OrderList /> : <Customers />
}
`,
  'src/api/client.ts': () => `/** Every call to the shop's API goes through here: one place for the address and for the errors. */
export async function get<T>(path: string): Promise<T> {
  const response = await fetch(\`/api\${path}\`)
  if (!response.ok) throw new Error(\`\${response.status} \${response.statusText}\`)
  return response.json() as Promise<T>
}
`,
  'src/cart/cart.ts': () => `import type { Money } from '../lib/money'

export interface CartLine { sku: string; quantity: number; price: Money }

export const total = (lines: readonly CartLine[]): Money =>
  lines.reduce((sum, line) => sum + line.price * line.quantity, 0)
`,
  'src/components/Toolbar.tsx': () => `import type { ReactNode } from 'react'

export function Toolbar({ children }: { children: ReactNode }) {
  return <div role="toolbar" className="toolbar">{children}</div>
}
`,
  'src/hooks/useCustomerFilters.ts': () => `import { useMemo, useState } from 'react'
import type { Customer } from '../pages/Customers'

export interface CustomerFilters { text: string; plan: 'all' | 'free' | 'pro' }

/** The filters of the Customers page, and the rows that pass them: what is on screen is \`visible\`. */
export function useCustomerFilters(customers: readonly Customer[]) {
  const [filters, setFilters] = useState<CustomerFilters>({ text: '', plan: 'all' })
  const visible = useMemo(() => customers.filter(customer =>
    (filters.plan === 'all' || customer.plan === filters.plan)
    && customer.name.toLowerCase().includes(filters.text.toLowerCase())), [customers, filters])
  return { filters, setFilters, visible }
}
`,
  'src/hooks/usePath.ts': () => `import { useSyncExternalStore } from 'react'

const subscribe = (changed: () => void) => {
  window.addEventListener('popstate', changed)
  return () => window.removeEventListener('popstate', changed)
}

export const usePath = (): string => useSyncExternalStore(subscribe, () => window.location.pathname)
`,
  'src/lib/money.ts': () => `/** An amount in cents: prices are never kept as fractions. */
export type Money = number

export const format = (amount: Money, currency = 'EUR', locale?: string): string =>
  new Intl.NumberFormat(locale, { style: 'currency', currency }).format(amount / 100)
`,
  'src/lib/money.test.ts': () => `import { expect, it } from 'vitest'
import { format } from './money'

it('writes cents as an amount with its currency', () => {
  expect(format(1250, 'EUR', 'en')).toBe('€12.50')
})
`,
  'src/pages/Customers.tsx': () => `import { useEffect, useState } from 'react'
import { get } from '../api/client'
import { Toolbar } from '../components/Toolbar'
import { useCustomerFilters } from '../hooks/useCustomerFilters'

export interface Customer { id: string; name: string; email: string; plan: 'free' | 'pro' }

export function Customers() {
  const [customers, setCustomers] = useState<Customer[]>([])
  const { filters, setFilters, visible } = useCustomerFilters(customers)
  useEffect(() => { void get<Customer[]>('/customers').then(setCustomers) }, [])

  return (
    <main>
      <Toolbar>
        <input type="search" value={filters.text} onChange={event => setFilters({ ...filters, text: event.target.value })} />
        <select value={filters.plan} onChange={event => setFilters({ ...filters, plan: event.target.value as typeof filters.plan })}>
          <option value="all">All</option>
          <option value="free">Free</option>
          <option value="pro">Pro</option>
        </select>
      </Toolbar>
      <table>
        <tbody>
          {visible.map(customer => <tr key={customer.id}><td>{customer.name}</td><td>{customer.email}</td><td>{customer.plan}</td></tr>)}
        </tbody>
      </table>
    </main>
  )
}
`,
  'src/pages/OrderList.tsx': () => `import { useEffect, useState } from 'react'
import { get } from '../api/client'
import { format, type Money } from '../lib/money'

export interface Order { id: string; placedAt: string; status: 'paid' | 'sent' | 'delivered'; total: Money }

export function OrderList() {
  const [orders, setOrders] = useState<Order[]>([])
  useEffect(() => { void get<Order[]>('/orders').then(setOrders) }, [])
  return (
    <ul>
      {orders.map(order => <li key={order.id}>{order.placedAt} · {order.status} · {format(order.total)}</li>)}
    </ul>
  )
}
`,
  'tsconfig.json': () => `{
  "compilerOptions": { "target": "ES2022", "module": "ESNext", "moduleResolution": "bundler", "jsx": "react-jsx", "strict": true, "noEmit": true },
  "include": ["src"]
}
`,
}
/** A repository made here has only what its first commit brings. */
const NEW: typeof FILES = { 'README.md': name => `# ${name}\n` }
const LANGUAGES: Record<string, string> = { ts: 'typescript', tsx: 'typescript', json: 'json', md: 'markdown' }

const sizeOf = (text: string): number => new TextEncoder().encode(text).length
/** Every folder before what it holds, as the tree of the app is drawn. */
const treeOf = (files: typeof FILES): string[] => [...new Set(Object.keys(files).flatMap(path => path.split('/').map((_part, index, parts) => parts.slice(0, index + 1).join('/'))))]
  .sort((a, b) => a.localeCompare(b, 'en'))

const repositoryOf = (projectId: string, id?: string) => { const { repositories } = projectWorld.repositories(projectId); return repositories.find(item => item.id === id) ?? repositories[0]! }
const filesOf = ({ path }: { path: string }) => projectWorld.madeAt(path) ? NEW : FILES
/** What its Specs have written in one repository. */
const touched = (projectId: string, id?: string) => {
  const repository = repositoryOf(projectId, id)
  return specWorld.all().filter(record => projectWorld.homeOf(record.id) === projectId).flatMap(buildWorld.touched).filter(entry => entry.repositoryId === repository.id)
}
type Touch = ReturnType<typeof touched>[number]
const trace = ({ path, ticketId, jobId, kind, at }: Touch) => ({ path, ticketId, jobId, kind, at })

function tree(projectId: string, id: string | undefined, query: URLSearchParams) {
  const own = touched(projectId, id), repository = repositoryOf(projectId, id), files = filesOf(repository), ticket = Number(query.get('ticketId')) || null
  const file = (path: string) => {
    const traces = own.filter(entry => entry.path === path), latest = traces[traces.length - 1]
    return {
      path, kind: 'file' as const, ...(files[path] ? { sizeBytes: sizeOf(files[path](repository.name)) } : {}), hasSummary: false,
      ...(latest ? { provenance: { createdByTicketId: latest.kind === 'created' ? latest.ticketId : null, modifiedByTicketIds: [...new Set(traces.map(entry => entry.ticketId))], latest: trace(latest) } } : {}),
    }
  }
  const entries = query.get('filter') === 'touched-by-ai'
    ? [...new Set(own.filter(entry => !ticket || entry.ticketId === ticket).map(entry => entry.path))].map(file)
    : treeOf(files).map(path => files[path] ? file(path) : { path, kind: 'dir' as const })
  return { entries, nextCursor: null, truncated: false }
}
function file(projectId: string, id: string | undefined, path: string) {
  const repository = repositoryOf(projectId, id), { name, path: root } = repository, provenance = touched(projectId, id).filter(entry => entry.path === path).map(trace), write = filesOf(repository)[path]
  if (!write) return { reason: 'not-found', summary: null, provenance }
  const content = write(name)
  return { path, content, totalLines: content.split('\n').length, encoding: 'utf-8', language: LANGUAGES[path.split('.').pop()!] ?? 'plaintext', sizeBytes: sizeOf(content), absolutePath: `${root}/${path}`, summary: null, provenance }
}
const story = (projectId: string, id: string | undefined, path: string) => ({
  story: touched(projectId, id).filter(entry => entry.path === path).reverse().map(entry => {
    const record = specWorld.get(entry.ticketId)
    return { provenanceId: entry.id, ...trace(entry), addedLines: null, removedLines: null, hasPatch: false, summary: null, summaryModel: null, summaryGeneratedAt: null, evidence: { kind: 'missing', truncated: false }, ticket: record ? { id: record.id, title: record.title, status: null } : null }
  }),
})
function find(projectId: string, id: string | undefined, query: URLSearchParams) {
  const wanted = (query.get('q') ?? '').trim().toLowerCase(), repository = repositoryOf(projectId, id), { name, id: repositoryId } = repository
  return Object.entries(filesOf(repository)).filter(([path]) => wanted && path.toLowerCase().includes(wanted)).map(([path, write]) => ({ repositoryId, repositoryName: name, path, sizeBytes: sizeOf(write(name)) }))
}
function search(projectId: string, id: string | undefined, query: URLSearchParams) {
  const exact = query.get('caseSensitive') === 'true', plain = (text: string): string => exact ? text : text.toLowerCase()
  const wanted = plain((query.get('q') ?? '').trim()), within = query.get('path') ?? '', repository = repositoryOf(projectId, id), { name, id: repositoryId } = repository
  return Object.entries(filesOf(repository)).filter(([path]) => wanted && path.startsWith(within)).flatMap(([path, write]) => write(name).split('\n')
    .flatMap((line, index) => plain(line).includes(wanted) ? [{ repositoryId, repositoryName: name, path, lineNumber: index + 1, snippet: line.trim() }] : []))
}
const matches = (list: readonly unknown[], query: URLSearchParams) => { const limit = Number(query.get('limit')) || 100; return { matches: list.slice(0, limit), truncated: list.length > limit } }

const project = '/api/projects/([^/]+)'
/** The same question about a project's main repository and about one that it names. */
const inRepository = (method: string, path: string, answer: (projectId: string, id: string | undefined, query: URLSearchParams) => unknown): Route[] => [
  [method, `${project}/code/${path}`, ([projectId], _body, query) => answer(projectId!, undefined, query)],
  [method, `${project}/repositories/([^/]+)/code/${path}`, ([projectId, id], _body, query) => answer(projectId!, id, query)],
]

export const codeRoutes: Route[] = [
  ...inRepository('GET', 'tree', tree),
  ...inRepository('GET', 'file', (projectId, id, query) => file(projectId, id, query.get('path') ?? '')),
  ...inRepository('GET', 'file/story', (projectId, id, query) => story(projectId, id, query.get('path') ?? '')),
  // Nobody reads the code here: no model is behind the demo.
  ...inRepository('POST', 'file/(?:regenerate-summary|story/explain)', () => ({ skipped: notInTheDemo() })),
  ...inRepository('GET', 'find', (projectId, id, query) => matches(find(projectId, id, query), query)),
  ...inRepository('GET', 'search', (projectId, id, query) => matches(search(projectId, id, query), query)),
  ['GET', `${project}/code/discover`, ([projectId], _body, query) => {
    const { repositories } = projectWorld.repositories(projectId!), look: (projectId: string, id: string, query: URLSearchParams) => unknown[] = query.get('kind') === 'find' ? find : search
    return { ...matches(repositories.flatMap(({ id }) => look(projectId!, id, query)), query), repositories: repositories.map(({ id, name }) => ({ repositoryId: id, repositoryName: name, status: 'ok' })) }
  }],
  ...inRepository('GET', 'activity', (projectId, id, query) => {
    const only = Number(query.get('ticketId')) || null
    return { entries: (id ? touched(projectId, id) : specWorld.all().filter(record => projectWorld.homeOf(record.id) === projectId).flatMap(buildWorld.touched)).filter(entry => !only || entry.ticketId === only), nextCursor: null, truncated: false }
  }),
]
