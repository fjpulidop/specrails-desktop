import { describe, it, expect, vi, beforeEach } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'

// detectInstalled runs through the shared async probe (binary-probe.ts →
// util/bounded-exec.ts); stub the process runner, keyed by the shell command.
vi.mock('../util/bounded-exec', async () => {
  const actual = await vi.importActual<typeof import('../util/bounded-exec')>('../util/bounded-exec')
  return { ...actual, execBounded: vi.fn() }
})

import { execBounded } from '../util/bounded-exec'
import { buildProviderEnv } from './runtime'
import { claudeAdapter, _normaliseClaudeModel, _resolveClaudeSpawnModel, isClaudeNotificationResultFrame } from './claude-adapter'
import type { AdapterEvent } from './types'

const mockExec = vi.mocked(execBounded)

const FIXTURES = join(__dirname, '__fixtures__', 'claude')

describe('Claude plugin arguments', () => {
  it.each(['rail-job', 'chat-turn', 'chat-resume', 'chat-stream'] as const)('loads no app-owned plugin for %s (OpenSpec is not part of the product)', action => {
    const args = claudeAdapter.buildArgs(action, { prompt: '', sessionId: 'fixture-session', model: 'sonnet' })
    expect(args).not.toContain('--plugin-dir')
    expect(args[args.indexOf('--setting-sources') + 1]).toBe('project,local')
  })

  it('preserves provider options, additional MCPs and caller plugin arguments', () => {
    const extras = ['--plugin-dir', '/fixture/approved-plugin', '--mcp-config', '/fixture/mcp.json', '--add-dir', '/fixture/repo']
    const args = claudeAdapter.buildArgs('rail-job', { prompt: 'build the spec', model: 'opus', reasoning_effort: 'max', loadUserEnv: true, extraArgs: extras })
    expect(args[args.indexOf('--model') + 1]).toBe('claude-opus-5-6')
    expect(args[args.indexOf('--effort') + 1]).toBe('max')
    expect(args[args.indexOf('--setting-sources') + 1]).toBe('user,project,local')
    expect(args[args.indexOf('-p') + 1]).toBe('build the spec')
    expect(args.slice(-extras.length)).toEqual(extras)
    expect(args.filter(value => value === '--plugin-dir')).toHaveLength(1)
  })
})

function parseFixture(name: string): AdapterEvent[] {
  const raw = readFileSync(join(FIXTURES, name), 'utf8')
  return raw
    .split(/\r?\n/)
    .filter((l) => l.length > 0)
    .map((l) => claudeAdapter.parseStreamLine(l))
    .filter((e): e is AdapterEvent => e !== null)
}

describe('claudeAdapter — identity', () => {
  it('exposes expected conventions', () => {
    expect(claudeAdapter.id).toBe('claude')
    expect(claudeAdapter.displayName).toBe('Claude Code')
    expect(claudeAdapter.binary).toBe('claude')
    expect(claudeAdapter.projectDirName).toBe('.claude')
    expect(claudeAdapter.instructionsFilename).toBe('CLAUDE.md')
    expect(claudeAdapter.mcpRegistration).toBe('project-json')
    expect(claudeAdapter.minCliVersion).toBeNull()
  })

  it('declares all-true capabilities', () => {
    expect(claudeAdapter.capabilities.nativeResume).toBe(true)
    expect(claudeAdapter.capabilities.nativeCostUsd).toBe(true)
    expect(claudeAdapter.capabilities.systemPromptArg).toBe(true)
  })

  it('reports the baseline rail agents', () => {
    expect([...claudeAdapter.baselineAgents()].sort()).toEqual([
      'sr-architect',
      'sr-developer',
      'sr-reviewer',
    ])
  })

  it('reports a model catalog with a single default', () => {
    const cat = claudeAdapter.modelCatalog()
    expect(cat.length).toBeGreaterThan(0)
    const defaults = cat.filter((m) => m.default === true)
    expect(defaults).toHaveLength(1)
    expect(claudeAdapter.defaultModel()).toBe(defaults[0].value)
  })
})

