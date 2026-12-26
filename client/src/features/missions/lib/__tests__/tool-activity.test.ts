import { describe, expect, it } from 'vitest'
import {
  diffLineCount,
  formatToolDuration,
  pairSubagentToolEvents,
  shortPath,
  toolCallDurationMs,
  toolCallFileEdits,
  toolCallInput,
  toolCallStatus,
  toolCallSummary,
  toolCallTarget,
  toolDisplayName,
} from '../tool-activity'

describe('tool rows', () => {
  it('names the call, its status and its duration like a terminal', () => {
    const call = { id: 't1', tool: 'Bash', input: '{"command":"npm test -- --run src/a.test.ts"}', at: '2026-12-12T10:00:00.000Z' }
    expect(toolCallSummary(call)).toBe('npm test -- --run src/a.test.ts')
    expect(toolCallStatus(call, true)).toBe('running')
    expect(toolCallStatus(call, false)).toBe('settled')
    expect(toolCallStatus({ ...call, output: 'ok' }, true)).toBe('done')
    expect(toolCallStatus({ ...call, output: 'boom', isError: true }, true)).toBe('error')
    const now = Date.parse('2026-12-12T10:00:04.200Z')
    expect(toolCallDurationMs(call, now, true)).toBe(4200)
    expect(toolCallDurationMs({ ...call, output: 'ok', doneAt: '2026-12-12T10:00:00.340Z' }, now, false)).toBe(340)
    expect(toolCallDurationMs({ ...call, at: undefined }, now, true)).toBeNull()
    expect([formatToolDuration(340), formatToolDuration(4200), formatToolDuration(12_400), formatToolDuration(65_000)]).toEqual(['340ms', '4.2s', '12s', '1m 05s'])
  })

  it('summarises files, patterns and MCP actions, and falls back to a cut preview', () => {
    expect(toolCallSummary({ tool: 'Read', input: '{"file_path":"/repo/client/src/features/missions/components/AgentComposer.tsx"}' })).toBe('…/missions/components/AgentComposer.tsx')
    expect(toolCallSummary({ tool: 'Grep', input: '{"pattern":"useNow","path":"/repo/client/src"}' })).toBe('useNow · /repo/client/src')
    expect(toolCallSummary({ tool: 'mcp__specrails__specrails_specs', input: '{"action":"get","ref":"spec:shop/12"}' })).toBe('get spec:shop/12')
    // A preview the adapter cut mid-JSON still says something.
    expect(toolCallSummary({ tool: 'Write', input: '{"file_path":"/a/b.ts","content":"export const x = 1' })).toBe('{"file_path":"/a/b.ts","content":"export const x = 1')
    expect(toolDisplayName('mcp__specrails__specrails_runs')).toEqual({ name: 'specrails_runs', mcp: true })
    expect(toolDisplayName('specrails.specrails_runs')).toEqual({ name: 'specrails_runs', mcp: true })
    expect([toolDisplayName('agent.spawnAgent'), toolDisplayName('Read')]).toEqual([{ name: 'agent.spawnAgent', mcp: false }, { name: 'Read', mcp: false }])
    expect(shortPath('a/b')).toBe('a/b')
  })

  it('names a command by what it runs, without the shell that Codex runs it in', () => {
    const summary = (input: string): string => toolCallSummary({ tool: 'commandExecution', input })
    expect(summary('/bin/zsh -lc pwd')).toBe('pwd')
    expect(summary(`/bin/zsh -lc 'npm test -- "src/a b"'`)).toBe('npm test -- "src/a b"')
    expect(summary(String.raw`/bin/bash -lc "echo 'home: \$HOME'"`)).toBe("echo 'home: $HOME'")
    expect(summary("/bin/zsh -lc 'cat <<EOF\none\nEOF'")).toBe('cat <<EOF')
    expect(summary('./publish.sh -c site')).toBe('./publish.sh -c site')
    expect(toolCallSummary({ tool: 'shell', input: '{"command":["bash","-lc","ls -la"]}' })).toBe('ls -la')
  })

  it('names what a call is on for whoever reads along, without the action and the ids of a step in Specrails', () => {
    const tool = 'mcp__specrails__specrails_integrations'
    expect(toolCallTarget({ tool, input: '{"action":"code_tree","project":"f2116596-baad-4fe2-aa95-727e1e9434dd"}' })).toBe('')
    expect(toolCallTarget({ tool, input: '{"action":"code_read","project":"f2116596-baad-4fe2-aa95-727e1e9434dd","path":"src/cart.js"}' })).toBe('src/cart.js')
    expect(toolCallTarget({ tool, input: '{"action":"code_search","project":"f2116596-baad-4fe2-aa95-727e1e9434dd","query":"withDiscount"}' })).toBe('withDiscount')
    expect(toolCallTarget({ tool: 'Bash', input: '{"command":"npm test"}' })).toBe('npm test')
    expect(toolCallTarget({ tool: 'Agent', input: '{"description":"Look at the tests","prompt":"Read them all"}' })).toBe('Look at the tests')
  })

  it('prefers the whole input (detail) over the preview', () => {
    const detail = JSON.stringify({ file_path: '/x.ts', old_string: 'a'.repeat(300), new_string: 'b' })
    expect(toolCallInput({ input: detail.slice(0, 200), detail })?.file_path).toBe('/x.ts')
    expect(toolCallInput({ input: detail.slice(0, 200) })).toBeNull()
  })
})

