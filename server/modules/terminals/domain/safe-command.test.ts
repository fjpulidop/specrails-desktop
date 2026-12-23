import { describe, expect, it } from 'vitest'
import { isSafeCommand } from './safe-command'

describe('commands an agent runs without asking', () => {
  it.each([
    'pwd', 'ls', 'ls -la', 'ls vendor/greeter', 'ls -la node_modules/', 'ls -la . vendor vendor/greeter ./node_modules', 'ls -ld vendor/greeter/package.json node_modules', 'ls && git status', 'which node; node --version', 'which node', 'command -v codex', 'node --version', 'git status', 'git status -sb', 'git fetch', 'git fetch origin',
    'gh auth status', 'npm ls --depth=0', 'docker ps -a', 'lsof -i :3000', 'lsof -nP -iTCP:5173 -sTCP:LISTEN',
  ])('%s', (command) => { expect(isSafeCommand(command)).toBe(true) })

  it.each([
    // Chains, expansions and redirections around a safe command.
    'git status; rm -rf .', 'git status && npm test', 'git status | sh', 'git status > out', 'git status &', 'git status\nrm x', 'git status\n',
    'which $(id)', 'which `id`', 'which $HOME', 'which "node"', 'lsof -i :3000;id',
    // Options that run something else or reach further.
    'git -c core.fsmonitor=evil status', 'git fetch --upload-pack=evil', 'git fetch evil', 'git fetch --prune', 'which -a', 'gh auth status --show-token', 'gh auth token',
    // Changes, and code of the project.
    'npm ci', 'npm install', 'npm test', 'npm run build', 'npx tsc', 'brew install jq', 'docker compose up', 'git pull', 'git checkout main', 'git reset --hard', 'kill 42',
    'ls && npm ci', 'ls ; rm x', 'ls || pwd', 'ls &&', '; ls', 'ls . ..', 'ls ./../x', 'ls vendor /etc', 'ls ..', 'ls a/../..', 'ls /etc', 'ls ~', 'ls .ssh', 'ls -R', 'ls *', 'sudo pwd', 'env', 'cat .env', './node --version', 'yarn --version', 'FOO=1 pwd', ' pwd', '',
  ])('not %j', (command) => { expect(isSafeCommand(command)).toBe(false) })
})

describe('ls of the project by its whole path', () => {
  const root = '/Users/ana/my-shop'
  it.each(['ls -la /Users/ana/my-shop', 'ls /Users/ana/my-shop/', 'ls -l /Users/ana/my-shop/src/app src', 'ls /Users/ana/my-shop && git status'])('%s', (command) => {
    expect(isSafeCommand(command, root)).toBe(true)
    expect(isSafeCommand(command)).toBe(false)
  })
  it.each([
    'ls /Users/ana', 'ls /Users/ana/my-shop-private', 'ls /Users/ana/my-shop/..', 'ls /Users/ana/my-shop/../other', 'ls /Users/ana/my-shop/.ssh', 'ls /Users/ana/my-shop//etc', 'ls /Users/ana/my-shop /etc',
    'ls /Users/ana/my-shop/$(id)', 'ls /Users/ana/my-shop;id', 'rm /Users/ana/my-shop', 'cat /Users/ana/my-shop/a',
  ])('not %j', (command) => { expect(isSafeCommand(command, root)).toBe(false) })
  it.each(['/', '/Users/ana/my shop', '/Users/ana/$(id)', ''])('no whole path under the root %j', (odd) => {
    expect(isSafeCommand(`ls ${odd}`, odd)).toBe(false)
  })
})
