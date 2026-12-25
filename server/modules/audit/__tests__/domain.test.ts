import { describe, expect, it } from 'vitest'
import {
  classifyToolCall,
  classifyToolName,
  normaliseTarget,
  parseAgentAuditFormat,
  patchPaths,
  redactCommand,
  redactProse,
  redactUrl,
  retentionCutoff,
  toAgentActionRow,
  toCsv,
  toJsonl,
  type AgentActionRecord,
} from '../domain'

describe('tool name classification', () => {
  it.each([
    ['Read', 'read'], ['Grep', 'read'], ['Glob', 'read'], ['read_file', 'read'],
    ['Edit', 'write'], ['Write', 'write'], ['MultiEdit', 'write'], ['apply_patch', 'write'], ['NotebookEdit', 'write'],
    ['Bash', 'exec'], ['shell', 'exec'], ['exec_command', 'exec'], ['run_shell_command', 'exec'],
    ['WebFetch', 'network'], ['WebSearch', 'network'], ['google_web_search', 'network'],
    ['mcp__specrails__specrails_jobs', 'mcp'],
    // As a Core session of Codex names them.
    ['commandExecution', 'exec'], ['fileChange', 'write'], ['webSearch', 'network'], ['engine.save_scene', 'mcp'], ['container.exec', 'exec'],
  ])('%s → %s', (name, kind) => {
    expect(classifyToolName(name)).toBe(kind)
  })

  it('ignores tools that are not reads, writes, commands, MCP or network', () => {
    for (const name of ['TodoWrite', 'Task', 'Agent', 'ExitPlanMode', 'update_plan', 'agent.spawnAgent', 'dynamicToolCall', '']) expect(classifyToolName(name)).toBeNull()
  })
})

describe('Codex tool calls', () => {
  it('unwraps ["bash","-lc",script] shell calls and reads apply_patch file names only', () => {
    expect(classifyToolCall('shell', { command: ['bash', '-lc', 'ls -la'] }, 'codex-stream')[0]!.target).toBe('ls -la')
    const patch = '*** Begin Patch\n*** Update File: src/x.ts\n@@\n-secret\n+value\n*** Add File: src/y.ts\n+body\n*** End Patch'
    expect(classifyToolCall('apply_patch', { input: patch }, 'codex-stream').map(d => d.target)).toEqual(['src/x.ts', 'src/y.ts'])
    expect(patchPaths('--- a/one.ts\n+++ b/one.ts\n')).toEqual(['one.ts'])
  })
  it('names the command and every file of what a Core session tells', () => {
    const changes = [{ path: 'src/x.ts', kind: 'update', diff: '-secret\n+value' }, { path: 'src/y.ts', kind: 'add', diff: '+body' }]
    expect(classifyToolCall('commandExecution', 'npm test', 'core-session').map(d => d.target)).toEqual(['npm test'])
    for (const input of [changes, JSON.stringify(changes), `${JSON.stringify(changes).slice(0, -6)}…`]) expect(classifyToolCall('fileChange', input, 'core-session').map(d => [d.kind, d.target])).toEqual([['write', 'src/x.ts'], ['write', 'src/y.ts']])
    expect(classifyToolCall('engine.save_scene', { path: 'a.tscn' }, 'core-session').map(d => [d.kind, d.target])).toEqual([['mcp', 'engine.save_scene']])
  })
})

