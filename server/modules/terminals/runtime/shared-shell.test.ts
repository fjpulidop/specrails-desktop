import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SharedShell, type CommandFrame } from './shared-shell'
import type { OscMarkEvent } from './terminal-osc-parser'

/** A shell that does only what the test says. */
function shell() {
  const log: string[] = []
  const told: CommandFrame[] = []
  let variables = 'A=1\0PWD=/place\0'
  /** The shell has moved the command: it is its own. */
  let moved = false
  const it = new SharedShell({ conversationId: 'm', kind: 'zsh', place: '/place', given: [] }, {
    keys: (text) => { log.push(`keys ${JSON.stringify(text)}`) },
    leave: (command) => { moved = false; log.push(`left ${command}`) },
    takeBack: () => { if (!moved) log.push('took back'); return !moved },
    variables: () => variables, written: () => 99, tell: (frame) => { told.push(frame) }, force: () => { log.push('force') },
  })
  const mark = (kind: OscMarkEvent['kind'], more: Partial<OscMarkEvent> = {}) => {
    const frame = it.mark({ kind, end: 0, ...more }, 5)
    if (frame) told.push(frame)
    it.output('$ ')
  }
  return {
    it, log, told, mark, prompt: (take = 'run') => mark('prompt-start', { take }), has: (text: string) => { variables = text }, said: () => told.map((f) => f.phase),
    takes: (say = true) => { moved = true; if (say) mark('taken') },
  }
}
const TAKE = 'keys "\\u0018\\u001d"'
const CTRL_C = 'keys "\\u0003"'

