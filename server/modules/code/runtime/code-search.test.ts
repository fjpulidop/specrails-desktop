import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { searchCode, type CodeSearchInput, type CodeSearchResult } from './code-search'

let root: string
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'code-search-')) })
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); vi.unstubAllEnvs() })

const write = (rel: string, text: string): void => {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
  fs.writeFileSync(path.join(root, rel), text)
}
const git = (args: string[], cwd = root): void => { execFileSync('git', ['-c', 'user.name=Shop', '-c', 'user.email=shop@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd, stdio: 'ignore' }) }
const repository = (cwd = root): void => { git(['init', '-q', '-b', 'main'], cwd); git(['add', '-A'], cwd); git(['commit', '-q', '-m', 'Start'], cwd) }
async function search(query: string, input: Partial<CodeSearchInput> = {}): Promise<CodeSearchResult> {
  const found = await searchCode(root, { query, limit: 30, ...input })
  if ('refused' in found) throw new Error(found.refused)
  return found
}
const at = (found: CodeSearchResult): string[] => found.matches.map(match => `${match.path}:${match.lineNumber}`)

describe('searching a Git repository', () => {
  it('looks at every file, however many there are, and says that nothing was left out', async () => {
    for (let index = 0; index < 1_300; index++) write(`src/part-${String(index).padStart(4, '0')}.ts`, `export const part = ${index}\n`)
    write('zone/last.ts', 'first line\r\nconst shippingLimit = 50\r\n')
    repository()
    const found = await search('shippinglimit')
    expect(found).toMatchObject({ total: 1, files: 1, truncated: false, truncationReasons: [] })
    expect(found.matches[0]).toMatchObject({ path: 'zone/last.ts', lineNumber: 2, column: 7, snippet: 'const shippingLimit = 50', fileHash: expect.stringMatching(/^[a-f0-9]{64}$/) })
    expect(await search('nobody says this')).toMatchObject({ matches: [], total: 0, truncated: false })
  })

  it('counts every line when there are more than asked for', async () => {
    write('a.ts', 'cart\ncart\ncart\n')
    write('b.ts', 'cart\n')
    repository()
    const found = await search('cart', { limit: 2 })
    expect(at(found)).toEqual(['a.ts:1', 'a.ts:2'])
    expect(found).toMatchObject({ total: 4, files: 2, truncated: true, truncationReasons: ['match-limit'] })
  })

  it('sees what is not committed yet, and nothing that is ignored, built or hidden', async () => {
    write('.gitignore', 'local.txt\n')
    write('src/old.ts', 'needle\n')
    repository()
    write('src/new.ts', 'needle\n')
    write('local.txt', 'needle\n')
    write('.env', 'needle\n')
    write('dist/app.js', 'needle\n')
    write('packages/shop/node_modules/dep/index.js', 'needle\n')
    fs.writeFileSync(path.join(root, 'photo.bin'), Buffer.from('needle\0needle'))
    expect(at(await search('needle')).sort()).toEqual(['src/new.ts:1', 'src/old.ts:1'])
    expect(await searchCode(root, { query: 'needle', limit: 5, path: 'local.txt' })).toEqual({ refused: 'path-excluded' })
  })

  it('narrows to a folder or a file, also with names Git would read as a pattern', async () => {
    write('src/[id]/page.ts', 'needle\n')
    write('src/i/page.ts', 'needle\n')
    repository()
    expect(at(await search('needle', { path: 'src/[id]' }))).toEqual(['src/[id]/page.ts:1'])
    expect(at(await search('needle', { path: './src/i/page.ts' }))).toEqual(['src/i/page.ts:1'])
    expect(await searchCode(root, { query: 'needle', limit: 5, path: 'src/gone' })).toEqual({ refused: 'path-not-found' })
  })

  it('tells capitals apart only when asked, accents included', async () => {
    write('es.json', '"CATEGORÍA"\n"categoría"\n')
    repository()
    expect(at(await search('categoría'))).toEqual(['es.json:1', 'es.json:2'])
    expect(at(await search('categoría', { caseSensitive: true }))).toEqual(['es.json:2'])
  })

  it('takes the text as it is, and looks for each part of an alternation only when nobody wrote it that way', async () => {
    write('a.ts', 'const total = (cart) => sum\nrefund()\n')
    write('b.ts', 'type Size = small|large\n')
    write('c.ts', 'const called = /charge\\(/\ncharge()\n')
    repository()
    expect(at(await search('(cart) =>'))).toEqual(['a.ts:1'])
    const literal = await search('small|large')
    expect(at(literal)).toEqual(['b.ts:1'])
    expect(literal.anyOf).toBeUndefined()
    const either = await search('refund\\|cart')
    expect(at(either)).toEqual(['a.ts:1', 'a.ts:2'])
    expect(either).toMatchObject({ anyOf: ['refund', 'cart'], total: 2, truncated: false })
    expect((await search('nothing|nobody')).anyOf).toBeUndefined()
    // A mark with the backslash of a pattern before it is that mark, when nobody wrote it with it.
    expect(at(await search('charge\\('))).toEqual(['c.ts:1'])
    expect(await search('refund\\(')).toMatchObject({ anyOf: ['refund('], matches: [{ path: 'a.ts', lineNumber: 2 }] })
    expect(await search('refund\\(\\)|\\bcart')).toMatchObject({ anyOf: ['refund()', '\\bcart'], total: 1 })
  })

  it('takes a regular expression when it is asked for, and says so', async () => {
    write('src/limits.ts', '/* más */ const LIMIT_WARNING_PERCENT = 80\nconst LIMIT_CRITICAL_PERCENT = 90\nconst LIMIT_PERCENT = 100\n')
    write('src/view.ts', 'type Kind = "small" | "large"\nclass CartPill {}\n')
    repository()
    const both = await search('LIMIT_(WARNING|CRITICAL)_PERCENT\\s*=', { regex: true })
    expect(at(both)).toEqual(['src/limits.ts:1', 'src/limits.ts:2'])
    expect(both).toMatchObject({ regex: true, total: 2, files: 1, matches: [{ column: 17, snippet: '/* más */ const LIMIT_WARNING_PERCENT = 80' }, { column: 7 }] })
    expect(both.anyOf).toBeUndefined()
    expect(at(await search('"small" \\| "large"|class .*Pill', { regex: true }))).toEqual(['src/view.ts:1', 'src/view.ts:2'])
    expect(at(await search('class cart', { regex: true }))).toEqual(['src/view.ts:2'])
    expect(await search('class cart', { regex: true, caseSensitive: true })).toMatchObject({ regex: true, matches: [], total: 0, truncated: false })
    // As a text, nobody wrote it, nor any part of it.
    expect(await search('LIMIT_(WARNING|CRITICAL)_PERCENT')).toMatchObject({ matches: [], total: 0 })
    write('src/limits.ts', '\n')
    expect(at(await search('^const LIMIT_\\w+', { regex: true, at: 'HEAD' }))).toEqual(['src/limits.ts:2', 'src/limits.ts:3'])
  })

  it('looks for the text of one that is no regular expression, and does not say that it was', async () => {
    write('a.ts', 'total(cart\n')
    repository()
    const found = await search('total(cart', { regex: true })
    expect(at(found)).toEqual(['a.ts:1'])
    expect(found).not.toHaveProperty('regex')
  })

  it('ends a regular expression that has no end, and goes on with everything else meanwhile', async () => {
    write('a.txt', `${'a'.repeat(5_000)}!\n${'a'.repeat(64)}!\n`)
    repository()
    let went = 0
    const meanwhile = setInterval(() => { went += 1 }, 5)
    try {
      for (const query of ['(?:a?){64}a{64}$', '(a+)+$']) expect(await searchCode(root, { query, limit: 5, regex: true }, { maxDurationMs: 400 })).toMatchObject({ matches: [] })
    } finally { clearInterval(meanwhile) }
    expect(went).toBeGreaterThan(1)
  })

  it('goes into the repositories inside it, and names their files from the outside', async () => {
    write('web/cart.ts', 'needle\n')
    write('README.md', 'needle\n')
    repository(path.join(root, 'web'))
    git(['init', '-q', '-b', 'main'])
    git(['add', 'README.md'])
    git(['commit', '-q', '-m', 'Start'])
    expect(at(await search('needle'))).toEqual(['README.md:1', 'web/cart.ts:1'])
    expect(at(await search('needle', { path: 'web/cart.ts' }))).toEqual(['web/cart.ts:1'])
  })

  it('leaves out what a link takes outside', async () => {
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'code-search-outside-'))
    try {
      fs.writeFileSync(path.join(outside, 'secret.txt'), 'needle\n')
      write('a.ts', 'needle\n')
      fs.symlinkSync(outside, path.join(root, 'linked'))
      fs.symlinkSync(path.join(outside, 'secret.txt'), path.join(root, 'secret.txt'))
      repository()
      expect(at(await search('needle'))).toEqual(['a.ts:1'])
    } finally { fs.rmSync(outside, { recursive: true, force: true }) }
  })

  it('does not depend on what the person has told Git about its own searches', async () => {
    write('app/src/a.ts', 'needle\n')
    repository()
    for (const [key, value] of [['grep.fullName', 'true'], ['grep.column', 'true'], ['color.ui', 'always'], ['submodule.recurse', 'true'], ['grep.patternType', 'perl']]) git(['config', key, value])
    const found = await searchCode(path.join(root, 'app'), { query: 'needle', limit: 5 })
    expect('matches' in found && at(found)).toEqual(['src/a.ts:1'])
  })

  it('says that it was cut when it is stopped, and knows no total', async () => {
    write('a.ts', 'needle\n')
    repository()
    const stopped = new AbortController()
    stopped.abort()
    expect(await searchCode(root, { query: 'needle', limit: 5 }, { signal: stopped.signal })).toMatchObject({ total: null, truncated: true, truncationReasons: ['cancelled'] })
  })
})

describe('searching a folder without Git', () => {
  it('walks it, within a budget, and says which part it could not read', async () => {
    write('a.txt', 'one\ntwo\n')
    write('b.txt', 'one\n')
    expect(at(await search('one'))).toEqual(['a.txt:1', 'b.txt:1'])
    expect(await search('two|three')).toMatchObject({ anyOf: ['two', 'three'], total: 1, truncated: false })
    const pattern = await search('two|three', { regex: true })
    expect(pattern).toMatchObject({ anyOf: ['two', 'three'], total: 1 })
    expect(pattern).not.toHaveProperty('regex')
    vi.stubEnv('SPECRAILS_CODE_SEARCH_MAX_FILES', '1')
    expect(await search('missing')).toMatchObject({ matches: [], total: null, truncated: true, truncationReasons: ['file-limit'] })
  })

  it('walks a folder that says it is a repository and is not one', async () => {
    write('.git/HEAD', 'nothing Git knows\n')
    write('a.txt', 'needle\n')
    const found = await search('needle')
    expect(found.truncated).toBe(true)
    expect(found.scan).toHaveProperty('candidateFiles')
  })
})
