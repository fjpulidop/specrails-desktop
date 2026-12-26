import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ABOUT, SCRIPT, commitOf, contractOf, writeCompanionCloud } from './build-companion-cloud.mjs'

const CODE = '(function(){globalThis.specrailsCloud=Object.freeze({contract:1,open:async()=>null})})()'
function folder(t) {
  const made = fs.mkdtempSync(path.join(os.tmpdir(), 'specrails companion cloud '))
  t.after(() => fs.rmSync(made, { recursive: true, force: true }))
  return made
}

test('leaves the script and what it is', t => {
  const into = path.join(folder(t), 'web', 'cloud'), commit = 'a'.repeat(40)
  const about = writeCompanionCloud({ code: Buffer.from(CODE), commit, folder: into })
  assert.deepEqual(about, { contract: 1, desktopCommit: commit, sha256: createHash('sha256').update(CODE).digest('hex') })
  assert.equal(fs.readFileSync(path.join(into, SCRIPT), 'utf8'), CODE)
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(into, ABOUT), 'utf8')), about)
})

for (const [what, code] of [
  ['runs a text', `new Function('return 1')();${CODE}`], ['brings something when it runs', `import 'x';${CODE}`], ['needs something of Node', `require('fs');${CODE}`], ['leaves nothing in the page', '(function(){})()'],
]) {
  test(`refuses a script that ${what}, and writes nothing`, t => {
    const into = folder(t)
    assert.throws(() => contractOf(code))
    assert.throws(() => writeCompanionCloud({ code: Buffer.from(code), commit: 'a'.repeat(40), folder: into }))
    assert.deepEqual(fs.readdirSync(into), [])
  })
}

test('says a commit only if nothing was changed since', t => {
  const repository = folder(t), git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: repository, encoding: 'utf8' })
  git('init', '-q')
  fs.writeFileSync(path.join(repository, 'a.txt'), 'a')
  git('add', '.'); git('commit', '-qm', 'a')
  assert.match(commitOf(repository), /^[0-9a-f]{40}$/)
  fs.writeFileSync(path.join(repository, 'a.txt'), 'b')
  assert.throws(() => commitOf(repository), /not in a commit/)
})
