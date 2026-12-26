import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fileDigest, linkEntry } from './link-entry'

/** Windows for somebody who is not its administrator: a folder can be linked, a single file cannot. */
function withoutRights<T>(run: () => T): T {
  const { platform } = process, link = fs.symlinkSync
  Object.defineProperty(process, 'platform', { value: 'win32' })
  const links = vi.spyOn(fs, 'symlinkSync').mockImplementation((target, at, type) => {
    if (type !== 'junction') throw Object.assign(new Error(`EPERM: operation not permitted, symlink '${String(target)}' -> '${String(at)}'`), { code: 'EPERM' })
    link(target, at, type)
  })
  try { return run() } finally { links.mockRestore(); Object.defineProperty(process, 'platform', { value: platform }) }
}

describe('linkEntry', () => {
  let root: string
  const at = (name: string) => path.join(root, name)
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-link-entry-'))
    fs.mkdirSync(at('folder'))
    fs.writeFileSync(at('folder/inside.txt'), 'inside')
    fs.writeFileSync(at('file.txt'), 'one')
  })
  afterEach(() => { fs.rmSync(root, { recursive: true, force: true }) })

  it('copies the single file that cannot be linked, and links the folder', () => {
    expect(withoutRights(() => linkEntry(at('folder'), at('linked')))).toBe('link')
    expect(fs.lstatSync(at('linked')).isSymbolicLink()).toBe(true)
    expect(fs.readFileSync(at('linked/inside.txt'), 'utf8')).toBe('inside')
    expect(withoutRights(() => linkEntry(at('file.txt'), at('copied.txt')))).toBe('copy')
    expect(fs.lstatSync(at('copied.txt')).isSymbolicLink()).toBe(false)
    expect(fileDigest(at('copied.txt'))).toBe(fileDigest(at('file.txt')))
  })

  it('writes over nothing, and says so when there is nothing to copy', () => {
    fs.writeFileSync(at('theirs.txt'), 'theirs')
    expect(() => withoutRights(() => linkEntry(at('file.txt'), at('theirs.txt')))).toThrow(/EEXIST/)
    expect(fs.readFileSync(at('theirs.txt'), 'utf8')).toBe('theirs')
    expect(() => withoutRights(() => linkEntry(at('gone.txt'), at('new.txt')))).toThrow(/EPERM/)
    expect(fs.existsSync(at('new.txt'))).toBe(false)
    expect(fileDigest(at('gone.txt'))).toBeNull()
  })

  it.skipIf(process.platform === 'win32')('links a file everywhere else', () => {
    expect(linkEntry(at('file.txt'), at('linked.txt'))).toBe('link')
    expect(fs.readlinkSync(at('linked.txt'))).toBe(at('file.txt'))
  })
})
