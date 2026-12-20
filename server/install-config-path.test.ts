import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { projectHomeDir } from './install-config-path'

describe('install-config-path', () => {
  let home: string
  let prevHome: string | undefined

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'icp-home-'))
    prevHome = process.env.SPECRAILS_REGISTRY_HOME
    process.env.SPECRAILS_REGISTRY_HOME = home
  })

  afterEach(() => {
    fs.rmSync(home, { recursive: true, force: true })
    if (prevHome === undefined) delete process.env.SPECRAILS_REGISTRY_HOME
    else process.env.SPECRAILS_REGISTRY_HOME = prevHome
  })

  it('projectHomeDir is <home>/.specrails/projects/<slug>', () => {
    expect(projectHomeDir('s', home)).toBe(path.join(home, '.specrails', 'projects', 's'))
  })

  it('projectHomeDir defaults to SPECRAILS_REGISTRY_HOME', () => {
    expect(projectHomeDir('my-repo')).toBe(path.join(home, '.specrails', 'projects', 'my-repo'))
  })

  it('an explicit home wins over SPECRAILS_REGISTRY_HOME', () => {
    const other = fs.mkdtempSync(path.join(os.tmpdir(), 'icp-other-'))
    try {
      expect(projectHomeDir('s', other)).toBe(path.join(other, '.specrails', 'projects', 's'))
    } finally {
      fs.rmSync(other, { recursive: true, force: true })
    }
  })
})
