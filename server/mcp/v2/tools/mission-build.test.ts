import { spawnSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { amendmentsOf, commandWords, decisionsOf, deliveryOf, proofCommand, proofsOf, type Refuse, together } from './mission-build'

// What the agent that builds a Spec sends is read however it wrote it: it never fights the form of a call.

const app = { id: 'app', name: 'The App', path: '/wt/app' }, api = { id: 'api', name: 'API', path: '/wt/api' }
const refuse: Refuse = problem => { throw new Error(problem) }
const proofs = (input: Record<string, unknown>) => proofsOf(input, [app], refuse)

describe('the proofs of a call', () => {
  const vitest = { repositoryId: 'app', command: 'npx', args: ['vitest', 'run', 'x.test.ts'] }

  it.each([
    ['as a line', { criterion: 'C1', kind: 'test', command: 'npx vitest run x.test.ts' }],
    ['as a list', { criterion: 'C1', kind: 'test', command: ['npx', 'vitest', 'run', 'x.test.ts'] }],
    ['as an object without its repository', { criterion: 'C1', kind: 'test', command: { command: 'npx', args: ['vitest', 'run', 'x.test.ts'] } }],
    ['with the executable and its arguments in one piece, and without saying it is a test', { criterionId: 'C1', command: { command: 'npx vitest run x.test.ts', repository: 'The App' } }],
    ['naming a repository the only one is not called', { criterion: 'C1', command: { repositoryId: 'primary', command: 'npx', args: ['vitest', 'run', 'x.test.ts'] } }],
    ['in a list of one', { proofs: [{ criterion: 'C1', command: 'npx vitest run x.test.ts' }] }],
    ['under its criterion', { proofs: { C1: 'npx vitest run x.test.ts' } }],
  ])('are read %s', (_how, input) => { expect(proofs(input)).toEqual([{ criterionId: 'C1', kind: 'test', command: vitest }]) })

  it.each([
    ['the test of each criterion', { C1: 'exports the list', C2: ['has a header', 'has a row for each'] }, ['exports the list', 'has a header; has a row for each']],
    ['a list with their tests', [{ criterion: 'C1', test: 'exports the list' }, { id: 'C2' }], ['exports the list', undefined]],
    ['only their names', ['C1', 'C2'], [undefined, undefined]],
    ['their names in a line', 'C1, C2', [undefined, undefined]],
  ])('show several criteria with one command, given %s', (_how, shows, notes) => {
    expect(proofs({ proofs: [{ command: 'npx vitest run x.test.ts', shows }] })).toEqual(['C1', 'C2'].map((criterionId, index) => ({ criterionId, kind: 'test', command: vitest, ...(notes[index] ? { note: notes[index] } : {}) })))
  })

  it('can be a file that shows it or a note for the person', () => {
    expect(proofs({ criterion: 'C2', artifact: 'shots/list.png', note: 'The button is in the toolbar.' })).toEqual([{ criterionId: 'C2', kind: 'evidence', artifact: 'shots/list.png', note: 'The button is in the toolbar.' }])
    expect(proofs({ criterion: 'C3', note: 'Open the list.' })).toEqual([{ criterionId: 'C3', kind: 'note', note: 'Open the list.' }])
    // The name of the test, said beside the command.
    expect(proofs({ criterion: 'C1', command: 'npm test', test: 'exports the list' })).toMatchObject([{ kind: 'test', note: 'exports the list' }])
  })

  it('are refused, with what is wrong, when they cannot be told', () => {
    expect(() => proofs({ proofs: 'npm test' })).toThrow(/^proofs is a list/)
    expect(() => proofs({ proofs: ['npm test'] })).toThrow(/^Each entry of proofs says which criteria it shows/)
    expect(() => proofs({ proofs: [{ command: 'npm test' }] })).toThrow(/^A proof says which criterion it proves/)
  })

  it.skipIf(process.platform === 'win32')('may be several commands of one criterion, which all have to pass', () => {
    const line = (...given: unknown[]) => proofs({ proofs: given.map(command => ({ criterion: 'C1', ...(typeof command === 'string' ? { command } : command as object) })) })
    const shell = (args: string) => [{ criterionId: 'C1', kind: 'test', command: { repositoryId: 'app', command: 'sh', args: ['-c', args] } }]
    expect(line('npm test', 'npm run lint', 'npm test')).toEqual(shell('(npm test) && (npm run lint)'))
    expect(line('a | b', "node -e 'x y'", 'c # why')).toEqual(shell("(a | b) && (node -e 'x y') && (c '#' why\n)"))
    expect(line({ command: 'npm test', cwd: 'web' }, 'make')).toEqual(shell('(cd web && npm test) && (make)'))
    expect(line({ command: 'a', cwd: 'web' }, { command: 'b', cwd: 'web' })[0]!.command).toEqual({ repositoryId: 'app', command: 'sh', args: ['-c', '(a) && (b)'], cwd: 'web' })
    const run = (...given: string[]) => { const { command, args } = line(...given)[0]!.command!; return spawnSync(command, args!).status }
    expect([run('true', 'echo "it\'s (ok)" | cat # fine', 'true'), run('exit 3', 'true'), run('true', 'false'), run('false; true', 'true')]).toEqual([0, 3, 1, 0])
  })

  it('may be several commands on Windows too, in the words of its shell', () => {
    const app = { repositoryId: 'app' }
    expect(together([{ ...app, command: 'npm', args: ['test', '--', 'a b'] }, { ...app, command: 'cmd', args: ['/d', '/s', '/c', 'type x | find "y"'], cwd: 'my web' }], 'win32'))
      .toEqual({ ...app, command: 'cmd', args: ['/d', '/s', '/c', '(npm test -- "a b") && (pushd "my web" && type x | find "y" && popd)'] })
  })

  it('may be several files of one criterion: the first is the proof and its note names the rest', () => {
    expect(proofs({ proofs: [{ criterion: 'C1', artifact: 'a.png', note: 'Before.' }, { criterion: 'C1', artifact: 'b.png' }, { criterion: 'C1', artifact: 'c.png', note: 'After.' }] }))
      .toEqual([{ criterionId: 'C1', kind: 'evidence', artifact: 'a.png', note: 'Before.; After.; Also: b.png, c.png' }])
  })

  it('of one criterion cannot run in two repositories', () => {
    expect(() => proofsOf({ proofs: [{ criterion: 'C1', command: 'npm test', repository: 'app' }, { criterion: 'C1', command: 'npm test', repository: 'api' }] }, [app, api], refuse)).toThrow(/^C1 comes with commands of several repositories/)
  })

  it('are put together when a criterion comes in parts', () => {
    const shown = (...given: unknown[]) => proofs({ proofs: given })
    expect(shown({ command: 'npm test', shows: { C1: 'counts them', C2: 'names them' } }, { command: 'npm test', shows: { C2: 'names them in English' } }))
      .toMatchObject([{ criterionId: 'C1', note: 'counts them' }, { criterionId: 'C2', kind: 'test', note: 'names them; names them in English' }])
    expect(shown({ criterion: 'C1', artifact: 'shots/list.png' }, { criterion: 'C1', command: 'npm test', test: 'draws the list' }))
      .toEqual([{ criterionId: 'C1', kind: 'test', command: { repositoryId: 'app', command: 'npm', args: ['test'] }, artifact: 'shots/list.png', note: 'draws the list' }])
    expect(shown({ criterion: 'C1', command: 'npm test' }, { criterion: 'C1', note: 'Look at the last row.' })).toMatchObject([{ kind: 'test', note: 'Look at the last row.' }])
  })

  it('run in the repository they name, or the only one there is', () => {
    const command = (given: unknown, input: Record<string, unknown> = {}, repositories = [app, api]) => proofCommand(given, input, repositories, refuse)
    expect(command('npm test -- slug', {}, [app])).toEqual({ repositoryId: 'app', command: 'npm', args: ['test', '--', 'slug'] })
    expect(command('npm test', { repository: 'api' })).toMatchObject({ repositoryId: 'api' })
    expect(command({ command: 'npm', args: 'test -- slug', cwd: 'packages/a', repository: 'the app' })).toEqual({ repositoryId: 'app', command: 'npm', args: ['test', '--', 'slug'], cwd: 'packages/a' })
    expect(() => command('npm test')).toThrow(/works in several repositories \(The App, API\)/)
    expect(() => command('npm test', { repository: 'web' })).toThrow(/no repository "web"\. Its repositories: The App, API/)
    expect(() => command('   ')).toThrow(/The command of the proof is empty/)
    expect(command(undefined)).toBeUndefined()
    // Beside each entry, or once for all of them.
    expect(proofsOf({ repository: 'API', proofs: [{ criterion: 'C1', command: 'npm test' }, { criterion: 'C2', command: 'npm test', repository: 'The App' }] }, [app, api], refuse).map(proof => proof.command!.repositoryId)).toEqual(['api', 'app'])
  })

  it('are a line read into its words, and a shell gets only what needs one', () => {
    expect(commandWords('node --test test/slug.test.js')).toEqual(['node', '--test', 'test/slug.test.js'])
    expect(commandWords(`node -e "console.log('a b')"  'two words' three\\ four ""`)).toEqual(['node', '-e', "console.log('a b')", 'two words', 'three four', ''])
    // On Windows a backslash separates folders, and keeps a quote or a space as anywhere else.
    expect(commandWords(String.raw`node --test test\unit\slug.test.js .\two\ words "C:\new folder\a.js" "a \"b\""`, 'win32')).toEqual(['node', '--test', String.raw`test\unit\slug.test.js`, String.raw`.\two words`, String.raw`C:\new folder\a.js`, 'a "b"'])
    const shell = proofCommand('npm run build && node dist/check.js | grep ok', {}, [app], refuse)!
    expect(shell.args.at(-1)).toBe('npm run build && node dist/check.js | grep ok')
    expect(['sh', 'cmd']).toContain(shell.command)
  })
})

describe('the decisions and the delivery of a call', () => {
  it('are one or several, each with its reason', () => {
    expect(decisionsOf({ what: 'Commas.', why: 'The standard.', criteria: 'C1', outsideSpec: true }, refuse)).toEqual([{ text: 'Commas.', reason: 'The standard.', criteria: ['C1'], outsideSpec: true }])
    expect(decisionsOf({ decisions: [{ text: 'A', reason: 'a' }, { decision: 'B', why: 'b' }] }, refuse)).toEqual([{ text: 'A', reason: 'a' }, { text: 'B', reason: 'b' }])
    expect(() => decisionsOf({ decisions: ['Commas.'] }, refuse)).toThrow(/needs its reason/)
    expect(() => decisionsOf({ decisions: 'Commas.' }, refuse)).toThrow(/^decisions is a list/)
  })

  it('say what they take the place of, what they leave empty and which remarks stay, however it is written', () => {
    expect(decisionsOf({ text: 'Semicolons', reason: 'Their Excel', replaces: 'D3, D4', beforePublishing: true }, refuse)).toEqual([{ text: 'Semicolons', reason: 'Their Excel', replaces: ['D3', 'D4'], beforePublishing: true }])
    expect(decisionsOf({ decisions: [{ text: 'A', reason: 'B', replaces: ['D3'], beforePublishing: 'yes' }] }, refuse)).toEqual([{ text: 'A', reason: 'B', replaces: ['D3'] }])
    expect(amendmentsOf({ change: 'retired', criterion: 'C2', reason: 'R', replaces: ['D1'] }, refuse)).toEqual([{ change: 'retired', criterionId: 'C2', reason: 'R', replaces: ['D1'] }])
    const left = [{ id: 'R2', reason: 'The outcome says so.' }]
    for (const given of [left, { R2: 'The outcome says so.' }, [{ finding: 'R2', why: 'The outcome says so.' }]]) expect(deliveryOf({ left: given }, [], refuse)).toEqual({ left })
    expect(() => deliveryOf({ left: [{ id: 'R2' }] }, [], refuse)).toThrow('says which remark it is (id) and why (reason)')
    expect(() => deliveryOf({ left: 'R2' }, [], refuse)).toThrow('left is a list')
  })

  it('carries the yes of the person only when they gave it, and nothing the agent may not say', () => {
    expect(deliveryOf({}, [app], refuse)).toEqual({})
    expect(deliveryOf({ words: 'yes' }, [app], refuse)).toEqual({})
    expect(deliveryOf({ confirmed: true, words: 'yes, go', acceptOpenFindings: true }, [app], refuse)).toEqual({ personSaidYes: true, words: 'yes, go' })
  })
})