describe('file edit diffs', () => {
  it('diffs an Edit call with word marks on the rewritten line', () => {
    const [edit] = toolCallFileEdits({ tool: 'Edit', detail: JSON.stringify({ file_path: '/repo/a.ts', old_string: 'const limit = 10\nreturn limit', new_string: 'const limit = 20\nreturn limit' }) })
    expect(edit).toMatchObject({ path: '/repo/a.ts', kind: 'edit', added: 1, removed: 1, partial: false })
    const lines = edit.hunks.flatMap((hunk) => hunk.lines)
    expect(lines.map((line) => line.type)).toEqual(['delete', 'add', 'context'])
    const removed = lines[0]
    expect(removed.marks?.map(([start, end]) => removed.text.slice(start, end))).toEqual(['10'])
    expect(lines[1].marks?.map(([start, end]) => lines[1].text.slice(start, end))).toEqual(['20'])
  })

  it('diffs MultiEdit, Write and a Codex apply_patch envelope', () => {
    const multi = toolCallFileEdits({ tool: 'MultiEdit', detail: JSON.stringify({ file_path: 'b.ts', edits: [{ old_string: 'a', new_string: 'b' }, { old_string: 'c', new_string: 'd' }] }) })
    expect(multi).toHaveLength(1)
    expect(multi[0]).toMatchObject({ added: 2, removed: 2 })
    const write = toolCallFileEdits({ tool: 'Write', detail: JSON.stringify({ file_path: 'new.md', content: '# Title\n\nBody\n' }) })
    expect(write[0]).toMatchObject({ kind: 'write', added: 3, removed: 0 })
    const patch = '*** Begin Patch\n*** Update File: src/app.ts\n@@ function main\n-  run(1)\n+  run(2)\n   done()\n*** Add File: src/new.ts\n+export {}\n*** End Patch'
    const edits = toolCallFileEdits({ tool: 'apply_patch', detail: JSON.stringify({ input: patch }) })
    expect(edits.map((entry) => [entry.path, entry.kind, entry.added, entry.removed])).toEqual([['src/app.ts', 'patch', 1, 1], ['src/new.ts', 'write', 1, 0]])
    expect(toolCallSummary({ tool: 'apply_patch', detail: JSON.stringify({ input: patch }) })).toBe('src/app.ts, src/new.ts')
  })

  it('reads the list of changes of a provider that gives no patch, with what is new and what is gone', () => {
    const changes = [
      { path: '/work/src/app.ts', kind: { type: 'update', move_path: null }, diff: '@@ -1,2 +1,2 @@\n-run(1)\n+run(2)\n done()\n' },
      { path: '/work/notes.md', kind: { type: 'add' }, diff: '# Notes\n\nOne\n' },
      { path: '/work/old.md', kind: { type: 'delete' }, diff: 'Old\n' },
    ]
    const call = { tool: 'fileChange', detail: JSON.stringify(changes) }
    expect(toolCallFileEdits(call).map(({ path, kind, added, removed }) => [path, kind, added, removed])).toEqual([
      ['/work/src/app.ts', 'patch', 1, 1], ['/work/notes.md', 'write', 3, 0], ['/work/old.md', 'delete', 0, 1],
    ])
    expect(toolCallSummary(call)).toContain('app.ts')
  })

  it('marks a clipped edit as partial and leaves non-edit tools alone', () => {
    const [edit] = toolCallFileEdits({ tool: 'Edit', detailTruncated: true, detail: JSON.stringify({ file_path: 'a', old_string: 'x\n… [40 more characters]', new_string: 'y' }) })
    expect(edit.partial).toBe(true)
    expect(edit.hunks.flatMap((hunk) => hunk.lines).some((line) => line.text.includes('more characters'))).toBe(false)
    expect(toolCallFileEdits({ tool: 'Read', detail: '{"file_path":"a"}' })).toEqual([])
    expect(toolCallFileEdits({ tool: 'Edit', input: '{"file_path":"a","old_str' })).toEqual([])
    expect(diffLineCount([edit])).toBeGreaterThan(0)
  })
})

