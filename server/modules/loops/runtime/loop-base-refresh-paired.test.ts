import { afterEach, expect, it, vi } from 'vitest'
import path from 'node:path'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { core, coreCliMissing, useFactoryPairing } from './__fixtures__/factory-pairing'
import { readFrozenRuntimeHost, runAgentRuntimeControl, runAgentRuntimeInvocation } from '../../agent-runtime/runtime/agent-runtime-bridge'
import { BASE_REFRESH_FORK_NODE } from '../../delivery/runtime/delivery-base-refresh'

// The real retained Core runs the final verification cut on a detached,
// committed candidate while the original branch still points to the delivery.
vi.mock('../../../core-node-runtime', () => ({ resolveCoreNodeRuntime: () => process.execPath }))
vi.mock('../../agent-runtime/runtime/agent-runtime-package', async importOriginal => {
  const original = await importOriginal<typeof import('../../agent-runtime/runtime/agent-runtime-package')>()
  return { ...original,
    prepareRetainedAgentRuntime: async () => {},
    retainAgentRuntime: (cli: string) => cli,
    resolveRetainedAgentRuntime: async () => path.join(core!, 'dist/agent-runtime/cli.js'),
  }
})
useFactoryPairing()

let root: string | undefined
afterEach(() => { if (root) rmSync(root, { recursive: true, force: true }) })

it.skipIf(coreCliMissing).each([true, false])('[spec:local-delivery-conflict-recovery/recovery-verifies-a-resolved-candidate] verifies a detached candidate with the retained Core (passes: %s)', async (passes) => {
  root = realpathSync(mkdtempSync(path.join(tmpdir(), 'base-refresh-pairing-')))
  const repository = path.join(root, 'repository')
  const worktree = path.join(root, 'worktree')
  const backlog = path.join(root, 'backlog')
  const runId = 'original'
  const contextPath = path.join(backlog, '.specrails', 'pipeline', runId, 'desktop-context.json')
  const configPath = path.join(root, 'config.json')
  const git = (cwd: string, ...args: string[]) => execFileSync('git', [
    '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', ...args,
  ], { cwd, encoding: 'utf8' }).trim()

  git(root, 'init', '-qb', 'main', repository)
  writeFileSync(path.join(repository, 'code.cjs'), 'module.exports = 2\n')
  git(repository, 'add', '.')
  git(repository, 'commit', '-qm', 'Delivery')
  git(repository, 'worktree', 'add', '-qb', 'delivery', worktree)
  const original = git(worktree, 'rev-parse', 'HEAD')

  mkdirSync(path.dirname(contextPath), { recursive: true })
  writeFileSync(contextPath, JSON.stringify({
    schemaVersion: 1, runId, backlogRoot: backlog, artifactRoot: worktree, artifactRepositoryId: 'repo',
    repositories: [{ id: 'repo', name: 'Repo', path: worktree }],
    ownership: { git: 'host', backlog: 'host', worktrees: 'host' },
    specs: [{ id: 1, title: 'Return two', description: 'Value is 2', repositoryIds: ['repo'] }],
  }))
  writeFileSync(configPath, JSON.stringify({ schemaVersion: 1, enabled: true,
    providers: [{ id: 'claude', kind: 'cli', cli: 'claude' }],
    agents: { architect: { provider: 'claude' }, developer: { provider: 'claude' }, reviewer: { provider: 'claude' } },
    verification: [{ repositoryId: 'repo', command: process.execPath, args: ['-e', 'if(require("./code.cjs")!==2)process.exit(9)'] }],
  }))
  const env = { ...process.env, SPECRAILS_GIT_AUTO: 'false' }
  const first = await runAgentRuntimeInvocation({ contextPath, configPath, cwd: worktree, change: 'fixture-change', env, engineVersion: 2,
    prepareDefinition: () => ({
      schemaVersion: 1, id: 'base-refresh-verification', title: 'Final verification', journal: 'ledger-only',
      change: 'none', entry: BASE_REFRESH_FORK_NODE, roles: [], maxTransitions: 3, delivery: { requiresVerified: true },
      nodes: {
        [BASE_REFRESH_FORK_NODE]: { kind: 'verify', params: { commands: 'configured' }, ends: { pass: 'done', fail: 'failed', failed: 'failed' } },
        done: { kind: 'end', params: { outcome: 'success' }, ends: {} },
        failed: { kind: 'end', params: { outcome: 'failure' }, ends: {} },
      },
    }),
  })
  expect(first).toMatchObject({ runtimeStatus: 'succeeded', completion: { ok: true, verified: true } })

  git(worktree, 'checkout', '--quiet', '--detach')
  writeFileSync(path.join(worktree, 'code.cjs'), passes ? '// Combined changes\nmodule.exports = 2\n' : 'module.exports = 5\n')
  git(worktree, 'commit', '-qam', 'Resolved candidate')
  const candidate = git(worktree, 'rev-parse', 'HEAD')
  expect(candidate).not.toBe(original)

  // The actual pin is supplied by the normal bridge at launch.
  writeFileSync(path.join(path.dirname(contextPath), 'desktop-runtime-package.json'), '{}\n')
  const fork = await runAgentRuntimeControl({ kind: 'fork', runId, childRunId: 'verification', contextPath,
    cwd: worktree, env, fromNodePath: BASE_REFRESH_FORK_NODE, scopeId: 'root', visit: 1 })
  const host = readFrozenRuntimeHost(fork.contextPath, env, fork.runId)
  const result = await runAgentRuntimeInvocation({ ...host, contextPath: fork.contextPath, engineVersion: 2, resume: true, timeoutMs: 120_000 })
  expect(result).toMatchObject({ runtimeStatus: passes ? 'succeeded' : 'failed', completion: { ok: passes, verified: passes } })
  expect(git(worktree, 'rev-parse', 'HEAD')).toBe(candidate)
  expect(git(worktree, 'rev-parse', 'refs/heads/delivery')).toBe(original)
}, 240_000)