describe('claudeAdapter._resolveClaudeSpawnModel', () => {
  it('resolves the opus catalog alias to Opus 5.6', () => {
    expect(_resolveClaudeSpawnModel('opus')).toBe('claude-opus-5-6')
  })
  it('resolves pinned opus ids through the alias to Opus 5.6', () => {
    expect(_resolveClaudeSpawnModel('claude-opus-4-8')).toBe('claude-opus-5-6')
    expect(_resolveClaudeSpawnModel('claude-opus-5')).toBe('claude-opus-5-6')
  })
  it('[spec:fable-model-alias/fable-alias-resolves-to-claude-fable-5-2] leaves unpinned aliases untouched', () => {
    expect(_resolveClaudeSpawnModel('sonnet')).toBe('claude-sonnet-5-6')
    // Haiku is pinned to 5.5; Fable pins to 5.2.
    expect(_resolveClaudeSpawnModel('haiku')).toBe('claude-haiku-5-5')
    expect(_resolveClaudeSpawnModel('claude-haiku-5-5')).toBe('claude-haiku-5-5')
    expect(_resolveClaudeSpawnModel('fable')).toBe('claude-fable-5-2')
    expect(_resolveClaudeSpawnModel('claude-fable-5-2')).toBe('claude-fable-5-2')
    expect(_resolveClaudeSpawnModel('claude-fable-5-1')).toBe('claude-fable-5-2')
    expect(_resolveClaudeSpawnModel('claude-fable-5')).toBe('claude-fable-5-2')
  })
  it('passes an unknown concrete id through unchanged', () => {
    expect(_resolveClaudeSpawnModel('claude-something-9')).toBe('claude-something-9')
  })
})

describe('archived Claude models', () => {
  it('offers the 5.5 generation as archived, after the current versions', () => {
    const catalog = claudeAdapter.modelCatalog()
    expect(catalog.filter((m) => !m.archived).map((m) => m.value)).toEqual(['sonnet', 'fable', 'opus', 'haiku'])
    expect(catalog.slice(4).map((m) => [m.value, m.archived])).toEqual([['claude-sonnet-5-5', true], ['claude-opus-5-5', true]])
  })
  it.each([['claude-sonnet-5-5', 2], ['claude-opus-5-5', 3]])('runs %s under its own id and ranks it with its family', (model, rank) => {
    expect(_normaliseClaudeModel(model)).toBe(model)
    const args = claudeAdapter.buildArgs('chat-turn', { prompt: 'hi', model } as never)
    expect(args[args.indexOf('--model') + 1]).toBe(model)
    expect(claudeAdapter.sessionRoles.modelRank(model)).toBe(rank)
  })
})

describe('claude spawn args carry the resolved model', () => {
  it('every model-bearing action spawns Opus 5.6 for the opus alias', () => {
    const opts = { prompt: 'hi', model: 'opus', sessionId: 'sess-1' } as never
    for (const action of ['chat-turn', 'chat-resume', 'chat-stream', 'rail-job', 'spec-gen'] as const) {
      const args = claudeAdapter.buildArgs(action, opts)
      const i = args.indexOf('--model')
      expect(i, `${action} passes --model`).toBeGreaterThanOrEqual(0)
      expect(args[i + 1], `${action} model value`).toBe('claude-opus-5-6')
    }
  })

  it('sonnet spawns Sonnet 5.6', () => {
    const args = claudeAdapter.buildArgs('chat-turn', { prompt: 'hi', model: 'sonnet' } as never)
    expect(args[args.indexOf('--model') + 1]).toBe('claude-sonnet-5-6')
  })
})

describe('claudeAdapter._normaliseClaudeModel', () => {
  it('normalises pinned sonnet ids to "sonnet"', () => {
    expect(_normaliseClaudeModel('claude-sonnet-5-6')).toBe('sonnet')
    expect(_normaliseClaudeModel('claude-sonnet-4-6')).toBe('sonnet')
    expect(_normaliseClaudeModel('claude-sonnet-4-5')).toBe('sonnet')
  })
  it('normalises pinned opus ids to "opus"', () => {
    expect(_normaliseClaudeModel('claude-opus-4-8')).toBe('opus')
    expect(_normaliseClaudeModel('claude-opus-5')).toBe('opus')
    expect(_normaliseClaudeModel('claude-opus-5-6')).toBe('opus')
  })
  it('normalises pinned haiku ids to "haiku"', () => {
    expect(_normaliseClaudeModel('claude-haiku-4-5-20251001')).toBe('haiku')
  })
  it('passes through already-short aliases', () => {
    expect(_normaliseClaudeModel('sonnet')).toBe('sonnet')
  })
  it('falls back to sonnet for empty/null', () => {
    expect(_normaliseClaudeModel(null)).toBe('sonnet')
    expect(_normaliseClaudeModel(undefined)).toBe('sonnet')
    expect(_normaliseClaudeModel('')).toBe('sonnet')
  })
})

