// Throwaway repositories for the eval's projects. Each gets a local bare remote under the
// work directory (never a hosted remote), so pushing a branch publishes nothing.
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { assertLocalRemote } from './isolation.mjs'

const NT = "import test from 'node:test'\nimport assert from 'node:assert'\n"

/** A small Node library with one test (pure). `files` override or add paths. */
export function repoFiles(name, files = {}) {
  return {
    'package.json': JSON.stringify({ name, version: '1.0.0', private: true, type: 'module', scripts: { test: 'node --test' } }, null, 2) + '\n',
    'src/cart.js': 'export function total(items) {\n  return items.reduce((sum, i) => sum + i.price * i.qty, 0)\n}\n',
    'test/cart.test.js': NT + "import { total } from '../src/cart.js'\ntest('total', () => assert.equal(total([{ price: 2, qty: 3 }]), 6))\n",
    'README.md': `# ${name}\nSmall cart library. Tests: \`npm test\`.\n`,
    '.gitignore': 'node_modules\n',
    ...files,
  }
}

function git(args, cwd) {
  return execFileSync('git', ['-c', 'user.name=Specrails eval', '-c', 'user.email=eval@specrails.invalid', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}

/**
 * Create `<workDir>/repos/<name>` with one commit on main and a bare remote at
 * `<workDir>/remotes/<name>.git`. Idempotent: an existing repository is reused.
 */
export function createRepo({ name, files }, workDir) {
  const repo = path.join(workDir, 'repos', name)
  const remote = assertLocalRemote(path.join(workDir, 'remotes', `${name}.git`), workDir)
  if (fs.existsSync(path.join(repo, '.git'))) return repo
  fs.mkdirSync(repo, { recursive: true })
  for (const [rel, content] of Object.entries(repoFiles(name, files))) {
    const file = path.join(repo, rel)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, content)
  }
  git(['init', '-q', '-b', 'main'], repo)
  git(['add', '-A'], repo)
  git(['commit', '-qm', 'init'], repo)
  fs.mkdirSync(path.dirname(remote), { recursive: true })
  git(['init', '-q', '--bare', remote], workDir)
  git(['remote', 'add', 'origin', remote], repo)
  git(['push', '-q', 'origin', 'main'], repo)
  return repo
}
