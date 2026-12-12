import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { claudeAdapter } from '../../../providers/claude-adapter'
import { codexAdapter } from '../../../providers/codex-adapter'
import { UserEnvironmentDetector, providerConfigHome } from '../adapters/detect'

const SECRETS = ['sk-ant-secret-value', 'codex-secret-token', 'mcp-secret-header', 'CLAUDE-MEMORY-BODY', 'AGENTS-BODY']

let home: string
let repo: string

function write(file: string, body: string | object): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, typeof body === 'string' ? body : JSON.stringify(body))
}

function claudeHome(root: string): void {
  write(path.join(root, 'settings.json'), {
    model: 'opus',
    env: { ANTHROPIC_AUTH_TOKEN: 'sk-ant-secret-value' },
    permissions: { defaultMode: 'plan', deny: ['Read(.env)'] },
    enabledPlugins: { 'helper@market': true, 'missing@market': true, 'off@market': false },
    hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'rewrite.sh' }] }], Stop: [{ hooks: [{ type: 'command', command: 'notify' }] }] },
  })
  write(path.join(root, 'CLAUDE.md'), 'CLAUDE-MEMORY-BODY')
  write(path.join(root, 'skills', 'alpha', 'SKILL.md'), '---\nname: alpha\n---\n')
  write(path.join(root, 'skills', 'not-a-skill', 'README.md'), 'x')
  write(path.join(root, 'skills', '.trash', 'old', 'SKILL.md'), 'x')
  write(path.join(root, 'agents', 'reviewer.md'), 'x')
  write(path.join(root, 'agents', 'team', 'lead.md'), 'x')
  write(path.join(root, 'commands', 'ship.md'), 'x')
  write(path.join(root, 'commands', 'git', 'sync.md'), 'x')
  write(path.join(root, 'plugins', 'installed_plugins.json'), { version: 2, plugins: { 'helper@market': [{ scope: 'user' }], 'off@market': [{ scope: 'user' }] } })
}

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-userenv-home-'))
  repo = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-userenv-repo-'))
  claudeHome(path.join(home, '.claude'))
  write(path.join(home, '.claude.json'), {
    mcpServers: { docs: { command: 'docs-mcp', env: { TOKEN: 'mcp-secret-header' } }, tracker: { url: 'https://tracker.test/mcp' }, specrails: { command: 'node', args: ['specrails-mcp.js'] } },
    projects: { [repo]: { mcpServers: { db: { command: 'db-mcp' } } } },
  })
  write(path.join(home, '.codex', 'config.toml'), [
    'model = "gpt-6"',
    'approval_policy = "on-request"',
    '[mcp_servers.search]',
    'command = "search-mcp"',
    '[mcp_servers.search.env]',
    'API_KEY = "codex-secret-token"',
    '[mcp_servers.quiet]',
    'command = "q"',
    'enabled = false',
    '[plugins."helper@codex"]',
    'enabled = true',
  ].join('\n'))
  write(path.join(home, '.codex', 'AGENTS.md'), 'AGENTS-BODY')
  write(path.join(home, '.codex', 'hooks.json'), { hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'x' }] }] } })
  write(path.join(home, '.codex', 'skills', 'one', 'SKILL.md'), 'x')
  write(path.join(home, '.codex', 'skills', '.system', 'builtin', 'SKILL.md'), 'x')
  write(path.join(home, '.agents', 'skills', 'two', 'SKILL.md'), 'x')
  write(path.join(home, '.codex', 'prompts', 'review.md'), 'x')
  // The project's own scope, with Specrails' framework entries that are not the person's.
  write(path.join(repo, 'CLAUDE.md'), 'project')
  write(path.join(repo, '.mcp.json'), { mcpServers: { proj: { command: 'p' } } })
  write(path.join(repo, '.claude', 'skills', 'proj-skill', 'SKILL.md'), 'x')
  write(path.join(repo, '.claude', 'agents', 'sr-architect.md'), 'x')
  write(path.join(repo, '.claude', 'agents', 'domain-expert.md'), 'x')
  write(path.join(repo, '.claude', 'commands', 'specrails', 'implement.md'), 'x')
  write(path.join(repo, '.claude', 'settings.json'), { hooks: { PostToolUse: [{ hooks: [{ type: 'command', command: 'fmt' }] }] } })
  write(path.join(repo, 'AGENTS.md'), 'project')
})

afterEach(() => {
  fs.rmSync(home, { recursive: true, force: true })
  fs.rmSync(repo, { recursive: true, force: true })
})

function detector(overrides: Partial<ConstructorParameters<typeof UserEnvironmentDetector>[0]> = {}) {
  return new UserEnvironmentDetector({
    env: {},
    home: () => home,
    providers: () => [claudeAdapter, codexAdapter],
    carry: () => true,
    offInSpecrails: (provider) => (name) => provider === 'claude' && name === 'tracker',
    projectRoots: (projectId) => projectId === 'p1' ? [repo] : null,
    now: () => new Date('2026-12-12T10:00:00.000Z'),
    ...overrides,
  })
}