describe('claudeAdapter.buildArgs', () => {
  it('chat-turn includes --system-prompt, --model, -p, and the common flags', () => {
    const args = claudeAdapter.buildArgs('chat-turn', {
      prompt: 'hello',
      systemPrompt: 'be brief',
      model: 'sonnet',
    })
    expect(args).toEqual([
      '--model', 'claude-sonnet-5-6',
      '--dangerously-skip-permissions',
      '--tools', 'default',
      '--output-format', 'stream-json',
      '--verbose',
      '--setting-sources', 'project,local',
      '--system-prompt', 'be brief',
      '-p', 'hello',
    ])
  })

  it('emits isolated --setting-sources project,local by default (no loadUserEnv)', () => {
    const args = claudeAdapter.buildArgs('chat-turn', { prompt: 'x', model: 'sonnet' })
    const i = args.indexOf('--setting-sources')
    expect(i).toBeGreaterThan(-1)
    expect(args[i + 1]).toBe('project,local')
  })

  it('emits --setting-sources user,project,local when loadUserEnv is set (My approved MCPs)', () => {
    const args = claudeAdapter.buildArgs('chat-turn', {
      prompt: 'x',
      model: 'sonnet',
      loadUserEnv: true,
    })
    const i = args.indexOf('--setting-sources')
    expect(i).toBeGreaterThan(-1)
    expect(args[i + 1]).toBe('user,project,local')
    // exactly one --setting-sources flag (no duplicate from COMMON_FLAGS)
    expect(args.filter((a) => a === '--setting-sources')).toHaveLength(1)
  })

  it('loadUserEnv flows through rail-job and spec-gen actions too', () => {
    for (const action of ['rail-job', 'spec-gen'] as const) {
      const args = claudeAdapter.buildArgs(action, { prompt: 'x', model: 'sonnet', loadUserEnv: true })
      const i = args.indexOf('--setting-sources')
      expect(args[i + 1], `${action} setting-sources`).toBe('user,project,local')
    }
  })

  it('chat-turn honours maxTurns and extraArgs', () => {
    const args = claudeAdapter.buildArgs('chat-turn', {
      prompt: 'hello',
      model: 'sonnet',
      maxTurns: 3,
      extraArgs: ['--foo', 'bar'],
    })
    expect(args).toContain('--max-turns')
    expect(args[args.indexOf('--max-turns') + 1]).toBe('3')
    expect(args.slice(-2)).toEqual(['--foo', 'bar'])
  })

  it('toolPolicy=none emits the effective no-tool sentinel without bypassing permissions', () => {
    const args = claudeAdapter.buildArgs('spec-gen', {
      prompt: 'return replacement text',
      model: 'sonnet',
      toolPolicy: 'none',
    })
    expect(args.slice(args.indexOf('--tools'), args.indexOf('--tools') + 2))
      .toEqual(['--tools', '__none__'])
    expect(args).not.toContain('--dangerously-skip-permissions')
  })

  it('asks again fewer times by itself in a question without tools, and as Claude would in any other turn', () => {
    const retries = (toolPolicy?: 'none' | 'read-only') => buildProviderEnv(claudeAdapter, { prompt: 'x', model: 'sonnet', ...(toolPolicy ? { toolPolicy } : {}) }, {}).CLAUDE_CODE_MAX_RETRIES
    expect([retries('none'), retries('read-only'), retries()]).toEqual(['6', undefined, undefined])
  })

  it('keeps nothing to be read again of a question without tools, and what it always keeps of any other turn', () => {
    const kept = (toolPolicy?: 'none' | 'read-only') => buildProviderEnv(claudeAdapter, { prompt: 'x', model: 'sonnet', ...(toolPolicy ? { toolPolicy } : {}) }, {}).DISABLE_PROMPT_CACHING
    expect([kept('none'), kept('read-only'), kept()]).toEqual(['1', undefined, undefined])
  })

  it('toolPolicy=read-only uses plan mode with only Read, Grep, and Glob', () => {
    const args = claudeAdapter.buildArgs('spec-gen', {
      prompt: 'ground this text',
      model: 'sonnet',
      toolPolicy: 'read-only',
    })
    expect(args.slice(args.indexOf('--tools'), args.indexOf('--tools') + 2))
      .toEqual(['--tools', 'Read,Grep,Glob'])
    expect(args.slice(args.indexOf('--permission-mode'), args.indexOf('--permission-mode') + 2))
      .toEqual(['--permission-mode', 'plan'])
    expect(args).toContain('--safe-mode')
    expect(args).not.toContain('--dangerously-skip-permissions')
  })

  it.each(['chat-turn', 'chat-resume', 'chat-stream'] as const)('read-only missions (%s) keep MCP tools callable with only read-only built-ins', action => {
    const mcp = ['--mcp-config', '/tmp/conv/mcp.json', '--strict-mcp-config']
    const args = claudeAdapter.buildArgs(action, {
      prompt: 'inspect', model: 'sonnet', sessionId: 'session-1',
      toolPolicy: 'read-only', retainMcpTools: true, extraArgs: mcp,
    })
    expect(args.slice(args.indexOf('--tools'), args.indexOf('--tools') + 2))
      .toEqual(['--tools', 'Read,Grep,Glob,Agent,WebFetch,WebSearch'])
    // Plan mode makes Claude refuse state-changing MCP calls and --safe-mode
    // unloads --mcp-config servers (claude 2.1.299): neither may appear.
    expect(args).not.toContain('--permission-mode')
    expect(args).not.toContain('--safe-mode')
    expect(args).not.toContain('--plugin-dir')
    expect(args).toContain('--dangerously-skip-permissions')
    expect(args).toEqual(expect.arrayContaining(mcp))
    for (const tool of ['Bash', 'Edit', 'Write', 'NotebookEdit']) expect(args.join(' ')).not.toContain(tool)
  })

  it.each(['chat-turn', 'chat-resume', 'chat-stream'] as const)('sub-agents off removes the Agent tool from read-only missions (%s)', action => {
    const base = { prompt: 'inspect', model: 'sonnet', sessionId: 'session-1', toolPolicy: 'read-only' as const, retainMcpTools: true }
    const off = claudeAdapter.buildArgs(action, { ...base, nativeSubagents: 'disabled' })
    expect(off[off.indexOf('--tools') + 1]).toBe('Read,Grep,Glob,WebFetch,WebSearch')
    expect(off).not.toContain('--disallowedTools')
    // Same flags otherwise: only the tool list differs between the two states.
    const on = claudeAdapter.buildArgs(action, base)
    expect(on[on.indexOf('--tools') + 1]).toBe('Read,Grep,Glob,Agent,WebFetch,WebSearch')
    expect(off.filter((arg) => !arg.startsWith('Read,'))).toEqual(on.filter((arg) => !arg.startsWith('Read,')))
  })

  it('sub-agents off denies Agent/Task on the full toolkit and never adds tools to pure-output turns', () => {
    const full = claudeAdapter.buildArgs('chat-turn', { prompt: 'x', model: 'sonnet', nativeSubagents: 'disabled' })
    expect(full.slice(full.indexOf('--tools'), full.indexOf('--tools') + 4)).toEqual(['--tools', 'default', '--disallowedTools', 'Agent,Task'])
    const pure = claudeAdapter.buildArgs('spec-gen', { prompt: 'x', model: 'sonnet', toolPolicy: 'read-only', nativeSubagents: 'disabled' })
    expect(pure[pure.indexOf('--tools') + 1]).toBe('Read,Grep,Glob')
    expect(pure).not.toContain('--disallowedTools')
    const title = claudeAdapter.buildArgs('auto-title', { prompt: 'x', model: 'sonnet', nativeSubagents: 'disabled' })
    expect(title[title.indexOf('--tools') + 1]).toBe('__none__')
    expect(title).not.toContain('--disallowedTools')
  })

  it('retainMcpTools is ignored outside read-only', () => {
    const args = claudeAdapter.buildArgs('chat-turn', { prompt: 'x', model: 'sonnet', retainMcpTools: true })
    expect(args.slice(args.indexOf('--tools'), args.indexOf('--tools') + 2)).toEqual(['--tools', 'default'])
  })

  it('chat-turn normalises pinned model ids to the catalog alias, then to the pinned generation', () => {
    const args = claudeAdapter.buildArgs('chat-turn', {
      prompt: 'x',
      model: 'claude-opus-4-8',
    })
    // Legacy opus ids collapse to the `opus` catalog value, which Specrails
    // pins to Opus 5.6 for the spawn.
    expect(args[args.indexOf('--model') + 1]).toBe('claude-opus-5-6')
  })

  it('chat-turn upgrades the Sonnet catalog family to Sonnet 5.6', () => {
    const args = claudeAdapter.buildArgs('chat-turn', {
      prompt: 'x',
      model: 'claude-sonnet-4-6',
    })
    expect(args[args.indexOf('--model') + 1]).toBe('claude-sonnet-5-6')
  })

  it('chat-resume requires sessionId and emits --resume', () => {
    expect(() =>
      claudeAdapter.buildArgs('chat-resume', { prompt: 'x', model: 'sonnet' }),
    ).toThrow(/sessionId/)

    const args = claudeAdapter.buildArgs('chat-resume', {
      prompt: 'second turn',
      sessionId: 'S123',
      model: 'sonnet',
    })
    expect(args).toContain('--resume')
    expect(args[args.indexOf('--resume') + 1]).toBe('S123')
    expect(args).toContain('-p')
    expect(args[args.indexOf('-p') + 1]).toBe('second turn')
  })

  it('rail-job uses --append-system-prompt instead of --system-prompt', () => {
    const args = claudeAdapter.buildArgs('rail-job', {
      prompt: '/specrails:implement #1',
      systemPrompt: 'pipeline context',
      model: 'sonnet',
    })
    expect(args).toContain('--append-system-prompt')
    expect(args).not.toContain('--system-prompt')
    expect(args[args.indexOf('--append-system-prompt') + 1]).toBe('pipeline context')
  })

  it('rail-job without systemPrompt skips the append flag', () => {
    const args = claudeAdapter.buildArgs('rail-job', {
      prompt: '/specrails:implement #1',
      model: 'sonnet',
    })
    expect(args).not.toContain('--append-system-prompt')
  })

  it('spec-gen emits max-turns and --system-prompt', () => {
    const args = claudeAdapter.buildArgs('spec-gen', {
      prompt: 'user idea',
      systemPrompt: 'spec rules',
      model: 'sonnet',
      maxTurns: 1,
    })
    expect(args).toContain('--max-turns')
    expect(args[args.indexOf('--max-turns') + 1]).toBe('1')
    expect(args).toContain('--system-prompt')
    expect(args).toContain('-p')
  })

  it('auto-title is unconditionally pure-output', () => {
    const args = claudeAdapter.buildArgs('auto-title', {
      prompt: 'title prompt',
      model: 'sonnet',
    })
    expect(args).toContain('-p')
    expect(args).toContain('--output-format')
    expect(args.slice(args.indexOf('--tools'), args.indexOf('--tools') + 2))
      .toEqual(['--tools', '__none__'])
    expect(args).not.toContain('--dangerously-skip-permissions')
  })

  it('auto-title carries a line of instructions, not all that Claude has by default', () => {
    const systemPrompt = (over: { systemPrompt?: string } = {}) => { const args = claudeAdapter.buildArgs('auto-title', { prompt: 'x', model: 'sonnet', ...over }); return args[args.indexOf('--system-prompt') + 1] }
    expect(systemPrompt()).toMatch(/^.{20,100}$/)
    expect(systemPrompt({ systemPrompt: 'Mine.' })).toBe('Mine.')
  })

  it('auto-title runs on the model it is recorded under, never on Claude\'s own default', () => {
    const args = claudeAdapter.buildArgs('auto-title', { prompt: 'title prompt', model: 'sonnet' })
    expect(args.indexOf('--model')).toBeGreaterThanOrEqual(0)
    expect(args[args.indexOf('--model') + 1]).toBe(claudeAdapter.buildArgs('chat-turn', { prompt: 'x', model: 'sonnet' })[1])
  })
})

