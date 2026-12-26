import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { codexTable } from './client-config'
import { codexToolLimitMs } from './codex-tool-limit'
import type { ConnectEnv } from './connect'

let root: string, cenv: ConnectEnv
const settings = (dir: string, text: string): void => { fs.mkdirSync(path.join(dir, '.codex'), { recursive: true }); fs.writeFileSync(path.join(dir, '.codex', 'config.toml'), text) }
const entry = (seconds: string): string => codexTable({ command: 'node', args: ['bridge.js'], env: {} }).replace(/tool_timeout_sec = \d+/, seconds)

beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-limit-')); cenv = { home: path.join(root, 'home'), env: {}, platform: process.platform } as ConnectEnv })
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }) })

describe('how long Codex waits for a tool of Specrails', () => {
  it('is its own limit when nothing says otherwise', () => {
    expect(codexToolLimitMs(undefined, cenv)).toBe(300_000)
    settings(cenv.home, '[mcp_servers.other]\ncommand = "x"\ntool_timeout_sec = 5\n')
    expect(codexToolLimitMs(undefined, cenv)).toBe(300_000)
    settings(cenv.home, entry(''))
    expect(codexToolLimitMs(undefined, cenv)).toBe(300_000)
  })

  it('is the one its settings give the server named like ours, the shortest of the two places they are in', () => {
    settings(cenv.home, codexTable({ command: 'node', args: ['bridge.js'], env: {} }))
    expect(codexToolLimitMs(undefined, cenv)).toBe(90_000)
    const work = path.join(root, 'work')
    settings(work, entry('tool_timeout_sec = 40'))
    expect(codexToolLimitMs(work, cenv)).toBe(40_000)
    expect(codexToolLimitMs(path.join(root, 'other'), cenv)).toBe(90_000)
    settings(work, entry('tool_timeout_sec = 600'))
    expect(codexToolLimitMs(work, cenv)).toBe(90_000)
  })
})
