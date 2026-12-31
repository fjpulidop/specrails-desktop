/**
 * For the tests of the server's code in a page: resolved as for a page, so that `fs` and the like are the page's own, with
 * nothing else of a window. What a browser has and Node too (WebCrypto, `fetch`, streams) is Node's.
 */
import type { Environment } from 'vitest/runtime'

export default { name: 'page', viteEnvironment: 'client', setup: () => ({ teardown: () => undefined }) } satisfies Environment