describe('claudeAdapter.parseStreamLine', () => {
  it('returns null for an empty line', () => {
    expect(claudeAdapter.parseStreamLine('')).toBeNull()
  })

  it('returns null for invalid JSON', () => {
    expect(claudeAdapter.parseStreamLine('not json')).toBeNull()
  })

  it('parses the system/init event into session-started', () => {
    const ev = claudeAdapter.parseStreamLine(
      '{"type":"system","subtype":"init","session_id":"S1"}',
    )
    expect(ev).toEqual({ kind: 'session-started', sessionId: 'S1' })
  })

  it('parses an assistant text block into text-delta', () => {
    const ev = claudeAdapter.parseStreamLine(
      '{"type":"assistant","message":{"content":[{"type":"text","text":"hi"}]}}',
    )
    expect(ev).toEqual({ kind: 'text-delta', text: 'hi' })
  })

  it('parses a result event into result', () => {
    const ev = claudeAdapter.parseStreamLine(
      '{"type":"result","total_cost_usd":0.012,"usage":{"input_tokens":10}}',
    )
    expect(ev?.kind).toBe('result')
    if (ev?.kind === 'result') {
      expect(ev.payload.total_cost_usd).toBe(0.012)
    }
  })

  it('parses a tool_use event', () => {
    const ev = claudeAdapter.parseStreamLine(
      '{"type":"tool_use","name":"Bash","input":{"command":"ls"}}',
    )
    expect(ev?.kind).toBe('tool-use')
    if (ev?.kind === 'tool-use') {
      expect(ev.name).toBe('Bash')
      expect(ev.inputPreview).toContain('ls')
    }
  })

  it('returns other for unknown event types', () => {
    const ev = claudeAdapter.parseStreamLine('{"type":"weird_unknown","foo":1}')
    expect(ev?.kind).toBe('other')
    if (ev?.kind === 'other') expect(ev.type).toBe('weird_unknown')
  })

  it('surfaces toolUseId on a bare tool_use frame', () => {
    const ev = claudeAdapter.parseStreamLine(
      '{"type":"tool_use","id":"tu_9","name":"Bash","input":{"command":"ls"}}',
    )
    expect(ev?.kind).toBe('tool-use')
    if (ev?.kind === 'tool-use') expect(ev.toolUseId).toBe('tu_9')
  })

  it('surfaces toolUseId on an assistant tool_use block', () => {
    const ev = claudeAdapter.parseStreamLine(
      '{"type":"assistant","message":{"content":[{"type":"tool_use","id":"tu_a","name":"Read","input":{"file_path":"/x"}}]}}',
    )
    expect(ev?.kind).toBe('tool-use')
    if (ev?.kind === 'tool-use') {
      expect(ev.name).toBe('Read')
      expect(ev.toolUseId).toBe('tu_a')
    }
  })

  it('parses a user tool_result frame (string content) into tool-result', () => {
    const ev = claudeAdapter.parseStreamLine(
      '{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"tu_9","content":"file-a\\nfile-b"}]}}',
    )
    expect(ev).toEqual({ kind: 'tool-result', toolUseId: 'tu_9', outputPreview: 'file-a\nfile-b' })
  })

  it('parses a user tool_result frame (block-array content + is_error)', () => {
    const ev = claudeAdapter.parseStreamLine(
      '{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"tu_9","is_error":true,"content":[{"type":"text","text":"boom"},{"type":"text","text":"trace"}]}]}}',
    )
    expect(ev).toEqual({ kind: 'tool-result', toolUseId: 'tu_9', outputPreview: 'boom\ntrace', isError: true })
  })

  it('bounds tool_result output previews at 600 chars', () => {
    const long = 'x'.repeat(1000)
    const ev = claudeAdapter.parseStreamLine(
      `{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"tu_9","content":"${long}"}]}}`,
    )
    expect(ev?.kind).toBe('tool-result')
    if (ev?.kind === 'tool-result') expect(ev.outputPreview.length).toBe(600)
  })

  it('keeps user frames WITHOUT a tool_result block as other', () => {
    const ev = claudeAdapter.parseStreamLine(
      '{"type":"user","message":{"content":[{"type":"text","text":"human says hi"}]}}',
    )
    expect(ev?.kind).toBe('other')
  })
})