describe('redaction and normalisation', () => {
  it('removes obvious secrets from commands', () => {
    expect(redactCommand('API_KEY=xyz OTHER=1 npm run deploy')).toBe('API_KEY=*** OTHER=*** npm run deploy')
    expect(redactCommand('export NPM_TOKEN=abc && npm publish')).toBe('export NPM_TOKEN=*** && npm publish')
    expect(redactCommand('gh auth login --with-token --token=abc --password "p w"')).toBe('gh auth login --with-token --token=*** --password ***')
    expect(redactCommand('git clone https://user:pw@github.com/o/r.git')).toBe('git clone https://***@github.com/o/r.git')
    expect(redactCommand('echo sk-ant-api03-abcdefghijklmnopqrstuvwxyz')).toBe('echo ***')
    expect(redactCommand('npm test -- --passWithNoTests')).toBe('npm test -- --passWithNoTests')
  })

  it('drops URL queries and credentials', () => {
    expect(redactUrl('https://user:pw@api.example.com/v1/x?key=secret#frag')).toBe('https://api.example.com/v1/x')
    expect(classifyToolCall('WebFetch', { url: 'https://example.com/a?token=1', prompt: 'summarise' }, 'claude-stream')[0]!.target).toBe('https://example.com/a')
  })

  it('bounds targets to one line', () => {
    expect(normaliseTarget('a\n\tb')).toBe('a b')
    expect(normaliseTarget('x'.repeat(600)).length).toBe(512)
  })

  it('builds rows only from valid inputs', () => {
    const now = '2026-10-21T10:00:00.000Z'
    expect(toAgentActionRow({ runId: 'r', kind: 'read', target: 'a', source: 's' }, null, now)).toEqual({ runId: 'r', jobId: null, role: 'agent', kind: 'read', target: 'a', hash: null, ts: now, source: 's' })
    expect(toAgentActionRow({ runId: '', kind: 'read', target: 'a', source: 's' }, null, now)).toBeNull()
    expect(toAgentActionRow({ runId: 'r', kind: 'delete' as never, target: 'a', source: 's' }, null, now)).toBeNull()
    expect(toAgentActionRow({ runId: 'r', kind: 'exec', target: '   ', source: 's' }, null, now)).toBeNull()
  })
})

describe('export formats and retention', () => {
  const record: AgentActionRecord = { id: 1, runId: 'run-1', jobId: 'run-1', role: 'developer', kind: 'exec', target: '=HYPERLINK("x"), y', hash: null, ts: '2026-10-21T10:00:00.000Z', source: 'claude-stream' }

  it('serialises JSONL one object per line and CSV with escaping and formula guard', () => {
    expect(toJsonl([record, { ...record, id: 2 }]).trim().split('\n').map(line => JSON.parse(line).id)).toEqual([1, 2])
    expect(toJsonl([])).toBe('')
    const csv = toCsv([record]).trim().split('\n')
    expect(csv[0]).toBe('id,ts,run_id,job_id,role,kind,target,hash,source')
    expect(csv[1]).toBe('1,2026-10-21T10:00:00.000Z,run-1,run-1,developer,exec,"\'=HYPERLINK(""x""), y",,claude-stream')
  })

  it('parses formats and computes the cutoff within bounds', () => {
    expect(parseAgentAuditFormat(undefined)).toBe('jsonl')
    expect(parseAgentAuditFormat('csv')).toBe('csv')
    expect(parseAgentAuditFormat('xml')).toBeNull()
    const now = Date.parse('2026-10-31T00:00:00.000Z')
    expect(retentionCutoff(now, 30)).toBe('2026-10-01T00:00:00.000Z')
    expect(retentionCutoff(now, 0)).toBe('2026-10-30T00:00:00.000Z')
  })
})

describe('redactProse', () => {
  it('scrubs secrets from prose without mangling ordinary words', () => {
    const text = [
      'Token refresh happens hourly and Basic authentication is off.',
      'Set NODE_ENV=production for the build.',
      'Use API_KEY=supersecretvalue99 and password: hunter2hunter2.',
      'Key sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789ABCD and ghp_abcdefghijklmnopqrstuvwxyz0123456789 and AKIAABCDEFGHIJKLMNOP.',
      'Clone postgres://admin:hunter2hunter2@db.internal/app now.',
      'Authorization: Bearer abcdefghijklmnop1234567890',
      '-----BEGIN RSA PRIVATE KEY-----\nMIIEabc\n-----END RSA PRIVATE KEY-----',
    ].join('\n')
    const out = redactProse(text)
    expect(out).toContain('Token refresh happens hourly and Basic authentication is off.')
    expect(out).toContain('NODE_ENV=production')
    for (const secret of ['supersecretvalue99', 'hunter2hunter2', 'sk-ant-api03', 'ghp_abcdefgh', 'AKIAABCDEFGHIJKLMNOP', 'abcdefghijklmnop1234567890', 'MIIEabc']) {
      expect(out).not.toContain(secret)
    }
  })

  it('is idempotent and leaves clean text untouched', () => {
    expect(redactProse('Nothing to hide here.')).toBe('Nothing to hide here.')
    const once = redactProse('API_KEY=abc123abc123')
    expect(redactProse(once)).toBe(once)
  })
})