describe('SharedShell', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('asks once the prompt is drawn, and never while something is still being written', () => {
    const s = shell()
    s.it.run('1', 'ls')
    s.prompt()
    vi.advanceTimersByTime(50)
    s.it.output('$ ')
    vi.advanceTimersByTime(50)
    expect(s.log).toEqual([])
    vi.advanceTimersByTime(20)
    expect(s.log).toEqual(['left ls', TAKE])
    s.takes(); s.mark('pre-exec')
    expect(s.it.free).toBe(false)
    s.mark('post-exec', { exitCode: 2 })
    expect(s.said()).toEqual(['taken', 'start', 'end'])
    expect(s.told.at(-1)).toEqual({ type: 'command', id: '1', phase: 'end', exitCode: 2 })
    expect(s.it.last).toMatchObject({ text: 'ls', phase: 'ended', exitCode: 2 })
    expect(s.it.free).toBe(true)
  })

  it('does not wait for ever for a prompt that never stops being drawn', () => {
    const s = shell()
    s.prompt()
    s.it.run('1', 'ls')
    for (let i = 0; i < 30; i++) { vi.advanceTimersByTime(40); s.it.output('$ ') }
    expect(s.log).toEqual(['left ls', TAKE])
  })

  it('types the command itself where the shell cannot', () => {
    const typed = shell()
    typed.prompt('type')
    typed.it.run('1', 'ls')
    vi.advanceTimersByTime(60)
    typed.takes()
    expect(typed.log.slice(1)).toEqual([TAKE, 'keys "\\u0015ls\\r"'])
  })

  it('a shell that gives no marks is given up soon, and one that never gets to its prompt, later; both only once', () => {
    const quiet = shell()
    quiet.it.run('1', 'ls')
    quiet.it.output('$ ')
    vi.advanceTimersByTime(4000)
    expect(quiet.said()).toEqual(['unanswered'])
    expect(quiet.log).toEqual([])
    expect([quiet.it.deaf, quiet.it.unmarked, quiet.it.free]).toEqual([true, true, false])

    const slow = shell()
    slow.it.run('1', 'ls')
    vi.advanceTimersByTime(19_000)
    expect(slow.said()).toEqual([])
    vi.advanceTimersByTime(30_000)
    expect(slow.said()).toEqual(['unanswered'])
  })

  it('what the console of Windows writes before the shell has begun says nothing of it, however long it takes', () => {
    const console = ['\x1b[?9001h\x1b[?1004h', '\x1b[?25l\x1b[2J\x1b[m\x1b[H\r\n\x1b]0;C:\\Windows\\System32\\Windows', 'PowerShell\\v1.0\\powershell.exe\x07\x1b[?25h']
    const busy = shell()
    busy.it.run('1', 'ls')
    for (const text of console) busy.it.output(text)
    vi.advanceTimersByTime(15_000)
    expect(busy.said()).toEqual([])
    busy.prompt()
    vi.advanceTimersByTime(60)
    busy.takes()
    expect(busy.said()).toEqual(['taken'])

    const without = shell()
    without.it.run('1', 'ls')
    for (const text of [...console, 'PS C:\\> ', '\x1b[?25h']) without.it.output(text)
    vi.advanceTimersByTime(4000)
    expect(without.said()).toEqual(['unanswered'])
  })

  it('one that says that it takes none is not asked; whether another like it is worth trying depends on why it took none', () => {
    const no = shell()
    no.it.run('1', 'ls')
    no.prompt('no')
    vi.advanceTimersByTime(60)
    expect([no.said(), no.log, no.it.hopeless]).toEqual([['unanswered'], [], true])

    const never = (s: ReturnType<typeof shell>, id: string) => {
      s.it.run(id, 'ls')
      for (let i = 0; i < 3; i++) { s.prompt(); vi.advanceTimersByTime(1060) }
      return [s.said().at(-1), s.it.hopeless]
    }
    expect(never(shell(), '1')).toEqual(['unanswered', true])
    // The person was writing in it, or it has taken others: only this time.
    const theirs = shell()
    theirs.prompt()
    theirs.it.input('\x12')
    expect(never(theirs, '1')).toEqual(['unanswered', false])
    const once = shell()
    once.prompt()
    once.it.run('1', 'ls')
    vi.advanceTimersByTime(60)
    once.takes(); once.mark('pre-exec'); once.mark('post-exec', { exitCode: 0 })
    expect(never(once, '2')).toEqual(['unanswered', false])
  })

  it('asks again on a new prompt when the key is not answered, and then takes the command back: it never runs twice', () => {
    const s = shell()
    s.prompt()
    s.it.run('1', 'ls')
    vi.advanceTimersByTime(1060)
    expect(s.log).toEqual(['left ls', TAKE, 'took back', CTRL_C])
    s.prompt()
    vi.advanceTimersByTime(60)
    // Another prompt instead of an answer counts too: a shell that draws one at every key is not asked for ever.
    s.prompt()
    vi.advanceTimersByTime(1060)
    expect(s.log.slice(4)).toEqual(['left ls', TAKE, 'took back', 'left ls', TAKE, 'took back', CTRL_C])
    expect(s.said()).toEqual(['unanswered'])
    expect(s.it.deaf).toBe(true)
    s.takes(); s.mark('pre-exec'); s.mark('post-exec', { exitCode: 0 })
    vi.advanceTimersByTime(60_000)
    expect(s.said()).toEqual(['unanswered'])
  })

  it('one that the shell has already is not taken back, however slow it is to say so', () => {
    const s = shell()
    s.prompt()
    s.it.run('1', 'ls')
    vi.advanceTimersByTime(60)
    s.takes(false)
    vi.advanceTimersByTime(60_000)
    expect(s.log).toEqual(['left ls', TAKE])
    s.takes(); s.mark('pre-exec'); s.mark('post-exec', { exitCode: 0 })
    expect(s.said()).toEqual(['taken', 'start', 'end'])
  })

  it('stops: before it has begun, with Ctrl-C, again when it was only starting, and by force', () => {
    const s = shell()
    s.it.run('1', 'ls')
    expect(s.it.stop('other')).toBe(false)
    expect(s.it.stop('1')).toBe(true)
    expect(s.told).toEqual([{ type: 'command', id: '1', phase: 'end', exitCode: null }])
    s.prompt()
    vi.advanceTimersByTime(5000)
    expect(s.log).toEqual([])

    s.it.run('2', 'serve')
    vi.advanceTimersByTime(60)
    s.takes(); s.mark('pre-exec')
    s.it.stop('2')
    expect(s.log.slice(2)).toEqual(['keys "\\u0003"'])
    vi.advanceTimersByTime(500)
    expect(s.log.slice(3)).toEqual(['keys "\\u0003"'])
    vi.advanceTimersByTime(5000)
    s.it.stop('2')
    expect(s.log.slice(4)).toEqual(['force'])
    s.mark('post-exec', { exitCode: 137 })
    expect(s.it.stop('2')).toBe(false)
  })

  it('one that is stopped before the shell has it never runs, and one that it has is not typed', () => {
    const free = shell()
    free.prompt()
    free.it.run('1', 'rm x')
    vi.advanceTimersByTime(60)
    free.it.stop('1')
    expect([free.log, free.said()]).toEqual([['left rm x', TAKE, 'took back'], ['end']])
    vi.advanceTimersByTime(60_000)
    expect(free.log).toHaveLength(3)

    const s = shell()
    s.prompt('type')
    s.it.run('1', 'rm x')
    vi.advanceTimersByTime(60)
    s.takes(false)
    s.it.stop('1')
    s.takes()
    expect([s.log, s.said()]).toEqual([['left rm x', TAKE, CTRL_C], ['end']])
  })

  it('leaves the half line of a shell that cannot set it aside, and any that wants more; what a terminal answers is not typed by anybody', () => {
    const s = shell()
    s.prompt('type')
    s.it.input('\x1b[I')
    expect(s.it.kept).toBe(false)
    s.it.input('git sta')
    expect(s.it.kept).toBe(true)
    s.it.run('1', 'ls')
    vi.advanceTimersByTime(60)
    // Once more, when that one is not heard.
    vi.advanceTimersByTime(1500)
    expect(s.log).toEqual([CTRL_C, CTRL_C])
    s.prompt('type')
    vi.advanceTimersByTime(60)
    expect(s.log.slice(2)).toEqual(['left ls', TAKE])

    // Typed while the prompt was being drawn: only the shell can tell.
    const other = shell()
    other.it.input('for i in 1 2; do\r')
    other.prompt()
    other.mark('more')
    other.it.run('1', 'ls')
    vi.advanceTimersByTime(60)
    expect(other.log).toEqual([CTRL_C])
    other.prompt()
    vi.advanceTimersByTime(60)
    expect(other.log.slice(1)).toEqual(['left ls', TAKE])
  })

  it('hands over the folder and the variables, and only what is of use in another place', () => {
    const s = shell()
    s.prompt()
    expect(s.it.left('/place')).toEqual({ folder: '/place', variables: [] })
    s.has('A=2\0B=/place/bin\0PWD=/place/src\0')
    s.mark('post-exec', { exitCode: 0 })
    s.has('half writ')
    expect(s.it.left('/place')).toEqual({ folder: '/place/src', variables: [['A', '2'], ['B', '/place/bin']] })
    expect(s.it.left('/checkout')).toEqual({ folder: '/checkout', variables: [['A', '2']] })
  })
})