describe('claudeAdapter.parseStreamLine — per-assistant-event usage capture (HIGH-8)', () => {
  it('carries message.usage + model + messageId onto a text-delta event', () => {
    const ev = claudeAdapter.parseStreamLine(
      '{"type":"assistant","message":{"id":"msg_1","model":"claude-sonnet-4-6","usage":{"input_tokens":1000,"output_tokens":200,"cache_read_input_tokens":50,"cache_creation_input_tokens":10},"content":[{"type":"text","text":"hi"}]}}',
    ) as (AdapterEvent & { usage?: Record<string, number>; model?: string; messageId?: string }) | null
    expect(ev?.kind).toBe('text-delta')
    expect(ev?.usage).toEqual({
      input_tokens: 1000,
      output_tokens: 200,
      cache_read_input_tokens: 50,
      cache_creation_input_tokens: 10,
    })
    expect(ev?.model).toBe('claude-sonnet-4-6')
    expect(ev?.messageId).toBe('msg_1')
  })

  it('carries usage onto a tool-use assistant frame too', () => {
    const ev = claudeAdapter.parseStreamLine(
      '{"type":"assistant","message":{"id":"msg_2","model":"claude-opus-4-8","usage":{"input_tokens":500,"output_tokens":0},"content":[{"type":"tool_use","name":"Read","input":{"path":"x"}}]}}',
    ) as (AdapterEvent & { usage?: Record<string, number>; messageId?: string }) | null
    expect(ev?.kind).toBe('tool-use')
    expect(ev?.usage).toEqual({ input_tokens: 500, output_tokens: 0 })
    expect(ev?.messageId).toBe('msg_2')
  })

  it('does not attach a usage key when the assistant frame has no usage block', () => {
    const ev = claudeAdapter.parseStreamLine(
      '{"type":"assistant","message":{"content":[{"type":"text","text":"hi"}]}}',
    ) as (AdapterEvent & { usage?: unknown }) | null
    expect(ev?.kind).toBe('text-delta')
    expect(ev && 'usage' in ev).toBe(false)
  })
})

