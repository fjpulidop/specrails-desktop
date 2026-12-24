import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { isPathSafe } from './path-safety'

describe('folders that may be a project', () => {
  const made: string[] = []
  afterEach(() => { vi.unstubAllEnvs(); for (const dir of made.splice(0)) fs.rmSync(dir, { recursive: true, force: true }) })

  it('never is the folder where Specrails keeps its tokens and databases, however it is written', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'path-safety-'))
    made.push(home)
    const own = path.join(home, '.specrails')
    vi.stubEnv('SPECRAILS_REGISTRY_HOME', home)
    expect(isPathSafe(own)).toBe(false)
    fs.mkdirSync(path.join(own, 'projects', 'shop'), { recursive: true })
    for (const folder of [own, `${own}/`, own.replace('.specrails', '.Specrails'), fs.realpathSync(own)]) expect(isPathSafe(folder), folder).toBe(false)
    // What a project has in there, and a project beside it, are as any other.
    for (const folder of [path.join(own, 'projects', 'shop'), path.join(home, 'shop'), home]) expect(isPathSafe(folder), folder).toBe(true)
  })

  it.skipIf(process.platform === 'win32')('never is a folder of the system', () => {
    for (const folder of ['/etc', '/etc/ssh', '/usr/local/bin']) expect(isPathSafe(folder), folder).toBe(false)
  })
})
