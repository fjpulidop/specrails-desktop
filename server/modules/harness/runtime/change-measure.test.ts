import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { changesBetween, effectiveBase, isTestPath, linesChanged, measureChange, snapshotTree } from './change-measure'

let repo: string
let base: string
const git = (...args: string[]): string => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8' })
const write = (file: string, content: string): void => { fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true }); fs.writeFileSync(path.join(repo, file), content) }

beforeEach(() => {
  repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'change-measure-')))
  write('src/list.ts', 'export const list = 1\n'); write('src/list.test.ts', '// old test\n'); write('tests/old.spec.js', '// older\n'); write('.gitignore', 'node_modules/\n')
  execFileSync('git', ['init', '-q', repo]); git('add', '-A'); git('commit', '-q', '-m', 'base')
  base = git('rev-parse', 'HEAD').trim()
})
afterEach(() => { fs.rmSync(repo, { recursive: true, force: true }) })

describe('measuring what the work changed', () => {
  it('sees committed, uncommitted and new files alike, and never what git ignores', () => {
    write('src/export.ts', 'export const x = 1\n'); git('add', '-A'); git('commit', '-q', '-m', 'work')
    write('src/list.ts', 'export const list = 2\n')
    write('src/export.test.ts', '// new test\n')
    write('node_modules/x/index.js', '//\n')
    const change = measureChange(repo, base)
    expect(change.files).toEqual(['src/export.test.ts (added)', 'src/export.ts (added)', 'src/list.ts'])
    expect(change).toMatchObject({ truncated: false, touchedTests: [] })
  })

  it('names the tests that existed before and were modified or removed, not the ones the work added', () => {
    write('src/list.test.ts', '// weakened\n'); fs.rmSync(path.join(repo, 'tests/old.spec.js')); write('src/new.test.ts', '// added\n')
    expect(measureChange(repo, base).touchedTests).toEqual(['src/list.test.ts', 'tests/old.spec.js (removed)'])
  })

  it('takes a snapshot without touching the working tree or its index', () => {
    write('src/list.ts', 'export const list = 2\n'); write('notes.txt', 'x\n')
    const before = git('status', '--porcelain')
    const tree = snapshotTree(repo)
    expect(tree).toMatch(/^[a-f0-9]{40,64}$/)
    expect(git('status', '--porcelain')).toBe(before)
    expect(snapshotTree(repo)).toBe(tree)
  })

  it('says what moved between two moments of the work', () => {
    write('src/export.ts', 'one\n')
    const first = snapshotTree(repo)
    expect(changesBetween(repo, first)).toEqual([])
    write('src/export.ts', 'two\n'); write('src/export.test.ts', '// test\n'); fs.rmSync(path.join(repo, 'src/list.ts'))
    expect(changesBetween(repo, first)).toEqual([{ path: 'src/export.test.ts', status: 'added' }, { path: 'src/export.ts', status: 'modified' }, { path: 'src/list.ts', status: 'deleted' }])
  })

  it('says where a file moved, in the lines it had before', () => {
    const file = (...changed: Array<[number, string]>): string => Array.from({ length: 30 }, (_, index) => changed.find(([line]) => line === index + 1)?.[1] ?? `line ${index + 1}\n`).join('')
    write('src/export.ts', file())
    const first = snapshotTree(repo)
    expect(linesChanged(repo, first, first, 'src/export.ts')).toEqual([])
    // One line is another, two are gone, and something was put in after the twentieth.
    write('src/export.ts', file([4, 'other\n'], [10, ''], [11, ''], [20, 'line 20\nnew\nnew too\n']))
    expect(linesChanged(repo, first, snapshotTree(repo), 'src/export.ts')).toEqual([[4, 4], [10, 11], [20, 20]])
    expect(linesChanged(repo, first, snapshotTree(repo), 'src/list.ts')).toEqual([])
  })

  it('recognises tests across the usual conventions', () => {
    for (const file of ['src/a.test.ts', 'src/a.spec.js', 'tests/unit/a.py', 'pkg/a_test.go', 'test_api.py', 'app/__tests__/a.tsx', 'src/FooTests.swift', 'lib/a_test.dart', 'e2e/login.ts', 'src/WidgetTest.java']) expect(isTestPath(file), file).toBe(true)
    for (const file of ['src/a.ts', 'src/contest.ts', 'docs/testing.md', 'src/latest.js', 'README.md']) expect(isTestPath(file), file).toBe(false)
  })

  it('leaves out what Specrails itself put in the checkout, whether git ignores it or not', () => {
    const plain = snapshotTree(repo)
    // Laid in the checkout for the work to run: an agent's settings, a linked directory, dependencies git ignores.
    write('.agent/settings.local.json', '{}\n')
    fs.symlinkSync(os.tmpdir(), path.join(repo, '.agent', 'skills'))
    write('AGENTS.md', '# for agents\n')
    write('node_modules/dep/index.js', '// a dependency\n')
    const exclude = ['.agent', 'AGENTS.md', 'node_modules', 'not-there']
    expect(changesBetween(repo, base).map(file => file.path)).toEqual(['.agent/settings.local.json', '.agent/skills', 'AGENTS.md'])
    expect(snapshotTree(repo, exclude)).toBe(plain)
    expect(measureChange(repo, base, exclude).files).toEqual([])
    // The work itself still counts, and a tracked file named by mistake stays as the commit has it.
    write('src/list.ts', 'export const list = 2\n')
    expect(measureChange(repo, base, exclude).files).toEqual(['src/list.ts'])
    expect(measureChange(repo, base, [...exclude, 'src/list.ts']).files).toEqual([])
    // Nothing of this touched the real index.
    expect(git('diff', '--cached', '--name-only')).toBe('')
  })
})

describe('the base a Spec is measured from', () => {
  it('moves to what the branch shares with its base once it took the base in, and only forward', () => {
    git('branch', '-M', 'main')
    git('checkout', '-q', '-b', 'spec/1')
    write('src/sprint.ts', 'export const sprint = 1\n'); git('add', '-A'); git('commit', '-q', '-m', 'sprint')
    const checkout = { path: repo, baseSha: base, baseBranch: 'main' }
    // Nothing taken in yet: the commit it started from.
    expect(effectiveBase(checkout)).toBe(base)
    // Another delivery lands on main and touches a test; the Spec's branch merges main to clear a conflict.
    git('checkout', '-q', 'main')
    write('src/combo.ts', 'export const combo = 1\n'); write('src/list.test.ts', '// combo test\n'); git('add', '-A'); git('commit', '-q', '-m', 'combos')
    const landed = git('rev-parse', 'HEAD').trim()
    git('checkout', '-q', 'spec/1'); git('merge', '-q', '--no-edit', 'main')
    expect(effectiveBase(checkout)).toBe(landed)
    const change = measureChange(repo, effectiveBase(checkout))
    expect(change.files).toEqual(['src/sprint.ts (added)'])
    // What main changed is not a test the work touched.
    expect(change.touchedTests).toEqual([])
    // A base branch it never took in, or none at all, leaves the start where it was.
    expect(effectiveBase({ ...checkout, baseBranch: 'nowhere' })).toBe(base)
    expect(effectiveBase({ path: repo, baseSha: base })).toBe(base)
  })
})