describe('claudeAdapter.extractResult — no-result aggregation (CRIT-1 / HIGH-8)', () => {
  function assistantLine(id: string, usage: Record<string, number>, model = 'claude-sonnet-4-6') {
    return JSON.stringify({
      type: 'assistant',
      message: { id, model, usage, content: [{ type: 'text', text: 'x' }] },
    })
  }

  it('aggregates usage across DISTINCT assistant messages when no result event arrives', () => {
    const events = [
      '{"type":"system","subtype":"init","session_id":"S-AGG"}',
      assistantLine('m1', { input_tokens: 100, output_tokens: 10, cache_read_input_tokens: 5, cache_creation_input_tokens: 2 }),
      assistantLine('m2', { input_tokens: 300, output_tokens: 40, cache_read_input_tokens: 7, cache_creation_input_tokens: 3 }),
    ]
      .map((l) => claudeAdapter.parseStreamLine(l))
      .filter((e): e is AdapterEvent => e !== null)
    const result = claudeAdapter.extractResult(events)
    expect(result.tokens_in).toBe(400)
    expect(result.tokens_out).toBe(50)
    expect(result.tokens_cache_read).toBe(12)
    expect(result.tokens_cache_create).toBe(5)
    // Each message is a request of its own: its prompt is input + cache read + cache write.
    expect(result.prompt_range).toEqual({ first: 107, largest: 310 })
    expect(result.total_cost_usd).toBeUndefined() // estimation is the caller's job
    expect(result.model).toBe('claude-sonnet-4-6')
    expect(result.session_id).toBe('S-AGG')
  })

  it('dedups repeated frames of the SAME message id (last snapshot wins, no double count)', () => {
    // One logical message split into multiple content-block frames repeats the
    // same usage; the growing snapshot for msg id m1 must be counted once.
    const events = [
      assistantLine('m1', { input_tokens: 100, output_tokens: 10 }),
      assistantLine('m1', { input_tokens: 100, output_tokens: 25 }), // later snapshot of same msg
    ]
      .map((l) => claudeAdapter.parseStreamLine(l))
      .filter((e): e is AdapterEvent => e !== null)
    const result = claudeAdapter.extractResult(events)
    expect(result.tokens_in).toBe(100) // NOT 200
    expect(result.tokens_out).toBe(25) // last snapshot wins
    expect(result.prompt_range).toEqual({ first: 100, largest: 100 })
  })

  it('treats usage frames without a message id as distinct anonymous calls', () => {
    const events: AdapterEvent[] = [
      { kind: 'text-delta', text: 'a', usage: { input_tokens: 10, output_tokens: 1 } } as AdapterEvent,
      { kind: 'text-delta', text: 'b', usage: { input_tokens: 20, output_tokens: 2 } } as AdapterEvent,
    ]
    const result = claudeAdapter.extractResult(events)
    expect(result.tokens_in).toBe(30)
    expect(result.tokens_out).toBe(3)
  })

  it('a result event overrides the aggregation path entirely (byte-compat)', () => {
    const events = [
      assistantLine('m1', { input_tokens: 100, output_tokens: 10 }),
      '{"type":"result","session_id":"S","total_cost_usd":0.5,"model":"claude-sonnet-4-6","usage":{"input_tokens":999,"output_tokens":111}}',
    ]
      .map((l) => claudeAdapter.parseStreamLine(l))
      .filter((e): e is AdapterEvent => e !== null)
    const result = claudeAdapter.extractResult(events)
    // Result payload usage wins; the aggregated assistant usage is ignored.
    expect(result.tokens_in).toBe(999)
    expect(result.tokens_out).toBe(111)
    expect(result.total_cost_usd).toBe(0.5)
    expect(result.prompt_range).toBeUndefined()
  })
})

