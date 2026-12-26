import { describe, expect, it } from 'vitest'
import { carriedVariables, changedVariables, isOneCommand, isTerminalReply, keysOnceTaken, legible, parseVariables, restoreLines, sharedShellKind, takeMode } from './shared-shell'

const vars = (value: Record<string, string>) => new Map(Object.entries(value))

describe('the terminal that the commands of a mission share', () => {
  it('knows the shells that can take a command', () => {
    expect(['/bin/zsh', '/usr/bin/bash', '/opt/homebrew/bin/fish', 'C:\\Program Files\\PowerShell\\7\\pwsh.exe', 'powershell.exe'].map(sharedShellKind)).toEqual(['zsh', 'bash', 'fish', 'powershell', 'powershell'])
    expect(['/bin/sh', 'cmd.exe', '/bin/tcsh'].map(sharedShellKind)).toEqual([null, null, null])
  })

  it('types only what the shell cannot do by itself', () => {
    expect(['run', 'fill', undefined, 'no'].map(takeMode)).toEqual(['run', 'fill', 'type', null])
    expect(keysOnceTaken('run', 'ls')).toBe('')
    expect(keysOnceTaken('fill', 'ls')).toBe('\r')
    expect(keysOnceTaken('type', 'ls\t-l')).toBe('\x15ls -l\r')
  })

  it('takes one line that presses no key', () => {
    expect(isOneCommand('printf "a\tb" # ñ 漢字')).toBe(true)
    for (const no of ['', '  ', 'a\nb', 'a\rb', 'a\x1b[A', 'a\x03', 'a\x7f', 'x'.repeat(2001)]) expect(isOneCommand(no), JSON.stringify(no)).toBe(false)
  })

  it('tells what the terminal answers from what the person types', () => {
    for (const reply of ['\x1b[12;40R', '\x1b[?1;2c', '\x1b[>0;276;0c', '\x1b[I', '\x1b[O', '\x1b]11;rgb:1a1a/1a1a/1a1a\x07', '\x1b]10;rgb:ff/ff/ff\x1b\\', '\x1bP1$r0m\x1b\\', '\x1b[?2026;2$y', '\x1b[I\x1b[1;1R']) expect(isTerminalReply(reply), JSON.stringify(reply)).toBe(true)
    for (const typed of ['a', '\r', '\x1b[A', '\x1b', '\x03', 'ls\r', '\x1b[200~x\x1b[201~', '\x1b[1;1Rx']) expect(isTerminalReply(typed), JSON.stringify(typed)).toBe(false)
  })

  it('tells what can be read from what only moves, colors or titles, though it comes in pieces', () => {
    for (const no of ['', ' \r\n\t', '\x1b[?25l\x1b[2J\x1b[1;1H', '\x1b]0;a title\x07', '\x1b]0;a title\x1b\\', '\x1b(B\x1b=\x1b7', '\x1bP1$r0m\x1b\\', '\x07\x08']) expect(legible(no), JSON.stringify(no)).toEqual({ is: false, rest: '' })
    for (const yes of ['$', '\x1b[31m~\x1b[0m', '\x1b]0;a title\x07> ', 'ñ', '\x1b[2JPS C:\\> \x1b[?25']) expect(legible(yes).is, JSON.stringify(yes)).toBe(true)
    for (const half of ['\x1b', '\x1b[?2', '\x1b]0;a ti', '\x1b]0;a title\x1b', '\x1bP1$r']) expect(legible(` \x1b[H${half}`), JSON.stringify(half)).toEqual({ is: false, rest: half })
    // One without an end is not waited for: nothing else would be read.
    expect(legible(`\x1b]0;${'a'.repeat(9000)}`).is).toBe(true)
  })

  it('finds what the commands changed', () => {
    const first = vars({ PATH: '/bin', OLD: '1', PWD: '/a', SHLVL: '1', _: 'x' })
    const last = parseVariables('PATH=/new:/bin\0PWD=/b\0SHLVL=2\0_=env\0NEW=a=b\nc\0BASH_FUNC_x%%=() { :; }\0=odd\0')
    expect(changedVariables(first, last)).toEqual([['PATH', '/new:/bin'], ['NEW', 'a=b\nc'], ['OLD', null]])
  })

  it('carries them from terminal to terminal, and leaves behind the paths of a folder that is no longer the mission\'s', () => {
    const given = [['A', '1'], ['B', '1'], ['T', '/old/tools']] as const
    expect(carriedVariables(given, [['B', null], ['C', '3']])).toEqual([['A', '1'], ['B', null], ['T', '/old/tools'], ['C', '3']])
    expect(carriedVariables(given, [['C', 'x:/old/bin']], '/old')).toEqual([['A', '1'], ['B', '1']])
  })

  it('writes them for each shell without anything in them being run', () => {
    const changes = [['A', `it's $(x) \\ "y"`], ['B', null]] as const
    expect(restoreLines('zsh', changes)).toBe(`export A='it'\\''s $(x) \\ "y"'\nunset B\n`)
    expect(restoreLines('bash', changes)).toBe(restoreLines('zsh', changes))
    expect(restoreLines('fish', changes)).toBe(`set -gx A 'it\\'s $(x) \\\\ "y"'\nset -e B\n`)
    expect(restoreLines('powershell', changes)).toBe(`$env:A = 'it''s $(x) \\ "y"'\nRemove-Item -LiteralPath 'Env:B' -ErrorAction SilentlyContinue\n`)
  })
})
