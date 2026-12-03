import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createEmptyGitRepository } from './local-repository'

let tmp: string
beforeEach(() => { tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'local-repo-'))) })
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }) })

describe('createEmptyGitRepository', () => {
  it('creates main with a README and a first commit, parents included', async () => {
    const target = path.join(tmp, 'nested', 'my-app')
    await expect(createEmptyGitRepository({ destination: target, name: 'My App' })).resolves.toBe(target)
    expect(fs.readFileSync(path.join(target, 'README.md'), 'utf8')).toBe('# My-App\n')
    expect(execFileSync('git', ['-C', target, 'rev-parse', '--abbrev-ref', 'HEAD']).toString().trim()).toBe('main')
    expect(execFileSync('git', ['-C', target, 'log', '--format=%s']).toString().trim()).toBe('Initial commit')
  })

  it('never writes into an existing folder, a system directory or a relative path', async () => {
    const target = path.join(tmp, 'taken')
    fs.mkdirSync(target)
    fs.writeFileSync(path.join(target, 'keep.txt'), 'x')
    await expect(createEmptyGitRepository({ destination: target })).rejects.toMatchObject({ code: 'destination_exists', status: 409 })
    expect(fs.readdirSync(target)).toEqual(['keep.txt'])
    await expect(createEmptyGitRepository({ destination: '/etc/specrails-test' })).rejects.toMatchObject({ status: 400 })
    await expect(createEmptyGitRepository({ destination: 'relative/dir' })).rejects.toMatchObject({ status: 400 })
  })
})
