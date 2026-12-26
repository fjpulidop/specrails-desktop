import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { filesThere } from './files-there'

let checkout: string
const write = (...files: string[]): void => {
  for (const file of files) { fs.mkdirSync(path.dirname(path.join(checkout, file)), { recursive: true }); fs.writeFileSync(path.join(checkout, file), '') }
  execFileSync('git', ['add', '.'], { cwd: checkout })
}
beforeEach(() => { checkout = fs.mkdtempSync(path.join(os.tmpdir(), 'files-there-')); execFileSync('git', ['init', '-q'], { cwd: checkout }) })
afterEach(() => { fs.rmSync(checkout, { recursive: true, force: true }) })

describe('which files there are', () => {
  it('names all of them, by folder, while they are few', () => {
    write('README.md', 'src/cart.js', 'src/money.js', 'src/routes/shop.js')
    fs.writeFileSync(path.join(checkout, 'notes.txt'), 'nobody added it')
    expect(filesThere(checkout, ['src/cart.js'])).toEqual({ count: 4, isAll: true, folders: ['at the top: README.md', 'src: cart.js, money.js', 'src/routes: shop.js'] })
  })

  it('names in a larger project the ones at its top and beside what was found, and never too many of one folder', () => {
    write('README.md', 'src/pay/card.ts', 'src/pay/cash.ts', ...Array.from({ length: 150 }, (_, index) => `src/pages/page-${String(index).padStart(3, '0')}.ts`), ...Array.from({ length: 90 }, (_, index) => `icons/${String(index).padStart(3, '0')}.svg`))
    const near = filesThere(checkout, ['src/pay/card.ts'])!
    expect(near).toEqual({ count: 243, isAll: false, folders: ['at the top: README.md, icons/, src/', 'src/pay: card.ts, cash.ts'] })
    const [, pages] = filesThere(checkout, ['src/pages/page-007.ts'])!.folders
    expect(pages).toMatch(/^src\/pages: page-000\.ts, .*page-059\.ts and 90 more$/)
  })

  it('has nothing to say of what is no repository, or is empty', () => {
    expect(filesThere(checkout)).toBeUndefined()
    expect(filesThere(path.join(checkout, 'missing'))).toBeUndefined()
  })
})