describe('claudeAdapter.extractResult — from fixture', () => {
  it('extracts every NormalisedResult field for a complete stream', () => {
    const events = parseFixture('hello-3-words.jsonl')
    const result = claudeAdapter.extractResult(events)
    expect(result.tokens_in).toBe(120)
    expect(result.tokens_out).toBe(4)
    expect(result.tokens_cache_read).toBe(50)
    expect(result.tokens_cache_create).toBe(10)
    expect(result.total_cost_usd).toBe(0.0017)
    expect(result.num_turns).toBe(1)
    expect(result.model).toBe('claude-sonnet-4-6')
    expect(result.duration_ms).toBe(820)
    expect(result.duration_api_ms).toBe(640)
    expect(result.session_id).toBe('a1b2c3d4-e5f6-4789-abcd-ef0123456789')
  })

  it('returns only session_id when no result event is present', () => {
    const events: AdapterEvent[] = [
      { kind: 'session-started', sessionId: 'S2' },
      { kind: 'text-delta', text: 'partial' },
    ]
    const result = claudeAdapter.extractResult(events)
    expect(result.session_id).toBe('S2')
    expect(result.tokens_in).toBeUndefined()
    expect(result.total_cost_usd).toBeUndefined()
  })

  it('a result frame flagged is_error carries isError on the result event', () => {
    const flagged = claudeAdapter.parseStreamLine(JSON.stringify({ type: 'result', subtype: 'success', is_error: true, result: "You've hit your session limit", session_id: 'S' }))
    const first = Array.isArray(flagged) ? flagged[0] : flagged
    expect(first).toMatchObject({ kind: 'result', isError: true })
    const plain = claudeAdapter.parseStreamLine(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'ok', session_id: 'S' }))
    const firstPlain = Array.isArray(plain) ? plain[0] : plain
    expect(firstPlain).toMatchObject({ kind: 'result' })
    expect((firstPlain as { isError?: boolean }).isError).toBeUndefined()
  })

  it('result event session_id wins over earlier session-started', () => {
    const events: AdapterEvent[] = [
      { kind: 'session-started', sessionId: 'S-OLD' },
      { kind: 'result', payload: { type: 'result', session_id: 'S-NEW' } },
    ]
    expect(claudeAdapter.extractResult(events).session_id).toBe('S-NEW')
  })
})

