import { describe, expect, it } from 'vitest'

import { callOutcome, touchedBy, workKindOf, workOf, type TurnCall } from '../domain/turn-work'

describe('what a call did', () => {
  it.each([
    ['Read', 'read'], ['commandExecution', 'run'], ['fileChange', 'edit'], ['Glob', 'search'], ['WebFetch', 'web'], ['agent.spawnAgent', 'agent'], ['TodoWrite', 'plan'], ['TaskList', 'plan'], ['ToolSearch', 'plan'], ['agent.wait', 'plan'],
    ['mcp__specrails__specrails_specs', 'app'], ['specrails.specrails_missions', 'app'],
    ['github.search_issues', 'tool'], ['mcp__web__fetch', 'tool'],
  ])('%s is %s', (tool, kind) => { expect(workKindOf(tool)).toBe(kind) })

  it.each([
    ['integrations', 'code_read', 'read'], ['integrations', 'code_tree', 'search'], ['integrations', 'code_find', 'search'], ['integrations', 'code_search', 'search'], ['integrations', 'plugins_list', 'app'],
    ['mission', 'plan', 'plan'], ['mission', 'acknowledge_inputs', 'plan'], ['mission', 'overview', 'app'], ['specs', 'code_read', 'app'],
    ['mission', 'subagent_start', 'agent'], ['mission', 'subagent_wait', 'plan'], ['mission', 'subagent_list', 'plan'], ['mission', 'subagent_stop', 'plan'],
  ])('what is done through specrails_%s %s is %s', (own, action, kind) => {
    expect(workKindOf(`mcp__specrails__specrails_${own}`, { action })).toBe(kind)
    expect(workKindOf(`specrails.specrails_${own}`, { action })).toBe(kind)
  })

  it.each<[string, string, unknown, { files: string[]; added: number; removed: number }]>([
    ['an edit', 'Edit', { file_path: '/a', old_string: 'one\ntwo\nthree', new_string: 'one\n2\nthree\nfour' }, { files: ['/a'], added: 2, removed: 1 }],
    ['a new file', 'Write', { file_path: '/a', content: 'one\ntwo\n' }, { files: ['/a'], added: 2, removed: 0 }],
    ['several edits of a file', 'MultiEdit', { file_path: '/a', edits: [{ old_string: 'x', new_string: 'y' }, { old_string: 'z', new_string: '' }] }, { files: ['/a'], added: 1, removed: 2 }],
    ['a bare list of changes', 'fileChange', [{ path: '/a', kind: { type: 'update', move_path: null }, diff: '@@ -1,2 +1,2 @@\n one\n-two\n+2\n' }, { path: '/b', kind: { type: 'add' }, diff: 'one\ntwo\n' }, { path: '/c', kind: { type: 'delete' }, diff: 'gone\n' }], { files: ['/a', '/b', '/c'], added: 3, removed: 2 }],
    ['a patch', 'apply_patch', { input: '*** Begin Patch\n*** Update File: src/a.ts\n@@\n one\n-two\n+2\n*** Add File: b.ts\n+x\n*** End Patch' }, { files: ['src/a.ts', 'b.ts'], added: 2, removed: 1 }],
    ['a file read', 'Read', { file_path: '/a' }, { files: ['/a'], added: 0, removed: 0 }],
    ['a file read through Specrails', 'specrails.specrails_integrations', { action: 'code_read', project: 'p', path: 'src/a.ts' }, { files: ['src/a.ts'], added: 0, removed: 0 }],
    ['a command', 'Bash', { command: 'ls' }, { files: [], added: 0, removed: 0 }],
    ['nothing given', 'Edit', null, { files: [], added: 0, removed: 0 }],
    ['something else', 'fileChange', [null, 'x', { path: 3 }], { files: [], added: 0, removed: 0 }],
  ])('%s: its files and lines', (_name, tool, input, expected) => { expect(touchedBy(tool, input)).toEqual(expected) })

  it('held until the person agrees is not a failure, and only Specrails holds', () => {
    const output = '{\\"code\\":\\"confirmation_required\\",\\"previ'
    expect(callOutcome({ name: 'mcp__specrails__specrails_specs', isError: true, output })).toBe('asked')
    expect(callOutcome({ name: 'Bash', isError: true, output })).toBe('failed')
    expect(callOutcome({ name: 'mcp__specrails__specrails_specs', isError: true, output: 'not found' })).toBe('failed')
    expect(callOutcome({ name: 'mcp__specrails__specrails_specs', output })).toBe('done')
  })

  it('sent back to what the person wrote is not a failure either', () => {
    const output = '{\n  "ok": false,\n  "error": {\n    "code": "conflict",\n    "backendCode": "person-only",\n    "message": "Rejected: There is mo'
    expect(callOutcome({ name: 'mcp__specrails__specrails_mission', isError: true, output })).toBe('done')
    expect(callOutcome({ name: 'Bash', isError: true, output })).toBe('failed')
    expect(callOutcome({ name: 'mcp__specrails__specrails_mission', isError: true, output: output.replace('person-only', 'changed-since') })).toBe('failed')
  })

  it.each([
    ['Claude, of a call that ran or was going to', "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file).", true, 'cut'],
    ['Claude, in fewer words', '[Request interrupted by user for tool use]', true, 'cut'],
    ['a command that prints them and fails', "1 failed: The user doesn't want to proceed with this tool use.", true, 'failed'],
    ['a file that begins with them', "The user doesn't want to proceed with this tool use.", false, 'done'],
  ])('stopped is not a failure either, and it is Claude who says it: %s', (_who, output, isError, outcome) => {
    expect(callOutcome({ name: 'Bash', isError, output })).toBe(outcome)
  })
})

