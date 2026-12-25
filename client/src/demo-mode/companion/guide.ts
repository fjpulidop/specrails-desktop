/**
 * The documentation of the app: the pages it is shipped with, by the server's own route (`docs-router.ts`).
 *
 * They are laid where that route looks first, in the language that is asked for and in English, which
 * fills what is not translated: each language is read once, when somebody opens it.
 */
import '../../server-in-page/node-globals'
import { createDocsRouter } from '../../../../server/docs-router'
import type { PageRouter } from '../../server-in-page/stand-ins/express'
import { homedir, writeFileSync } from './stand-ins/node-system'

const PAGES = import.meta.glob<string>('../../../../docs/guide/*/*/*.md', { query: '?raw', import: 'default' })
const router = createDocsRouter() as unknown as PageRouter
const laid = new Map<string, Promise<unknown>>()

function lay(language: string): Promise<unknown> {
  const pages = laid.get(language) ?? Promise.all(Object.entries(PAGES).flatMap(([file, read]) => {
    const place = file.slice(file.indexOf('/docs/guide/'))
    return place.startsWith(`/docs/guide/${language}/`) ? [read().then(text => writeFileSync(`${homedir()}/.specrails${place}`, text))] : []
  }))
  laid.set(language, pages)
  return pages
}

/** The answer to one address of the documentation (`/`, `/search`, `/<category>/<page>`). */
export async function guide(path: string, query: URLSearchParams): Promise<{ status: number; json: unknown } | null> {
  await Promise.all(['en', query.get('lang') ?? 'en'].map(lay))
  return router.answer('GET', path, { query: Object.fromEntries(query) })
}
