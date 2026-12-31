import { describe, expect, it } from 'vitest'
import { seenToWork, type VerificationResult } from './verification'

const measured = (command: string, classification: string) => ({ key: command, repositoryId: 'shop', command, cwd: '.', classification })
const ran = (line: string, klass: VerificationResult['checks'][number]['class']): VerificationResult['checks'][number] => { const [command = '', ...args] = line.split(' '); return { key: line, kind: 'check', repositoryId: 'shop', command, args, cwd: '.', class: klass, exitCode: 0, durationMs: 1, output: '' } }

describe('the commands seen to work', () => {
  it('are the ones a machine ran and saw end well: never what a file of the project names, nor what failed', () => {
    expect(seenToWork({}, ['npm test'])).toEqual([])
    expect(seenToWork({ baseline: { commands: [measured('npm run lint', 'green'), measured('npm run e2e', 'preexisting'), measured('npm run slow', 'flaky')] } }, ['npm test', 'npm run e2e'])).toEqual(['npm run lint'])
  })

  it('go by the last time each was run', () => {
    const baseline = { commands: [measured('npm run lint', 'green'), measured('npm run types', 'preexisting')] }
    expect(seenToWork({ baseline, last: { checks: [ran('npm run lint', 'new'), ran('npm run types', 'passed'), ran('npm run e2e', 'not-run')] } })).toEqual(['npm run types'])
  })

  it('are said as the project writes them', () => {
    // The standard check of a repository is run its own way: it is the same command.
    expect(seenToWork({ last: { checks: [ran('npm test --silent', 'passed')] } }, ['npm run lint', 'npm test'])).toEqual(['npm test'])
  })
})
