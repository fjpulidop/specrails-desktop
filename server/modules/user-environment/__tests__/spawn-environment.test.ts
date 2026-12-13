import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import os from 'os'
import path from 'path'
import { listAdapters } from '../../../providers'
import type { SpawnAction, SpawnOptions } from '../../../providers/types'
import { resolveOverlaySources } from '../../delivery/runtime/isolated-worktree'

// The flags and environment Specrails builds for spawned sessions keep the
// person's own configuration: a provider that reads its user scope natively
// never gets its config home relocated, and a provider whose sessions start
// with the user scope off gets it carried into every worktree overlay it uses.

const ACTIONS: SpawnAction[] = ['chat-turn', 'chat-resume', 'chat-stream', 'rail-job', 'spec-gen', 'agent-refine', 'setup-enrich', 'setup-enrich-resume', 'auto-title']
const opts = (overrides: Partial<SpawnOptions> = {}): SpawnOptions => ({ prompt: 'p', model: 'm', sessionId: 's1', ...overrides })

let previousHook: string | undefined
beforeEach(() => {
  previousHook = process.env.SPECRAILS_AGENT_POLICY_HOOK
  // resolveOverlaySources would otherwise write the policy hook script.
  process.env.SPECRAILS_AGENT_POLICY_HOOK = 'false'
})
afterEach(() => {
  if (previousHook === undefined) delete process.env.SPECRAILS_AGENT_POLICY_HOOK
  else process.env.SPECRAILS_AGENT_POLICY_HOOK = previousHook
})

describe('spawned sessions keep the person\'s configuration', () => {
  const declared = listAdapters().filter((adapter) => adapter.userEnvironment)

  it('Claude Code and Codex declare where their user scope lives and how sessions get it', () => {
    expect(Object.fromEntries(declared.map((adapter) => [adapter.id, adapter.userEnvironment]))).toEqual({
      claude: { format: 'claude-code', homeEnv: 'CLAUDE_CONFIG_DIR', homeDir: '.claude', sessions: 'carried' },
      codex: { format: 'codex', homeEnv: 'CODEX_HOME', homeDir: '.codex', sessions: 'native' },
    })
  })

  it('never relocates a provider\'s config home in its argv or environment', () => {
    for (const adapter of declared) {
      const home = adapter.userEnvironment!.homeEnv
      for (const action of ACTIONS) {
        for (const toolPolicy of ['default', 'read-only'] as const) {
          let args: string[]
          try { args = adapter.buildArgs(action, opts({ toolPolicy, retainMcpTools: true })) } catch { continue }
          expect(args.join(' ')).not.toContain(home)
          expect(args).not.toContain('--settings')
          expect(args).not.toContain('--strict-mcp-config')
          expect(args).not.toContain('--bare')
        }
      }
      expect(adapter.buildEnv?.(opts()) ?? {}).not.toHaveProperty(home)
      // Minimal environments forward the variable that relocates the config home.
      if (adapter.userEnvironment!.homeEnv === 'CLAUDE_CONFIG_DIR') expect(adapter.envAllowlist).toContain('CLAUDE_CONFIG_DIR')
    }
  })

  it('every Claude worktree overlay knows the person\'s user scope; Codex needs none', () => {
    const execution = () => ({ relocated: false }) as never
    const claude = resolveOverlaySources({ slug: 's', baseRepo: '/repo', provider: 'claude' }, execution)
    expect(claude.userScope).toEqual({ root: path.join(os.homedir(), '.claude'), children: ['skills', 'agents', 'commands'] })
    expect(claude.policyHookCommand).toBeNull()
    const codex = resolveOverlaySources({ slug: 's', baseRepo: '/repo', provider: 'codex' }, execution)
    expect(codex.userScope).toBeUndefined()
    expect(codex.providerDir).toBe('.codex')
  })
})
