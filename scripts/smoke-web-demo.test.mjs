import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { phoneProblemOf, problemOf, sceneNames, serve } from './smoke-web-demo.mjs'

test('it opens the scenes the demo registers', () => {
  const names = sceneNames(fs.readFileSync(new URL('../client/src/demo-mode/world/scenes/index.ts', import.meta.url), 'utf8'))
  assert.ok(names.length >= 10 && new Set(names).size === names.length)
  for (const name of ['intent', 'rails', 'companion']) assert.ok(names.includes(name), name)
  assert.throws(() => sceneNames('export {}'), /No scene/)
})
test('a page without the app or without its project is a problem', () => {
  assert.match(problemOf('<div id="root"></div>'), /window/)
  assert.match(problemOf('<nav data-tour="sidebar-projects"></nav>'), /project/)
  assert.equal(problemOf('<nav data-tour="sidebar-projects">my-saas-app</nav>'), null)
})
test('a phone that is not told the projects is a problem', () => {
  assert.match(phoneProblemOf('<iframe src="/desktop-demo/demo.html"></iframe><pre></pre>'), /projects/)
  assert.equal(phoneProblemOf('<pre>{"projects":[{"name":"my-saas-app"}]}</pre>'), null)
})
test('it serves the build where the web hosts it, and only the build', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'web-demo-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  fs.writeFileSync(path.join(dir, 'demo.html'), 'demo')
  const missing = [], server = serve(dir, missing)
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const get = async at => (await fetch(`http://127.0.0.1:${server.address().port}${at}`)).status
  assert.equal(await get('/desktop-demo/demo.html?scene=idea'), 200)
  assert.equal(await get('/phone.html'), 200)
  assert.equal(await get('/desktop-demo/lost.js'), 404)
  assert.equal(await get('/desktop-demo/%2e%2e%2fsecret'), 404)
  assert.equal(await get('/favicon.ico'), 404)
  assert.deepEqual(missing, ['/desktop-demo/lost.js', '/desktop-demo/%2e%2e%2fsecret'])
})
test('a release carries the demo, built and opened in a browser from its own tag', () => {
  const workflow = fs.readFileSync(new URL('../.github/workflows/desktop-release.yml', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
  const job = workflow.slice(workflow.indexOf('  web-demo:'), workflow.indexOf('  build-macos:'))
  assert.match(job, /build:demo --prefix client\n      - run: node scripts\/smoke-web-demo\.mjs/)
  assert.match(job, /specrails-desktop-web-demo\.tar\.gz\.sha256/)
  assert.match(workflow, /needs: \[admission, web-demo, build-macos/)
  assert.match(workflow, /artifacts\/web-demo\/\*/)
})
