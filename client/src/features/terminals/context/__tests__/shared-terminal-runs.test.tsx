/** @vitest-environment jsdom */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render } from '@testing-library/react'
import { TerminalsProvider, useTerminals, type TerminalRun } from '../TerminalsContext'

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), custom: vi.fn(), dismiss: vi.fn() } }))

/** The socket of a terminal, with the server's side in the test's hands. */
class Socket extends EventTarget {
  static CONNECTING = 0
  static OPEN = 1
  static all: Socket[] = []
  readyState = 1
  binaryType = ''
  sent: unknown[] = []
  onopen: (() => void) | null = null
  onmessage: ((event: { data: unknown }) => void) | null = null
  onclose: ((event: { reason?: string }) => void) | null = null
  constructor(readonly url: string) { super(); Socket.all.push(this) }
  send(data: unknown) { this.sent.push(data) }
  close() { this.readyState = 3 }
  writes(text: string) { this.onmessage?.({ data: new TextEncoder().encode(text).buffer }) }
  tells(frame: object) { this.onmessage?.({ data: JSON.stringify(frame) }) }
  drops(reason = '') { this.readyState = 3; this.onclose?.({ reason }) }
}
Object.assign(globalThis, { WebSocket: Socket })

const session = (id: string, more: object = {}) => ({ id, projectId: 'p1', name: 'My mission', shell: '/bin/zsh', cwd: '/work', cols: 80, rows: 24, createdAt: 1, ...more })
/** What the server answers to each POST, in order; the last answer stays. */
let answers: Array<() => object | Promise<object>> = []
const asked: Array<{ method: string; path: string; body: Record<string, unknown> | null }> = []
let here: object[] = []

beforeEach(() => {
  localStorage.clear()
  Socket.all = []
  asked.length = 0
  here = []
  answers = [() => ({ session: session('s1'), shared: true })]
  globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET', path = String(url).replace(/^.*\/terminals/, '')
    asked.push({ method, path, body: init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : null })
    if (method === 'GET') return { ok: true, json: async () => ({ sessions: here, limit: 10 }) }
    if (path.endsWith('/stop')) return { ok: path.startsWith('/s1/') }
    if (method !== 'POST') return { ok: true, json: async () => ({ ok: true }) }
    const body = await (answers.length > 1 ? answers.shift()! : answers[0]!)()
    return { ok: true, json: async () => body }
  }) as unknown as typeof fetch
})

async function app(projectId = 'p1') {
  const held: { current: ReturnType<typeof useTerminals> } = { current: null as never }
  const Hold = () => { held.current = useTerminals(); return null }
  const view = render(<TerminalsProvider activeProjectId={projectId}><Hold /></TerminalsProvider>)
  await act(async () => {})
  return { get it() { return held.current }, ...view }
}
const command = (text = 'echo hi') => ({ command: text, onOutput: vi.fn<(text: string) => void>(), onEnd: vi.fn<TerminalRun['onEnd']>(() => false), onUnanswered: vi.fn() })
const lastText = (run: ReturnType<typeof command>) => run.onOutput.mock.lastCall?.[0]
const post = () => asked.filter(({ method, path }) => method === 'POST' && path === '').at(-1)!.body!
/** All that the terminals have been given so far has been read. */
const read = () => act(async () => { await new Promise((done) => setTimeout(done, 20)) })