describe('a call Specrails held for the person', () => {
  const output = '{"v":2,"ok":false,"summary":"Opens a terminal","error":{"code":"confirmation_required","message":"Ask'
  const held = { id: 'h', tool: 'mcp__specrails__specrails_system', output, isError: true }

  it('asked for permission: it did not fail', () => {
    expect(toolCallStatus(held, true)).toBe('asked')
    expect(toolCallStatus({ ...held, output: JSON.stringify([{ type: 'text', text: output }]) }, false)).toBe('asked')
    expect(toolCallStatus({ ...held, tool: 'specrails.specrails_system' }, false)).toBe('asked')
  })

  it('is told apart from a Specrails error and from another tool that prints the same words', () => {
    expect(toolCallStatus({ ...held, output: '{"v":2,"ok":false,"error":{"code":"invalid_input"}}' }, true)).toBe('error')
    expect(toolCallStatus({ ...held, tool: 'Bash' }, true)).toBe('error')
    expect(toolCallStatus({ ...held, isError: false }, true)).toBe('done')
  })

  it('went back to what they wrote: it did not fail', () => {
    const back = { ...held, tool: 'mcp__specrails__specrails_mission', output: '{"ok":false,"error":{"code":"conflict","backendCode":"person-only","message":"Rejected: There is mo' }
    expect(toolCallStatus(back, true)).toBe('done')
    expect(toolCallStatus({ ...back, tool: 'Bash' }, true)).toBe('error')
    expect(toolCallStatus({ ...back, output: back.output.replace('person-only', 'changed-since') }, true)).toBe('error')
  })
})

describe('sub-agent tool events', () => {
  it('pairs started and completed events into calls', () => {
    const calls = pairSubagentToolEvents([
      { seq: 1, channel: 'text', tool: null },
      { seq: 2, channel: 'tool', createdAt: '2026-12-12T10:00:00.000Z', tool: { toolUseId: 'u1', name: 'Edit', phase: 'started', input: { file_path: 'a.ts', old_string: 'a', new_string: 'b' } } },
      { seq: 3, channel: 'tool', createdAt: '2026-12-12T10:00:01.500Z', tool: { toolUseId: 'u1', name: 'Edit', phase: 'completed', output: 'ok' } },
      { seq: 4, channel: 'tool', tool: { toolUseId: 'u2', name: 'Bash', phase: 'completed', output: 'fail', isError: true } },
    ])
    expect(calls).toHaveLength(2)
    expect(calls[0]).toMatchObject({ id: 'u1', tool: 'Edit', output: 'ok', at: '2026-12-12T10:00:00.000Z', doneAt: '2026-12-12T10:00:01.500Z' })
    expect(toolCallFileEdits(calls[0])).toHaveLength(1)
    expect(calls[1]).toMatchObject({ id: 'u2', isError: true })
  })
})