describe('what a group of calls did', () => {
  const call = (id: string, over: Partial<TurnCall>): TurnCall => ({ id, tool: 'Read', do: 'read', files: [], added: 0, removed: 0, startedAt: '2026-12-25T03:00:00.000Z', endedAt: '2026-12-25T03:00:02.000Z', state: 'done', ...over })
  const startedAt = '2026-12-25T03:00:00.000Z'

  it('counts each file once, the calls of the rest, and only the lines that were changed', () => {
    const work = workOf('t', { startedAt, calls: [
      call('1', { files: ['/a'] }), call('2', { files: ['/a', '/b'] }), call('3', {}),
      call('4', { do: 'run' }), call('5', { do: 'run', state: 'failed' }),
      call('6', { do: 'edit', files: ['/a'], added: 3, removed: 1 }), call('7', { do: 'edit', files: ['/b'], added: 9, removed: 9, state: 'failed' }),
      call('8', { do: 'plan' }), call('9', { do: 'edit', files: ['/b'], added: 9, removed: 9, state: 'cut' }),
    ] }, null)
    expect(work).toEqual({ kind: 'turn-work', v: 1, turnId: 't', startedAt, endedAt: null, calls: 8, running: 0, failed: 1, erred: 1, asked: 0, did: [{ do: 'read', n: 3 }, { do: 'run', n: 2 }, { do: 'edit', n: 2, added: 3, removed: 1 }] })
  })

  it('says how many of them were sub-agents, which some screens tell apart', () => {
    const work = workOf('t', { startedAt, calls: [
      call('1', {}), call('2', { state: 'failed' }), call('3', { do: 'agent' }), call('4', { do: 'agent', state: 'failed' }), call('5', { do: 'agent', endedAt: null, state: 'running' }),
    ] }, null)
    expect(work).toMatchObject({ calls: 5, running: 1, failed: 2, agents: { calls: 3, running: 1, failed: 1 } })
    expect(workOf('t', { startedAt, calls: [call('1', {})] }, null)).not.toHaveProperty('agents')
  })

  it('takes the time of its calls, not of what came after them', () => {
    const closedAt = '2026-12-25T03:01:00.000Z'
    expect(workOf('t', { startedAt, calls: [call('1', {})] }, closedAt).endedAt).toBe('2026-12-25T03:00:02.000Z')
    const running = workOf('t', { startedAt, calls: [call('1', {}), call('2', { endedAt: null, state: 'running' })] }, closedAt)
    expect(running).toMatchObject({ endedAt: closedAt, running: 1, did: [{ do: 'read', n: 1 }] })
  })
})
