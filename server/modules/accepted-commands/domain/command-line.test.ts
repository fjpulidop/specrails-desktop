import { describe, expect, it } from 'vitest'
import { commandLine } from './command-line'

describe('a command as it is shown', () => {
  it('is what a person would write, with where it runs and what it reads', () => {
    expect(commandLine({ command: 'npm', args: ['run', 'test:unit'] })).toBe('npm run test:unit')
    expect(commandLine({ command: '~/bin/check', args: ['--all'], cwd: 'packages/web', env: ['DATABASE', 'TOKEN'] })).toBe('cd packages/web && ~/bin/check --all [DATABASE, TOKEN]')
    expect(commandLine({ command: 'make', cwd: '.' })).toBe('make')
  })

  it('does not let a word pass for several, nor several for one', () => {
    expect(commandLine({ command: 'sh', args: ['-c', 'echo "a" && b'] })).toBe('sh -c "echo \\"a\\" && b"')
    expect(commandLine({ command: 'npm test', args: [''] })).toBe('"npm test" ""')
  })

  it('writes out what is not seen: the end of a line, text turned round, a space that is not one', () => {
    const shown = commandLine({ command: 'npm', args: ['a\nb', 'x\u202Ey', 'c\u200Bd', 'e\u00A0f', 'g\u3164h', '\u{E0041}'] })
    expect(shown).toBe('npm "a\\nb" "x\\u{202e}y" "c\\u{200b}d" "e\\u{a0}f" "g\\u{3164}h" "\\u{e0041}"')
  })
})
