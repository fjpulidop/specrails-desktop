#!/usr/bin/env node
/**
 * Opens every scene of the web demo's build (`npm run build:demo --prefix client`) in headless Chrome
 * and fails unless the app draws its project and no file is missing. The unit tests cover what the
 * scenes do; this covers what only the build can break: a server module that asks for Node, a lost asset.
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

/** The names the scenes are registered with, read from the file that registers them. */
export function sceneNames(source) {
  const names = [...source.matchAll(/\['([a-z][a-z-]*)', \w+Scene\]/g)].map(match => match[1])
  if (!names.length) throw new Error('No scene found in scenes/index.ts')
  return names
}

/** Serves the build where the web hosts it; what it does not have is written down. */
export function serve(dir, missing) {
  const folder = path.resolve(dir)
  return http.createServer((request, response) => {
    const { pathname } = new URL(request.url, 'http://localhost')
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

/** What is wrong with the page of a scene, if anything. */
export function problemOf(dom) {
  if (!/data-tour="sidebar-projects"/.test(dom)) return 'the app did not draw its window'
  if (!dom.includes('my-saas-app')) return 'the project of the scene is not there'
  return null
}

function dump(chrome, url, profile) {
  return new Promise((resolve, reject) => {
    execFile(chrome, ['--headless=new', '--no-sandbox', '--no-first-run', '--disable-extensions', '--window-size=1440,900', `--user-data-dir=${profile}`, '--virtual-time-budget=8000', '--dump-dom', url],
      { timeout: 60_000, killSignal: 'SIGKILL', maxBuffer: 32 * 1024 * 1024 }, (error, stdout) => stdout ? resolve(stdout) : reject(error ?? new Error('Chrome printed nothing')))
  })
}

async function main() {
  const dir = path.resolve(root, process.argv[2] ?? 'client/dist-demo')
  if (!fs.existsSync(path.join(dir, 'demo.html'))) throw new Error(`No demo in ${dir}: npm run build:demo --prefix client`)
  const chrome = [process.env.CHROME, '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(file => file && fs.existsSync(file))
  if (!chrome) throw new Error('Chrome not found; set CHROME to its path')
  const scenes = sceneNames(fs.readFileSync(path.join(root, 'client/src/demo-mode/world/scenes/index.ts'), 'utf8'))
  const missing = [], problems = [], left = [...scenes]
  const server = serve(dir, missing)
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  // A few at a time: each is a browser of its own.
  await Promise.all(Array.from({ length: 3 }, async () => {
    for (let scene = left.shift(); scene; scene = left.shift()) {
      const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'specrails-demo-'))
      try {
        // Virtual time can run out while a slow runner loads the code.
        let problem = null
        for (let attempt = 0; attempt < 3; attempt++) if (!(problem = problemOf(await dump(chrome, `http://127.0.0.1:${server.address().port}${BASE}demo.html?scene=${scene}&lang=en`, profile)))) break
        if (problem) problems.push(`${scene}: ${problem}`)
      } catch (error) { problems.push(`${scene}: ${error.message}`) }
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 })
    }
  }))
  server.close()
  server.closeAllConnections()
  if (missing.length) problems.push(`missing files: ${[...new Set(missing)].join(', ')}`)
  if (problems.length) throw new Error(problems.join('\n✗ '))
  console.log(`✓ ${scenes.length} scenes open: ${scenes.join(', ')}`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(error => { console.error(`✗ ${error.message}`); process.exit(1) })