describe('commands of a shared terminal', () => {
  it('are told by name what each one writes and how it ends, and the terminal stays', async () => {
    const { it: terminals } = await app()
    const one = command('export A=1'), two = command('echo $A')
    let opened: { id: string; runId?: string } | null = null
    await act(async () => { opened = await terminals.create('p1', { conversationId: 'm1', shared: true, run: one }) })
    const first = post()
    expect(first).toMatchObject({ conversationId: 'm1', shared: true, run: 'export A=1', runId: expect.stringMatching(/^[\w-]{1,64}$/) })
    expect(opened).toMatchObject({ id: 's1', runId: first.runId })
    const socket = Socket.all[0]!
    socket.writes('~ % ')
    socket.tells({ type: 'command', id: first.runId, phase: 'taken' })
    socket.writes('export A=1\r\n')
    socket.tells({ type: 'command', id: first.runId, phase: 'start' })
    socket.tells({ type: 'command', id: first.runId, phase: 'end', exitCode: 0 })
    socket.writes('~ % ')
    await read()
    expect(one.onEnd).toHaveBeenCalledExactlyOnceWith(0, null)

    // The second one begins before its request is answered.
    let answer!: (body: object) => void
    answers = [() => new Promise<object>((resolve) => { answer = resolve })]
    let done: Promise<unknown> | null = null
    await act(async () => { done = terminals.create('p1', { conversationId: 'm1', shared: true, run: two }) })
    const second = post()
    socket.tells({ type: 'command', id: second.runId, phase: 'taken' })
    socket.writes('echo $A\r\n')
    socket.tells({ type: 'command', id: second.runId, phase: 'start' })
    socket.writes('1\r\n')
    socket.tells({ type: 'command', id: second.runId, phase: 'end', exitCode: 0 })
    await read()
    expect([lastText(two), two.onEnd.mock.calls]).toEqual(['1', [[0, null]]])
    await act(async () => { answer({ session: session('s1', { name: 'Renamed' }), shared: true }); await done })
    expect(Socket.all).toHaveLength(1)
    expect(lastText(one)).toBe('')
    expect(asked.some(({ method }) => method === 'DELETE')).toBe(false)
  })

  it('it is one terminal in the list, and a command does not take the panel from the one that is shown', async () => {
    const view = await app()
    await act(async () => { await view.it.create('p1', { conversationId: 'm1', shared: true, run: command() }) })
    expect(view.it.getState('p1')).toMatchObject({ activeId: 's1', sessions: [{ id: 's1', name: 'My mission' }] })
    answers = [() => ({ session: session('mine', { name: 'zsh' }) }), () => ({ session: session('s1', { name: 'Renamed' }), shared: true })]
    await act(async () => { await view.it.create('p1') })
    await act(async () => { await view.it.create('p1', { conversationId: 'm1', shared: true, run: command() }) })
    expect(view.it.getState('p1')).toMatchObject({ activeId: 'mine', sessions: [{ id: 's1', name: 'Renamed' }, { id: 'mine' }] })
    // Asked for by the person, it is the one that shows.
    await act(async () => { await view.it.create('p1', { conversationId: 'm1', shared: true }) })
    expect(post()).toMatchObject({ shared: true, conversationId: 'm1' })
    expect(post()).not.toHaveProperty('runId')
    expect(view.it.getState('p1').activeId).toBe('s1')
  })

  it('stops one by its name', async () => {
    const { it: terminals } = await app()
    await expect(terminals.stopRun('p1', 's1', 'r1')).resolves.toBe(true)
    expect(asked.at(-1)).toEqual({ method: 'POST', path: '/s1/stop', body: { runId: 'r1' } })
    await expect(terminals.stopRun('p1', 'gone', 'r1')).resolves.toBe(false)
    vi.mocked(globalThis.fetch).mockRejectedValueOnce(new Error('nobody'))
    await expect(terminals.stopRun('p1', 's1', 'r1')).resolves.toBe(false)
  })

  it('a shell that takes no commands says so, and nothing more is told of that one', async () => {
    const { it: terminals } = await app()
    const run = command()
    await act(async () => { await terminals.create('p1', { conversationId: 'm1', shared: true, run }) })
    const socket = Socket.all[0]!
    socket.tells({ type: 'command', id: post().runId, phase: 'unanswered' })
    await read()
    socket.tells({ type: 'command', id: post().runId, phase: 'end', exitCode: 0 })
    socket.tells({ type: 'exit', code: 0, early: false })
    await read()
    expect(run.onUnanswered).toHaveBeenCalledTimes(1)
    expect(run.onEnd).not.toHaveBeenCalled()
  })

  it('one that ends its shell is told so, and leaves the usual notice only where somebody looks', async () => {
    const view = await app()
    for (const seen of [false, true]) {
      const id = `s-${seen}`, run = command('exit 3')
      run.onEnd.mockReturnValue(seen)
      answers = [() => ({ session: session(id), shared: true })]
      await act(async () => { await view.it.create('p1', { conversationId: 'm1', shared: true, run }) })
      const socket = Socket.all.at(-1)!
      expect(view.it.isOpen(id)).toBe(true)
      socket.tells({ type: 'command', id: post().runId, phase: 'taken' })
      socket.writes('exit 3\r\n')
      socket.tells({ type: 'command', id: post().runId, phase: 'start' })
      socket.tells({ type: 'exit', code: 3, early: true })
      socket.drops('pty_exit_early')
      await read()
      expect(run.onEnd).toHaveBeenCalledExactlyOnceWith(3, id)
      expect(view.it.isOpen(id)).toBe(false)
      const buffer = view.it.getTerminalInstance(id)!.buffer.active
      const text = Array.from({ length: buffer.length }, (_, row) => buffer.getLine(row)!.translateToString(true)).join('\n')
      expect(text.includes('process exited')).toBe(seen)
    }
  })

  it('a shell that ends right after its command says so with its code', async () => {
    const view = await app()
    const run = command()
    await act(async () => { await view.it.create('p1', { conversationId: 'm1', shared: true, run }) })
    const socket = Socket.all[0]!
    socket.tells({ type: 'command', id: post().runId, phase: 'taken' })
    socket.tells({ type: 'command', id: post().runId, phase: 'end', exitCode: 0 })
    socket.tells({ type: 'exit', code: 4, early: false })
    await read()
    expect(run.onEnd).toHaveBeenCalledExactlyOnceWith(0, null)
    const buffer = view.it.getTerminalInstance('s1')!.buffer.active
    expect(Array.from({ length: buffer.length }, (_, row) => buffer.getLine(row)!.translateToString(true)).join('\n')).toMatch(/process exited.*4/)
  })

  it('closing the terminal ends what goes on in it, and so does leaving the project or the app', async () => {
    const view = await app()
    const runs = [command(), command(), command()]
    for (const [i, run] of runs.entries()) {
      answers = [() => ({ session: session(`s${i + 1}`), shared: true })]
      await act(async () => { await view.it.create('p1', { conversationId: `m${i}`, shared: true, run }) })
    }
    await act(async () => { await view.it.kill('p1', 's1') })
    expect(runs.map((run) => run.onEnd.mock.calls)).toEqual([[[null, null]], [], []])
    here = [session('s3')]
    view.rerender(<TerminalsProvider activeProjectId="p2"><i /></TerminalsProvider>)
    await act(async () => {})
    view.rerender(<TerminalsProvider activeProjectId="p1"><i /></TerminalsProvider>)
    await act(async () => {})
    // Another window closed it.
    expect(runs.map((run) => run.onEnd.mock.calls.length)).toEqual([1, 1, 0])
    view.unmount()
    expect(runs[2]!.onEnd).toHaveBeenCalledExactlyOnceWith(null, null)
  })

  it('a terminal this window had lost is read again, whole, when a command goes to it', async () => {
    const view = await app()
    await act(async () => { await view.it.create('p1', { conversationId: 'm1', shared: true }) })
    Socket.all[0]!.writes('before\r\n~ % ')
    Socket.all[0]!.drops()
    await read()
    const lost = view.it.getContainer('s1')
    expect(view.it.isOpen('s1')).toBe(false)
    const run = command()
    await act(async () => { await view.it.create('p1', { conversationId: 'm1', shared: true, run }) })
    expect(Socket.all).toHaveLength(2)
    expect(view.it.getContainer('s1')).not.toBe(lost)
    const socket = Socket.all[1]!
    socket.writes('before\r\n~ % ')
    socket.tells({ type: 'command', id: post().runId, phase: 'taken' })
    socket.writes('echo hi\r\n')
    socket.tells({ type: 'command', id: post().runId, phase: 'start' })
    socket.writes('hi\r\n')
    socket.tells({ type: 'command', id: post().runId, phase: 'end', exitCode: 0 })
    await read()
    expect(lastText(run)).toBe('hi')
    expect(view.it.isOpen('s1')).toBe(true)
  })

  it('where it cannot be shared, the command has a terminal of its own: all of it is its output, and it ends with it', async () => {
    answers = [() => ({ session: session('own', { name: 'echo hi' }), shared: false })]
    const view = await app()
    const run = command()
    let opened: { id: string; runId?: string } | null = null
    await act(async () => { opened = await view.it.create('p1', { conversationId: 'm1', shared: true, run }) })
    expect(opened).not.toHaveProperty('runId')
    const socket = Socket.all[0]!
    socket.writes('hi\r\nthere\r\n')
    await read()
    expect(lastText(run)).toBe('hi\nthere')
    socket.tells({ type: 'exit', code: 7, early: true })
    await read()
    expect(run.onEnd).toHaveBeenCalledExactlyOnceWith(7, 'own')
  })
})