describe('claudeAdapter.detectInstalled', () => {
  beforeEach(() => {
    mockExec.mockReset()
  })

  it('reports installed when which succeeds and --version returns semver', async () => {
    mockExec.mockImplementation((cmd: string) => {
      if (cmd.includes('which claude') || cmd.includes('where claude')) return '/usr/local/bin/claude' as never
      if (cmd === 'claude --version') return '1.2.3 (claude-code)' as never
      throw new Error('unexpected exec ' + cmd)
    })
    const result = await claudeAdapter.detectInstalled()
    expect(result.installed).toBe(true)
    expect(result.executable).toBe(true)
    expect(result.version).toBe('1.2.3')
    expect(result.meetsMinimum).toBe(true)
  })

  it('reports not installed when which fails', async () => {
    mockExec.mockImplementation(() => { throw new Error('not found') })
    const result = await claudeAdapter.detectInstalled()
    expect(result.installed).toBe(false)
    expect(result.executable).toBe(false)
  })

  it('reports executable=false when which succeeds but --version fails', async () => {
    mockExec.mockImplementation((cmd: string) => {
      if (cmd.includes('which claude') || cmd.includes('where claude')) return '/usr/local/bin/claude' as never
      if (cmd === 'claude --version') throw new Error('broken')
      throw new Error('unexpected ' + cmd)
    })
    const result = await claudeAdapter.detectInstalled()
    expect(result.installed).toBe(true)
    expect(result.executable).toBe(false)
  })
})

// ─── CLI notification turns (loop run 5c958db2, claude 2.1.260) ───────────────
// A `--resume` of a session whose previous process exited with background tasks
// still running makes the CLI emit a turn of its OWN (origin task-notification,
// num_turns 0, empty result) BEFORE it processes the caller's prompt. It must
// never surface as the caller's terminal `result`.

/** The EXACT frame captured from the live run (seq 186), trimmed to the fields
 *  the adapter reads. */
const NOTIFICATION_RESULT_LINE = JSON.stringify({
  type: 'result',
  subtype: 'success',
  is_error: false,
  duration_api_ms: 0,
  num_turns: 0,
  stop_reason: null,
  session_id: '5808cb6e-962e-4a72-83a3-de203ca4cdf1',
  total_cost_usd: 0,
  result: '',
  usage: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
  origin: { kind: 'task-notification' },
})

describe('claudeAdapter — task-notification result frames are not turn results', () => {
  it('isClaudeNotificationResultFrame recognises origin.kind task-notification only', () => {
    expect(isClaudeNotificationResultFrame(JSON.parse(NOTIFICATION_RESULT_LINE))).toBe(true)
    expect(isClaudeNotificationResultFrame({ type: 'result', result: 'done' })).toBe(false)
    expect(isClaudeNotificationResultFrame({ type: 'result', origin: null })).toBe(false)
    expect(isClaudeNotificationResultFrame({ type: 'result', origin: 'task-notification' })).toBe(false)
    expect(isClaudeNotificationResultFrame({ type: 'result', origin: { kind: 'human' } })).toBe(false)
  })

  it('parseStreamLine maps the notification frame to a NON-terminal other event', () => {
    const ev = claudeAdapter.parseStreamLine(NOTIFICATION_RESULT_LINE)
    expect(ev).toMatchObject({ kind: 'other', type: 'result' })
    expect((ev as { raw?: { origin?: { kind?: string } } }).raw?.origin?.kind).toBe('task-notification')
  })

  it('a result frame without origin (the caller\'s own turn) still parses as kind result', () => {
    const ev = claudeAdapter.parseStreamLine('{"type":"result","subtype":"success","num_turns":3,"result":"done"}')
    expect(ev).toMatchObject({ kind: 'result' })
  })

  it('extractResult ignores the notification frame and keeps the real terminal result', () => {
    const events = [
      claudeAdapter.parseStreamLine(NOTIFICATION_RESULT_LINE),
      claudeAdapter.parseStreamLine('{"type":"assistant","message":{"id":"m1","model":"claude-opus-5","usage":{"input_tokens":10,"output_tokens":5},"content":[{"type":"text","text":"hi"}]}}'),
      claudeAdapter.parseStreamLine('{"type":"result","subtype":"success","num_turns":2,"total_cost_usd":0.5,"result":"done","usage":{"input_tokens":10,"output_tokens":5}}'),
    ].filter((e): e is AdapterEvent => e !== null)
    const result = claudeAdapter.extractResult(events)
    expect(result.num_turns).toBe(2)
    expect(result.total_cost_usd).toBe(0.5)
    expect(result.tokens_in).toBe(10)
  })

  it('a stream that ends on ONLY the notification frame has no terminal result (usage reconstructed)', () => {
    const events = [claudeAdapter.parseStreamLine(NOTIFICATION_RESULT_LINE)].filter((e): e is AdapterEvent => e !== null)
    const result = claudeAdapter.extractResult(events)
    expect(result.num_turns).toBeUndefined()
    expect(result.total_cost_usd).toBeUndefined()
  })
})
