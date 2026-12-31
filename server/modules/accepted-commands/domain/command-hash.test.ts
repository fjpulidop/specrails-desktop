import { describe, expect, it } from 'vitest'
import { commandHash, commandHashes, proofCommandsOf } from './command-hash'

const run = { command: 'npm', args: ['test'], cwd: 'web', env: ['DATABASE', 'TOKEN'] }

describe('the hash of a command', () => {
  it('is another one when its program, its arguments, its folder or the names of its variables are', () => {
    const others = [{ ...run, command: 'pnpm' }, { ...run, args: ['test', '--all'] }, { ...run, args: [] }, { ...run, cwd: 'api' }, { ...run, cwd: undefined }, { ...run, env: ['DATABASE'] }, { ...run, env: undefined }]
    expect(new Set([run, ...others].map(commandHash)).size).toBe(others.length + 1)
  })

  it('cannot be moved from one part to another', () => {
    const parts = [{ command: 'a b', args: [] }, { command: 'a', args: ['b'] }, { command: 'a', args: [], cwd: 'b' }, { command: 'a', args: [], env: ['b'] }, { command: 'a', args: ['b', ''] }, { command: 'a', args: ['', 'b'] }]
    expect(new Set(parts.map(commandHash)).size).toBe(parts.length)
  })

  it('is the same whatever it is called, how long it may take, the order of its variables and the values they have', () => {
    const same = [{ ...run, env: ['TOKEN', 'DATABASE', 'TOKEN'] }, { ...run, env: { TOKEN: 'one', DATABASE: 'two' } }, { ...run, key: 'unit', label: 'Unit', timeoutMs: 5, repositoryId: 'r' }]
    expect(new Set([run, ...same].map(commandHash)).size).toBe(1)
    expect(commandHash({ command: 'make', args: [], cwd: '.' })).toBe(commandHash({ command: 'make', args: [] }))
  })
})

describe('what building would run', () => {
  const criteria = [{ id: 'C1' }, { id: 'C2', retiredBy: 'A1' }, { id: 'C3' }]
  const proof = (criterionId: string, command?: unknown): unknown => ({ criterionId, ...(command === undefined ? {} : { command }) })

  it('is the checks, what prepares a checkout and the proofs of every Spec, each once and always in the same order', () => {
    const settings = { checks: { verification: [{ key: 'unit', command: 'npm', args: ['test'] }], setup: [{ command: 'npm', args: ['ci'] }] } }
    const one = { record: { criteria, proofs: [proof('C1', { repositoryId: 'r', command: 'npm', args: ['run', 'e2e'] }), proof('C3', { repositoryId: 'r', command: 'npm', args: ['test'] })] } }, two = { record: { criteria, proofs: [proof('C1', { repositoryId: 'r', command: 'make', args: ['check'] })] } }
    const wanted = [['npm', 'test'], ['npm', 'ci'], ['npm', 'run', 'e2e'], ['make', 'check']].map(([command, ...args]) => commandHash({ command: command!, args })).sort()
    expect(commandHashes({ settings, specs: [one, two] })).toEqual(wanted)
    expect(commandHashes({ settings, specs: [two, one] })).toEqual(wanted)
  })

  it('does not count the proof of a criterion that was retired, one that runs nothing, or variables written in one', () => {
    expect(proofCommandsOf({ criteria, proofs: [proof('C2', run), proof('C1'), proof('C9', run)] })).toEqual([])
    // A proof has no variables: they are not run, and what is not run is not accepted with it either.
    expect(proofCommandsOf({ criteria, proofs: [proof('C1', run)] })).toEqual([{ command: 'npm', args: ['test'], cwd: 'web' }])
  })

  it('is nothing for what is not a command, and never throws', () => {
    const odd = [null, 3, 'npm test', [], {}, { command: 'npm' }, { command: 'npm', args: 'test' }, { command: 'npm', args: [1] }, { command: 4, args: [] }, { command: 'npm', args: [], cwd: 3 }, { command: 'npm', args: [], env: 3 }]
    expect(commandHashes({ settings: { checks: { verification: odd, setup: 'x' } }, specs: [null, 3, {}, { record: null }, { record: { criteria: 3, proofs: 4 } }, { record: { criteria, proofs: [null, ...odd.map(command => proof('C1', command))] } }] })).toEqual([])
    expect(commandHashes({})).toEqual([])
  })
})
