import { describe, expect, it } from 'vitest'
import { commandTerminalName, runnableCommand } from '../run-command'

describe('runnableCommand', () => {
  it('[spec:mission-run-commands/which-blocks] offers Run only for one shell command', () => {
    expect(runnableCommand('bash', 'brew install swiftlint\n')).toBe('brew install swiftlint')
    expect(runnableCommand('sh', '$ npm ci')).toBe('npm ci')
    expect(runnableCommand('zsh', '  \n  git status  \n')).toBe('git status')
    expect(runnableCommand('Bash', 'ls')).toBe('ls')
    // Not a command a person runs as is: another language, a script, an open continuation, nothing.
    expect(runnableCommand('swift', 'print(1)')).toBeNull()
    expect(runnableCommand(null, 'brew install swiftlint')).toBeNull()
    expect(runnableCommand('bash', 'brew update\nbrew install swiftlint')).toBeNull()
    expect(runnableCommand('bash', 'xcodebuild \\')).toBeNull()
    expect(runnableCommand('bash', '   ')).toBeNull()
  })

  it('names the terminal after the command, shortened', () => {
    expect(commandTerminalName('brew install swiftlint')).toBe('brew install swiftlint')
    expect(commandTerminalName('x'.repeat(80))).toHaveLength(60)
  })
})
