import { EventEmitter } from 'events'
import { PassThrough } from 'stream'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const spawned: Array<{ binary: string; args: string[] }> = []
let silent: boolean
let script: { lines: string[]; code: number; stderr?: string }
vi.mock('../../../util/cli-prompt', () => ({ spawnAiCli: (binary: string, args: string[]) => {
  spawned.push({ binary, args })
  const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), pid: undefined, kill: vi.fn() })
  if (!silent) setTimeout(() => { if (script.stderr) child.stderr.write(script.stderr); for (const line of script.lines) child.stdout.write(line + '\n'); child.stdout.end(); setTimeout(() => child.emit('close', script.code), 5) }, 5)
  return child
} }))
vi.mock('../../../transient-children', () => ({ trackTransientChild: vi.fn() }))
vi.unmock('./pure-model')

import { PureModelError, runPureModel } from './pure-model'

const request = { label: 'Intent reader', projectId: 'p1', project: { slug: 'proj', path: '/tmp' }, provider: 'claude', model: 'sonnet', systemPrompt: 'You read.', userPrompt: 'The Intent.' }
const text = (value: string): string => JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: value }] } })
const result = (over: Record<string, unknown> = {}): string => JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: '', total_cost_usd: 0.01, usage: { input_tokens: 10, output_tokens: 5 }, duration_ms: 5, num_turns: 1, ...over })

beforeEach(() => { spawned.length = 0; silent = false })

describe('one model call with no tools', () => {
  it('returns what the model wrote, with what it cost, and gives it no tools', async () => {
    script = { lines: [text('{"marks":[]}'), result()], code: 0 }
    const answer = await runPureModel(request)
    expect(answer.text).toBe('{"marks":[]}')
    expect(answer).toMatchObject({ provider: 'claude' })
    expect(spawned[0]!.args.join(' ')).toContain('--tools __none__')
  })

  it('thinks as much as it is asked to, where that can be said', async () => {
    script = { lines: [text('{"marks":[]}'), result()], code: 0 }
    await runPureModel({ ...request, effort: 'low' })
    await runPureModel(request)
    // It is not one of this model's: it is asked as it always was.
    await runPureModel({ ...request, effort: 'minimal' })
    expect(spawned.map(({ args }) => args.includes('--effort') ? args[args.indexOf('--effort') + 1] : undefined)).toEqual(['low', undefined, undefined])
  })

  it('reports what the provider itself said when it ends badly, not just an exit code', async () => {
    script = { lines: [result({ is_error: true, result: 'Failed to authenticate: this login reached its time limit and cannot be renewed. Run `claude auth login` to sign in again' })], code: 1 }
    const failure = await runPureModel(request).catch(error => error)
    expect(failure).toBeInstanceOf(PureModelError)
    expect(failure.message).toContain('Failed to authenticate')
    expect(failure.message).toContain('claude auth login')
    script = { lines: [], code: 2, stderr: 'segfault' }
    await expect(runPureModel(request)).rejects.toThrow(/exit code=2; stderr=segfault/)
  })

  it('says that it had no answer in time, which is not the same as a wrong one', async () => {
    silent = true
    await expect(runPureModel({ ...request, timeoutMs: 20 })).rejects.toMatchObject({ message: 'Intent reader timed out after 20 ms', timedOut: true })
    silent = false
    script = { lines: [], code: 2, stderr: 'segfault' }
    await expect(runPureModel(request)).rejects.toMatchObject({ timedOut: false })
  })

  it('fails when the model says nothing, and names what it was for', async () => {
    script = { lines: [result()], code: 0 }
    await expect(runPureModel(request)).rejects.toThrow('Intent reader: the provider returned no text')
  })
})
