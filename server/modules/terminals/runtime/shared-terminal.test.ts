/** The terminal the commands of a mission share, with the real shells of this machine. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import type { WebSocket } from 'ws'
import { TerminalManager, TERMINAL_MAX_PER_PROJECT } from './terminal-manager'

const SHELLS = ['/bin/zsh', '/bin/bash', '/usr/bin/bash'].filter((shell, i, all) => fs.existsSync(shell) && all.findIndex((other) => path.basename(other) === path.basename(shell) && fs.existsSync(other)) === i)
/** The PowerShell that somebody installed, and the one that Windows brings. */
const POWERSHELLS = process.platform !== 'win32' ? [] : [
  ...process.env.PATH!.split(path.delimiter).map((dir) => path.join(dir, 'pwsh.exe')).filter((shell) => fs.existsSync(shell)).slice(0, 1),
  path.join(process.env.SystemRoot!, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
]
const FISHES = ['/usr/bin/fish', '/usr/local/bin/fish', '/opt/homebrew/bin/fish'].filter((shell) => fs.existsSync(shell)).slice(0, 1)
const ON = { shellIntegrationEnabled: true }

/** A window that looks at a terminal: what it is sent, in order. */
class Viewer {
  readyState = 1
  seen: Array<string | Record<string, unknown>> = []
  constructor(private readonly answer: (keys: string) => void = () => {}) {}
  send(data: Buffer | string, opts?: { binary?: boolean }): void {
    this.seen.push(opts?.binary ? data.toString() : JSON.parse(String(data)) as Record<string, unknown>)
    // What a terminal answers on its own when it is asked what it is, and where its cursor is.
    if (opts?.binary && data.includes('\x1b[0c')) this.answer('\x1b[?1;2c')
    if (opts?.binary && data.includes('\x1b[6n')) this.answer('\x1b[1;1R')
  }
  close(): void { this.readyState = 3 }
  frame(id: string, phase: string): number { return this.seen.findIndex((it) => typeof it === 'object' && it.type === 'command' && it.id === id && it.phase === phase) }
  text(from = 0, to = this.seen.length): string { return this.seen.slice(from, to).filter((it) => typeof it === 'string').join('') }
  /** What a command wrote, without colors or marks; the text of a line it was not understood in too. */
  output(id: string): string {
    const start = this.frame(id, 'start')
    // eslint-disable-next-line no-control-regex
    return this.text(start < 0 ? this.frame(id, 'taken') : start, this.frame(id, 'end')).replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[\d;?]*[a-zA-Z]|\x1b\(B|\r/g, '').trimEnd()
  }
  code(id: string): unknown { return (this.seen[this.frame(id, 'end')] as Record<string, unknown> | undefined)?.exitCode }
}

const until = async (what: string, ready: () => boolean, ms = 8000): Promise<void> => {
  const end = Date.now() + ms
  while (!ready()) {
    if (Date.now() > end) throw new Error(`still waiting: ${what}`)
    await new Promise((r) => setTimeout(r, 10))
  }
}

describe.each([...SHELLS, ...FISHES, ...POWERSHELLS])('the commands of a mission share a terminal: %s', (shell) => {
  const KEPT = ['HOME', 'ZDOTDIR', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'SHELL', 'PATH', 'SPECRAILS_REGISTRY_HOME', 'BASH_SILENCE_DEPRECATION_WARNING', 'HISTFILE']
  /** It takes its time to begin. */
  const patience = POWERSHELLS.includes(shell) ? 40_000 : 8000
  const before = Object.fromEntries(KEPT.map((name) => [name, process.env[name]]))
  let home: string, place: string, manager: TerminalManager, viewers: Map<string, Viewer>, runs: number

  beforeEach(() => {
    home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sr-shared-')))
    place = path.join(home, 'project')
    fs.mkdirSync(path.join(place, 'src'), { recursive: true })
    fs.writeFileSync(path.join(home, '.zshrc'), "PROMPT=$'\\n%~\\n> '\nunset HISTFILE\nexport FROM_PROFILE=yes\n")
    fs.writeFileSync(path.join(home, '.bash_profile'), "PS1='\\n\\w\\n> '\nunset HISTFILE\nexport FROM_PROFILE=yes\n")
    Object.assign(process.env, { HOME: home, SHELL: shell, SPECRAILS_REGISTRY_HOME: home, BASH_SILENCE_DEPRECATION_WARNING: '1' })
    for (const name of ['ZDOTDIR', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME']) delete process.env[name]
    // Windows has no SHELL: the installed one goes first there.
    if (path.basename(shell) === 'powershell.exe') process.env.PATH = process.env.PATH!.split(path.delimiter).filter((dir) => !fs.existsSync(path.join(dir, 'pwsh.exe'))).join(path.delimiter)
    manager = new TerminalManager()
    viewers = new Map()
    runs = 0
  })
  afterEach(async () => {
    manager.killAllForProject('p')
    for (const name of KEPT) if (before[name] === undefined) delete process.env[name]; else process.env[name] = before[name]
    // Windows removes no folder while a shell is in it: they have really ended.
    await until('its folder is let go', () => { try { fs.rmSync(home, { recursive: true, force: true }); return true } catch { return false } })
  })

  const start = (command: string, at = place) => {
    const id = `run-${++runs}`
    const session = manager.shared('p', { conversationId: 'm', cwd: at, cols: 100, projectSlug: 'p', settings: ON, run: { id, command } })!
    let viewer = viewers.get(session.id)
    if (!viewer) {
      viewer = new Viewer((keys) => { manager.write(session.id, keys) })
      viewers.set(session.id, viewer)
      manager.attach(session.id, viewer as unknown as WebSocket)
    }
    return { id, viewer, terminal: session.id }
  }
  const run = async (command: string, at = place) => {
    const started = start(command, at)
    await until(command, () => started.viewer.frame(started.id, 'end') >= 0, patience)
    return { ...started, output: started.viewer.output(started.id), code: started.viewer.code(started.id) }
  }
  const started = async (command: string) => {
    const it = start(command)
    await until(command, () => it.viewer.frame(it.id, 'start') >= 0, patience)
    return it
  }

  if (POWERSHELLS.includes(shell)) {
    it('what one leaves is there for the next, and each one ends with its own output and code', async () => {
      const first = await run("$env:GREETING = 'good morning'")
      expect(first.code).toBe(0)
      const next = await run('"<$env:GREETING>"')
      expect(next).toMatchObject({ terminal: first.terminal, code: 0 })
      expect(next.output).toContain('<good morning>')
      await run('Set-Location src')
      await run('$only = 1; function hello { "hello $only" }')
      const there = await run('hello; (Get-Location).Path')
      expect(there.output).toContain('hello 1')
      expect(there.output).toContain(path.join('project', 'src'))
      expect((await run('Get-Item nowhere')).code).toBe(1)
      expect((await run('node -e "process.exit(7)"')).code).toBe(7)
      const long = await run('1..300 | ForEach-Object { "line $_" }')
      expect(long).toMatchObject({ terminal: first.terminal, code: 0 })
      expect(long.output).toContain('line 300')
    }, 120_000)

    it('a second one starts where the first is; Stop is Ctrl-C, and the terminal and what it knows stay', async () => {
      await run("$env:PORT = '4100'; $stays = 'yes'; Set-Location src")
      const server = await started('while ($true) { Start-Sleep -Milliseconds 100 }')
      const second = await run('"[$env:PORT] $((Get-Location).Path)"')
      expect(second.terminal).not.toBe(server.terminal)
      expect(second.output).toContain('[4100]')
      expect(second.output).toContain(path.join('project', 'src'))
      expect(manager.stopCommand('p', second.terminal, second.id)).toBe(false)
      expect(manager.stopCommand('p', server.terminal, server.id)).toBe(true)
      await until('stopped', () => server.viewer.frame(server.id, 'end') >= 0, patience)
      manager.kill('p', second.terminal)
      const after = await run('"[$stays]"')
      expect(after.terminal).toBe(server.terminal)
      expect(after.output).toContain('[yes]')
    }, 120_000)

    it('what the person has half written stays at hand, and a line it wants more of is left', async () => {
      const { terminal } = await run('"ready"')
      manager.write(terminal, 'echo half wri')
      await new Promise((r) => setTimeout(r, 500))
      const mine = await run('"mine"')
      expect(mine).toMatchObject({ terminal, code: 0 })
      expect(mine.output).toContain('mine')
      const kept = '"half: $(@([Microsoft.PowerShell.PSConsoleReadLine]::GetHistoryItems() | ForEach-Object { $_.CommandLine }) -contains \'echo half wri\')"'
      expect((await run(kept)).output).toContain('half: True')
      manager.write(terminal, 'if ($true) {\r')
      await new Promise((r) => setTimeout(r, 500))
      expect(await run('"mine too"')).toMatchObject({ terminal, code: 0 })
    }, 120_000)
    return
  }

  if (FISHES.includes(shell)) {
    it('what one leaves is there for the next, and each one ends with its own output and code', async () => {
      const first = await run('set -gx GREETING "good morning"; cd src; set -g only 1; function hello; echo "hello $only"; end')
      expect(first).toMatchObject({ output: '', code: 0 })
      expect(await run('echo "<$GREETING>"; hello; pwd')).toMatchObject({ output: `<good morning>\nhello 1\n${place}/src`, code: 0, terminal: first.terminal })
      expect((await run('sh -c "exit 7"')).code).toBe(7)
      expect((await run('for i in (seq 300); echo "line $i"; end')).output.split('\n')).toHaveLength(300)
      const wrong = await run('echo )')
      expect(wrong.viewer.frame(wrong.id, 'start')).toBe(-1)
      expect(wrong.output).toContain("fish: Unexpected ')'")
      expect(wrong.code).toBe(127)
      expect(await run('echo after')).toMatchObject({ output: 'after', code: 0, terminal: first.terminal })
    }, 30_000)

    it('a second one starts where the first is; Stop is Ctrl-C, and the terminal and what it knows stay', async () => {
      await run('set -gx PORT 4100; set -g stays yes; cd src')
      const server = await started('while true; sleep 0.1; end')
      const second = await run('echo "[$PORT]"; pwd')
      expect(second.terminal).not.toBe(server.terminal)
      expect(second.output).toBe(`[4100]\n${place}/src`)
      expect(manager.stopCommand('p', server.terminal, server.id)).toBe(true)
      await until('stopped', () => server.viewer.frame(server.id, 'end') >= 0)
      manager.kill('p', second.terminal)
      expect(await run('echo "[$stays]"')).toMatchObject({ output: '[yes]', terminal: server.terminal })
    }, 30_000)

    it('one that is not whole waits for the person or for Stop, and what the person has half written does not get in the way', async () => {
      const half = start('for i in 1 2; echo "n$i"')
      await until('more', () => half.viewer.frame(half.id, 'taken') >= 0)
      await new Promise((r) => setTimeout(r, 300))
      expect(half.viewer.frame(half.id, 'end')).toBe(-1)
      expect(manager.stopCommand('p', half.terminal, half.id)).toBe(true)
      await until('stopped', () => half.viewer.frame(half.id, 'end') >= 0)
      for (const line of ['echo half wri', '\x03echo other', 'if true\r']) {
        manager.write(half.terminal, line)
        await new Promise((r) => setTimeout(r, 300))
        expect(await run('echo mine')).toMatchObject({ output: 'mine', code: 0, terminal: half.terminal })
      }
    }, 30_000)
    return
  }

  it('what one leaves is there for the next', async () => {
    const first = await run('export GREETING="good morning"')
    expect(first).toMatchObject({ output: '', code: 0 })
    expect(await run('echo "$GREETING, $FROM_PROFILE"')).toMatchObject({ output: 'good morning, yes', code: 0, terminal: first.terminal })
    await run('cd src')
    await run('only_here=1; hello() { echo "hello $only_here"; }')
    expect(await run('hello && pwd')).toMatchObject({ output: `hello 1\n${place}/src`, terminal: first.terminal })
  })

  it('each one ends with its own output and its own code', async () => {
    expect(await run('printf "no line break"')).toMatchObject({ output: 'no line break', code: 0 })
    expect(await run('echo "code $?"; exit_with() { return 7; }; exit_with')).toMatchObject({ output: 'code 0', code: 7 })
    expect(await run('echo "code $?"')).toMatchObject({ output: 'code 7', code: 0 })
    const long = await run('i=0; while [ $i -lt 300 ]; do echo "line $i"; i=$((i+1)); done')
    expect(long.output.split('\n')).toHaveLength(300)
    expect(long.output.endsWith('line 299')).toBe(true)
  })

  it('one that the shell does not understand ends too, with what it says', async () => {
    const wrong = await run('echo )')
    expect(wrong.viewer.frame(wrong.id, 'start')).toBe(-1)
    expect(wrong.output).toContain('error near')
    expect(wrong.code).not.toBe(0)
    expect(await run('echo after')).toMatchObject({ output: 'after', terminal: wrong.terminal })
  })

  it('runs as it is written, and the person goes on typing in their own way', async () => {
    expect(await run('echo "a!:b" $((1+1)) # a note')).toMatchObject({ output: 'a!:b 2' })
    expect(await run('echo "tab:\tend" \'quote\' \\"')).toMatchObject({ code: 0 })
    const { terminal, viewer } = await run(`echo ${'word '.repeat(380)}`)
    expect(viewer.output('run-3').split('word')).toHaveLength(381)
    const from = viewer.seen.length
    manager.write(terminal, 'echo "a!:b"\r')
    await until('history', () => /modifier|event not found/.test(viewer.text(from)))
  })

  it('asked for one after another, each waits for the one before; one that goes on is not waited for', async () => {
    const press = async (command: string) => {
      const id = `run-${++runs}`
      const meta = await manager.sharedInTurn('p', { conversationId: 'm', cwd: place, projectSlug: 'p', settings: ON, run: { id, command } })
      return { id, command, terminal: meta!.id }
    }
    const pressed = await Promise.all(['export A=1', 'sleep 0.3; export A=${A}2', 'cd src', 'echo "$A $PWD"', 'sleep 60', 'echo "again $A $PWD"'].map(press))
    const [first, last] = [pressed[0]!, pressed[5]!]
    expect(pressed.slice(0, 5).every((it) => it.terminal === first.terminal)).toBe(true)
    expect(last.terminal).not.toBe(first.terminal)
    // Who comes late is told of them all, each with its own output.
    const [one, other] = [new Viewer(), new Viewer()]
    manager.attach(first.terminal, one as unknown as WebSocket)
    manager.attach(last.terminal, other as unknown as WebSocket)
    await until('the last one', () => other.frame(last.id, 'end') >= 0)
    expect([one.output(pressed[3]!.id), one.code(first.id), one.frame(pressed[4]!.id, 'end')]).toEqual([`12 ${place}/src`, 0, -1])
    expect(other.output(last.id)).toBe(`again 12 ${place}/src`)
  }, 15_000)

  it('opening it waits for no command: it is the one that goes on', async () => {
    const slow = await started('sleep 30')
    const pressed = Date.now()
    const shown = await manager.sharedInTurn('p', { conversationId: 'm', cwd: place, projectSlug: 'p', settings: ON })
    expect(shown!.id).toBe(slow.terminal)
    expect(Date.now() - pressed).toBeLessThan(500)
  })

  it('one that is not whole waits for the person, who can finish it or stop it', async () => {
    const half = start('for i in 1 2; do echo "n$i"')
    await until('more', () => half.viewer.frame(half.id, 'taken') >= 0)
    await new Promise((r) => setTimeout(r, 300))
    expect(half.viewer.frame(half.id, 'end')).toBe(-1)
    manager.write(half.terminal, 'done\r')
    await until('done', () => half.viewer.frame(half.id, 'end') >= 0)
    expect(half.viewer.output(half.id)).toBe('n1\nn2')
    const other = start('for i in 1 2; do echo "n$i"')
    await until('more', () => other.viewer.frame(other.id, 'taken') >= 0)
    await new Promise((r) => setTimeout(r, 300))
    expect(manager.stopCommand('p', other.terminal, other.id)).toBe(true)
    await until('stopped', () => other.viewer.frame(other.id, 'end') >= 0)
    expect(await run('echo after')).toMatchObject({ output: 'after', terminal: other.terminal })
  })

  it('a second one does not wait for one that goes on: it starts where that one is', async () => {
    await run('export PORT=4100; unset FROM_PROFILE; cd src')
    const server = await started('while true; do sleep 0.1; done')
    const second = await run('echo "$PORT [$FROM_PROFILE]"; pwd')
    expect(second.terminal).not.toBe(server.terminal)
    expect(second.output).toBe(`4100 []\n${place}/src`)
    await run('export PORT=4200')
    expect(await run('echo $PORT')).toMatchObject({ output: '4200', terminal: second.terminal })
    // Busy too: the third knows what the first two did.
    await started('sleep 30')
    expect((await run('echo "$PORT [$FROM_PROFILE]"')).output).toBe('4200 []')
    expect(manager.listForProject('p').map((s) => s.busy)).toEqual([true, true, false])
  })

  it('goes with the mission to the folder it works in now, without the paths of the old one', async () => {
    await run(`export MODE=test TOOLS="$PWD/tools:/usr/bin"`)
    const checkout = path.join(home, 'checkout')
    fs.mkdirSync(checkout)
    const there = await run('echo "$MODE [$TOOLS]"; pwd', checkout)
    expect(there.output).toBe(`test []\n${checkout}`)
  })

  it('what the person has half written does not get in the way', async () => {
    const { terminal, viewer } = await run('echo ready')
    manager.write(terminal, 'echo half wri')
    await until('typed', () => viewer.text(viewer.frame('run-1', 'end')).includes('wri'))
    expect(await run('echo mine')).toMatchObject({ output: 'mine', code: 0, terminal })
    // zsh gives it back; bash leaves it on the screen.
    if (shell.endsWith('zsh')) {
      manager.write(terminal, 'tten\r')
      await until('their own line', () => viewer.text(viewer.frame('run-2', 'end')).includes('\x07half written\r\n'))
    }
  })

  it('a line the shell wants more of is left', async () => {
    const { terminal, viewer } = await run('echo ready')
    const from = viewer.seen.length
    manager.write(terminal, 'for i in 1 2; do\r')
    await until('more', () => /\r\n.*> /s.test(viewer.text(from).split('do')[1] ?? ''))
    expect(await run('echo mine')).toMatchObject({ output: 'mine', code: 0, terminal })
    // Typed ahead, while another command goes on.
    const slow = await started('sleep 0.4')
    manager.write(terminal, 'for i in 1 2; do\r')
    await until('the slow one', () => viewer.frame(slow.id, 'end') >= 0)
    expect(await run('echo mine too')).toMatchObject({ output: 'mine too', code: 0, terminal })
  })

  it('a command that leaves no PATH does not take the rest with it', async () => {
    const { terminal } = await run('export PATH=/nowhere KEPT=1')
    expect(await run('echo "$PATH $KEPT"')).toMatchObject({ output: '/nowhere 1', terminal })
    await started('while true; do :; done')
    expect((await run('echo "$PATH $KEPT $FROM_PROFILE"')).output).toBe('/nowhere 1 yes')
  })

  it('Stop is Ctrl-C, and by force the second time; the terminal and what it knows stay', async () => {
    await run('export STAYS=1')
    const slow = await started('sleep 30')
    expect(manager.stopCommand('p', slow.terminal, slow.id)).toBe(true)
    await until('stopped', () => slow.viewer.frame(slow.id, 'end') >= 0)
    expect(slow.viewer.code(slow.id)).toBe(130)
    expect(manager.stopCommand('p', slow.terminal, slow.id)).toBe(false)
    const deaf = await started(`sh -c 'trap "" INT; echo on; while true; do sleep 0.2; done'`)
    await until('on', () => deaf.viewer.text(deaf.viewer.frame(deaf.id, 'start')).includes('on'))
    manager.stopCommand('p', deaf.terminal, deaf.id)
    await new Promise((r) => setTimeout(r, 400))
    expect(deaf.viewer.frame(deaf.id, 'end')).toBe(-1)
    manager.stopCommand('p', deaf.terminal, deaf.id)
    await until('killed', () => deaf.viewer.frame(deaf.id, 'end') >= 0)
    expect(await run('echo $STAYS')).toMatchObject({ output: '1', terminal: slow.terminal })
  })

  it('whoever comes late finds the last output in its place', async () => {
    await run('echo before')
    const { id, terminal } = await run('echo the output')
    const late = new Viewer()
    manager.attach(terminal, late as unknown as WebSocket)
    expect(late.output(id)).toBe('the output')
    expect(late.code(id)).toBe(0)
    expect(late.seen.at(-1)).toMatchObject({ type: 'ready' })
  })

  it('the marks of something inside it are not its own', async () => {
    const it = await run(`printf '\\033]133;D;5\\007\\033]133;A\\007still here'; sleep 0.2; false`)
    expect(it).toMatchObject({ output: 'still here', code: 1 })
  })

  it('a shell that ends takes its memory with it', async () => {
    await run('export GONE=1')
    const last = start('exit 3')
    await until('exit', () => last.viewer.seen.some((it) => typeof it === 'object' && it.type === 'exit' && it.code === 3))
    const next = await run('echo "[$GONE]"')
    expect(next.output).toBe('[]')
    expect(next.terminal).not.toBe(last.terminal)
  })

  it('one that only waits ends when its folder goes, and all of them with their mission', async () => {
    const checkout = path.join(home, 'checkout')
    fs.mkdirSync(checkout)
    const here = await run('echo here')
    const goesOn = start('while true; do sleep 0.1; done', checkout)
    await until('goes on', () => goesOn.viewer.frame(goesOn.id, 'start') >= 0)
    const waits = await run('echo waits', checkout)
    const now = () => manager.listForProject('p').map((s) => s.id)
    expect(now()).toEqual([here.terminal, goesOn.terminal, waits.terminal])
    manager.endIdleIn([checkout + path.sep])
    expect(now()).toEqual([here.terminal, goesOn.terminal])
    manager.endMission('another')
    expect(now()).toHaveLength(2)
    manager.endMission('m')
    expect(now()).toEqual([])
  })

  it('makes room among the ones nobody uses, never among those of the person', async () => {
    const idle = await run('echo idle')
    const theirs = Array.from({ length: TERMINAL_MAX_PER_PROJECT - 1 }, () => manager.create('p', { cwd: place }).id)
    const shown = manager.shared('p', { conversationId: 'another', cwd: place, projectSlug: 'p', settings: ON })!
    const now = manager.listForProject('p').map((s) => s.id)
    expect(now).toEqual(expect.arrayContaining([...theirs, shown.id]))
    expect(now).not.toContain(idle.terminal)
    expect(() => manager.shared('p', { conversationId: 'a third', cwd: place, projectSlug: 'p', settings: ON })).toThrow('terminal_limit_exceeded')
  })

  it('leaves nothing of it on disk, and without marks there is none', async () => {
    const { terminal } = await run('export SECRET=xyz')
    const dir = path.join(home, '.specrails/projects/p/terminals', terminal)
    await until('variables', () => fs.readFileSync(path.join(dir, 'env'), 'utf8').includes('SECRET=xyz'))
    expect(fs.statSync(path.join(dir, 'env')).mode & 0o777).toBe(0o600)
    manager.kill('p', terminal)
    expect(fs.existsSync(dir)).toBe(false)
    expect(manager.shared('p', { conversationId: 'm', cwd: place, settings: { shellIntegrationEnabled: false }, run: { id: 'x', command: 'ls' } })).toBeNull()
  })
})