describe('UserEnvironmentDetector', () => {
  it('inventories a Claude Code home: counts and names, what Specrails honours, its conflicts', async () => {
    const view = await detector().view()
    const claude = view.providers.find((provider) => provider.provider === 'claude')!
    expect(claude).toMatchObject({ displayName: 'Claude Code', format: 'claude-code', detected: true, home: '~/.claude', sessions: 'carried', project: null })
    expect(claude.user).toEqual({
      instructions: true,
      // tracker is off in Specrails, specrails is its own server: neither is honoured.
      mcpServers: { count: 1, names: ['docs'] },
      skills: { count: 1, names: ['alpha'] },
      commands: { count: 2, names: ['ship', 'sync'] },
      agents: { count: 2, names: ['lead', 'reviewer'] },
      // Enabled AND installed.
      plugins: { count: 1, names: ['helper@market'] },
      hooks: { count: 2, events: ['PreToolUse', 'Stop'] },
    })
    expect(claude.defaults).toEqual({ model: 'opus', permissionMode: 'plan' })
    expect(claude.conflicts.map((conflict) => conflict.code)).toEqual(['model', 'permission_mode', 'permission_rules', 'env_not_carried', 'specrails_mcp_duplicate', 'mcp_off_in_specrails'])
  })

  it('inventories a Codex home natively: config servers and plugins, AGENTS.md, skills (both homes), prompts, hooks', async () => {
    const view = await detector().view()
    const codex = view.providers.find((provider) => provider.provider === 'codex')!
    expect(codex).toMatchObject({ displayName: 'Codex CLI', format: 'codex', detected: true, home: '~/.codex', sessions: 'native' })
    expect(codex.user).toEqual({
      instructions: true,
      mcpServers: { count: 1, names: ['search'] },
      skills: { count: 2, names: ['one', 'two'] },
      commands: { count: 1, names: ['review'] },
      agents: { count: 0, names: [] },
      plugins: { count: 1, names: ['helper@codex'] },
      hooks: { count: 1, events: ['SessionStart'] },
    })
    expect(codex.conflicts.map((conflict) => conflict.code)).toEqual(['model', 'approval_policy'])
  })

  it('never returns file contents or secret values', async () => {
    const text = JSON.stringify(await detector().view('p1'))
    for (const secret of SECRETS) expect(text).not.toContain(secret)
    expect(text).not.toContain(home)
  })

  it('adds the project\'s own scope without Specrails\' framework entries, and its local-scope servers as a conflict', async () => {
    const view = await detector().view('p1')
    const claude = view.providers.find((provider) => provider.provider === 'claude')!
    expect(claude.project).toEqual({
      instructions: true,
      mcpServers: { count: 1, names: ['proj'] },
      skills: { count: 1, names: ['proj-skill'] },
      commands: { count: 0, names: [] },
      agents: { count: 1, names: ['domain-expert'] },
      plugins: { count: 0, names: [] },
      hooks: { count: 1, events: ['PostToolUse'] },
    })
    expect(claude.conflicts.find((conflict) => conflict.code === 'local_mcp_not_loaded')).toEqual({ code: 'local_mcp_not_loaded', yours: 'db' })
    expect(view.providers.find((provider) => provider.provider === 'codex')!.project?.instructions).toBe(true)
  })

  it('follows CLAUDE_CONFIG_DIR and CODEX_HOME', async () => {
    const relocated = path.join(home, 'elsewhere')
    claudeHome(path.join(relocated, 'claude'))
    write(path.join(relocated, 'claude', '.claude.json'), { mcpServers: { moved: { command: 'm' } } })
    write(path.join(relocated, 'codex', 'config.toml'), '[mcp_servers.relocated]\ncommand = "r"\n')
    const env = { CLAUDE_CONFIG_DIR: path.join(relocated, 'claude'), CODEX_HOME: path.join(relocated, 'codex') }
    expect(providerConfigHome(claudeAdapter.userEnvironment, { env, home: () => home })).toBe(path.join(relocated, 'claude'))
    const view = await detector({ env }).view()
    const [claude, codex] = view.providers
    expect(claude!.home).toBe('~/elsewhere/claude')
    expect(claude!.user.mcpServers.names).toEqual(['moved'])
    expect(codex!.user.mcpServers.names).toEqual(['relocated'])
    expect(codex!.user.instructions).toBe(false)
  })

  it('says when carrying is off, and an empty home is not detected', async () => {
    const off = await detector({ carry: () => false }).view()
    expect(off.carry).toBe(false)
    expect(off.providers.find((provider) => provider.provider === 'claude')).toMatchObject({ sessions: 'off' })
    expect(off.providers.find((provider) => provider.provider === 'claude')!.conflicts[0]).toEqual({ code: 'carry_off', yours: null })
    expect(off.providers.find((provider) => provider.provider === 'codex')).toMatchObject({ sessions: 'native' })
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-userenv-empty-'))
    try {
      const view = await detector({ home: () => empty }).view()
      expect(view.providers.map((provider) => [provider.provider, provider.detected, provider.user.skills.count])).toEqual([['claude', false, 0], ['codex', false, 0]])
    } finally {
      fs.rmSync(empty, { recursive: true, force: true })
    }
  })

  it('lists only providers that declare a user environment', async () => {
    const view = await detector({ providers: () => [{ id: 'local', displayName: 'Local engine' }, codexAdapter] }).view()
    expect(view.providers.map((provider) => provider.provider)).toEqual(['codex'])
  })
})
