/**
 * The page driver for a project's own tests (`tool/page.mjs`): one file with no dependencies, which whoever builds copies
 * beside them when nothing there drives a page yet. It waits on disk beside the run browser tool, in
 * `<specrails home>/.specrails/browser-tool/`: Specrails offers it and never writes it in a checkout.
 */
import { execFileSync } from 'child_process'
import fs from 'fs'
import path from 'path'
import { resolveSpecrailsHome } from '../../../util/specrails-home'
import { PAGE_DRIVER_SOURCE } from '../tool/page-driver.generated'
import { browseToolDir, writeIfChanged } from './run-browse-tool'

const PAGE_DRIVER_FILE = 'page.mjs'

/** What the driver says of itself at its top: how a test uses it and when its steps fail. */
export const PAGE_DRIVER_SAYS = /\/\*\*\n([\s\S]*?)\n \*\//.exec(PAGE_DRIVER_SOURCE)![1]!.replace(/^ \* ?/gm, '')

/** What a project's formatter changes in a file without changing what it does. */
const bare = (text: string): string => text.replace(/[\s;,()'"`]/g, '')
let own: string | undefined
const read = (file: string): string => { try { return fs.readFileSync(file, 'utf8') } catch { return '' } }
/** Whether a file of a checkout is this driver as it came, however the project formats its code. */
export const isPageDriver = (checkout: string, file: string): boolean => path.basename(file) === PAGE_DRIVER_FILE && bare(read(path.join(checkout, file))) === (own ??= bare(PAGE_DRIVER_SOURCE))

/** What drives pages already, or makes pages that only run in a real browser or through tools of their own. */
const DRIVES_PAGES = /^(?:jsdom|happy-dom|linkedom|playwright.*|@playwright\/.+|puppeteer.*|cypress|testcafe|webdriverio|nightwatch|selenium-webdriver|karma|jest|@testing-library\/.+|@web\/test-runner)$/
const MAKES_PAGES = /^(?:react|preact|vue|svelte|solid-js|lit|jquery|alpinejs|htmx\.org|@angular\/core|ember-source|next|nuxt|astro|electron|vite|webpack|parcel|rollup|@rspack\/core)$/

/** `has`: the project's tests already drive its pages with it, in that file. `ready`: where it can be copied from. */
export type PageDriver = { has: string } | { ready: string }

/** The driver for the pages of a checkout, when they are ones it can open and nothing there opens them. */
export function pageDriverFor(checkout: string, home: string = resolveSpecrailsHome()): PageDriver | undefined {
  const files = (...args: string[]): string[] => {
    try { return execFileSync('git', args, { cwd: checkout, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: 5_000, stdio: ['ignore', 'pipe', 'ignore'] }).split('\0').filter(Boolean) } catch { return [] }
  }
  const known = files('ls-files', '-z', '--', '*package.json', `*${PAGE_DRIVER_FILE}`), has = known.find(file => isPageDriver(checkout, file))
  if (has) return { has }
  const packages = known.filter(file => path.basename(file) === 'package.json').map(file => { try { return JSON.parse(read(path.join(checkout, file))) as Record<string, Record<string, string> | undefined> } catch { return {} } })
  const uses = packages.flatMap(({ dependencies, devDependencies }) => Object.keys({ ...dependencies, ...devDependencies }))
  if (!packages.length || uses.some(name => DRIVES_PAGES.test(name) || MAKES_PAGES.test(name)) || !files('grep', '-l', '-z', '-I', '-i', '-F', '-e', '<!doctype html', '--', ':!*.md').length) return undefined
  const ready = path.join(browseToolDir(home), PAGE_DRIVER_FILE)
  fs.mkdirSync(path.dirname(ready), { recursive: true, mode: 0o700 })
  writeIfChanged(ready, PAGE_DRIVER_SOURCE, 0o600)
  return { ready }
}
