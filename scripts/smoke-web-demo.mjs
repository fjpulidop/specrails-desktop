#!/usr/bin/env node
/**
 * Opens every scene of the web demo's build (`npm run build:demo --prefix client`) in headless Chrome
 * and fails unless the app draws its project, answers a phone beside it and no file is missing. The unit
 * tests cover what the scenes do; this covers what only the build can break: a server module that asks for
 * Node, a lost asset.
 *
 *   node scripts/smoke-web-demo.mjs [client/dist-demo]
 *
 * Chrome: $CHROME, or the usual install locations (GitHub's Ubuntu runners have it).
 */
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.ttf': 'font/ttf' }
const BASE = '/desktop-demo/'
/** Beside the demo, as on the web, somebody who greets it and asks for its projects as Companion does. What they are told is written down. */
const PHONE = '/phone.html'
const PHONE_PAGE = `<!doctype html><title>Phone</title><iframe src="${BASE}demo.html?scene=companion&lang=en" width="1280" height="800"></iframe><pre></pre><script>
const send = frame => document.querySelector('iframe').contentWindow.postMessage({ type: 'specrails-demo:phone', frame: JSON.stringify(frame) }, '*')
addEventListener('message', ({ data }) => {
  if (data?.type === 'specrails-demo:ready') return send({ type: 'hello' })
  if (data?.type !== 'specrails-demo:phone') return
  const frame = JSON.parse(data.frame)
  if (frame.type === 'hello') send({ type: 'rpc', id: 'projects', method: 'POST', path: '/v1/mcp/specrails_projects', body: { action: 'list' } })
  else if (frame.type === 'rpc_result') document.querySelector('pre').textContent = JSON.stringify(frame.json)
})
</script>`

/** The names of its scenes, as the build leaves them for the pages that show it. */
export function sceneNames(dir) {
  const names = JSON.parse(fs.readFileSync(path.join(dir, 'scenes.json'), 'utf8'))
  if (!Array.isArray(names) || !names.length || names.some(name => typeof name !== 'string' || !name)) throw new Error('scenes.json is not a list of scenes')
  return names
}

/** Serves the build where the web hosts it; what it does not have is written down. */
export function serve(dir, missing) {
  const folder = path.resolve(dir)
  return http.createServer((request, response) => {
    const { pathname } = new URL(request.url, 'http://localhost')
    if (pathname === PHONE) { response.writeHead(200, { 'content-type': TYPES['.html'] }).end(PHONE_PAGE); return }
    const file = path.join(folder, pathname.startsWith(BASE) ? decodeURIComponent(pathname.slice(BASE.length)) : 'elsewhere')
    if (!file.startsWith(folder + path.sep) || !fs.statSync(file, { throwIfNoEntry: false })?.isFile()) {
      if (pathname !== '/favicon.ico') missing.push(pathname)
      response.writeHead(404).end()
      return
    }
    response.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' })
    fs.createReadStream(file).pipe(response)
  })
}

/** A project that the window of a scene shows, in English. The scenes with projects of their own say which. */
const PROJECT = { night: 'online-shop' }

/** What is wrong with the page of a scene, if anything. */
export function problemOf(dom, scene = '') {
  if (!/data-tour="sidebar-projects"/.test(dom)) return 'the app did not draw its window'
  if (!dom.includes(PROJECT[scene] ?? 'my-saas-app')) return 'the project of the scene is not there'
  return null
}

/** What is wrong with what the phone was told, if anything. */
export function phoneProblemOf(dom) {
  return /<pre>[^<]*my-saas-app/.test(dom) ? null : 'it was not told which projects there are'
}

function dump(chrome, url, profile) {
  return new Promise((resolve, reject) => {
    // On a Mac a Chrome that somebody else starts asks the person for the password of their keychain.
    execFile(chrome, ['--headless=new', '--use-mock-keychain', '--password-store=basic', '--no-sandbox', '--no-first-run', '--disable-extensions', '--window-size=1440,900', `--user-data-dir=${profile}`, '--virtual-time-budget=8000', '--dump-dom', url],
      { timeout: 60_000, killSignal: 'SIGKILL', maxBuffer: 32 * 1024 * 1024 }, (error, stdout) => stdout ? resolve(stdout) : reject(error ?? new Error('Chrome printed nothing')))
  })
}

async function main() {
  const dir = path.resolve(root, process.argv[2] ?? 'client/dist-demo')
  if (!fs.existsSync(path.join(dir, 'demo.html'))) throw new Error(`No demo in ${dir}: npm run build:demo --prefix client`)
  const chrome = [process.env.CHROME, '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(file => file && fs.existsSync(file))
  if (!chrome) throw new Error('Chrome not found; set CHROME to its path')
  const scenes = sceneNames(dir)
  const missing = [], problems = []
  const left = [...scenes.map(name => ({ name, page: `${BASE}demo.html?scene=${name}&lang=en`, wrong: dom => problemOf(dom, name) })), { name: 'the phone', page: PHONE, wrong: phoneProblemOf }]
  const server = serve(dir, missing)
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  // A few at a time: each is a browser of its own.
  await Promise.all(Array.from({ length: 3 }, async () => {
    for (let next = left.shift(); next; next = left.shift()) {
      const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'specrails-demo-'))
      try {
        // Virtual time can run out while a slow runner loads the code.
        let problem = null
        for (let attempt = 0; attempt < 3; attempt++) if (!(problem = next.wrong(await dump(chrome, `http://127.0.0.1:${server.address().port}${next.page}`, profile)))) break
        if (problem) problems.push(`${next.name}: ${problem}`)
      } catch (error) { problems.push(`${next.name}: ${error.message}`) }
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 })
    }
  }))
  server.close()
  server.closeAllConnections()
  if (missing.length) problems.push(`missing files: ${[...new Set(missing)].join(', ')}`)
  if (problems.length) throw new Error(problems.join('\n✗ '))
  console.log(`✓ ${scenes.length} scenes open, and the phone is answered: ${scenes.join(', ')}`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(error => { console.error(`✗ ${error.message}`); process.exit(1) })
