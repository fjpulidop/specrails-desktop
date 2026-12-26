/** @vitest-environment jsdom */
import { describe, expect, it, vi } from 'vitest'
import { Terminal } from '@xterm/xterm'
import { FollowedRun, whenRead } from '../followed-run'

/** A real terminal, which nobody looks at, that others have used before. */
function shared(options: { rows?: number; scrollback?: number; before?: string } = {}) {
  const term = new Terminal({ cols: 20, rows: options.rows ?? 5, scrollback: options.scrollback ?? 100, allowProposedApi: true })
  const run = { command: 'x', onOutput: vi.fn<(text: string) => void>(), onEnd: vi.fn(() => false), onUnanswered: vi.fn() }
  const followed = new FollowedRun(run)
  const write = (text: string) => new Promise<void>((done) => { term.write(text, done) })
  const tell = (phase: 'taken' | 'start' | 'end' | 'unanswered', code: number | null = null) => new Promise<void>((done) => { whenRead(term, () => { followed.told(term, phase, code); done() }) })
  const begin = async (command: string) => {
    await write(options.before ?? 'old output\r\n~\r\n> ')
    await tell('taken')
    await write(`${command}\r\n`)
    await tell('start')
  }
  return { term, run, followed, write, tell, begin, text: () => run.onOutput.mock.lastCall?.[0] }
}

describe('FollowedRun', () => {
  it('reads what the command writes, and nothing of what is around it', async () => {
    const it = shared()
    await it.begin('npm test')
    expect(it.text() ?? '').toBe('')
    await it.write('\x1b[32mpassing\x1b[0m\r\n\r\n')
    await vi.waitFor(() => expect(it.text()).toBe('passing'))
    await it.write('2 tests                  ')
    await it.tell('end', 1)
    await it.write('\r\n~\r\n> next')
    expect(it.text()).toBe('passing\n\n2 tests')
    expect(it.run.onEnd).toHaveBeenCalledExactlyOnceWith(1, null)
  })

  it('joins the rows that only wrapped, also after the terminal has changed its width', async () => {
    const it = shared()
    await it.begin(`echo ${'word '.repeat(8)}`)
    await it.write('a line that is longer than the terminal is\r\nshort\r\n')
    it.term.resize(9, 5)
    await it.write('more')
    await it.tell('end', 0)
    expect(it.text()).toBe('a line that is longer than the terminal is\nshort\nmore')
  })

  it('keeps on when its first rows are forgotten', async () => {
    const it = shared({ scrollback: 10 })
    await it.begin('seq')
    await it.write(Array.from({ length: 40 }, (_, i) => `n${i}`).join('\r\n'))
    await it.tell('end', 0)
    expect(it.text()).toBe(Array.from({ length: 15 }, (_, i) => `n${i + 25}`).join('\n'))
  })

  it.each([
    ['a clear', '\x1b[H\x1b[2J'],
    ['a clear that forgets the rest', '\x1b[3J\x1b[H\x1b[2J'],
    ['a jump to the top and a clear from there', '\r\n\r\n\r\n\x1b[1;1H\x1b[0J'],
    ['a reset', '\x1bc'],
  ])('after %s, begins again at the top', async (_name, clear) => {
    const it = shared({ before: 'old\r\n'.repeat(12) + '> ' })
    await it.begin('watch')
    await it.write(`first\r\n${clear}${Array.from({ length: 9 }, (_, i) => `n${i}`).join('\r\n')}`)
    await it.tell('end', 0)
    expect(it.text()).toBe(Array.from({ length: 9 }, (_, i) => `n${i}`).join('\n'))
  })

  it('what it erases of its own is not a new beginning', async () => {
    const it = shared()
    await it.begin('install')
    await it.write('kept\r\n10%\r\n20%\x1b[2K\x1b[1A\x1b[2K\r\x1b[J100%\r\n')
    await it.tell('end', 0)
    expect(it.text()).toBe('kept\n100%')
  })

  it('shows the screen of a program that takes it all, and its own rows again when that one leaves', async () => {
    const it = shared()
    await it.begin('less')
    await it.write('one\r\n\x1b[?1049h\x1b[H\x1b[2Jpage 1\r\n:')
    await vi.waitFor(() => expect(it.text()).toBe('page 1\n:'))
    await it.write('\x1b[?1049l')
    await it.tell('end', 0)
    expect(it.text()).toBe('one')
  })

  it('one that never starts leaves what the shell says of it, not the command', async () => {
    const it = shared()
    await it.write('~\r\n> ')
    await it.tell('taken')
    await it.write(`echo ) ${'long '.repeat(6)}\r\nparse error\r\n`)
    await it.tell('end', 1)
    expect(it.run.onOutput.mock.calls).toEqual([['parse error']])
  })

  it('one that never got to its terminal says nothing', async () => {
    const stopped = shared()
    await stopped.write('old output')
    await stopped.tell('end', null)
    expect(stopped.run.onOutput).not.toHaveBeenCalled()
    expect(stopped.run.onEnd).toHaveBeenCalledWith(null, null)
    const deaf = shared()
    await deaf.tell('unanswered')
    expect(deaf.run.onUnanswered).toHaveBeenCalledTimes(1)
    expect(deaf.followed.end(null, true)).toBe(false)
    expect(deaf.run.onEnd).not.toHaveBeenCalled()
  })

  it('a terminal of its own is all its output', async () => {
    const it = shared()
    it.followed.sessionId = 's1'
    it.followed.follow(it.term)
    await it.write('all\r\nof it')
    it.run.onEnd.mockReturnValue(true)
    expect(it.followed.end(3, true)).toBe(true)
    expect(it.text()).toBe('all\nof it')
    expect(it.run.onEnd).toHaveBeenCalledWith(3, 's1')
  })
})
